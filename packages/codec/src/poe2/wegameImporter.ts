import type {
  ArmourBaseStats,
  Build,
  EquipmentSlotId,
  GemDefinition,
  GemInstance,
  Item,
  ItemGrantedSkillRef,
  ItemRarity,
  SkillGroup,
  SkippedGemDiagnostic,
  WeaponBaseStats,
  WeaponSetId,
} from '@webpob/core';
import { ALL_WEAPON_SETS, getPoe2SquireBaseSlot, getWeaponSetForSlot, isPoe2SquireSlot } from '@webpob/core';
import {
  createDefaultConfig,
  findSpectreCompanionEntry,
  findUniqueTemplate,
  getAscendancyStartNodeId,
  getBaseItemStats,
  getBaseNameByTypeId,
  POE2_CN_BASE_ALIASES,
  resolveBaseItemName,
  resolveCharacterDefaultEnemyConfig,
  getClassesForGame,
  getGemsForGame,
  getGemById,
  getLocaleOverlay,
  getTimelessJewelData,
  getTreeForGame,
  getUniquesForGame,
  lookupUniqueNameEnFromZh,
  resolvePoe2RuneNameToEn,
  resolveCanonicalPassiveNodeId,
} from '@webpob/data';
import { normalizeStatLineToPoe2En, poe2PassiveStatSignature, toSimplifiedZh, UNSCALABLE_VALUE_SUFFIX } from '@webpob/i18n';
import { buildItemViaCanonicalPipeline } from '../canonicalItemBuilder.js';
import { POE2_LIMB_INVENTORY_TO_SLOT, isImportedDamageSkill, isUnmappedPoe2Equipment, resolveSquireInventorySlot } from '../characterImporter.js';
import { poe2ItemEffect } from './itemSkillEffects.js';
import { parseCatalystQualityProperty } from '../itemParser.js';
import { RemoteBuildFetchError } from '../pobCode.js';
import {
  inferClassAndAscendancyFromNodes,
  isDisconnectedWrongStartNode,
  matchPassiveVariantEffect,
  normalizeQuestStat,
  parseBrokenBossFaces,
  questOverrideExplicitStats,
  questOverrideFallbackStats,
  POE2_CLASS_ZH_ALIASES,
  POE2_V1_JEWEL_SLOTS,
} from './exportMetadata.js';
import { importedPoe2Overrides, isPoe2ConquerorKeystoneEcho } from './timelessConquest.js';

const normalizeStatLineToEn = (line: string): string => {
  // WeGame also spells Olroth's lineage with 奥 instead of 欧.
  let en = normalizeStatLineToPoe2En(line.replace(/奥罗什(?=世系|血脉|家族)/g, '欧罗什'), { target: 'import', item: true });
  if (/[\u4e00-\u9fff]/.test(en)) {
    en = en
      .replace(
        /(?:获得的|獲得的)\s*生命(?:药剂|藥劑)充能(?:提高|增加)\s*([+-]?\d+(?:\.\d+)?)%/g,
        '$1% increased Life Flask Charges gained',
      )
      .replace(
        /(?:获得的|獲得的)\s*生命(?:药剂|藥劑)充能(?:降低|减少|減少)\s*([+-]?\d+(?:\.\d+)?)%/g,
        '$1% reduced Life Flask Charges gained',
      )
      .replace(
        /(?:沙盘|沙盤)的效果(?:区域|區域)(?:提高|增加)\s*([+-]?\d+(?:\.\d+)?)%/g,
        'Sand Disks have $1% increased Area of Effect',
      )
      .replace(
        /(?:沙盘|沙盤)的效果(?:区域|區域)(?:降低|减少|減少)\s*([+-]?\d+(?:\.\d+)?)%/g,
        'Sand Disks have $1% reduced Area of Effect',
      );
  }
  return en;
};

const WEGAME_POE2_API_BASE = 'https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile';
const WEGAME_SHARE_REGEX =
  /(?:https?:\/\/)?(?:www\.)?wegame\.com\.cn\/helper\/poe2\/?#\/share\/([A-Za-z0-9_%~.=+-]+)/i;
const POE2_BANNER_GEM_IDS = new Set(['poe2_defiancebanner', 'poe2_warbanner', 'poe2_dreadbanner']);
// These skills multiply all reservation, including flat support costs, by zero.
const ZERO_RESERVATION_MULTIPLIER_SKILLS = new Set([
  'poe2_impurity', 'poe2_purityoffire', 'poe2_purityofice', 'poe2_purityoflightning',
]);

export interface WeGameModEntry {
  description?: string;
  flags?: Record<string, unknown>;
}

export interface WeGameProperty {
  name?: string;
  type?: number;
  values?: Array<[string, number]>;
}

export interface WeGameRawGem {
  baseType?: string;
  typeLine?: string;
  inventoryId?: string | null;
  support?: boolean;
  properties?: WeGameProperty[];
  descrText?: string;
  secDescrText?: string;
  socketedItems?: WeGameRawGem[];
}

export interface WeGameRawSocketedItem {
  id?: string;
  name?: string;
  baseType?: string;
  typeLine?: string;
  rarity?: string;
  frameType?: number;
  corrupted?: boolean | number | string;
  properties?: WeGameProperty[];
  enchantMods?: Array<string | WeGameModEntry>;
  implicitMods?: Array<string | WeGameModEntry>;
  corruptedMods?: Array<string | WeGameModEntry>;
  fracturedMods?: Array<string | WeGameModEntry>;
  desecratedMods?: Array<string | WeGameModEntry>;
  mutatedMods?: Array<string | WeGameModEntry>;
  explicitMods?: Array<string | WeGameModEntry>;
  craftedMods?: Array<string | WeGameModEntry>;
}

export interface WeGameRawEquipment {
  baseTypeId?: string;
  id?: string;
  name?: string;
  baseType?: string;
  typeLine?: string;
  inventoryId?: string;
  frameType?: number;
  rarity?: string;
  ilvl?: number;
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
  requirements?: WeGameProperty[];
  properties?: WeGameProperty[];
  grantedSkills?: WeGameProperty[];
  sockets?: Array<{ group?: number; type?: string; sColour?: string }>;
  socketedItems?: WeGameRawSocketedItem[];
  implicitMods?: Array<string | WeGameModEntry>;
  explicitMods?: Array<string | WeGameModEntry>;
  enchantMods?: Array<string | WeGameModEntry>;
  runeMods?: Array<string | WeGameModEntry>;
  craftedMods?: Array<string | WeGameModEntry>;
  fracturedMods?: Array<string | WeGameModEntry>;
  desecratedMods?: Array<string | WeGameModEntry>;
  mutatedMods?: Array<string | WeGameModEntry>;
  corruptedMods?: Array<string | WeGameModEntry>;
}

export interface WeGameSkillOverride {
  id?: string | number;
  name?: string;
  grantedSkill?: string;
  grantedStrength?: number;
  grantedDexterity?: number;
  grantedIntelligence?: number;
  stats?: string[];
}

export interface WeGameRawJewelSlot {
  socket_id?: string;
  socket_name?: string;
  jewel?: {
    id?: string;
    display_name?: string;
    name?: string;
    rarity?: number;
    level?: number;
    ilvl?: number;
    corrupted?: boolean | number | string;
    is_corrupted?: boolean | number | string;
    isCorrupted?: boolean | number | string;
    doubleCorrupted?: boolean | number | string;
    twiceCorrupted?: boolean | number | string;
    sanctified?: boolean | number | string;
    mirrored?: boolean | number | string;
    enchantMods?: Array<string | WeGameModEntry>;
    implicitMods?: Array<string | WeGameModEntry>;
    corruptedMods?: Array<string | WeGameModEntry>;
    fracturedMods?: Array<string | WeGameModEntry>;
    desecratedMods?: Array<string | WeGameModEntry>;
    mutatedMods?: Array<string | WeGameModEntry>;
    craftedMods?: Array<string | WeGameModEntry>;
    mod_descriptions?: Array<{ type?: number | string; values?: Array<string | WeGameModEntry> }>;
  };
}

export interface WeGamePoe2Bundle {
  shareCode?: string;
  roleInfo?: {
    role?: {
      role_id?: string;
      name?: string;
      level?: number;
      class_name?: string;
      phrase?: string;
      league_id?: string;
    };
  };
  roleProfile?: {
    skills?: Array<{ name?: string; total_dps?: string | number }>;
  };
  talentTree?: {
    talent_tree?: {
      hashes?: number[];
      specialisations?: {
        set1?: number[];
        set2?: number[];
        set3?: number[];
      };
      skill_overrides?: Record<string, WeGameSkillOverride>;
      quest_stats?: string[];
    };
  };
  equipments?: {
    equipments?: WeGameRawEquipment[];
  };
  skills?: {
    skills?: WeGameRawGem[];
  };
  jewels?: {
    jewel_data?: string | WeGameRawJewelSlot[];
  };
}

/**
 * Extracts the public share hash from a WeGame PoE 2 Helper share URL
 * (e.g. `https://www.wegame.com.cn/helper/poe2/#/share/<hash>`).
 */
export function extractWeGamePoe2ShareCode(input: string): string | null {
  const trimmed = input.trim();
  const m = trimmed.match(WEGAME_SHARE_REGEX);
  if (!m?.[1]) return null;
  let code = m[1].split(/[?#&]/)[0] ?? '';
  try {
    code = decodeURIComponent(code);
  } catch {
    // keep raw token if malformed percent-encoding
  }
  code = code.trim();
  if (!/^[A-Za-z0-9_=-]{8,256}$/.test(code)) return null;
  return code;
}

export function isWeGamePoe2ShareUrl(input: string): boolean {
  return extractWeGamePoe2ShareCode(input) !== null;
}

/**
 * Strips PoE 2 / WeGame inline keyword markup `[Key|Display]` -> `Display`
 * and collapses extra whitespace.
 */
export function cleanWeGameMarkup(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .replace(/<<[^>]+>>/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const WEGAME_DANGLING_WRAP_RE =
  /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing)$/i;

function splitAndJoinWeGameLines(text: string): string[] {
  const parts = text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return parts;
  const merged: string[] = [];
  for (const part of parts) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1]!;
      const prevBody = prev.replace(/\{[^}]+\}/g, '').trim();
      const curBody = part.replace(/\{[^}]+\}/g, '').trim();
      if (curBody && (/^[a-z]/.test(curBody) || WEGAME_DANGLING_WRAP_RE.test(prevBody))) {
        merged[merged.length - 1] = `${prev} ${curBody}`;
        continue;
      }
    }
    merged.push(part);
  }
  return merged;
}

function isWeGameTruthyFlag(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0;
  if (typeof value === 'string') {
    return /^(?:true|1|yes|corrupted|twice corrupted|sanctified|mirrored|已腐化|双重腐化|雙重腐化|已圣化|已聖化|已复制|已複製)$/i.test(
      value.trim(),
    );
  }
  return false;
}

type WeGameModBucketKey =
  | 'enchantMods'
  | 'runeMods'
  | 'implicitMods'
  | 'fracturedMods'
  | 'desecratedMods'
  | 'mutatedMods'
  | 'explicitMods'
  | 'craftedMods';

interface BucketedWeGameMods {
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

function createEmptyWeGameBuckets(): BucketedWeGameMods {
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

function extractModLines(
  list?: Array<string | WeGameModEntry>,
  notableEnByNorm?: Map<string, string>,
  notableEnByZh?: Map<string, string>,
): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const entry of list) {
    const raw =
      typeof entry === 'string'
        ? entry
        : typeof entry?.description === 'string'
          ? entry.description
          : '';
    if (!raw || !raw.trim()) continue;
    const trimmed = raw.trim();
    // Resolve PoE 2 anoints first using the passive tree's exact Chinese notable map
    // (handles both "配置 [life_recoup17|坚韧血肉]", "配置 [DeliriumAnoint_Paragon|典范]", and plain "配置 诡计面纱").
    if (notableEnByZh) {
      // PoE 2 From Nothing ("无根之源"): "[passive_keystone_...|异灵之体]范围内的天赋可以在\n未连结至天赋树的情况下配置"
      const mFromNothingBracket = trimmed.match(
        /^\[([^|\]]+)\|([^\]]+)\](?:范围|範圍)[内內]的(?:天赋|天賦)可以在[\s\r\n]*未(?:连结|連結)至(?:天赋|天賦)(?:树|樹)的情[况況]下配置$/,
      );
      if (mFromNothingBracket) {
        const slugNorm = mFromNothingBracket[1]!.replace(/^passive_(?:keystone|notable)_/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const ksEn =
          notableEnByZh.get(mFromNothingBracket[2]!.trim()) ??
          notableEnByZh.get(toSimplifiedZh(mFromNothingBracket[2]!.trim())) ??
          notableEnByNorm?.get(slugNorm);
        if (ksEn) {
          out.push(`Passives in radius of ${ksEn} can be Allocated without being connected to your tree`);
          continue;
        }
      }
      const mFromNothingPlain = trimmed.match(
        /^([^[\]]+?)(?:范围|範圍)[内內]的(?:天赋|天賦)可以在[\s\r\n]*未(?:连结|連結)至(?:天赋|天賦)(?:树|樹)的情[况況]下配置$/,
      );
      if (mFromNothingPlain) {
        const ksEn =
          notableEnByZh.get(mFromNothingPlain[1]!.trim()) ??
          notableEnByZh.get(toSimplifiedZh(mFromNothingPlain[1]!.trim()));
        if (ksEn) {
          out.push(`Passives in radius of ${ksEn} can be Allocated without being connected to your tree`);
          continue;
        }
      }
      const mBracketAnoint = trimmed.match(/^配置\s*\[[^|\]]+\|([^\]]+)\]$/);
      if (mBracketAnoint) {
        const zhTarget = mBracketAnoint[1]!.trim();
        const enFromZh = notableEnByZh.get(zhTarget);
        if (enFromZh) {
          out.push(`Allocates ${enFromZh}`);
          continue;
        }
      }
      const mPlainAnoint = trimmed.match(/^配置\s+([^\[\]\s][^[\]]*)$/);
      if (mPlainAnoint) {
        const zhTarget = mPlainAnoint[1]!.trim();
        const enFromZh = notableEnByZh.get(zhTarget);
        if (enFromZh) {
          out.push(`Allocates ${enFromZh}`);
          continue;
        }
      }
    }
    // Run normalizeStatLineToEn on the raw WeGame string FIRST so embedded English keys like
    // "[DeliriumAnoint_Paragon|典范]" and "[LegacyOfBismuth|灰岩] 继承" are preserved before bracket stripping.
    const tagged = UNSCALABLE_VALUE_SUFFIX.test(raw) ? '{unscalable}' + raw : raw;
    const en = normalizeStatLineToEn(tagged);
    if (!en) continue;
    for (let single of splitAndJoinWeGameLines(en)) {
      if (notableEnByNorm && /^Allocates\s+/i.test(single)) {
        const target = single.replace(/^Allocates\s+/i, '').trim();
        const normKey = target.toLowerCase().replace(/[^a-z0-9]/g, '');
        const exact = notableEnByNorm.get(normKey);
        if (exact) {
          single = `Allocates ${exact}`;
        }
      }
      out.push(single);
    }
  }
  return out;
}

function collectBucketedWeGameMods(
  list: Array<string | WeGameModEntry> | undefined,
  defaultBucket: WeGameModBucketKey,
  out: BucketedWeGameMods,
  notableEnByNorm?: Map<string, string>,
  notableEnByZh?: Map<string, string>,
  catalogModTags?: Readonly<Record<string, string>>,
): void {
  if (!Array.isArray(list)) return;
  for (const entry of list) {
    let targetBucket: WeGameModBucketKey = defaultBucket;
    let extraPrefix = '';
    if (typeof entry !== 'string' && entry?.flags) {
      const f = entry.flags;
      if (isWeGameTruthyFlag(f.corrupted) || isWeGameTruthyFlag(f.is_corrupted)) out.corrupted = true;
      if (isWeGameTruthyFlag(f.enchant)) targetBucket = 'enchantMods';
      else if (isWeGameTruthyFlag(f.rune)) targetBucket = 'runeMods';
      else if (isWeGameTruthyFlag(f.fractured)) targetBucket = 'fracturedMods';
      else if (isWeGameTruthyFlag(f.desecrated)) targetBucket = 'desecratedMods';
      else if (isWeGameTruthyFlag(f.mutated)) targetBucket = 'mutatedMods';
      else if (isWeGameTruthyFlag(f.crafted)) targetBucket = 'craftedMods';
      if (isWeGameTruthyFlag(f.unscalable)) extraPrefix += '{unscalable}';
      if (isWeGameTruthyFlag(f.bonded)) extraPrefix += '{bonded}';
    }
    const lines = extractModLines([entry], notableEnByNorm, notableEnByZh);
    for (const line of lines) {
      // Only exact catalog matches on native modifiers qualify for tag enrichment.
      let tags: string | undefined;
      if (catalogModTags && targetBucket === defaultBucket && !/\{tags:/i.test(line)) {
        const body = line.replace(/^(?:\{[^}]+\})+/, '').trim();
        if (Object.hasOwn(catalogModTags, body)) tags = catalogModTags[body];
      }
      out[targetBucket].push(`${extraPrefix}${tags ? `{tags:${tags}}` : ''}${line}`);
    }
  }
}

function isWeGameSocketedJewel(si: WeGameRawSocketedItem): boolean {
  const base = toSimplifiedZh(cleanWeGameMarkup(si.baseType || si.typeLine || si.name));
  const propNames = (si.properties ?? []).map((p) => toSimplifiedZh(cleanWeGameMarkup(p.name))).join(' ');
  if (/珠宝|Jewel/i.test(propNames)) return true;
  if (
    /^(?:宝钻|红玉|翡翠|翠绿|蓝玉|钻石|蓝宝石|绿宝石|红宝石|失落的(?:宝钻|红玉|翡翠|翠绿|蓝玉)|永恒珠宝|Time-Lost(?:\s+(?:Ruby|Emerald|Sapphire|Diamond))?|Timeless(?:\s+Jewel)?|Ruby|Emerald|Sapphire|Diamond)(?:\s+Jewel)?$/i.test(
      base,
    )
  ) {
    return true;
  }
  return /珠宝|\bJewel\b/i.test(base);
}

function isWeGameGrantedSkillSocket(si: WeGameRawSocketedItem): boolean {
  // WeGame includes item-granted active skills in `socketedItems` with no mods & no rune/jewel base
  const hasMods =
    (Array.isArray(si.explicitMods) && si.explicitMods.length > 0) ||
    (Array.isArray(si.implicitMods) && si.implicitMods.length > 0) ||
    (Array.isArray(si.enchantMods) && si.enchantMods.length > 0) ||
    (Array.isArray(si.fracturedMods) && si.fracturedMods.length > 0) ||
    (Array.isArray(si.desecratedMods) && si.desecratedMods.length > 0) ||
    (Array.isArray(si.mutatedMods) && si.mutatedMods.length > 0) ||
    (Array.isArray(si.craftedMods) && si.craftedMods.length > 0) ||
    (Array.isArray(si.corruptedMods) && si.corruptedMods.length > 0);
  const base = toSimplifiedZh(cleanWeGameMarkup(si.baseType || si.typeLine || si.name));
  const isAugment = /Rune|Idol|Soul Core|符文|雕像|神像|灵魂核心|灵魂之核/i.test(base);
  return !hasMods && !isAugment && !isWeGameSocketedJewel(si);
}

function resolveCanonicalBaseFallback(rawBaseZh: string, props?: WeGameProperty[]): string {
  const propText = (props ?? []).map((p) => cleanWeGameMarkup(p.name)).join(' ');
  if (/法器|Focus/i.test(rawBaseZh) || /\bFocus\b|法器/i.test(propText)) return 'Focus';
  if (/圆盾|Targe/i.test(rawBaseZh)) return 'Targe';
  if (/纹章盾|Crest Shield/i.test(rawBaseZh)) return 'Crest Shield';
  if (/塔盾|Tower Shield/i.test(rawBaseZh)) return 'Tower Shield';
  if (/轻盾|Buckler/i.test(rawBaseZh)) return 'Buckler';
  if (/盾|Shield/i.test(rawBaseZh) || /格挡几率|Chance to Block/i.test(propText)) return 'Shield';
  if (/箭袋|Quiver/i.test(rawBaseZh)) return 'Quiver';
  if (/战矛|Spear/i.test(rawBaseZh) || /战矛|Spear/i.test(propText)) return 'Spear';
  if (/十字弓|战弩|弩|Crossbow/i.test(rawBaseZh)) return 'Crossbow';
  if (/长弓|弓|Bow/i.test(rawBaseZh)) return 'Bow';
  if (/细杖|节杖|Quarterstaff/i.test(rawBaseZh)) return 'Quarterstaff';
  if (/长杖|Staff/i.test(rawBaseZh)) return 'Staff';
  if (/法杖|Wand/i.test(rawBaseZh)) return 'Wand';
  if (/权杖|Sceptre/i.test(rawBaseZh)) return 'Sceptre';
  if (/戒指|Ring/i.test(rawBaseZh)) return 'Ring';
  if (/项链|Amulet/i.test(rawBaseZh)) return 'Amulet';
  if (/腰带|Belt/i.test(rawBaseZh)) return 'Belt';
  return rawBaseZh;
}

function mapRarity(frameType?: number, rarity?: string): ItemRarity {
  const r = (rarity ?? '').toUpperCase();
  if (r === 'UNIQUE' || frameType === 3) return 'UNIQUE';
  if (r === 'RARE' || frameType === 2 || frameType === 13) return 'RARE';
  if (r === 'MAGIC' || frameType === 1) return 'MAGIC';
  return 'NORMAL';
}

function parseRange(raw?: string): [number, number] | null {
  if (!raw) return null;
  const m = raw.match(/(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function parseFirstNumber(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function inferWeaponType(
  rawProps: WeGameProperty[] | undefined,
  baseName: string,
): { weaponType: WeaponBaseStats['weaponType']; twoHanded: boolean } {
  const joined = toSimplifiedZh(`${baseName} ${(rawProps ?? []).map((p) => cleanWeGameMarkup(p.name)).join(' ')}`);
  if (/陷阱|Trap/i.test(joined)) return { weaponType: 'Trap', twoHanded: true };
  if (/长矛|战矛|Spear/i.test(joined)) return { weaponType: 'Spear', twoHanded: false };
  if (/战弩|弩|Crossbow/i.test(joined)) return { weaponType: 'Crossbow', twoHanded: true };
  if (/长弓|弓|Bow/i.test(joined)) return { weaponType: 'Bow', twoHanded: true };
  if (/细杖|节杖|Quarterstaff/i.test(joined)) return { weaponType: 'Quarterstaff', twoHanded: true };
  if (/长杖|Staff/i.test(joined)) return { weaponType: 'Staff', twoHanded: true };
  if (/法杖|Wand/i.test(joined)) return { weaponType: 'Wand', twoHanded: false };
  if (/匕首|短匕|Dagger|Kris/i.test(joined)) return { weaponType: 'Dagger', twoHanded: false };
  if (/爪|Claw/i.test(joined)) return { weaponType: 'Claw', twoHanded: false };
  if (/斧|Axe/i.test(joined)) return { weaponType: 'Axe', twoHanded: /双手|Two Hand/i.test(joined) };
  if (/连枷|Flail/i.test(joined)) return { weaponType: 'Flail', twoHanded: false };
  if (/锤|权杖|Mace|Sceptre/i.test(joined)) {
    return { weaponType: 'Mace', twoHanded: /双手|Two Hand/i.test(joined) };
  }
  return { weaponType: 'Sword', twoHanded: /双手|Two Hand/i.test(joined) };
}

function parseWeGameItemProperties(
  props: WeGameProperty[] | undefined,
  baseName: string,
): {
  quality: number;
  catalyst?: string;
  catalystQuality?: number;
  armour?: ArmourBaseStats;
  weapon?: WeaponBaseStats;
  spirit?: number;
  charmSlots?: number;
  isCharm: boolean;
} {
  let quality = 0;
  let catalystProps: ReturnType<typeof parseCatalystQualityProperty>;
  let armour = 0;
  let evasion = 0;
  let energyShield = 0;
  let ward = 0;
  let blockChance: number | undefined;
  let spirit: number | undefined;
  let charmSlots: number | undefined;
  let physRange: [number, number] | null = null;
  const elementalDamage: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> = {};
  let critChance: number | null = null;
  let aps: number | null = null;
  let isCharm = false;

  for (const prop of props ?? []) {
    const name = toSimplifiedZh(cleanWeGameMarkup(prop.name));
    const val0 = prop.values?.[0]?.[0];
    const parsedCatalyst = parseCatalystQualityProperty(name, val0, 'poe2');

    if (parsedCatalyst) {
      catalystProps = parsedCatalyst;
    } else if (name === '咒符' || /^Charm$/i.test(name)) {
      isCharm = true;
    } else if (/^(?:咒符栏|咒符槽|护符栏|护符槽|Charm Slots)$/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null && v > 0) charmSlots = Math.round(v);
    } else if (/品质|Quality/i.test(name)) {
      const q = parseFirstNumber(val0);
      if (q !== null) quality = Math.round(q);
    } else if (/^(?:护甲|护甲值|Armour)$/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) armour = v;
    } else if (/^(?:闪避|闪避值|Evasion Rating|Evasion)$/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) evasion = v;
    } else if (/^(?:能量护盾|Energy Shield)$/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) energyShield = v;
    } else if (/^(?:符文结界|结界|Runic Ward|Ward)$/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) ward = v;
    } else if (/格挡几率|格挡率|Chance to Block|Block Chance/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) blockChance = v;
    } else if ((/^(?:精魂|Spirit)$/i.test(name) || prop.type === 25) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null && v > 0) spirit = Math.round(v);
    } else if (/物理伤害|Physical Damage/i.test(name) && val0) {
      physRange = parseRange(val0);
    } else if (/火焰伤害|Fire Damage/i.test(name) && val0) {
      const r = parseRange(val0);
      if (r) elementalDamage.Fire = r;
    } else if (/冰霜伤害|冰冷伤害|Cold Damage/i.test(name) && val0) {
      const r = parseRange(val0);
      if (r) elementalDamage.Cold = r;
    } else if (/闪电伤害|Lightning Damage/i.test(name) && val0) {
      const r = parseRange(val0);
      if (r) elementalDamage.Lightning = r;
    } else if (/混沌伤害|Chaos Damage/i.test(name) && val0) {
      const r = parseRange(val0);
      if (r) elementalDamage.Chaos = r;
    } else if (/元素伤害|Elemental Damage/i.test(name)) {
      const untaggedOrder: Array<'Fire' | 'Cold' | 'Lightning'> = ['Fire', 'Cold', 'Lightning'];
      let untaggedIdx = 0;
      for (const pair of prop.values ?? []) {
        const r = parseRange(pair[0]);
        if (!r) continue;
        // GGG/WeGame value[1] color codes: 4=Fire, 5=Cold, 6=Lightning, 7=Chaos
        const code = pair[1];
        if (code === 4) elementalDamage.Fire = r;
        else if (code === 5) elementalDamage.Cold = r;
        else if (code === 6) elementalDamage.Lightning = r;
        else if (code === 7) elementalDamage.Chaos = r;
        else {
          const target =
            untaggedOrder.find((dt) => !elementalDamage[dt]) ??
            untaggedOrder[Math.min(untaggedIdx, untaggedOrder.length - 1)]!;
          untaggedIdx++;
          const prev = elementalDamage[target];
          elementalDamage[target] = prev ? [prev[0] + r[0], prev[1] + r[1]] : r;
        }
      }
    } else if (/暴击率|暴击几率|Critical (?:Strike|Hit) Chance/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) critChance = v;
    } else if (/每秒攻击次数|Attacks per Second/i.test(name) && val0) {
      const v = parseFirstNumber(val0);
      if (v !== null) aps = v;
    }
  }

  const armourStats: ArmourBaseStats | undefined =
    armour > 0 || evasion > 0 || energyShield > 0 || ward > 0 || blockChance !== undefined
      ? {
          ...(armour > 0 ? { armour } : {}),
          ...(evasion > 0 ? { evasion } : {}),
          ...(energyShield > 0 ? { energyShield } : {}),
          ...(ward > 0 ? { ward } : {}),
          ...(blockChance !== undefined ? { blockChance } : {}),
        }
      : undefined;

  const hasEle = Object.keys(elementalDamage).length > 0;
  const inferred = inferWeaponType(props, baseName);
  const weaponStats: WeaponBaseStats | undefined =
    physRange || hasEle || aps !== null
      ? {
          physicalMin: physRange?.[0] ?? 0,
          physicalMax: physRange?.[1] ?? 0,
          ...(hasEle ? { elementalDamage } : {}),
          critChance: critChance ?? 5,
          attacksPerSecond: aps ?? 1.2,
          weaponType: inferred.weaponType,
          twoHanded: inferred.twoHanded,
        }
      : undefined;

  return { quality, ...catalystProps, armour: armourStats, weapon: weaponStats, spirit, charmSlots, isCharm };
}

const WEGAME_INVENTORY_TO_SLOT: Record<string, EquipmentSlotId> = {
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
  IncursionArm: 'Arm',
  IncursionLeg: 'Leg',
  Arm: 'Arm',
  Leg: 'Leg',
  ...POE2_LIMB_INVENTORY_TO_SLOT,
  Chakra: 'Chakra' as EquipmentSlotId,
  Graft: 'Graft 1',
  Graft1: 'Graft 1',
  Graft2: 'Graft 2',
  BrequelGrafts: 'Graft 1',
  BrequelGrafts2: 'Graft 2',
  Charm1: 'Charm 1',
  Charm2: 'Charm 2',
  Charm3: 'Charm 3',
  Charm4: 'Charm 4',
  Charm5: 'Charm 5',
  Charm6: 'Charm 6',
};

type GemCategoryPref = 'active' | 'support';

function buildGemLookup(
  catalog: GemDefinition[],
): (rawName?: string, preferredCategory?: GemCategoryPref) => GemDefinition | undefined {
  type Bucket = {
    exactZh: Map<string, GemDefinition>;
    aliasZh: Map<string, GemDefinition>;
    exactEn: Map<string, GemDefinition>;
    aliasEn: Map<string, GemDefinition>;
  };
  const makeBucket = (): Bucket => ({
    exactZh: new Map(),
    aliasZh: new Map(),
    exactEn: new Map(),
    aliasEn: new Map(),
  });
  const activeBucket = makeBucket();
  const supportBucket = makeBucket();
  const allBucket = makeBucket();

  const indexInto = (bucket: Bucket, gem: GemDefinition) => {
    const zhList = [gem.name.zh, gem.name.zhTw]
      .map((s) => (s ?? '').trim().toLowerCase())
      .filter(Boolean);
    for (const zh of zhList) {
      if (!bucket.exactZh.has(zh)) bucket.exactZh.set(zh, gem);
      const noSup = zh.replace(/辅助$/, '').trim();
      const noTier = zh.replace(/\s+[ivx]+$/i, '').trim();
      if (noSup && !bucket.aliasZh.has(noSup)) bucket.aliasZh.set(noSup, gem);
      if (noTier && !bucket.aliasZh.has(noTier)) bucket.aliasZh.set(noTier, gem);
    }
    const en = gem.name.en.trim().toLowerCase();
    if (en) {
      if (!bucket.exactEn.has(en)) bucket.exactEn.set(en, gem);
      const noSup = en.replace(/\s+support$/i, '').trim();
      const noTier = en.replace(/\s+[ivx]+$/i, '').trim();
      if (noSup && !bucket.aliasEn.has(noSup)) bucket.aliasEn.set(noSup, gem);
      if (noTier && !bucket.aliasEn.has(noTier)) bucket.aliasEn.set(noTier, gem);
    }
  };

  for (const gem of catalog) {
    indexInto(allBucket, gem);
    if (gem.category === 'support') indexInto(supportBucket, gem);
    else indexInto(activeBucket, gem);
  }

  const lookupIn = (bucket: Bucket, clean: string): GemDefinition | undefined => {
    const noTier = clean.replace(/\s+[ivx]+$/i, '').trim();
    const noSupZh = noTier.replace(/辅助$/, '').trim();
    const noSupEn = noTier.replace(/\s+support$/i, '').trim();
    return (
      bucket.exactZh.get(clean) ??
      bucket.exactZh.get(noTier) ??
      bucket.exactZh.get(noSupZh) ??
      bucket.exactZh.get(`${noTier}辅助`) ??
      bucket.aliasZh.get(clean) ??
      bucket.aliasZh.get(noTier) ??
      bucket.aliasZh.get(noSupZh) ??
      bucket.exactEn.get(clean) ??
      bucket.exactEn.get(noTier) ??
      bucket.exactEn.get(noSupEn) ??
      bucket.aliasEn.get(clean) ??
      bucket.aliasEn.get(noTier) ??
      bucket.aliasEn.get(noSupEn)
    );
  };

  return (rawName?: string, preferredCategory?: GemCategoryPref) => {
    const clean = cleanWeGameMarkup(rawName).toLowerCase();
    if (!clean) return undefined;
    if (preferredCategory === 'support') {
      return lookupIn(supportBucket, clean) ?? lookupIn(allBucket, clean);
    }
    if (preferredCategory === 'active') {
      return lookupIn(activeBucket, clean) ?? lookupIn(allBucket, clean);
    }
    return lookupIn(allBucket, clean);
  };
}

function extractGemLevelAndQuality(props?: WeGameProperty[]): {
  level: number;
  hasExplicitLevel: boolean;
  quality: number;
  spiritReservation?: number;
} {
  let level = 20;
  let hasExplicitLevel = false;
  let quality = 0;
  let spiritReservation: number | undefined;
  for (const p of props ?? []) {
    const name = cleanWeGameMarkup(p.name);
    const val0 = p.values?.[0]?.[0];
    if (!val0) continue;
    if (/^(?:等级|Level)$/i.test(name)) {
      const n = parseFirstNumber(val0);
      if (n !== null) {
        level = Math.max(1, Math.min(30, Math.round(n)));
        hasExplicitLevel = true;
      }
    } else if (/^(?:品质|品質|Quality)$/i.test(name)) {
      const n = parseFirstNumber(val0);
      if (n !== null) quality = Math.max(0, Math.min(30, Math.round(n)));
    } else if (
      /^(?:保留|额外保留|Reservation|Additional Reservation)$/i.test(name) &&
      /精魂|Spirit/i.test(cleanWeGameMarkup(val0))
    ) {
      const n = parseFirstNumber(val0);
      if (n !== null) spiritReservation = Math.max(0, Math.round(n));
    }
  }
  return { level, hasExplicitLevel, quality, spiritReservation };
}

/**
 * Pure parser converting WeGame PoE 2 Helper share API payloads into a complete WebPoB `Build`.
 */
export function parseWeGamePoe2Build(bundle: WeGamePoe2Bundle): Build {
  return parseWeGamePoe2BuildWithDiagnostics(bundle).build;
}

export function parseWeGamePoe2BuildWithDiagnostics(
  bundle: WeGamePoe2Bundle,
): { build: Build; skippedGems: SkippedGemDiagnostic[] } {
  const game = 'poe2' as const;
  const tree = getTreeForGame(game);
  const classes = getClassesForGame(game);
  const gemsCatalog = getGemsForGame(game);
  const matchGem = buildGemLookup(gemsCatalog);
  const gemById = new Map(gemsCatalog.map(gem => [gem.id, gem]));

  const resolveEquipmentGrant = (value: string): ItemGrantedSkillRef | undefined => {
    const clean = cleanWeGameMarkup(value);
    const match = clean.match(/^(?:(?:Level|等[级級])\s*(\d+)\s*|(\d+)\s*[级級]\s*)/i);
    const name = clean.slice(match?.[0].length ?? 0).replace(/\s*(?:技能|Skill)$/i, '').trim();
    if (!name) return undefined;
    return {
      name: matchGem(name, 'active')?.name.en ?? name,
      level: Math.max(1, Math.min(40, Number(match?.[1] ?? match?.[2] ?? 20))),
    };
  };

  const role = bundle.roleInfo?.role;
  const rawClassName = cleanWeGameMarkup(role?.class_name);
  const normClass = (POE2_CLASS_ZH_ALIASES[toSimplifiedZh(rawClassName)] ?? rawClassName).toLowerCase().replace(/[\s_-]+/g, '');

  let classId = classes[0]!.id;
  let ascendancyId = '';
  if (normClass) {
    const directClass = classes.find(
      (c) =>
        c.id.toLowerCase().replace(/[\s_-]+/g, '') === normClass ||
        c.name.en.toLowerCase().replace(/[\s_-]+/g, '') === normClass ||
        c.name.zh.toLowerCase().replace(/[\s_-]+/g, '') === normClass,
    );
    if (directClass) {
      classId = directClass.id;
    } else {
      for (const c of classes) {
        const asc = c.ascendancies.find(
          (a) =>
            a.id.toLowerCase().replace(/[\s_-]+/g, '') === normClass ||
            a.name.en.toLowerCase().replace(/[\s_-]+/g, '') === normClass ||
            a.name.zh.toLowerCase().replace(/[\s_-]+/g, '') === normClass,
        );
        if (asc) {
          classId = c.id;
          ascendancyId = asc.id;
          break;
        }
      }
    }
  }

  // Passive tree + Weapon Set I / II / III trees + Ascendancy inference & Start Hub
  const initialStartNodeId = tree.classStartNodeIds[classId] ?? Object.values(tree.classStartNodeIds)[0]!;
  const rawTree = bundle.talentTree?.talent_tree;
  const rawHashes = (rawTree?.hashes ?? []).filter(
    (h): h is number => typeof h === 'number' && Number.isFinite(h),
  );
  const weaponSet1NodeIds = (rawTree?.specialisations?.set1 ?? []).filter(
    (h): h is number => typeof h === 'number' && Number.isFinite(h),
  );
  const weaponSet2NodeIds = (rawTree?.specialisations?.set2 ?? []).filter(
    (h): h is number => typeof h === 'number' && Number.isFinite(h),
  );
  const weaponSet3NodeIds = (rawTree?.specialisations?.set3 ?? []).filter(
    (h): h is number => typeof h === 'number' && Number.isFinite(h),
  );
  const allAllocatedInputNodes = [
    ...rawHashes,
    ...weaponSet1NodeIds,
    ...weaponSet2NodeIds,
    ...weaponSet3NodeIds,
  ];
  if (!ascendancyId && allAllocatedInputNodes.length > 0) {
    const inferred = inferClassAndAscendancyFromNodes(tree, classes, allAllocatedInputNodes);
    if (inferred) {
      classId = inferred.classId;
      ascendancyId = inferred.ascendancyId;
    }
  }

  const startNodeId = tree.classStartNodeIds[classId] ?? Object.values(tree.classStartNodeIds)[0]!;
  const hashSet = new Set<number>([startNodeId]);
  const ascStartNodeId = getAscendancyStartNodeId(tree, ascendancyId);
  if (ascStartNodeId) {
    hashSet.add(ascStartNodeId);
  }
  for (const h of rawHashes) {
    hashSet.add(h);
  }
  if (initialStartNodeId !== startNodeId && hashSet.has(initialStartNodeId)) {
    const allAllocatedSet = new Set([
      ...hashSet,
      ...weaponSet1NodeIds,
      ...weaponSet2NodeIds,
      ...weaponSet3NodeIds,
    ]);
    if (isDisconnectedWrongStartNode(tree, initialStartNodeId, startNodeId, allAllocatedSet)) {
      hashSet.delete(initialStartNodeId);
    }
  }

  // Parse PoE 2 self-selected attribute travel nodes & custom overrides from `talent_tree.skill_overrides`
  const masteryEffects: Record<number, string> = {};
  const attributeOverrides: Record<number, 'str' | 'dex' | 'int'> = {};
  const nodeOverrides: NonNullable<Build['tree']['nodeOverrides']> = {};
  const notableCandidates: typeof nodeOverrides = {};

  for (const [rawNodeId, ov] of Object.entries(rawTree?.skill_overrides ?? {})) {
    if (!/^\d+$/.test(rawNodeId) || !ov) continue;
    const nodeId = resolveCanonicalPassiveNodeId(tree, Number(rawNodeId));
    const node = tree.nodes[nodeId];
    const ovId = String(ov.id ?? '').toLowerCase();
    const rawOvStats = (ov.stats ?? []).filter((line): line is string => typeof line === 'string');
    const name = cleanWeGameMarkup(ov.name);
    const mainTree = !!node && !node.ascendancyId;
    const ovStats = node?.isQuestReward
      ? questOverrideExplicitStats(ov)
      : rawOvStats.map(line => mainTree
        ? normalizeStatLineToPoe2En(line, { target: 'import' })
        : normalizeStatLineToEn(line)).filter(Boolean);
    const matched = matchPassiveVariantEffect(node?.variantEffects, {
      id: ov.id,
      name,
      grantedSkill: ov.grantedSkill,
      statLists: [rawOvStats, ovStats],
      ...(node?.isQuestReward && ovStats.length === 0 ? { fallbackStatLists: [questOverrideFallbackStats(ov)] } : {}),
    });
    if (matched) {
      masteryEffects[nodeId] = String(matched.id);
      continue;
    }
    if (node?.isQuestReward) continue;
    // Preserve custom override text on cold trees and unresolved ascendancy nodes.
    const lines = mainTree
      ? ovStats.flatMap(line => line.split(/\r?\n/)).map(cleanWeGameMarkup).filter(Boolean)
      : ovStats;
    if (mainTree && node.kind === 'notable') {
      // A conquered notable can grant an attribute as part of its replacement stats.
      if (lines.length) notableCandidates[nodeId] = { name, stats: lines };
      continue;
    }
    // The jewel supplies its own keystone even before optional Timeless metadata loads.
    if (mainTree && node.kind === 'keystone') {
      if (isPoe2ConquerorKeystoneEcho(name, lines)) continue;
    }
    // Tribute is deterministic even when the client sends it alongside a travel choice.
    const stats = mainTree && node.kind === 'small'
      ? lines.filter(line => !/^\+[35] to Tribute$/i.test(line))
      : lines;
    const isTravelAttrNode = !mainTree
      ? node?.kind !== 'notable' && node?.kind !== 'keystone'
      : node.kind === 'small' && (
          /^(?:attribute|all attributes)$/i.test(node.name.en.trim()) ||
          node.stats.some(s => /^\+\d+\s+to\s+any\s+Attribute$/i.test(s.replace(/\{[^}]*\}/g, '').trim()))
        );
    if (isTravelAttrNode) {
      const nativeTravelSigs = mainTree
        ? new Set(
            [...node.stats, ...(node.statsZh ?? []), ...(node.statsZhTw ?? [])]
              .flatMap(s => s.split(/\r?\n/))
              .map(s => poe2PassiveStatSignature([s]))
              .filter(Boolean),
          )
        : undefined;
      const isTravelEchoOrAttrLine = (line: string) =>
        /^\+\d+\s+to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(line) ||
        /^\+\d+\s*(?:任意属性|任意能力值|任意屬性)$/i.test(line) ||
        Boolean(nativeTravelSigs?.has(poe2PassiveStatSignature([line])));
      const choices = [
        ['str', 'grantedStrength', 'Strength'], ['dex', 'grantedDexterity', 'Dexterity'],
        ['int', 'grantedIntelligence', 'Intelligence'],
      ] as const;
      const explicitChoice = choices.find(([, field, stat]) => (ov[field] ?? 0) > 0 ||
        ovId.includes('generic_attribute_' + stat.toLowerCase()));
      const soleAttr = stats.length === 1
        ? /^\+\d+\s+to (Strength|Dexterity|Intelligence)$/i.exec(stats[0]!)?.[1]?.toLowerCase()
        : undefined;
      const inferredChoice = soleAttr
        ? choices.find(([, , stat]) => stat.toLowerCase() === soleAttr)
        : undefined;
      const hasNonTravelCustomLine = stats.some(line => !isTravelEchoOrAttrLine(line));
      const choice = (!hasNonTravelCustomLine && stats.length <= 1 ? explicitChoice : undefined) ?? inferredChoice;
      if (choice) {
        attributeOverrides[nodeId] = choice[0];
        continue;
      }
    }
    if (stats.length) nodeOverrides[nodeId] = { ...(name ? { name } : {}), stats };
  }

  // Build lookup tables for Delirium Anoints & Chinese Unique/Base -> Canonical English names
  const notableEnByNorm = new Map<string, string>();
  const notableEnByZh = new Map<string, string>();
  for (const node of Object.values(tree.nodes)) {
    if (node.kind === 'notable' || node.kind === 'keystone') {
      const enName = node.name.en.trim();
      const zhName = node.name.zh?.trim();
      if (enName) {
        notableEnByNorm.set(enName.toLowerCase().replace(/[^a-z0-9]/g, ''), enName);
        if (zhName) {
          notableEnByZh.set(zhName, enName);
        }
      }
    }
  }
  const slotToUniqueBucket = (s: string): string => {
    if (/^Weapon|^Offhand|Shield|Quiver|Focus/i.test(s)) return 'Weapon';
    if (/^Ring/i.test(s)) return 'Ring';
    if (/^Flask/i.test(s)) return 'Flask';
    if (/^Charm/i.test(s)) return 'Charm';
    if (/^Helm/i.test(s)) return 'Helmet';
    return s;
  };
  const uniqueZhBySlot = new Map<string, { nameEn: string; baseEn: string }>();
  const baseZhLookup = new Map<string, string>();
  const twOverlay = getLocaleOverlay(game, 'zh-TW');
  if (twOverlay?.bases) {
    const twCounts = new Map<string, number>();
    const simCounts = new Map<string, number>();
    for (const twBase of Object.values(twOverlay.bases)) {
      const twTrim = twBase.trim();
      const simTrim = toSimplifiedZh(twTrim).trim();
      if (twTrim) twCounts.set(twTrim, (twCounts.get(twTrim) ?? 0) + 1);
      if (simTrim) simCounts.set(simTrim, (simCounts.get(simTrim) ?? 0) + 1);
    }
    for (const [enBase, twBase] of Object.entries(twOverlay.bases)) {
      const twTrim = twBase.trim();
      const simTrim = toSimplifiedZh(twTrim).trim();
      if (twTrim && twCounts.get(twTrim) === 1 && !baseZhLookup.has(twTrim)) baseZhLookup.set(twTrim, enBase);
      if (simTrim && simCounts.get(simTrim) === 1 && !baseZhLookup.has(simTrim)) baseZhLookup.set(simTrim, enBase);
    }
  }
  const uniques = getUniquesForGame(game);
  const addUniqueName = (u: typeof uniques[number], name?: string) => {
    if (!name || !u.s) return;
    const key = `${name.trim()}::${slotToUniqueBucket(u.s)}`;
    if (!uniqueZhBySlot.has(key)) uniqueZhBySlot.set(key, { nameEn: u.en, baseEn: u.b });
  };
  // Give native CN names priority even when a TW alias occurs earlier in the catalog.
  for (const u of uniques) {
    addUniqueName(u, u.zh);
    if (u.bz && u.b) {
      baseZhLookup.set(u.bz.trim(), u.b);
      baseZhLookup.set(toSimplifiedZh(u.bz).trim(), u.b);
    }
  }
  for (const u of uniques) {
    if (u.zhTw) {
      addUniqueName(u, u.zhTw);
      addUniqueName(u, toSimplifiedZh(u.zhTw));
    }
  }
  for (const [zh, en] of Object.entries(POE2_CN_BASE_ALIASES)) {
    baseZhLookup.set(zh, en);
  }
  const resolveCanonicalBaseZh = (rawBaseZh: string): string | undefined => {
    const direct = baseZhLookup.get(rawBaseZh) ?? baseZhLookup.get(toSimplifiedZh(rawBaseZh));
    if (direct) return direct;
    // PoE 2 0.5 Runemastered ("符文师匠...") & Runeforged ("符文...") Ward base prefixes
    const mRunemaster = rawBaseZh.match(/^符文师匠(.+)$/);
    if (mRunemaster) {
      const innerEn = baseZhLookup.get(mRunemaster[1]!) ?? baseZhLookup.get(toSimplifiedZh(mRunemaster[1]!));
      if (innerEn) {
        const candidate = `Runemastered ${innerEn}`;
        return getBaseItemStats(candidate, 0, game) ? candidate : innerEn;
      }
    }
    const mRunic = rawBaseZh.match(/^符文(.+)$/);
    if (mRunic) {
      const innerEn = baseZhLookup.get(mRunic[1]!) ?? baseZhLookup.get(toSimplifiedZh(mRunic[1]!));
      if (innerEn) {
        const candidate = `Runeforged ${innerEn}`;
        return getBaseItemStats(candidate, 0, game) ? candidate : innerEn;
      }
    }
    return undefined;
  };
  // Common CN PoE 2 unique aliases (slot-scoped to prevent cross-slot collisions like Belt "夜临" vs Shield "Nightfall")
  const extraUniqueAliases: Array<{ zh: string; bucket: string; nameEn: string; baseEn: string }> = [
    { zh: '禁域面容', bucket: 'Helmet', nameEn: 'Sandstorm Visage', baseEn: 'Chain Tiara' },
    { zh: '沙瀑面纱', bucket: 'Helmet', nameEn: 'Sandstorm Visage', baseEn: 'Chain Tiara' },
    { zh: '荆棘凝视', bucket: 'Helmet', nameEn: 'Forbidden Gaze', baseEn: 'Chain Tiara' },
    { zh: '禁忌凝视', bucket: 'Helmet', nameEn: 'Forbidden Gaze', baseEn: 'Chain Tiara' },
    { zh: '指引之掌', bucket: 'Weapon', nameEn: 'Guiding Palm', baseEn: 'Shrine Sceptre' },
    { zh: '引导之掌', bucket: 'Weapon', nameEn: 'Guiding Palm', baseEn: 'Shrine Sceptre' },
    { zh: '无生之辱', bucket: 'Body Armour', nameEn: 'Morior Invictus', baseEn: 'Grand Regalia' },
    { zh: '不落阵型', bucket: 'Body Armour', nameEn: 'The Fallen Formation', baseEn: 'Lamellar Mail' },
    { zh: '卡兰德之触', bucket: 'Ring', nameEn: "Kalandra's Touch", baseEn: 'Ring' },
    { zh: '埃斯特拉的道路', bucket: 'Ring', nameEn: "Eshtera's Path", baseEn: 'Ring' },
    { zh: '元素之章', bucket: 'Ring', nameEn: 'The Taming', baseEn: 'Prismatic Ring' },
    { zh: '库勒马克之握', bucket: 'Ring', nameEn: 'Grip of Kulemak', baseEn: 'Abyssal Signet' },
    { zh: '法师之血', bucket: 'Belt', nameEn: 'Mageblood', baseEn: 'Utility Belt' },
    { zh: '夜临', bucket: 'Belt', nameEn: 'Darkness Enthroned', baseEn: 'Fine Belt' },
    { zh: '黑暗统御', bucket: 'Belt', nameEn: 'Darkness Enthroned', baseEn: 'Fine Belt' },
    { zh: '薛朗的背包', bucket: 'Belt', nameEn: "Shavronne's Satchel", baseEn: 'Fine Belt' },
    { zh: '猎首', bucket: 'Belt', nameEn: 'Headhunter', baseEn: 'Heavy Belt' },
    { zh: '阿兹里的蔑视', bucket: 'Helmet', nameEn: "Atziri's Disdain", baseEn: 'Gold Circlet' },
    { zh: '收缩指令', bucket: 'Helmet', nameEn: 'Constricting Command', baseEn: 'Viper Cap' },
    { zh: '祭礼之雨', bucket: 'Helmet', nameEn: 'The Bringer of Rain', baseEn: 'Decorated Helm' },
    { zh: '谜容', bucket: 'Helmet', nameEn: 'Mask of the Sanguimancer', baseEn: 'Face Mask' },
    { zh: '血咒师面罩', bucket: 'Helmet', nameEn: 'Mask of the Sanguimancer', baseEn: 'Face Mask' },
    { zh: '均衡之符', bucket: 'Amulet', nameEn: 'Astramentis', baseEn: 'Stellar Amulet' },
    { zh: '烈火繁花', bucket: 'Amulet', nameEn: 'Fireflower', baseEn: 'Solar Amulet' },
    { zh: '马雷格罗的玫红手套', bucket: 'Gloves', nameEn: "Maligaro's Virtuosity", baseEn: 'Fine Bracers' },
    { zh: '巨铜之顶', bucket: 'Body Armour', nameEn: 'The Brass Dome', baseEn: 'Champion Cuirass' },
    { zh: '奉圣庇护所', bucket: 'Body Armour', nameEn: 'Sacred Sanctuary', baseEn: 'Corvus Mantle' },
    { zh: '敬奉之绸', bucket: 'Body Armour', nameEn: 'Silks of Veneration', baseEn: 'Enlightened Robe' },
    { zh: '血誓', bucket: 'Body Armour', nameEn: 'The Covenant', baseEn: 'Altar Robe' },
    { zh: '忠诚法令', bucket: 'Body Armour', nameEn: 'Decree of Loyalty', baseEn: 'Ancient Mail' },
    { zh: '忠誠法令', bucket: 'Body Armour', nameEn: 'Decree of Loyalty', baseEn: 'Ancient Mail' },
    { zh: '神圣之火', bucket: 'Weapon', nameEn: 'Sacred Flame', baseEn: 'Shrine Sceptre' },
    { zh: '森林灵像', bucket: 'Weapon', nameEn: "Sylvan's Effigy", baseEn: 'Stoic Sceptre' },
    { zh: '遗孀之雹', bucket: 'Weapon', nameEn: 'Widowhail', baseEn: 'Crude Bow' },
    { zh: '阿兹里的统治', bucket: 'Weapon', nameEn: "Atziri's Rule", baseEn: 'Reflecting Staff' },
    { zh: '符文猎手的呼唤', bucket: 'Weapon', nameEn: "Runeseeker's Call", baseEn: 'Runic Fork' },
    { zh: '斯瓦林', bucket: 'Weapon', nameEn: 'Svalinn', baseEn: 'Crucible Tower Shield' },
    { zh: '尼布洛克', bucket: 'Weapon', nameEn: 'Nebuloch', baseEn: 'Brigand Mace' },
    { zh: '穿心', bucket: 'Weapon', nameEn: 'Pierce', baseEn: 'Penetrating Quiver' },
  ];
  for (const entry of extraUniqueAliases) {
    uniqueZhBySlot.set(`${entry.zh}::${entry.bucket}`, { nameEn: entry.nameEn, baseEn: entry.baseEn });
  }

  // Equipped items (armour, weapons, jewellery, flasks, charms)
  const items: Record<string, Item> = {};
  const equipped: Partial<Record<EquipmentSlotId, string>> = {};
  const activeFlaskSlots: Partial<Record<EquipmentSlotId, boolean>> = {};
  const usedFlaskSlots = new Set<EquipmentSlotId>();
  const usedCharmSlots = new Set<EquipmentSlotId>();

  const nextFreeSlot = (candidates: EquipmentSlotId[], used: Set<EquipmentSlotId>): EquipmentSlotId | undefined => {
    for (const s of candidates) {
      if (!used.has(s)) {
        used.add(s);
        return s;
      }
    }
    return undefined;
  };

  let ws1SpiritBonus = 0;
  let ws2SpiritBonus = 0;
  let ws3SpiritBonus = 0;
  let sharedSpiritBonus = 0;

  let itemIdx = 0;
  for (const rawEq of bundle.equipments?.equipments ?? []) {
    itemIdx++;
    const rawBaseZh = cleanWeGameMarkup(rawEq.baseType || rawEq.typeLine) || 'Unknown Base';
    const rawNameZh = cleanWeGameMarkup(rawEq.name) || rawBaseZh;
    const rarity = mapRarity(rawEq.frameType, rawEq.rarity);
    const parsedProps = parseWeGameItemProperties(rawEq.properties, rawBaseZh);
    const isCharm = parsedProps.isCharm || rawBaseZh.includes('咒符') || /Charm$/i.test(rawBaseZh);

    let slot: EquipmentSlotId | undefined;
    if (rawEq.inventoryId === 'Flask') {
      if (isCharm) {
        slot = nextFreeSlot(['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'], usedCharmSlots);
      } else if (rawBaseZh.includes('生命') || /Life/i.test(rawBaseZh)) {
        slot = nextFreeSlot(['Flask 1', 'Flask 2'], usedFlaskSlots);
      } else if (rawBaseZh.includes('魔力') || rawBaseZh.includes('贫血') || rawBaseZh.includes('貧血') || /(?:Mana|Anemic)/i.test(rawBaseZh)) {
        slot = nextFreeSlot(['Flask 2', 'Flask 1'], usedFlaskSlots);
      } else {
        slot = nextFreeSlot(['Flask 1', 'Flask 2'], usedFlaskSlots);
      }
    } else if (rawEq.inventoryId) {
      slot = resolveSquireInventorySlot(rawEq.inventoryId) ?? WEGAME_INVENTORY_TO_SLOT[rawEq.inventoryId];
    }

    const bucket = slotToUniqueBucket(getPoe2SquireBaseSlot(slot) ?? slot ?? '');
    const matchedUnique =
      rarity === 'UNIQUE' ? uniqueZhBySlot.get(`${rawNameZh}::${bucket}`)
        ?? uniqueZhBySlot.get(`${toSimplifiedZh(rawNameZh)}::${bucket}`) : undefined;
    const baseTypeId = cleanWeGameMarkup(rawEq.baseTypeId) || undefined;
    const baseName =
      getBaseNameByTypeId(game, baseTypeId) ??
      matchedUnique?.baseEn ??
      resolveCanonicalBaseZh(rawBaseZh) ??
      resolveBaseItemName(rawBaseZh, game) ??
      resolveBaseItemName(toSimplifiedZh(rawBaseZh), game) ??
      (/^[\x00-\x7F]+$/.test(rawBaseZh) ? rawBaseZh : resolveCanonicalBaseFallback(rawBaseZh, rawEq.properties));
    const name = matchedUnique?.nameEn ?? (rarity === 'UNIQUE'
      ? lookupUniqueNameEnFromZh(rawNameZh, game, baseName) ?? rawNameZh
      : rawNameZh);
    const catalogModTags = rarity === 'UNIQUE' ? findUniqueTemplate(game, name, baseName)?.modTags : undefined;

    const mods = createEmptyWeGameBuckets();
    collectBucketedWeGameMods(rawEq.enchantMods, 'enchantMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.corruptedMods, 'implicitMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.implicitMods, 'implicitMods', mods, notableEnByNorm, notableEnByZh, catalogModTags);
    const baseOptions = { baseTypeId, implicits: mods.implicitMods };
    const fallbackStats = getBaseItemStats(baseName, 0, game, baseOptions) ?? getBaseItemStats(rawBaseZh, 0, game, baseOptions);
    const weaponStats = parsedProps.weapon
      ? { ...parsedProps.weapon, ...(fallbackStats?.weapon ? {
        weaponType: fallbackStats.weapon.weaponType,
        twoHanded: fallbackStats.weapon.twoHanded,
      } : {}) }
      : fallbackStats?.weapon;
    const armourStats = parsedProps.armour
      ? {
          ...parsedProps.armour,
          ...(parsedProps.armour.blockChance === undefined && fallbackStats?.armour?.blockChance !== undefined
            ? { blockChance: fallbackStats.armour.blockChance }
            : {}),
        }
      : fallbackStats?.armour;
    const localStatsPrecomputed = Boolean(parsedProps.weapon || parsedProps.armour);
    if (!slot && !isUnmappedPoe2Equipment(rawEq.inventoryId, { baseName, weaponStats, armourStats })) continue;

    const hasPrecomputedSpiritProp = Boolean(parsedProps.spirit && parsedProps.spirit > 0);
    const isSceptreBase = /\bSceptre\b/i.test(baseName) || /权杖|權杖/.test(rawBaseZh);
    const filterLocalSpiritLine = (line: string): boolean => {
      if (!hasPrecomputedSpiritProp) return true;
      const clean = line.replace(/\{[^}]*\}/g, '').trim();
      if (/(?:该装备|此装备|此物品)?(?:精魂|Spirit)(?:提高|增加|降低|减少|減少)\s*\d+(?:\.\d+)?%/i.test(clean)) return false;
      if (/^\d+(?:\.\d+)?%\s*(?:increased|reduced|less)\s+Spirit$/i.test(clean)) return false;
      if (isSceptreBase && /^(?:\+\d+\s*(?:点|點)?(?:最大)?(?:精魂|to\s+Spirit)|(?:最大)?精魂\s*\+?\d+)$/i.test(clean)) return false;
      return true;
    };

    collectBucketedWeGameMods(rawEq.runeMods, 'runeMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.fracturedMods, 'fracturedMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.desecratedMods, 'desecratedMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.mutatedMods, 'mutatedMods', mods, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(rawEq.explicitMods, 'explicitMods', mods, notableEnByNorm, notableEnByZh, catalogModTags);
    collectBucketedWeGameMods(rawEq.craftedMods, 'craftedMods', mods, notableEnByNorm, notableEnByZh);

    // Extract any equipment-socketed Jewels (e.g. PoE 2 0.5/1.0 Grafted / Cardigan's Jewel sockets)
    const runes: string[] = [];
    let nonSkillSocketedCount = 0;
    for (const si of rawEq.socketedItems ?? []) {
      if (isWeGameGrantedSkillSocket(si)) continue;
      nonSkillSocketedCount++;
      if (isWeGameSocketedJewel(si)) {
        collectBucketedWeGameMods(si.enchantMods, 'enchantMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.corruptedMods, 'implicitMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.implicitMods, 'implicitMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.fracturedMods, 'fracturedMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.desecratedMods, 'desecratedMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.mutatedMods, 'mutatedMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.explicitMods, 'explicitMods', mods, notableEnByNorm, notableEnByZh);
        collectBucketedWeGameMods(si.craftedMods, 'craftedMods', mods, notableEnByNorm, notableEnByZh);
      } else {
        const rawAugment = cleanWeGameMarkup(si.baseType || si.typeLine || si.name);
        if (rawAugment) {
          const canonicalRune = resolvePoe2RuneNameToEn(rawAugment);
          runes.push(canonicalRune !== rawAugment ? canonicalRune : (resolveCanonicalBaseZh(rawAugment) ?? rawAugment));
        }
      }
    }

    let sockets: string | undefined;
    let socketCount: number | undefined;
    let jewelSocketCount: number | undefined;
    if (Array.isArray(rawEq.sockets) && rawEq.sockets.length > 0) {
      const tokens: string[] = [];
      let sCount = 0;
      let jCount = 0;
      for (const s of rawEq.sockets) {
        const kind = `${s?.type ?? ''} ${s?.sColour ?? ''}`.trim();
        if (/^(?:j|jewel|abyss|a)$/i.test(kind) || /\bjewel\b/i.test(kind)) {
          tokens.push('J');
          jCount++;
        } else {
          tokens.push('S');
          sCount++;
        }
      }
      sockets = tokens.join(' ');
      if (sCount > 0) socketCount = sCount;
      if (jCount > 0) jewelSocketCount = jCount;
    }
    const filledSocketCount =
      nonSkillSocketedCount > 0
        ? socketCount !== undefined
          ? Math.min(socketCount, nonSkillSocketedCount)
          : nonSkillSocketedCount
        : undefined;

    const prepareEquipmentMods = (lines: string[]) => lines.filter(filterLocalSpiritLine).map(line => {
      const match = line.match(/^((?:\{[^}]*\})*)(?:Grants\s+Skill|授予技能|获得技能|獲得技能|赋予技能|賦予技能)\s*[:：]\s*(.+)$/i);
      const grant = match && resolveEquipmentGrant(match[2]!);
      return grant ? `${match[1]}Grants Skill: Level ${grant.level} ${grant.name}` : line;
    });
    const enchantMods = prepareEquipmentMods(mods.enchantMods);
    const runeMods = prepareEquipmentMods(mods.runeMods);
    const implicitMods = prepareEquipmentMods(mods.implicitMods);
    const fracturedMods = prepareEquipmentMods(mods.fracturedMods);
    const desecratedMods = prepareEquipmentMods(mods.desecratedMods);
    const mutatedMods = prepareEquipmentMods(mods.mutatedMods);
    const explicitMods = prepareEquipmentMods(mods.explicitMods);
    const craftedMods = prepareEquipmentMods(mods.craftedMods);

    // Estimate flat Spirit contribution per weapon set so activeWeaponSet picks the Sceptre set when needed
    let itemFlatSpirit = parsedProps.spirit ?? 0;
    for (const line of [...enchantMods, ...runeMods, ...implicitMods, ...fracturedMods, ...desecratedMods, ...mutatedMods, ...explicitMods, ...craftedMods]) {
      if (line === `+${parsedProps.spirit} to Spirit`) continue;
      const m = line.match(/^(?:\+(\d+)\s*点?(?:最大)?(?:精魂|to Spirit)|(?:最大)?精魂\s*\+?(\d+))$/i);
      if (m) itemFlatSpirit += Number(m[1] || m[2] || 0);
    }
    const weaponSet = getWeaponSetForSlot(slot);
    if (weaponSet === 1) ws1SpiritBonus += itemFlatSpirit;
    else if (weaponSet === 2) ws2SpiritBonus += itemFlatSpirit;
    else if (weaponSet === 3) ws3SpiritBonus += itemFlatSpirit;
    else if (slot && !isPoe2SquireSlot(slot)) sharedSpiritBonus += itemFlatSpirit;

    // The item builder combines structured grants with grants from all modifier buckets.
    const itemGrantedSkills: ItemGrantedSkillRef[] = [];
    const seenGrantKeys = new Set<string>();
    for (const gs of Array.isArray(rawEq.grantedSkills) ? rawEq.grantedSkills : []) {
      for (const [rawVal] of gs.values ?? []) {
        const grant = resolveEquipmentGrant(rawVal);
        if (!grant) continue;
        const key = grant.name.toLowerCase();
        if (!seenGrantKeys.has(key)) {
          seenGrantKeys.add(key);
          itemGrantedSkills.push(grant);
        }
      }
    }

    if (!itemGrantedSkills.some(grant => grant.name === 'Elemental Discharge') &&
        [...fracturedMods, ...explicitMods].some(line => /Trigger Elemental Discharge when you Consume Ignite/i.test(line)) &&
        ![...implicitMods, ...explicitMods].some(line => /Grants Skill: .*Elemental Discharge/i.test(line))) {
      itemGrantedSkills.push({ name: 'Elemental Discharge', level: 20 });
    }

    const doubleCorrupted =
      isWeGameTruthyFlag(rawEq.doubleCorrupted) ||
      isWeGameTruthyFlag(rawEq.twiceCorrupted) ||
      (typeof rawEq.corrupted === 'number' && rawEq.corrupted >= 2);
    const corrupted =
      doubleCorrupted ||
      mods.corrupted ||
      isWeGameTruthyFlag(rawEq.corrupted) ||
      isWeGameTruthyFlag(rawEq.is_corrupted) ||
      isWeGameTruthyFlag(rawEq.isCorrupted) ||
      (rawEq.corruptedMods?.length ?? 0) > 0;
    const sanctified =
      isWeGameTruthyFlag(rawEq.sanctified) ||
      isWeGameTruthyFlag(rawEq.is_sanctified) ||
      isWeGameTruthyFlag(rawEq.isSanctified);
    const mirrored =
      isWeGameTruthyFlag(rawEq.mirrored) ||
      isWeGameTruthyFlag(rawEq.duplicated) ||
      isWeGameTruthyFlag(rawEq.is_mirrored);
    const itemLevel =
      typeof rawEq.ilvl === 'number' && Number.isFinite(rawEq.ilvl) && rawEq.ilvl > 0
        ? Math.trunc(rawEq.ilvl)
        : undefined;
    const levelReq = (() => {
      for (const req of rawEq.requirements ?? []) {
        const rName = toSimplifiedZh(cleanWeGameMarkup(req.name));
        if (/^(?:等级|Level)$/i.test(rName) && req.values?.[0]?.[0]) {
          const n = parseFirstNumber(req.values[0][0]);
          if (n !== null && n > 0) return Math.trunc(n);
        }
      }
      return undefined;
    })();

    const id = rawEq.id ? `wg_${rawEq.id.slice(0, 12)}` : `wg_item_${itemIdx}`;
    items[id] = buildItemViaCanonicalPipeline({
      game,
      id,
      rarity,
      name,
      ...(rawNameZh !== name ? { nameZh: rawNameZh } : {}),
      baseName,
      baseTypeId,
      ...(rawBaseZh !== baseName ? { baseNameZh: rawBaseZh } : {}),
      slotType: slot ?? 'Any',
      quality: parsedProps.quality,
      ...(parsedProps.catalyst ? { catalyst: parsedProps.catalyst } : {}),
      ...(parsedProps.catalystQuality ? { catalystQuality: parsedProps.catalystQuality } : {}),
      ...(itemLevel !== undefined ? { itemLevel } : {}),
      ...(levelReq !== undefined ? { levelReq } : {}),
      ...(sockets ? { sockets } : {}),
      ...(socketCount !== undefined ? { socketCount } : {}),
      ...(jewelSocketCount !== undefined ? { jewelSocketCount } : {}),
      ...(filledSocketCount !== undefined ? { filledSocketCount } : {}),
      ...(runes.length > 0 ? { runes } : {}),
      ...(corrupted ? { corrupted: true } : {}),
      ...(doubleCorrupted ? { doubleCorrupted: true } : {}),
      ...(sanctified ? { sanctified: true } : {}),
      ...(mirrored ? { mirrored: true } : {}),
      ...(hasPrecomputedSpiritProp ? { spiritBase: parsedProps.spirit } : {}),
      ...(parsedProps.charmSlots !== undefined ? { charmSlots: parsedProps.charmSlots } : {}),
      ...(itemGrantedSkills.length > 0 ? { grantedSkills: itemGrantedSkills } : {}),
      enchantMods,
      runeMods,
      implicitMods,
      fracturedMods,
      desecratedMods,
      mutatedMods,
      explicitMods,
      craftedMods,
      weaponStats,
      armourStats,
      localStatsPrecomputed,
    });
    if (!slot) continue;
    equipped[slot] = id;
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) {
      activeFlaskSlots[slot] = true;
    }
  }

  // Passive tree jewels (stored in items & summarized in notes)
  const rawJewelList: WeGameRawJewelSlot[] = (() => {
    const jd = bundle.jewels?.jewel_data;
    if (Array.isArray(jd)) return jd;
    if (typeof jd === 'string' && jd.trim()) {
      try {
        const parsed = JSON.parse(jd);
        return Array.isArray(parsed) ? (parsed as WeGameRawJewelSlot[]) : [];
      } catch {
        return [];
      }
    }
    return [];
  })();

  // Exact PoE 2 1.0 PassiveJewel_<0..67> -> passive tree jewel socket nodeId mapping
  // (critical for radius jewels like Against the Darkness, Time-Lost Jewels, and Controlled Metamorphosis)
  const POE2_PASSIVE_JEWEL_SOCKET_TO_NODE: Readonly<Record<number, number>> = Object.fromEntries(
    POE2_V1_JEWEL_SLOTS.map((nodeId, idx) => [idx, nodeId]),
  );
  const JEWEL_UNIQUE_ZH_TO_EN: Record<string, string> = {
    浮华: 'The Adorned',
    聚光之石: 'Grand Spectrum',
    不朽之恨: 'Undying Hate',
    不朽恨意: 'Undying Hate',
    抗击黑暗: 'Against the Darkness',
    血肉熔炉: 'Flesh Crucible',
    血肉玄炉: 'Flesh Crucible',
    深井之心: 'Heart of the Well',
    抗衡黑暗: 'Against the Darkness',
    妄想症: 'Megalomaniac',
    可控变形: 'Controlled Metamorphosis',
    无根之源: 'From Nothing',
    人格分裂: 'Split Personality',
    泉井之心: 'Heart of the Well',
    信念的棱镜: 'Prism of Belief',
    英雄的悲歌: 'Heroic Tragedy',
    天神之音: 'Voices',
  };
  const INHERENTLY_CORRUPTED_JEWELS = new Set([
    'Split Personality', 'Voices', 'From Nothing', 'Prism of Belief',
    'Megalomaniac', 'Flesh Crucible', 'Against the Darkness',
  ]);
  const isCorruptedFlag = (value: boolean | number | string | undefined) =>
    value === true || value === 1 || (typeof value === 'string' && /^(?:true|1|corrupted|已腐化)$/i.test(value.trim()));
  const JEWEL_BASE_ZH_TO_EN: Record<string, string> = {
    失落的宝钻: 'Time-Lost Diamond',
    失落的翡翠: 'Time-Lost Emerald',
    失落的蓝玉: 'Time-Lost Sapphire',
    失落的红玉: 'Time-Lost Ruby',
    永恒珠宝: 'Timeless Jewel',
    宝钻: 'Diamond',
    翡翠: 'Emerald',
    蓝玉: 'Sapphire',
    红玉: 'Ruby',
  };

  const jewelSummaries: string[] = [];
  const parsedJewels: Array<{ id: string; socketIdx?: number; mods: string[] }> = [];
  rawJewelList.forEach((slotEntry, idx) => {
    const j = slotEntry.jewel;
    if (!j) return;
    const rawJName = cleanWeGameMarkup(j.display_name || j.name) || `Jewel ${idx + 1}`;
    const rawJBase = cleanWeGameMarkup(j.name) || 'Jewel';
    const jRarity = mapRarity(j.rarity);
    const jBase = JEWEL_BASE_ZH_TO_EN[toSimplifiedZh(rawJBase)] ?? resolveBaseItemName(rawJBase, game) ?? rawJBase;
    const jName = jRarity === 'UNIQUE'
      ? JEWEL_UNIQUE_ZH_TO_EN[toSimplifiedZh(rawJName)] ?? lookupUniqueNameEnFromZh(rawJName, game, jBase) ?? rawJName
      : rawJName;
    const jBuckets = createEmptyWeGameBuckets();
    const mdImplicitMods: string[] = [];
    let mdCorrupted = false;
    for (const md of j.mod_descriptions ?? []) {
      const mdType = md.type;
      const mdTypeStr = typeof mdType === 'string' ? mdType.trim().toLowerCase() : '';
      if (mdType === 1 || mdTypeStr === 'implicit' || mdTypeStr === 'corrupted') {
        if (mdTypeStr === 'corrupted') mdCorrupted = true;
        mdImplicitMods.push(...extractModLines(md.values, notableEnByNorm, notableEnByZh));
      } else if (mdType === 2 || mdTypeStr === 'enchant') {
        collectBucketedWeGameMods(md.values, 'enchantMods', jBuckets, notableEnByNorm, notableEnByZh);
      } else if (mdType === 3 || mdTypeStr === 'crafted') {
        collectBucketedWeGameMods(md.values, 'craftedMods', jBuckets, notableEnByNorm, notableEnByZh);
      } else if (mdType === 4 || mdTypeStr === 'fractured') {
        collectBucketedWeGameMods(md.values, 'fracturedMods', jBuckets, notableEnByNorm, notableEnByZh);
      } else if (mdType === 5 || mdTypeStr === 'desecrated') {
        collectBucketedWeGameMods(md.values, 'desecratedMods', jBuckets, notableEnByNorm, notableEnByZh);
      } else if (mdType === 6 || mdTypeStr === 'mutated') {
        collectBucketedWeGameMods(md.values, 'mutatedMods', jBuckets, notableEnByNorm, notableEnByZh);
      } else {
        collectBucketedWeGameMods(md.values, 'explicitMods', jBuckets, notableEnByNorm, notableEnByZh);
      }
    }
    collectBucketedWeGameMods(j.enchantMods, 'enchantMods', jBuckets, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(j.fracturedMods, 'fracturedMods', jBuckets, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(j.desecratedMods, 'desecratedMods', jBuckets, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(j.mutatedMods, 'mutatedMods', jBuckets, notableEnByNorm, notableEnByZh);
    collectBucketedWeGameMods(j.craftedMods, 'craftedMods', jBuckets, notableEnByNorm, notableEnByZh);
    const rawCorruptedMods = extractModLines(j.corruptedMods, notableEnByNorm, notableEnByZh);
    const rawImplicitMods = [
      ...extractModLines(j.implicitMods, notableEnByNorm, notableEnByZh),
      ...mdImplicitMods,
    ];
    const jImplicits: string[] = [];
    const seenImp = new Set<string>();
    const isBareStatusMarker = (line: string) =>
      /^(?:已腐化|双重腐化|雙重腐化|已圣化|已聖化|已复制|已複製|corrupted|twice corrupted|sanctified|mirrored)$/i.test(
        line.trim(),
      );
    const pushJewelImplicit = (line: string) => {
      const trimmed = line.trim();
      const key = trimmed.toLowerCase();
      if (!key || seenImp.has(key) || isBareStatusMarker(trimmed)) return;
      seenImp.add(key);
      jImplicits.push(line);
    };
    for (const line of rawCorruptedMods) pushJewelImplicit(line);
    for (const line of rawImplicitMods) pushJewelImplicit(line);
    const dedupExplicit = (lines: string[]) =>
      lines.filter((line) => !seenImp.has(line.trim().toLowerCase()) && !isBareStatusMarker(line));
    const jExplicits = dedupExplicit(jBuckets.explicitMods);
    const jFractured = dedupExplicit(jBuckets.fracturedMods);
    const jDesecrated = dedupExplicit(jBuckets.desecratedMods);
    const jMutated = dedupExplicit(jBuckets.mutatedMods);
    const jCrafted = dedupExplicit(jBuckets.craftedMods);
    const jEnchants = jBuckets.enchantMods.filter((line) => !isBareStatusMarker(line));
    const allRawJewelLines = [
      rawJName,
      rawJBase,
      ...jBuckets.explicitMods,
      ...jBuckets.enchantMods,
      ...jBuckets.fracturedMods,
      ...jBuckets.desecratedMods,
      ...jBuckets.mutatedMods,
      ...jBuckets.craftedMods,
      ...rawImplicitMods,
      ...rawCorruptedMods,
    ];
    const doubleCorrupted =
      isWeGameTruthyFlag(j.doubleCorrupted) ||
      isWeGameTruthyFlag(j.twiceCorrupted) ||
      (typeof j.corrupted === 'number' && j.corrupted >= 2);
    const corrupted =
      doubleCorrupted ||
      mdCorrupted ||
      jBuckets.corrupted ||
      isCorruptedFlag(j.corrupted) ||
      isCorruptedFlag(j.is_corrupted) ||
      isCorruptedFlag(j.isCorrupted) ||
      (j.corruptedMods?.length ?? 0) > 0 ||
      j.implicitMods?.some(
        (mod) =>
          typeof mod !== 'string' &&
          ['corrupted', 'is_corrupted'].some((key) =>
            isCorruptedFlag(mod.flags?.[key] as boolean | number | string | undefined),
          ),
      ) ||
      (jRarity === 'UNIQUE' && INHERENTLY_CORRUPTED_JEWELS.has(jName)) ||
      allRawJewelLines.some((line) => /^(?:已腐化|corrupted)$|[（(](?:已腐化|corrupted)[）)]/i.test(line.trim()));
    const sanctified = isWeGameTruthyFlag(j.sanctified);
    const mirrored = isWeGameTruthyFlag(j.mirrored);
    const jewelItemLevel =
      typeof j.ilvl === 'number' && Number.isFinite(j.ilvl) && j.ilvl > 0
        ? Math.trunc(j.ilvl)
        : undefined;
    const id = j.id ? `wg_jewel_${j.id.slice(0, 12)}` : `wg_jewel_${idx + 1}`;
    const builtJewel = buildItemViaCanonicalPipeline({
      game,
      id,
      rarity: jRarity,
      name: jName,
      ...(rawJName !== jName ? { nameZh: rawJName } : {}),
      baseName: jBase,
      ...(rawJBase !== jBase ? { baseNameZh: rawJBase } : {}),
      slotType: 'Any',
      quality: 0,
      ...(jewelItemLevel !== undefined ? { itemLevel: jewelItemLevel } : {}),
      ...(corrupted ? { corrupted: true } : {}),
      ...(doubleCorrupted ? { doubleCorrupted: true } : {}),
      ...(sanctified ? { sanctified: true } : {}),
      ...(mirrored ? { mirrored: true } : {}),
      enchantMods: jEnchants,
      implicitMods: jImplicits,
      fracturedMods: jFractured,
      desecratedMods: jDesecrated,
      mutatedMods: jMutated,
      explicitMods: jExplicits,
      craftedMods: jCrafted,
      localStatsPrecomputed: false,
    });
    items[id] = builtJewel;
    const allJewelMods = [...builtJewel.implicits, ...builtJewel.explicits];
    const mSockIdx = slotEntry.socket_id?.match(/PassiveJewel_(\d+)/i);
    const socketIdx = mSockIdx ? Number(mSockIdx[1]) : undefined;
    parsedJewels.push({ id, socketIdx, mods: allJewelMods });
    const hasEmptyMegalomaniac = jName === 'Megalomaniac' && allJewelMods.length === 0;
    jewelSummaries.push(
      `- ${slotEntry.socket_name || slotEntry.socket_id || `Jewel ${idx + 1}`}: ${rawJName} (${rawJBase})${
        allJewelMods.length
          ? ` — ${allJewelMods.join(' / ')}`
          : hasEmptyMegalomaniac
            ? ' — (WeGame API omitted anointed notables; edit in Items tab to add)'
            : ''
      }`,
    );
  });

  // Socket parsed passive jewels into their exact allocated jewel socket nodes on the passive tree.
  // Any overflow jewels (e.g. Sinister/Ascendancy extra sockets PassiveJewel_24/25/26/30) preserve
  // their non-radius mods via customMods so equipped jewel stats are never dropped.
  const allocatedJewelNodes = [...new Set(allAllocatedInputNodes)]
    .filter((id) => tree.nodes[id]?.kind === 'jewel')
    .sort((a, b) => a - b);
  const allocatedJewelNodeSet = new Set(allocatedJewelNodes);
  const socketedJewels: Record<number, string> = {};
  const unmappedJewels: Array<{ id: string; mods: string[] }> = [];
  for (const pj of parsedJewels) {
    const exactNodeId =
      pj.socketIdx !== undefined ? POE2_PASSIVE_JEWEL_SOCKET_TO_NODE[pj.socketIdx] : undefined;
    if (exactNodeId !== undefined && allocatedJewelNodeSet.has(exactNodeId) && !socketedJewels[exactNodeId]) {
      socketedJewels[exactNodeId] = pj.id;
    } else {
      unmappedJewels.push({ id: pj.id, mods: pj.mods });
    }
  }
  const freeAllocatedJewelNodes = allocatedJewelNodes.filter((nid) => !socketedJewels[nid]);
  const extraJewelMods: string[] = [];
  for (const uj of unmappedJewels) {
    const freeNode = freeAllocatedJewelNodes.shift();
    if (freeNode !== undefined) {
      socketedJewels[freeNode] = uj.id;
    } else {
      for (const line of uj.mods) {
        if (!/in Radius|Ring|Upgrades radius/i.test(line)) {
          extraJewelMods.push(line);
        }
      }
    }
  }

  // Skills & Support Gems
  // Order equipment grants canonically (shared slots, then Weapon Sets I -> II -> III)
  // rather than raw WeGame JSON array order, which often lists Offhand2 before Offhand.
  const CANONICAL_GRANT_SLOT_ORDER: readonly EquipmentSlotId[] = [
    'Helmet',
    'Body Armour',
    'Gloves',
    'Boots',
    'Amulet',
    'Ring 1',
    'Ring 2',
    'Ring 3',
    "Prospero's Coin 1",
    "Prospero's Coin 2",
    'Belt',
    'Graft 1',
    'Graft 2',
    'Head',
    'Body',
    'Arm',
    'Leg',
    'Chakra' as EquipmentSlotId,
    'Flask 1',
    'Flask 2',
    'Flask 3',
    'Flask 4',
    'Flask 5',
    'Charm 1',
    'Charm 2',
    'Charm 3',
    'Charm 4',
    'Charm 5',
    'Charm 6',
    'Weapon 1',
    'Weapon 2',
    'Weapon 1 Swap',
    'Weapon 2 Swap',
    'Weapon 1 Set 3',
    'Weapon 2 Set 3',
    'Squire Helmet',
    'Squire Body Armour',
    'Squire Gloves',
    'Squire Boots',
    'Squire Weapon 1',
    'Squire Weapon 2',
  ];
  const grantSlotRank = new Map(CANONICAL_GRANT_SLOT_ORDER.map((s, idx) => [s, idx]));
  const orderedEquippedSlots = (Object.keys(equipped) as EquipmentSlotId[]).sort(
    (a, b) => (grantSlotRank.get(a) ?? CANONICAL_GRANT_SLOT_ORDER.length) - (grantSlotRank.get(b) ?? CANONICAL_GRANT_SLOT_ORDER.length),
  );
  type ItemGrantMatch = { slot: EquipmentSlotId; item: Item; weaponSet: WeaponSetId | null; level: number };
  const grantsByGemId = new Map<string, ItemGrantMatch[]>();
  for (const slot of orderedEquippedSlots) {
    const item = items[equipped[slot]!];
    if (!item) continue;
    for (const grant of item.grantedSkills ?? []) {
      const effect = poe2ItemEffect(grant.skillId ?? grant.name);
      const def = (effect && getGemById(game, effect.gemId)) ?? matchGem(grant.name, 'active');
      if (def?.category !== 'active') continue;
      const grants = grantsByGemId.get(def.id) ?? [];
      if (grants.some(grant => grant.slot === slot)) continue;
      grants.push({ slot, item, weaponSet: getWeaponSetForSlot(slot), level: grant.level });
      grantsByGemId.set(def.id, grants);
    }
  }
  const skills: SkillGroup[] = [];
  const skippedGems: SkippedGemDiagnostic[] = [];
  const seenBareActiveIds = new Set<string>();
  let groupIdx = 0;
  let ws1ReservedSpirit = 0;

  const WEGAME_SPECTRE_PREFIX_RE = /^(?:spectre|灵体|靈體|幽魂)\s*[：:]\s*(.+)$/i;
  const WEGAME_COMPANION_PREFIX_RE = /^(?:companion|伙伴|夥伴|伴侣|伴侶|盟友)\s*[：:]\s*(.+)$/i;
  const WEGAME_MINION_PROP_NAME_RE = /^(?:spectre|monster|beast|companion|灵体|靈體|幽魂|怪物|野兽|野獸|伙伴|夥伴|伴侣|伴侶|盟友)$/i;
  const lookupPoe2SpectreId = (rawName: string | undefined): string | undefined => {
    const clean = cleanWeGameMarkup(rawName);
    if (!clean) return undefined;
    const direct = findSpectreCompanionEntry('poe2', clean, clean);
    if (direct) return direct.id;
    const simplified = toSimplifiedZh(clean);
    if (simplified !== clean) {
      const bySimplified = findSpectreCompanionEntry('poe2', simplified, simplified);
      if (bySimplified) return bySimplified.id;
    }
    if (/^Metadata\/Monsters\//i.test(clean)) {
      return clean;
    }
    return undefined;
  };
  const resolveWeGameMinionGem = (
    rawSk: WeGameRawGem,
  ): { activeDef?: GemDefinition; skillMinion?: string; nameSpec?: string } => {
    const titleCandidates = [cleanWeGameMarkup(rawSk.baseType), cleanWeGameMarkup(rawSk.typeLine)].filter(Boolean);
    for (const title of titleCandidates) {
      const mSpec = title.match(WEGAME_SPECTRE_PREFIX_RE);
      if (mSpec?.[1]) {
        const activeDef =
          gemsCatalog.find((g) => g.id === 'poe2_summonspectre') ??
          matchGem('Summon Spectre', 'active');
        const skillMinion = lookupPoe2SpectreId(mSpec[1]);
        return { activeDef, ...(skillMinion ? { skillMinion } : {}), nameSpec: title };
      }
      const mComp = title.match(WEGAME_COMPANION_PREFIX_RE);
      if (mComp?.[1]) {
        const activeDef =
          gemsCatalog.find((g) => g.id === 'poe2_summonbeast') ??
          matchGem('Summon Beast', 'active');
        const skillMinion = lookupPoe2SpectreId(mComp[1]);
        return { activeDef, ...(skillMinion ? { skillMinion } : {}), nameSpec: title };
      }
    }
    // A bare row represents equipment when an equipped grant matches.
    // Socketed support rows continue through the normal gem lookup.
    if (!rawSk.inventoryId) {
      const effect = poe2ItemEffect(cleanWeGameMarkup(rawSk.baseType || rawSk.typeLine));
      if (effect && grantsByGemId.has(effect.gemId)) return { activeDef: getGemById(game, effect.gemId) };
    }
    const matched = matchGem(rawSk.baseType || rawSk.typeLine, rawSk.support === true ? 'support' : 'active');
    if (
      matched &&
      ['poe2_summonspectre', 'poe2_bindspectre', 'poe2_summonbeast', 'poe2_tamebeast'].includes(matched.id)
    ) {
      const isCompanion = matched.id === 'poe2_summonbeast' || matched.id === 'poe2_tamebeast';
      const propAndDescrCandidates: Array<{ text: string; explicit: boolean }> = [];
      for (const prop of rawSk.properties ?? []) {
        const pName = cleanWeGameMarkup(prop.name);
        const val0 = cleanWeGameMarkup(prop.values?.[0]?.[0]);
        if (WEGAME_SPECTRE_PREFIX_RE.test(pName) || WEGAME_COMPANION_PREFIX_RE.test(pName)) {
          propAndDescrCandidates.push({ text: pName, explicit: true });
        }
        if (val0 && (WEGAME_MINION_PROP_NAME_RE.test(pName) || WEGAME_SPECTRE_PREFIX_RE.test(val0) || WEGAME_COMPANION_PREFIX_RE.test(val0))) {
          propAndDescrCandidates.push({ text: val0, explicit: true });
        }
      }
      for (const text of [rawSk.descrText, rawSk.secDescrText]) {
        if (!text) continue;
        for (const line of text.split(/\r?\n/)) {
          const cleaned = cleanWeGameMarkup(line);
          if (cleaned) {
            const explicit =
              WEGAME_SPECTRE_PREFIX_RE.test(cleaned) ||
              WEGAME_COMPANION_PREFIX_RE.test(cleaned) ||
              /^Metadata\/Monsters\//i.test(cleaned);
            propAndDescrCandidates.push({ text: cleaned, explicit });
          }
        }
      }
      let fallbackNameSpec: string | undefined;
      for (const { text: candidate, explicit } of propAndDescrCandidates) {
        const prefixMatch = candidate.match(WEGAME_SPECTRE_PREFIX_RE) ?? candidate.match(WEGAME_COMPANION_PREFIX_RE);
        const rawMonster = prefixMatch?.[1]?.trim() ?? candidate;
        const candidateNameSpec = prefixMatch
          ? candidate
          : `${isCompanion ? 'Companion' : 'Spectre'}: ${rawMonster}`;
        if (explicit && !fallbackNameSpec && rawMonster) {
          fallbackNameSpec = candidateNameSpec;
        }
        const skillMinion = lookupPoe2SpectreId(rawMonster);
        if (skillMinion) {
          return { activeDef: matched, skillMinion, nameSpec: candidateNameSpec };
        }
      }
      if (fallbackNameSpec) {
        return { activeDef: matched, nameSpec: fallbackNameSpec };
      }
    }
    return { activeDef: matched };
  };

  const bareBucketCounts = new Map<string, number>();
  const keptSkills = (bundle.skills?.skills ?? []).map(rawSk => {
    const supportList = rawSk.socketedItems ?? [];
    const { activeDef, skillMinion, nameSpec } = resolveWeGameMinionGem(rawSk);
    const itemGrants = activeDef && !rawSk.inventoryId ? grantsByGemId.get(activeDef.id) : undefined;
    return { rawSk, activeDef, skillMinion, nameSpec, supportList, itemGrants, ...extractGemLevelAndQuality(rawSk.properties) };
  }).filter(({ activeDef, skillMinion, nameSpec, supportList, itemGrants, level, hasExplicitLevel }) => {
    if (!activeDef || supportList.length > 0) return true;

    // Cap identical bare item-grant rows per level bucket while letting the global
    // grant solver choose which bare rows best match the equipped grants.
    if (itemGrants?.length && !skillMinion && !nameSpec) {
      const bucketKey = `${activeDef.id}:${hasExplicitLevel ? level : 'u'}`;
      const seen = bareBucketCounts.get(bucketKey) ?? 0;
      if (seen >= Math.max(2, itemGrants.length)) return false;
      bareBucketCounts.set(bucketKey, seen + 1);
      return true;
    }

    // Keep distinct Spectres/Companions even when the catalog is not yet loaded.
    const discriminator = skillMinion || nameSpec?.trim().toLowerCase();
    const bareDedupKey = discriminator ? `${activeDef.id}:${discriminator}` : activeDef.id;
    if (seenBareActiveIds.has(bareDedupKey)) return false;
    seenBareActiveIds.add(bareDedupKey);
    return true;
  });

  // Each gem ID has a single item-grant list. Only a single surviving row
  // for that list can supply links to multiple equipment scopes.
  type KeptSkill = (typeof keptSkills)[number];
  const entriesByItemGrants = new Map<ItemGrantMatch[], KeptSkill[]>();
  for (const entry of keptSkills) {
    const { itemGrants } = entry;
    if (!itemGrants?.length) continue;
    const entries = entriesByItemGrants.get(itemGrants) ?? [];
    entries.push(entry);
    entriesByItemGrants.set(itemGrants, entries);
  }

  const assignedGrants = new Map<KeptSkill, ItemGrantMatch>();
  const droppedBareEntries = new Set<KeptSkill>();
  const missingGrantsByEntry = new Map<KeptSkill, ItemGrantMatch[]>();
  for (const [itemGrants, entries] of entriesByItemGrants) {
    if (entries.length < 2) continue;
    const usedGrantIndices = new Set<number>();
    if (itemGrants.length <= 8) {
      // Globally maximize (1) distinct grants covered, (2) linked explicit-level matches,
      // (3) total explicit-level matches, then (4) preserve canonical slot order
      // (minimum inversions & displacement), dropping redundant surplus bare rows.
      const m = entries.length;
      const n = itemGrants.length;
      const linkedCount = entries.filter(e => e.supportList.length > 0).length;
      const excessLinkedQuota = Math.max(0, linkedCount - n);
      const remLinkedPossible = new Array<number>(m + 1).fill(0);
      const remTotalPossible = new Array<number>(m + 1).fill(0);
      for (let i = m - 1; i >= 0; i--) {
        const e = entries[i]!;
        remLinkedPossible[i] = remLinkedPossible[i + 1]! + (e.hasExplicitLevel && e.supportList.length > 0 ? 1 : 0);
        remTotalPossible[i] = remTotalPossible[i + 1]! + (e.hasExplicitLevel ? 1 : 0);
      }
      // -2 = dropped bare row, -1 = excess linked row (only when linkedCount > n), 0..n-1 = grant index
      const current = new Array<number>(m).fill(-2);
      const keptGrants: number[] = [];
      let bestPick: number[] | undefined;
      let bestAssigned = -1;
      let bestLinked = -1;
      let bestTotal = -1;
      let bestNegInv = -Infinity;
      let bestNegDisp = -Infinity;
      const used = new Array<boolean>(n).fill(false);

      const search = (
        idx: number,
        excessLinkedLeft: number,
        assigned: number,
        linked: number,
        total: number,
        inv: number,
        disp: number,
      ) => {
        if (bestPick !== undefined) {
          let unusedLeft = 0;
          for (let g = 0; g < n; g++) if (!used[g]) unusedLeft++;
          const maxAssigned = assigned + Math.min(unusedLeft, m - idx);
          if (maxAssigned < bestAssigned) return;
          if (maxAssigned === bestAssigned) {
            const maxLinked = linked + remLinkedPossible[idx]!;
            const maxTotal = total + remTotalPossible[idx]!;
            if (maxLinked < bestLinked || (maxLinked === bestLinked && maxTotal < bestTotal)) return;
          }
        }
        if (idx === m) {
          const negInv = -inv;
          const negDisp = -disp;
          if (
            bestPick === undefined ||
            assigned > bestAssigned ||
            (assigned === bestAssigned &&
              (linked > bestLinked ||
                (linked === bestLinked &&
                  (total > bestTotal ||
                    (total === bestTotal &&
                      (negInv > bestNegInv || (negInv === bestNegInv && negDisp > bestNegDisp)))))))
          ) {
            bestPick = [...current];
            bestAssigned = assigned;
            bestLinked = linked;
            bestTotal = total;
            bestNegInv = negInv;
            bestNegDisp = negDisp;
          }
          return;
        }
        const entry = entries[idx]!;
        const isLinked = entry.supportList.length > 0;
        const keptPos = keptGrants.length;
        for (let g = 0; g < n; g++) {
          if (used[g]) continue;
          const exact = entry.hasExplicitLevel && itemGrants[g]!.level === entry.level;
          const addLinked = exact && isLinked ? 1 : 0;
          const addTotal = exact ? 1 : 0;
          let addInv = 0;
          for (let p = 0; p < keptPos; p++) {
            if (keptGrants[p]! > g) addInv++;
          }
          used[g] = true;
          current[idx] = g;
          keptGrants.push(g);
          search(
            idx + 1,
            excessLinkedLeft,
            assigned + 1,
            linked + addLinked,
            total + addTotal,
            inv + addInv,
            disp + Math.abs(g - keptPos),
          );
          keptGrants.pop();
          used[g] = false;
        }
        if (!isLinked) {
          current[idx] = -2;
          search(idx + 1, excessLinkedLeft, assigned, linked, total, inv, disp);
        } else if (excessLinkedLeft > 0) {
          current[idx] = -1;
          search(idx + 1, excessLinkedLeft - 1, assigned, linked, total, inv, disp);
        }
      };

      search(0, excessLinkedQuota, 0, 0, 0, 0, 0);
      for (let i = 0; i < m; i++) {
        const entry = entries[i]!;
        const gIdx = bestPick?.[i] ?? -2;
        if (gIdx >= 0) {
          usedGrantIndices.add(gIdx);
          assignedGrants.set(entry, itemGrants[gIdx]!);
        } else if (gIdx === -1) {
          const fallback = itemGrants.find(grant => entry.hasExplicitLevel && grant.level === entry.level) ?? itemGrants[0]!;
          assignedGrants.set(entry, fallback);
        } else {
          droppedBareEntries.add(entry);
        }
      }
    } else {
      const remainingIndices = itemGrants.map((_, idx) => idx);
      const grantsByLevel = new Map<number, number>();
      for (const grant of itemGrants) {
        grantsByLevel.set(grant.level, (grantsByLevel.get(grant.level) ?? 0) + 1);
      }
      const explicitByLevel = new Map<number, number>();
      for (const entry of entries) {
        if (entry.hasExplicitLevel) {
          explicitByLevel.set(entry.level, (explicitByLevel.get(entry.level) ?? 0) + 1);
        }
      }
      if (grantsByLevel.size > 1) {
        for (const deferContestedBare of [true, false]) {
          for (const entry of entries) {
            if (assignedGrants.has(entry) || !entry.hasExplicitLevel) continue;
            const contested = (explicitByLevel.get(entry.level) ?? 0) > (grantsByLevel.get(entry.level) ?? 0);
            if (deferContestedBare && contested && entry.supportList.length === 0) continue;
            const pos = remainingIndices.findIndex(gIdx => itemGrants[gIdx]!.level === entry.level);
            if (pos >= 0) {
              const [gIdx] = remainingIndices.splice(pos, 1);
              usedGrantIndices.add(gIdx!);
              assignedGrants.set(entry, itemGrants[gIdx!]!);
            }
          }
        }
      }
      for (const entry of entries) {
        if (assignedGrants.has(entry)) continue;
        const gIdx = remainingIndices.shift();
        if (gIdx !== undefined) {
          usedGrantIndices.add(gIdx);
          assignedGrants.set(entry, itemGrants[gIdx]!);
        } else if (entry.supportList.length > 0) {
          assignedGrants.set(entry, itemGrants.find(grant => entry.hasExplicitLevel && grant.level === entry.level) ?? itemGrants[0]!);
        } else {
          droppedBareEntries.add(entry);
        }
      }
    }
    const remaining = itemGrants.filter((_, idx) => !usedGrantIndices.has(idx));

    // Profiles can omit a row for an equipped grant. Keep the strongest remaining grant in each omitted scope.
    const survivingEntries = entries.filter(entry => !droppedBareEntries.has(entry));
    const assignedScopes = new Set(survivingEntries.map(entry => assignedGrants.get(entry)!.weaponSet));
    const missingGrantsByScope = new Map<WeaponSetId | null, ItemGrantMatch>();
    for (const grant of remaining) {
      if (assignedScopes.has(grant.weaponSet)) continue;
      const existing = missingGrantsByScope.get(grant.weaponSet);
      if (!existing || grant.level > existing.level) missingGrantsByScope.set(grant.weaponSet, grant);
    }
    if (missingGrantsByScope.size > 0 && survivingEntries.length > 0) {
      missingGrantsByEntry.set(survivingEntries[survivingEntries.length - 1]!, [...missingGrantsByScope.values()]);
    }
  }

  for (const entry of keptSkills) {
    if (droppedBareEntries.has(entry)) continue;
    const { rawSk, activeDef, skillMinion, nameSpec, supportList, itemGrants, level, hasExplicitLevel, quality, spiritReservation } = entry;
    const parentSkillName = cleanWeGameMarkup(rawSk.baseType || rawSk.typeLine);
    if (!activeDef) {
      skippedGems.push({ name: parentSkillName, kind: 'active', skippedSupportCount: supportList.length });
      continue;
    }
    const isEnduringLegacy = activeDef.id === 'poe2_enduringlegacy';
    const isSpectreOrCompanionGem =
      activeDef.id === 'poe2_summonspectre' ||
      activeDef.id === 'poe2_bindspectre' ||
      activeDef.id === 'poe2_summonbeast' ||
      activeDef.id === 'poe2_tamebeast';
    // Meta skills and granted persistent minions calculate reservation from their sockets or minion data.
    const usesCalculatedReservation = isEnduringLegacy || activeDef.id === 'poe2_blasphemy' ||
      isSpectreOrCompanionGem || (itemGrants && activeDef.skillTypes?.includes('Minion') && activeDef.skillTypes.includes('Persistent'));
    const defaultBaseSpirit = itemGrants && !isSpectreOrCompanionGem ? 0 : activeDef.spiritReservation ?? 0;
    const isSpiritReservingActive = activeDef.isAuraOrBuff || defaultBaseSpirit > 0 || (spiritReservation ?? 0) > 0 ||
      activeDef.tags.some(t => /^(?:persistent|aura|herald|companion)$/i.test(t));
    type GroupGem = Omit<GemInstance, 'instanceId'>;
    const supportGems: GroupGem[] = [];
    const freeSupportGems: GroupGem[] = [];
    let supportSpirit = 0;
    supportList.forEach(rawSup => {
      const supDef = matchGem(rawSup.baseType || rawSup.typeLine, rawSup.support === false ? 'active' : 'support');
      if (!supDef) {
        skippedGems.push({ name: cleanWeGameMarkup(rawSup.baseType || rawSup.typeLine), kind: 'support', parentSkillName });
        return;
      }
      const supMeta = extractGemLevelAndQuality(rawSup.properties);
      const supSpirit = supMeta.spiritReservation ?? supDef.spiritReservation ?? 0;
      const supportGem = {
        gemId: supDef.id,
        level: supMeta.level,
        quality: supMeta.quality,
        enabled: true,
        ...(supMeta.spiritReservation !== undefined ? { spiritReservationOverride: supMeta.spiritReservation } : {}),
      };
      supportGems.push(supportGem);
      if (supDef.category === 'support' && supSpirit > 0 && isSpiritReservingActive) {
        supportSpirit += supSpirit;
      } else {
        freeSupportGems.push(supportGem);
      }
    });

    const hasZeroReservationMultiplier = ZERO_RESERVATION_MULTIPLIER_SKILLS.has(activeDef.id);
    const echoesSupportReservation = itemGrants && !isSpectreOrCompanionGem && !usesCalculatedReservation &&
      supportSpirit > 0 && spiritReservation === supportSpirit;
    const reportedSpirit = hasZeroReservationMultiplier || echoesSupportReservation ||
      (usesCalculatedReservation && spiritReservation === 0) ? undefined : spiritReservation;
    const isImplicitFreeAura = !usesCalculatedReservation && !itemGrants && activeDef.isAuraOrBuff &&
      (!rawSk.inventoryId || rawSk.inventoryId === 'AscendancySkills');
    const spiritReservationOverride = reportedSpirit ?? (isImplicitFreeAura ? 0 : undefined);
    let baseSpirit = spiritReservationOverride ?? defaultBaseSpirit;

    const activeGem: GroupGem = {
      gemId: activeDef.id,
      level,
      quality,
      enabled: true,
      ...(itemGrants ? {
        fromItem: true,
        ...(isSpectreOrCompanionGem || (spiritReservationOverride ?? 0) > 0 ? { noReservation: false } : {}),
      } : {}),
      ...(skillMinion ? { skillMinion } : {}),
      ...(nameSpec ? { nameSpec } : {}),
      ...(spiritReservationOverride !== undefined ? { spiritReservationOverride } : {}),
    };
    const groupGems = [activeGem, ...supportGems];

    if (isEnduringLegacy) {
      const bannerCount = supportGems.filter(gem => {
        const def = gemById.get(gem.gemId);
        const types = def?.skillTypes ?? [];
        return gem.enabled && def?.category === 'active' &&
          (POE2_BANNER_GEM_IDS.has(def.id) || def.gemType === 'Banner' || types.includes('Banner')) &&
          !types.includes('UsedByProxy') && !types.includes('Triggered');
      }).length;
      baseSpirit = Number(activeDef.skillData?.enduringLegacyReservationFlatSpirit ?? 60) * bannerCount;
    }

    const reservedSpirit = hasZeroReservationMultiplier ? 0 : baseSpirit + supportSpirit;
    const grantsByScope = new Map<WeaponSetId | null, ItemGrantMatch>();
    let grantsForGroups: (ItemGrantMatch | undefined)[] = [undefined];
    const assignedGrant = assignedGrants.get(entry);
    if (assignedGrant) {
      grantsForGroups = [assignedGrant, ...(missingGrantsByEntry.get(entry) ?? [])];
    } else if (itemGrants?.length) {
      for (const grant of itemGrants) {
        const existing = grantsByScope.get(grant.weaponSet);
        if (!existing || (hasExplicitLevel && existing.level !== level && grant.level === level)) {
          grantsByScope.set(grant.weaponSet, grant);
        }
      }
      grantsForGroups = [...grantsByScope.values()];
    }

    const label = cleanWeGameMarkup(rawSk.baseType || activeDef.name.zh || activeDef.name.en);
    const sharedGrant = grantsByScope.get(null);
    const splitReservation = sharedGrant !== undefined && reservedSpirit > 0;
    const linksMatchWeaponGrant = splitReservation && hasExplicitLevel && level !== sharedGrant.level &&
      grantsForGroups.some(grant => grant?.weaponSet != null && grant.level === level);
    // Keep the shared grant available after a weapon swap or removal. Only
    // the owning group pays Spirit for the imported configuration in each set.
    const unreservedGems = baseSpirit > 0
      ? [{ ...activeGem, noReservation: true, spiritReservationOverride: 0 }]
      : linksMatchWeaponGrant ? [activeGem] : [activeGem, ...freeSupportGems];
    for (const grant of grantsForGroups) {
      const weaponSets: WeaponSetId[] = grant?.weaponSet != null ? [grant.weaponSet] : [...ALL_WEAPON_SETS];
      const isMissingRow = grant !== undefined && assignedGrant !== undefined && grant !== assignedGrant;
      const usesFullGroup = !isMissingRow && (!splitReservation || (linksMatchWeaponGrant
        ? grant?.weaponSet != null && grant.level === level
        : grant === sharedGrant));
      const gemsForGroup = isMissingRow
        ? [{ gemId: activeDef.id, level: grant.level, quality: 0, enabled: true, fromItem: true }]
        : usesFullGroup ? groupGems : unreservedGems;
      if (usesFullGroup && weaponSets.includes(1)) ws1ReservedSpirit += reservedSpirit;
      groupIdx++;
      skills.push({
        id: `wg_sg_${groupIdx}`,
        label,
        enabled: true,
        weaponSets,
        ...(grant ? {
          slot: grant.slot,
          source: `Item:${grant.item.id}:${grant.item.name || grant.item.baseName}, ${grant.slot}`,
          sourceItemId: grant.item.id,
        } : {}),
        gems: gemsForGroup.map((gem, index) => ({
          ...gem,
          instanceId: `wg_g_${groupIdx}_${index}`,
          level: grant && index === 0 ? grant.level : gem.level,
          ...(grant && index === 0 && activeDef.uniqueTriggered
            ? { skillIdAttr: activeDef.grantedEffectId, nameSpec: activeDef.name.en } : {}),
        })),
      });
    }
  }

  // Select the set with the most Spirit when Set 1 cannot cover reservations.
  const ws1SpiritTotal = 100 + sharedSpiritBonus + ws1SpiritBonus;
  let activeWeaponSet: WeaponSetId = 1;
  if (ws1ReservedSpirit > ws1SpiritTotal) {
    if (ws2SpiritBonus > ws1SpiritBonus) activeWeaponSet = 2;
    if (ws3SpiritBonus > Math.max(ws1SpiritBonus, ws2SpiritBonus)) activeWeaponSet = 3;
  }

  // Build normalized lookup of WeGame roleProfile top DPS skills (sorted descending).
  // WeGame returns internal skill IDs such as `channelled_bloodied_blade` or `parry`;
  // index both the full slug and prefix-stripped variants so real active skills match reliably.
  const WEGAME_PROFILE_PREFIX_RE = /^(?:channelled|channeled|player|triggered|skill|active)_+/i;
  const profileRankByNorm = new Map<string, number>();
  const registerProfileNorm = (rawSlug: string, rank: number) => {
    const norm = rawSlug.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm && !profileRankByNorm.has(norm)) profileRankByNorm.set(norm, rank);
  };
  const sortedProfileSkills = [...(bundle.roleProfile?.skills ?? [])]
    .filter((s) => s.name && Number(s.total_dps) > 0)
    .sort((a, b) => Number(b.total_dps) - Number(a.total_dps));
  sortedProfileSkills.forEach((s, idx) => {
    const rank = Math.max(10, 60 - idx * 15);
    const raw = s.name!.trim();
    registerProfileNorm(raw, rank);
    const stripped = raw.replace(WEGAME_PROFILE_PREFIX_RE, '');
    if (stripped && stripped !== raw) registerProfileNorm(stripped, rank);
  });

  // Compare panel DPS and links only among equally usable main skills.
  let mainSkillGroupId = skills[0]?.id ?? '';
  let bestPriority = -1;
  let bestScore = -Infinity;
  for (const sg of skills) {
    const primaryGem = sg.gems[0];
    const activeEntries = sg.gems.flatMap((gemInst) => {
      if (gemInst.enabled === false) return [];
      const def = gemById.get(gemInst.gemId);
      return def?.category === 'active' ? [{ gemInst, def }] : [];
    });
    const damageEntry = activeEntries.find(({ def }) => isImportedDamageSkill(def));
    const primaryEntry = damageEntry ?? activeEntries[0];
    const primaryDef = primaryEntry?.def ?? (primaryGem && gemById.get(primaryGem.gemId));
    const hasDamageSkill = Boolean(damageEntry);
    const active = sg.weaponSets?.includes(activeWeaponSet) ?? true;
    const priority = (hasDamageSkill ? 2 : 0) + Number(active);
    if (priority < bestPriority) continue;
    let profileBonus = 0;
    for (const gemInst of sg.gems) {
      const def = gemById.get(gemInst.gemId);
      if (!def) continue;
      const candidateNorms = [
        def.name.en,
        def.id.replace(/^poe2_/i, ''),
        ...(def.altIds ?? []).map((alt) => alt.replace(/Player$/i, '')),
      ].map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''));
      let rank = 0;
      for (const norm of candidateNorms) {
        const found = profileRankByNorm.get(norm);
        if (found && found > rank) rank = found;
      }
      if (rank) {
        const weighted = gemInst === sg.gems[0] ? rank : Math.round(rank * 0.7);
        if (weighted > profileBonus) profileBonus = weighted;
      }
    }
    const isMinion = primaryDef?.tags.some((t) => t.toLowerCase() === 'minion') ?? false;
    const isUtilitySkill =
      !hasDamageSkill &&
      Boolean(
        primaryDef &&
          (primaryDef.tags.some((t) => /^(?:mark|curse|guard|warcry|travel|movement|meta|activeblock|active_?blocking)$/i.test(t)) ||
            /\b(?:mark|curse|barrage|blink|parry|raise shield)\b/i.test(primaryDef.name.en)),
      );
    const primaryLevel = primaryEntry?.gemInst.level ?? sg.gems[0]?.level ?? 20;
    const lowLevelUtilityPenalty = primaryLevel <= 5 ? -45 : 0;
    const score =
      (isUtilitySkill ? -45 : 0) +
      (isMinion ? -15 : 0) +
      lowLevelUtilityPenalty +
      profileBonus +
      sg.gems.length * 10;
    if (priority > bestPriority || score > bestScore) {
      bestPriority = priority;
      bestScore = score;
      mainSkillGroupId = sg.id;
    }
  }

  if (skills.length === 0 && gemsCatalog.length > 0) {
    const fallbackGem = gemsCatalog.find(isImportedDamageSkill) ?? gemsCatalog[0]!;
    skills.push({
      id: 'wg_sg_default',
      label: fallbackGem.name.zh || fallbackGem.name.en,
      enabled: true,
      weaponSets: [1, 2, 3],
      gems: [{ instanceId: 'wg_g_0', gemId: fallbackGem.id, level: 20, quality: 0, enabled: true }],
    });
    mainSkillGroupId = 'wg_sg_default';
  }

  const level = Math.max(1, Math.min(100, Number(role?.level) || 90));
  const charName = cleanWeGameMarkup(role?.name);
  const buildName = charName
    ? `${charName} (Lv.${level})`
    : `${rawClassName || classId} (Lv.${level})`;

  const noteLines: string[] = [
    `Imported from WeGame PoE 2 Helper (${rawClassName || classId}, Lv.${level}).`,
  ];
  if (skippedGems.length > 0) {
    noteLines.push(`Skipped unrecognized gems (${skippedGems.length}): ${skippedGems.map((gem) =>
      gem.kind === 'active' && gem.skippedSupportCount
        ? `${gem.name} (and ${gem.skippedSupportCount} socketed support${gem.skippedSupportCount === 1 ? '' : 's'})`
        : gem.name).join('; ')}.`);
  }
  const refSkills = (bundle.roleProfile?.skills ?? []).filter((s) => Number(s.total_dps) > 0);
  if (refSkills.length > 0) {
    noteLines.push(
      '',
      'WeGame Reference Panel DPS:',
      ...refSkills.map((s) => `- ${s.name}: ${Number(s.total_dps).toLocaleString('en-US')}`),
    );
  }
  const questStats = (rawTree?.quest_stats ?? [])
    .filter((q): q is string => typeof q === 'string')
    .flatMap((q) => q.split(/\r?\n/))
    .map((q) => cleanWeGameMarkup(q))
    .filter(Boolean);
  if (questStats.length > 0) {
    noteLines.push('', 'Quest / Permanent Bonuses:', ...questStats.map((q) => `- ${q}`));
  }
  if (jewelSummaries.length > 0) {
    noteLines.push('', 'Socketed Passive Jewels:', ...jewelSummaries);
  }

  // Apply optional/choice PoE 2 campaign quest bonuses as NET DELTAS over fixed campaign baselines
  // already built into POE2_RULESET (+100 Spirit, +20 Life, +5% inc Life, +5% inc Mana,
  // and Act 1-3 +10% Fire/Cold/Lightning Res baked into net -50% endgameResistPenalty).
  const applicableQuestStats: string[] = [];
  let configBossFaceBroken: number | undefined;
  const rewardStats = [...hashSet].flatMap(id => {
    const node = tree.nodes[id];
    if (!node?.isQuestReward) return [];
    return node.variantEffects?.find(effect => String(effect.id) === masteryEffects[id])?.stats ?? node.stats;
  });
  for (const rawEntry of rawTree?.quest_stats ?? []) {
    if (typeof rawEntry !== 'string') continue;
    for (const rawQ of rawEntry.split(/\r?\n/)) {
      const trimmedQ = rawQ.trim();
      if (!trimmedQ) continue;
      const enQ = normalizeQuestStat(trimmedQ);
      const count = parseBrokenBossFaces(trimmedQ) ?? parseBrokenBossFaces(enQ);
      if (count !== undefined) {
        configBossFaceBroken = count;
        continue;
      }
      if (!enQ || /毁面首领|毀面首領|咒符栏|護符欄|BrokenFace|Broken Boss Faces?|Charm Slot/i.test(enQ)) continue;
      if (rewardStats.length) {
        // The character API can aggregate multiple rewards into a single line.
        const match = enQ.match(/^([+]?)(\d+)(.*)$/);
        if (match) {
          const included = rewardStats.reduce((sum, stat) => {
            const parts = stat.match(/^\+?(\d+)(.*)$/);
            return parts && parts[2]!.toLowerCase() === match[3]!.toLowerCase() ? sum + Number(parts[1]) : sum;
          }, 0);
          const remaining = Number(match[2]) - included;
          if (remaining > 0) applicableQuestStats.push(match[1] + String(remaining) + match[3]);
        } else if (!rewardStats.includes(enQ)) applicableQuestStats.push(enQ);
        continue;
      }
      const mSpirit = enQ.match(/^\+?(\d+)\s+to Spirit$/i);
      if (mSpirit) {
        const delta = Number(mSpirit[1]) - 100;
        if (delta !== 0) applicableQuestStats.push(`${delta > 0 ? '+' : ''}${delta} to Spirit`);
        continue;
      }
      const mFlatLife = enQ.match(/^\+?(\d+)\s+to maximum Life$/i);
      if (mFlatLife) {
        const delta = Number(mFlatLife[1]) - 20;
        if (delta > 0) applicableQuestStats.push(`+${delta} to maximum Life`);
        continue;
      }
      const mIncLife = enQ.match(/^(\d+)% increased maximum Life$/i);
      if (mIncLife) {
        const delta = Number(mIncLife[1]) - 5;
        if (delta > 0) applicableQuestStats.push(`${delta}% increased maximum Life`);
        continue;
      }
      const mIncMana = enQ.match(/^(\d+)% increased maximum Mana$/i);
      if (mIncMana) {
        const delta = Number(mIncMana[1]) - 5;
        if (delta > 0) applicableQuestStats.push(`${delta}% increased maximum Mana`);
        continue;
      }
      const mEleRes = enQ.match(/^\+?(\d+)% to (Fire|Cold|Lightning) Resistance$/i);
      if (mEleRes) {
        const delta = Number(mEleRes[1]) - 10;
        if (delta !== 0) applicableQuestStats.push(`${delta > 0 ? '+' : ''}${delta}% to ${mEleRes[2]} Resistance`);
        continue;
      }
      applicableQuestStats.push(enQ);
    }
  }
  const allCustomMods = [...applicableQuestStats, ...extraJewelMods];
  const config: Build['config'] = {
    ...createDefaultConfig(),
    ...resolveCharacterDefaultEnemyConfig(game, level),
    ...(configBossFaceBroken !== undefined ? { configBossFaceBroken } : {}),
    ...(allCustomMods.length > 0 ? { customMods: allCustomMods.join('\n') } : {}),
  };
  const build: Build = {
    id: `wegame_${Date.now()}`,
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
      ...(Object.keys(attributeOverrides).length > 0 ? { attributeOverrides } : {}),
      ...(Object.keys(socketedJewels).length > 0 ? { socketedJewels } : {}),
    },
    skills,
    mainSkillGroupId,
    items,
    equipped,
    ...(Object.keys(activeFlaskSlots).length > 0 ? { activeFlaskSlots } : {}),
    config,
    notes: noteLines.join('\n'),
  };
  if (Object.keys(notableCandidates).length) {
    Object.assign(nodeOverrides, importedPoe2Overrides(build, tree, notableCandidates, { preserveUnownedCustom: true }));
  }
  if (Object.keys(nodeOverrides).length) build.tree.nodeOverrides = nodeOverrides;
  return { build, skippedGems };
}

export interface WeGameFetchOptions {
  /** Retry backoff delays in ms for transient RPC errors (default: [400, 900, 1800]). */
  retryDelaysMs?: readonly number[];
  /** Custom sleep implementation (primarily for deterministic unit testing). */
  sleep?: (ms: number) => Promise<void>;
  /** Custom fetch implementation (primarily for deterministic unit testing). */
  fetchImpl?: typeof fetch;
}

const DEFAULT_WEGAME_RETRY_DELAYS_MS: readonly number[] = [400, 900, 1800];
const RETRYABLE_WEGAME_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const RETRYABLE_WEGAME_RPC_ERROR_RE =
  /WG_COMM_ERR|REQUEST_?FAIL|TIMEOUT|BUSY|OVERLOAD|RATE_?LIMIT|TRY_?AGAIN|SYSTEM_?ERR|NETWORK/i;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRetryableWeGameRpcError(detail: string, httpStatus?: number): boolean {
  if (httpStatus !== undefined && RETRYABLE_WEGAME_HTTP_STATUSES.has(httpStatus)) {
    return true;
  }
  return RETRYABLE_WEGAME_RPC_ERROR_RE.test(detail);
}

async function postWeGameEndpoint<T>(
  endpoint: string,
  payload: Record<string, unknown>,
  corsProxyBase?: string,
  options?: WeGameFetchOptions,
): Promise<T> {
  const fullEndpoint = `${WEGAME_POE2_API_BASE}/${endpoint}`;
  const proxyBase = corsProxyBase?.trim().replace(/\/+$/, '');
  const fetchUrl = proxyBase
    ? `${proxyBase}?url=${encodeURIComponent(fullEndpoint)}`
    : fullEndpoint;
  const fetchFn = options?.fetchImpl ?? fetch;
  const retryDelays = options?.retryDelaysMs ?? DEFAULT_WEGAME_RETRY_DELAYS_MS;
  const sleepFn = options?.sleep ?? defaultSleep;
  const maxAttempts = retryDelays.length + 1;

  let lastErrorMessage = '';
  let lastWasRetryable = false;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetchFn(fetchUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const msg = `HTTP ${res.status}`;
        lastErrorMessage = msg;
        lastWasRetryable = isRetryableWeGameRpcError(msg, res.status);
        if (lastWasRetryable && attempt < retryDelays.length) {
          await sleepFn(retryDelays[attempt]!);
          continue;
        }
        break;
      }
      const data = (await res.json()) as {
        result?: { error_code?: number; error_message?: string };
      } & T;
      if (data.result && data.result.error_code !== undefined && data.result.error_code !== 0) {
        const detail = String(data.result.error_message || data.result.error_code);
        lastErrorMessage = detail;
        lastWasRetryable = isRetryableWeGameRpcError(detail);
        if (lastWasRetryable && attempt < retryDelays.length) {
          await sleepFn(retryDelays[attempt]!);
          continue;
        }
        break;
      }
      return data;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      lastErrorMessage = detail;
      lastWasRetryable = true;
      if (attempt < retryDelays.length) {
        await sleepFn(retryDelays[attempt]!);
        continue;
      }
      break;
    }
  }

  if (lastWasRetryable) {
    throw new RemoteBuildFetchError(
      'WEGAME_RATE_LIMITED',
      `WeGame ${endpoint} error: ${lastErrorMessage} (retried ${maxAttempts} times; rate-limited or timed out)`,
      { endpoint, attempts: maxAttempts, detail: lastErrorMessage },
    );
  }
  throw new RemoteBuildFetchError(
    'WEGAME_RPC_ERROR',
    `WeGame ${endpoint} error: ${lastErrorMessage || 'unknown error'}`,
    { endpoint, detail: lastErrorMessage || 'unknown error' },
  );
}

/**
 * Fetches a public WeGame PoE 2 Helper share link (zero login / zero cookies)
 * via the CORS proxy and converts it into a complete WebPoB `Build`.
 * Uses bounded concurrency (max 2 in-flight RPCs) with exponential backoff retry
 * to avoid triggering WeGame's `WG_COMM_ERR_SEND` rate-limit/timeout errors.
 */
export async function fetchWeGamePoe2Build(
  shareUrlOrCode: string,
  corsProxyBase?: string,
  options?: WeGameFetchOptions,
): Promise<Build> {
  return (await fetchWeGamePoe2BuildWithDiagnostics(shareUrlOrCode, corsProxyBase, options)).build;
}

export async function fetchWeGamePoe2BuildWithDiagnostics(
  shareUrlOrCode: string,
  corsProxyBase?: string,
  options?: WeGameFetchOptions,
): Promise<{ build: Build; skippedGems: SkippedGemDiagnostic[] }> {
  const shareCode =
    extractWeGamePoe2ShareCode(shareUrlOrCode) ??
    (/^[A-Za-z0-9_=-]{16,256}$/.test(shareUrlOrCode.trim()) ? shareUrlOrCode.trim() : null);

  if (!shareCode) {
    throw new RemoteBuildFetchError(
      'WEGAME_INVALID_LINK',
      'Invalid WeGame PoE 2 share link.',
      { sourceUrl: shareUrlOrCode },
    );
  }

  const baseReq = { share_code: shareCode, area: 0, from_src: 'poe2_helper' };
  const roleInfo = await postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['roleInfo']>>(
    'GetRoleInfo',
    baseReq,
    corsProxyBase,
    options,
  );
  const roleId = roleInfo.role?.role_id;
  if (!roleId) {
    throw new RemoteBuildFetchError(
      'WEGAME_EMPTY_ROLE',
      'WeGame share link did not return a valid character role.',
      { endpoint: 'GetRoleInfo', sourceUrl: shareUrlOrCode },
    );
  }

  const detailReq = { ...baseReq, role_id: roleId };
  // Stagger requests (max 2 concurrent) to avoid WeGame RPC gateway WG_COMM_ERR_SEND throttling.
  const [talentTree, equipments] = await Promise.all([
    postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['talentTree']>>(
      'GetTalentTree',
      detailReq,
      corsProxyBase,
      options,
    ),
    postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['equipments']>>(
      'GetEquipments',
      detailReq,
      corsProxyBase,
      options,
    ),
  ]);
  const skills = await postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['skills']>>(
    'GetSkills',
    detailReq,
    corsProxyBase,
    options,
  );
  const jewels = await postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['jewels']>>(
    'GetJewels',
    detailReq,
    corsProxyBase,
    options,
  ).catch(() => undefined);
  const roleProfile = await postWeGameEndpoint<NonNullable<WeGamePoe2Bundle['roleProfile']>>(
    'GetRoleProfile',
    detailReq,
    corsProxyBase,
    options,
  ).catch(() => undefined);

  return parseWeGamePoe2BuildWithDiagnostics({
    shareCode,
    roleInfo,
    roleProfile,
    talentTree,
    equipments,
    skills,
    jewels,
  });
}
