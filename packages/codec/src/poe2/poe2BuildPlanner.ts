import {
  combinePoe2PlannerSlotHint,
  isValidPoe2PlannerSlot,
  isVariantActiveForItem,
  POE2_PLANNER_MAX_META_LENGTH,
  POE2_PLANNER_MAX_SLOT_TEXT_LENGTH,
  POE2_PLANNER_MAX_TEXT_LENGTH,
  sanitizePoe2BuildPlannerMetadata,
  sliceUtf16Safe,
  stripPoe2ClientKeyMarkup,
  truncatePoe2PlannerRichText,
  type Build,
  type EquipmentSlotId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type ItemRarity,
  type ItemSetSpec,
  type Locale,
  type LocalizedText,
  type PassiveNode,
  type PassiveTreeData,
  type Poe2PlannerSlotNote,
  type SkillGroup,
  type SkillSetSpec,
  type SkippedGemDiagnostic,
  type TreeSpec,
} from '@webpob/core';
import {
  createDefaultConfig,
  getAscendancyStartNodeId,
  getBaseItemStats,
  getClassesForGame,
  getGemById,
  getLoadedTreeVersions,
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getSelectedPassiveVariantEffect,
  getTreeForGame,
  getUniquesForGame,
  hasOfficialTreeLoaded,
  lookupPoe2LegacyRuneName,
  lookupUniqueNameEnFromZh,
  lookupUniqueNameByStableId,
  lookupUniqueNameZh,
  lookupUniqueNameZhTw,
  lookupUniqueOfficialBaseZh,
  POE2_RUNE_ZH_CN_NAMES,
  resolveBaseItemName,
  resolveCanonicalPassiveNodeId,
  resolveCharacterDefaultEnemyConfig,
  resolveGemFromPobRef,
  resolvePoe2RuneNameToEn,
  type CompactUniqueEntry,
} from '@webpob/data';
import { localizeText, uiText, localizeStatLine, toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import { buildItemViaCanonicalPipeline } from '../canonicalItemBuilder.js';
import {
  POE2_ALL_ASCENDANCY_META,
  POE2_CLASS_ZH_ALIASES,
  POE2_V1_CLASSES,
  inferClassAndAscendancyFromNodes,
  matchPassiveVariantEffect,
  resolvePoe2AscendancyByInternalId,
} from './exportMetadata.js';

export interface Poe2BuildPlannerPassiveObject {
  id: string;
  weapon_set?: number;
  level_interval?: [number, number];
  unique_name?: string;
  additional_text?: string;
}
export type Poe2BuildPlannerPassive = string | Poe2BuildPlannerPassiveObject;

export interface Poe2BuildPlannerSupportObject {
  id: string;
  level_interval?: [number, number];
  additional_text?: string;
}
export type Poe2BuildPlannerSupport = string | Poe2BuildPlannerSupportObject;

export interface Poe2BuildPlannerSkillObject {
  id: string;
  level_interval?: [number, number];
  additional_text?: string;
  support_skills?: Poe2BuildPlannerSupport[];
}
export type Poe2BuildPlannerSkill = string | Poe2BuildPlannerSkillObject;

export interface Poe2BuildPlannerInventorySlot {
  inventory_id: string;
  slot_x?: number;
  slot_y?: number;
  level_interval?: [number, number];
  unique_name?: string;
  additional_text?: string;
}

export interface Poe2BuildPlannerFile {
  name: string;
  author?: string;
  link?: string;
  description?: string;
  ascendancy?: string;
  passives?: Poe2BuildPlannerPassive[];
  skills?: Poe2BuildPlannerSkill[];
  inventory_slots?: Poe2BuildPlannerInventorySlot[];
}

export interface Poe2BuildPlannerExportOptions {
  name?: string;
  author?: string;
  link?: string;
  description?: string;
  includeItemHints?: boolean;
  locale?: Locale;
  /** Optional per-slot guidance overrides (merged over `build.poe2Planner?.slotNotes`). */
  slotNotes?: Partial<Record<EquipmentSlotId, Poe2PlannerSlotNote>>;
}

export interface Poe2BuildPlannerExportStats {
  passiveCount: number;
  skippedPassives: number;
  skillCount: number;
  supportCount: number;
  skippedGems: number;
  slotCount: number;
}

export interface Poe2BuildPlannerExportResult {
  file: Poe2BuildPlannerFile;
  json: string;
  filename: string;
  stats: Poe2BuildPlannerExportStats;
  warnings: Poe2BuildPlannerWarning[];
}

export type Poe2BuildPlannerWarningCode =
  | 'ascendancy_defaulted'
  | 'unknown_unique_jewel'
  | 'unknown_inventory_slot'
  | 'unknown_unique_item'
  | 'removed_v1_gem';

export interface Poe2BuildPlannerWarning {
  code: Poe2BuildPlannerWarningCode;
  message: LocalizedText;
}

export interface Poe2BuildPlannerImportDiagnostics {
  treeVersion: string;
  matchedPassives: number;
  skippedPassives: string[];
  matchedSkills: number;
  matchedSupports: number;
  skippedGems: Array<SkippedGemDiagnostic & { id: string }>;
  equippedUniqueCount: number;
  socketedJewelCount: number;
  slotHintCount: number;
  warnings: Poe2BuildPlannerWarning[];
}

export interface Poe2BuildPlannerImportResult {
  build: Build;
  diagnostics: Poe2BuildPlannerImportDiagnostics;
}

/** Live PoE 2 1.0 client-verified `BuildPlannerInventories` export slot map (never emits `Trinket1`). */
const EXPORT_SLOT_MAP: ReadonlyArray<{
  slot: EquipmentSlotId;
  inventory_id: string;
  slot_x: number;
}> = [
  { slot: 'Weapon 1', inventory_id: 'Weapon1', slot_x: 0 },
  { slot: 'Weapon 2', inventory_id: 'Offhand1', slot_x: 0 },
  { slot: 'Weapon 1 Swap', inventory_id: 'Weapon2', slot_x: 0 },
  { slot: 'Weapon 2 Swap', inventory_id: 'Offhand2', slot_x: 0 },
  { slot: 'Weapon 1 Set 3', inventory_id: 'Weapon3', slot_x: 0 },
  { slot: 'Weapon 2 Set 3', inventory_id: 'Offhand3', slot_x: 0 },
  { slot: 'Helmet', inventory_id: 'Helm1', slot_x: 0 },
  { slot: 'Body Armour', inventory_id: 'BodyArmour1', slot_x: 0 },
  { slot: 'Gloves', inventory_id: 'Gloves1', slot_x: 0 },
  { slot: 'Boots', inventory_id: 'Boots1', slot_x: 0 },
  { slot: 'Amulet', inventory_id: 'Amulet1', slot_x: 0 },
  { slot: 'Ring 1', inventory_id: 'Ring1', slot_x: 0 },
  { slot: 'Ring 2', inventory_id: 'Ring2', slot_x: 0 },
  { slot: 'Ring 3', inventory_id: 'Ring3', slot_x: 0 },
  { slot: 'Belt', inventory_id: 'Belt1', slot_x: 0 },
  { slot: 'Flask 1', inventory_id: 'Flask1', slot_x: 0 },
  { slot: 'Flask 2', inventory_id: 'Flask1', slot_x: 1 },
  { slot: 'Charm 1', inventory_id: 'Flask1', slot_x: 2 },
  { slot: 'Charm 2', inventory_id: 'Flask1', slot_x: 3 },
  { slot: 'Charm 3', inventory_id: 'Flask1', slot_x: 4 },
  { slot: 'Charm 4', inventory_id: 'Flask1', slot_x: 5 },
  { slot: 'Charm 5', inventory_id: 'Flask1', slot_x: 6 },
  { slot: 'Charm 6', inventory_id: 'Flask1', slot_x: 7 },
];

const FALLBACK_BASE_BY_SLOT: Readonly<Partial<Record<EquipmentSlotId | 'Any', string>>> = {
  'Weapon 1': 'Sword',
  'Weapon 2': 'Shield',
  'Weapon 1 Swap': 'Sword',
  'Weapon 2 Swap': 'Shield',
  'Weapon 1 Set 3': 'Sword',
  'Weapon 2 Set 3': 'Shield',
  Helmet: 'Helmet',
  'Body Armour': 'Body Armour',
  Gloves: 'Gloves',
  Boots: 'Boots',
  Amulet: 'Amulet',
  'Ring 1': 'Ring',
  'Ring 2': 'Ring',
  'Ring 3': 'Ring',
  Belt: 'Belt',
  'Flask 1': 'Life Flask',
  'Flask 2': 'Mana Flask',
  'Charm 1': 'Charm',
  'Charm 2': 'Charm',
  'Charm 3': 'Charm',
  'Charm 4': 'Charm',
  'Charm 5': 'Charm',
  'Charm 6': 'Charm',
  Any: 'Diamond',
};

const SLOT_LABELS: Readonly<Partial<Record<EquipmentSlotId, LocalizedText>>> = {
  'Weapon 1': { en: 'Weapon 1', zh: '主手武器', zhTw: '主手武器' },
  'Weapon 2': { en: 'Weapon 2', zh: '副手', zhTw: '副手' },
  'Weapon 1 Swap': { en: 'Weapon 1 Swap', zh: '武器组 II 主手', zhTw: '武器組 II 主手' },
  'Weapon 2 Swap': { en: 'Weapon 2 Swap', zh: '武器组 II 副手', zhTw: '武器組 II 副手' },
  'Weapon 1 Set 3': { en: 'Weapon 1 Set 3', zh: '武器组 III 主手', zhTw: '武器組 III 主手' },
  'Weapon 2 Set 3': { en: 'Weapon 2 Set 3', zh: '武器组 III 副手', zhTw: '武器組 III 副手' },
  Helmet: { en: 'Helmet', zh: '头盔', zhTw: '頭盔' },
  'Body Armour': { en: 'Body Armour', zh: '胸甲', zhTw: '胸甲' },
  Gloves: { en: 'Gloves', zh: '手套', zhTw: '手套' },
  Boots: { en: 'Boots', zh: '鞋子', zhTw: '鞋子' },
  Amulet: { en: 'Amulet', zh: '项链', zhTw: '項鍊' },
  'Ring 1': { en: 'Ring 1', zh: '戒指 1', zhTw: '戒指 1' },
  'Ring 2': { en: 'Ring 2', zh: '戒指 2', zhTw: '戒指 2' },
  'Ring 3': { en: 'Ring 3', zh: '戒指 3', zhTw: '戒指 3' },
  Belt: { en: 'Belt', zh: '腰带', zhTw: '腰帶' },
  'Flask 1': { en: 'Flask 1', zh: '药剂 1', zhTw: '藥劑 1' },
  'Flask 2': { en: 'Flask 2', zh: '药剂 2', zhTw: '藥劑 2' },
  'Charm 1': { en: 'Charm 1', zh: '护符 1', zhTw: '護符 1' },
  'Charm 2': { en: 'Charm 2', zh: '护符 2', zhTw: '護符 2' },
  'Charm 3': { en: 'Charm 3', zh: '护符 3', zhTw: '護符 3' },
  'Charm 4': { en: 'Charm 4', zh: '护符 4', zhTw: '護符 4' },
  'Charm 5': { en: 'Charm 5', zh: '护符 5', zhTw: '護符 5' },
  'Charm 6': { en: 'Charm 6', zh: '护符 6', zhTw: '護符 6' },
};

const RARITY_COLOR_TAG: Readonly<Record<ItemRarity, string>> = {
  RARE: 'gold',
  UNIQUE: 'orange',
  MAGIC: 'blue',
  NORMAL: 'silver',
};

const POB_INLINE_MOD_TAG_RE =
  /\{(?:implicit|crafted|fractured|desecrated|mutated|bloodforged|veiled|enchant|rune|bonded|unscalable|custom|tags:[^}]*|range:[^}]*|variant:[^}]*|base:[^}]*|version:[^}]*|group:[^}]*|corruptedRange:[^}]*)\}/gi;

const GGG_OPEN_TAG_RE = /^<(?:[a-zA-Z][a-zA-Z0-9_-]*(?:\([^)]*\))?|#[0-9a-fA-F]{3,8})>\{/;
const MAXROLL_STR_RGB_RE = /rgb\(\s*200\s*,\s*103\s*,\s*110\s*\)/i;
const MAXROLL_DEX_RGB_RE = /rgb\(\s*134\s*,\s*189\s*,\s*163\s*\)/i;
const MAXROLL_INT_RGB_RE = /rgb\(\s*162\s*,\s*207\s*,\s*251\s*\)/i;

/**
 * Strips PoE 2 BuildPlanner rich-text markup tags (`<m>{<red>{...}}`, `<b>{<m>{...}}`,
 * `<rgb(200, 103, 110)>{...}`) linearly in O(n) while normalizing `\r\n` to `\n`.
 */
export function stripPoe2BuildPlannerMarkup(text: string): string {
  if (!text) return '';
  const normalized = text.replace(/\r\n?/g, '\n');
  const out: string[] = [];
  const braceStack: Array<'tag' | 'literal'> = [];

  for (let i = 0; i < normalized.length; ) {
    const ch = normalized[i]!;
    if (ch === '<') {
      const match = GGG_OPEN_TAG_RE.exec(normalized.slice(i));
      if (match) {
        braceStack.push('tag');
        i += match[0].length;
        continue;
      }
    }
    if (ch === '{') {
      braceStack.push('literal');
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === '}') {
      const kind = braceStack.pop();
      if (kind !== 'tag') {
        out.push(ch);
      }
      i += 1;
      continue;
    }
    out.push(ch);
    i += 1;
  }

  return out.join('');
}

/**
 * Sanitizes a build name into a safe `.build` filename without double `.build.build` suffixes.
 */
export function sanitizePoe2BuildPlannerFilename(name: string): string {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\.build)+$/i, '')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 100)
    .trim();

  const stem = cleaned || 'webpob-build';
  return `${stem}.build`;
}

const HAS_CJK_RE = /[\u3400-\u9fff]/;

function sanitizeSegmentForGggMarkup(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(POB_INLINE_MOD_TAG_RE, '')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/[{}]/g, '')
    .trim();
}

const UNIQUE_ID = /^FourUnique/i;

// Retain the original protocol value on imported items without using it as a display name.
function plannerUniqueName(item: Item): string | undefined {
  const id = 'plannerUniqueId' in item && typeof item.plannerUniqueId === 'string' ? item.plannerUniqueId : undefined;
  if (id && item.rarity === 'UNIQUE' && (lookupUniqueNameByStableId(id, 'poe2') ?? item.baseName) === item.name) return id;
  return resolveCanonicalUniqueEn(item);
}

function resolveCanonicalUniqueEn(item: Item): string | undefined {
  if (item.rarity !== 'UNIQUE') return undefined;
  const rawName = item.name?.trim() || '';
  if (!rawName) return undefined;
  if (!HAS_CJK_RE.test(rawName)) return rawName;

  const baseHint =
    item.baseName?.trim() || item.baseNameZh?.trim() || item.baseNameZhTw?.trim() || undefined;
  return lookupUniqueNameEnFromZh(rawName, 'poe2', baseHint) ?? rawName;
}

function resolveAscendancyFlexible(
  raw: string | undefined,
): { classId: string; ascendancyId: string } | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return undefined;

  const byInternal = resolvePoe2AscendancyByInternalId(trimmed);
  if (byInternal) return byInternal;

  const lower = trimmed.toLowerCase();
  for (const [ascName, meta] of Object.entries(POE2_ALL_ASCENDANCY_META)) {
    if (ascName.toLowerCase() === lower) {
      return { classId: meta.classId, ascendancyId: ascName };
    }
  }

  const simplified = toSimplifiedZh(trimmed);
  const zhResolved = POE2_CLASS_ZH_ALIASES[trimmed] ?? POE2_CLASS_ZH_ALIASES[simplified];
  if (zhResolved) {
    const ascMeta = POE2_ALL_ASCENDANCY_META[zhResolved];
    if (ascMeta) return { classId: ascMeta.classId, ascendancyId: zhResolved };
    if (POE2_V1_CLASSES[zhResolved]) return { classId: zhResolved, ascendancyId: '' };
  }

  for (const clsName of Object.keys(POE2_V1_CLASSES)) {
    if (clsName.toLowerCase() === lower) {
      return { classId: clsName, ascendancyId: '' };
    }
  }

  return undefined;
}

function resolveAscendancyInternalId(ascendancyId: string | undefined): string | undefined {
  const trimmed = ascendancyId?.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return undefined;
  const direct = POE2_ALL_ASCENDANCY_META[trimmed]?.internalId;
  if (direct) return direct;
  const lower = trimmed.toLowerCase();
  for (const [ascName, meta] of Object.entries(POE2_ALL_ASCENDANCY_META)) {
    if (ascName.toLowerCase() === lower || meta.internalId.toLowerCase() === lower) {
      return meta.internalId;
    }
  }
  return undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const PLANNER_METADATA_ITEM_RE = /^Metadata\/Items\//i;

function looksLikePlannerPassiveArray(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const entry of value) {
    if (typeof entry === 'string') {
      if (!entry.trim()) return false;
      continue;
    }
    if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) {
      return false;
    }
  }
  return true;
}

function looksLikePlannerSkillArray(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const entry of value) {
    if (typeof entry === 'string') {
      if (!entry.trim()) return false;
      continue;
    }
    if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) {
      return false;
    }
    // Distinguish PoE 2 `.build` skills from WebPoB `SkillGroup[]` (`gems`) and GGG OAuth character skill items.
    if (
      ('gems' in entry && Array.isArray(entry.gems)) ||
      'baseType' in entry ||
      'typeLine' in entry ||
      'socketedItems' in entry ||
      'inventoryId' in entry
    ) {
      return false;
    }
  }
  return true;
}

function hasMetadataItemSkillId(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((entry) => {
    const id = typeof entry === 'string' ? entry : isPlainRecord(entry) && typeof entry.id === 'string' ? entry.id : '';
    return PLANNER_METADATA_ITEM_RE.test(id.trim());
  });
}

function looksLikePlannerSlotArray(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const entry of value) {
    if (!isPlainRecord(entry) || typeof entry.inventory_id !== 'string' || !entry.inventory_id.trim()) {
      return false;
    }
  }
  return true;
}

function isValidPoe2BuildPlannerRecord(parsed: Record<string, unknown>): boolean {
  // Reject GGG OAuth character payloads (equipment array / passives object)
  if (Array.isArray(parsed.equipment)) return false;
  if ('passives' in parsed && isPlainRecord(parsed.passives)) return false;

  // Reject WebPoB internal Build JSON
  if ('game' in parsed && 'tree' in parsed && isPlainRecord(parsed.tree)) return false;

  // Validate present section shapes strictly
  const hasPassivesKey = 'passives' in parsed && parsed.passives !== undefined;
  const hasSkillsKey = 'skills' in parsed && parsed.skills !== undefined;
  const hasSlotsKey = 'inventory_slots' in parsed && parsed.inventory_slots !== undefined;

  if (hasPassivesKey && !looksLikePlannerPassiveArray(parsed.passives)) return false;
  if (hasSkillsKey && !looksLikePlannerSkillArray(parsed.skills)) return false;
  if (hasSlotsKey && !looksLikePlannerSlotArray(parsed.inventory_slots)) return false;

  const hasNonEmptyPassives = hasPassivesKey && Array.isArray(parsed.passives) && parsed.passives.length > 0;
  const hasNonEmptySkills = hasSkillsKey && Array.isArray(parsed.skills) && parsed.skills.length > 0;
  const hasNonEmptySlots = hasSlotsKey && Array.isArray(parsed.inventory_slots) && parsed.inventory_slots.length > 0;
  const hasAnySectionKey = hasPassivesKey || hasSkillsKey || hasSlotsKey;
  const hasAnyNonEmptySection = hasNonEmptyPassives || hasNonEmptySkills || hasNonEmptySlots;

  // Reject GGG get-items / get-passive-skills payloads
  if ('character' in parsed && 'items' in parsed && !hasAnyNonEmptySection) return false;
  if ('hashes' in parsed && Array.isArray(parsed.hashes) && !hasAnyNonEmptySection) return false;

  // Reject Maxroll planner JSON
  if ('profiles' in parsed && Array.isArray(parsed.profiles) && !hasAnyNonEmptySection) return false;

  const hasName = typeof parsed.name === 'string' && parsed.name.trim().length > 0;
  const hasValidAscendancy =
    typeof parsed.ascendancy === 'string' && Boolean(resolveAscendancyFlexible(parsed.ascendancy));

  if (hasValidAscendancy) {
    return hasName || hasAnySectionKey;
  }

  if (!hasAnyNonEmptySection) return false;

  // When ascendancy is omitted and `skills` is the sole non-empty section, require at least one Metadata/Items/ ID
  // so arbitrary `{ name: "John", skills: ["TypeScript"] }` objects are rejected.
  if (hasNonEmptySkills && !hasNonEmptyPassives && !hasNonEmptySlots) {
    return hasMetadataItemSkillId(parsed.skills);
  }

  return hasName || hasNonEmptySlots || hasMetadataItemSkillId(parsed.skills);
}

/**
 * Returns `true` when `raw` is a valid PoE 2 official in-game BuildPlanner (`.build`) JSON document.
 * Rejects PoB base64 codes, PoB XML, GGG character/passives JSON, Maxroll planner payloads, and WebPoB Build JSON.
 */
export function isPoe2BuildPlannerJson(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (!isPlainRecord(parsed)) return false;

  return isValidPoe2BuildPlannerRecord(parsed);
}

function formatAttributeOverrideNote(attr: 'str' | 'dex' | 'int', locale: Locale): string {
  if (locale === 'zh-CN') {
    if (attr === 'str') return '选择力量 (+5 力量)';
    if (attr === 'dex') return '选择敏捷 (+5 敏捷)';
    return '选择智慧 (+5 智慧)';
  }
  if (locale === 'zh-TW') {
    if (attr === 'str') return '選擇力量 (+5 力量)';
    if (attr === 'dex') return '選擇敏捷 (+5 敏捷)';
    return '選擇智慧 (+5 智慧)';
  }
  if (attr === 'str') return 'Allocate Strength';
  if (attr === 'dex') return 'Allocate Dexterity';
  return 'Allocate Intelligence';
}

function resolvePlannerBaseName(item: Item, locale: Locale, canonicalUniqueEn?: string): string {
  const rawBase = item.baseName?.trim() || '';
  const catalogUniqueBaseEn =
    !rawBase && item.rarity === 'UNIQUE' && canonicalUniqueEn
      ? findPoe2UniqueByName(canonicalUniqueEn)?.b?.trim() || ''
      : '';
  const candidateForResolve =
    rawBase ||
    catalogUniqueBaseEn ||
    (item.rarity === 'NORMAL' || item.rarity === 'MAGIC' ? item.name?.trim() || '' : '');
  const resolvedEnBase = candidateForResolve
    ? resolveBaseItemName(candidateForResolve, 'poe2') ?? candidateForResolve
    : '';

  if (locale === 'en') {
    if (!candidateForResolve) return '';
    return HAS_CJK_RE.test(candidateForResolve) ? resolvedEnBase : candidateForResolve;
  }

  if (locale === 'zh-CN') {
    // Prefer official zh-CN catalog lookup before item.baseNameZh (which may hold zh-TW text from TW paste).
    if (resolvedEnBase) {
      const fromDict = getLocalizedBaseName(resolvedEnBase, 'zh-CN', 'poe2');
      if (HAS_CJK_RE.test(fromDict)) return fromDict;
    }
    if (rawBase && rawBase !== resolvedEnBase) {
      const fromRaw = getLocalizedBaseName(rawBase, 'zh-CN', 'poe2');
      if (HAS_CJK_RE.test(fromRaw)) return fromRaw;
    }
    if (item.baseNameZh?.trim() && HAS_CJK_RE.test(item.baseNameZh)) {
      return toSimplifiedZh(item.baseNameZh.trim());
    }
    if (item.rarity === 'UNIQUE' && canonicalUniqueEn) {
      const uniqueBaseZh = lookupUniqueOfficialBaseZh(canonicalUniqueEn, 'poe2');
      if (uniqueBaseZh && HAS_CJK_RE.test(uniqueBaseZh)) return toSimplifiedZh(uniqueBaseZh);
    }
    return rawBase ? (HAS_CJK_RE.test(rawBase) ? toSimplifiedZh(rawBase) : rawBase) : '';
  }

  // zh-TW
  if (item.baseNameZhTw?.trim() && HAS_CJK_RE.test(item.baseNameZhTw)) {
    return item.baseNameZhTw.trim();
  }
  if (resolvedEnBase) {
    const fromTw = getLocalizedBaseName(resolvedEnBase, 'zh-TW', 'poe2', item.baseNameZh?.trim());
    if (HAS_CJK_RE.test(fromTw)) return fromTw;
  }
  if (rawBase && rawBase !== resolvedEnBase) {
    const fromRawTw = getLocalizedBaseName(rawBase, 'zh-TW', 'poe2', item.baseNameZh?.trim());
    if (HAS_CJK_RE.test(fromRawTw)) return fromRawTw;
  }
  if (item.baseNameZh?.trim() && HAS_CJK_RE.test(item.baseNameZh)) {
    return toTraditionalZh(item.baseNameZh.trim());
  }
  if (item.rarity === 'UNIQUE' && canonicalUniqueEn) {
    const uniqueBaseZh = lookupUniqueOfficialBaseZh(canonicalUniqueEn, 'poe2');
    if (uniqueBaseZh && HAS_CJK_RE.test(uniqueBaseZh)) return toTraditionalZh(uniqueBaseZh);
  }
  return rawBase ? (HAS_CJK_RE.test(rawBase) ? toTraditionalZh(rawBase) : rawBase) : '';
}

function isUnaffixedCjkBaseName(
  candidate: string,
  enBase: string,
  cleanBase: string,
): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || !HAS_CJK_RE.test(trimmed)) return true;
  if (toSimplifiedZh(trimmed) === toSimplifiedZh(cleanBase)) return true;
  if (enBase) {
    const cnBase = getLocalizedBaseName(enBase, 'zh-CN', 'poe2');
    const twBase = getLocalizedBaseName(enBase, 'zh-TW', 'poe2');
    if (
      (HAS_CJK_RE.test(cnBase) && toSimplifiedZh(trimmed) === toSimplifiedZh(cnBase)) ||
      (HAS_CJK_RE.test(twBase) && trimmed === twBase)
    ) {
      return true;
    }
  }
  return false;
}

function resolvePlannerTitle(item: Item, locale: Locale): string {
  const rawName = item.name?.trim() || '';
  const rawBase = item.baseName?.trim() || '';
  const canonicalUniqueEn = UNIQUE_ID.test(rawName)
    ? lookupUniqueNameByStableId(rawName, 'poe2')
    : resolveCanonicalUniqueEn(item);

  const cleanBase = sanitizeSegmentForGggMarkup(
    resolvePlannerBaseName(item, locale, canonicalUniqueEn),
  );
  if (UNIQUE_ID.test(rawName) && !canonicalUniqueEn) {
    return cleanBase || uiText(locale, '未知传奇装备', 'Unknown unique item', '未知傳奇裝備');
  }
  const hasCjkBase = HAS_CJK_RE.test(cleanBase);
  const enBaseForMagic =
    resolveBaseItemName(rawBase || rawName, 'poe2') ?? (rawBase || rawName);

  let resolvedName = rawName;
  if (item.rarity === 'UNIQUE') {
    if (locale === 'en') {
      resolvedName = canonicalUniqueEn || rawName;
    } else if (locale === 'zh-CN') {
      // Prefer official zh-CN catalog lookup before item.nameZh (which may hold zh-TW text from TW paste).
      const cnUnique = canonicalUniqueEn
        ? getLocalizedUniqueName(canonicalUniqueEn, 'zh-CN', 'poe2')
        : '';
      if (cnUnique && HAS_CJK_RE.test(cnUnique)) {
        resolvedName = cnUnique;
      } else if (item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)) {
        resolvedName = toSimplifiedZh(item.nameZh.trim());
      } else if (HAS_CJK_RE.test(rawName)) {
        resolvedName = toSimplifiedZh(rawName);
      }
    } else {
      // zh-TW
      if (item.nameZhTw?.trim() && HAS_CJK_RE.test(item.nameZhTw)) {
        resolvedName = item.nameZhTw.trim();
      } else if (canonicalUniqueEn) {
        const twUnique = getLocalizedUniqueName(
          canonicalUniqueEn,
          'zh-TW',
          'poe2',
          item.nameZh?.trim(),
        );
        if (HAS_CJK_RE.test(twUnique)) {
          resolvedName = twUnique;
        } else if (item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)) {
          resolvedName = toTraditionalZh(item.nameZh.trim());
        } else if (HAS_CJK_RE.test(rawName)) {
          resolvedName = toTraditionalZh(rawName);
        }
      } else if (item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)) {
        resolvedName = toTraditionalZh(item.nameZh.trim());
      } else if (HAS_CJK_RE.test(rawName)) {
        resolvedName = toTraditionalZh(rawName);
      }
    }
  } else if (item.rarity === 'NORMAL') {
    if (cleanBase) {
      resolvedName = cleanBase;
    } else if (locale === 'zh-CN' && HAS_CJK_RE.test(rawName)) {
      resolvedName = toSimplifiedZh(rawName);
    } else if (locale === 'zh-TW' && HAS_CJK_RE.test(rawName)) {
      resolvedName = toTraditionalZh(rawName);
    }
  } else if (item.rarity === 'MAGIC') {
    if (locale === 'en') {
      if (HAS_CJK_RE.test(rawName) && cleanBase && !HAS_CJK_RE.test(cleanBase)) {
        resolvedName = cleanBase;
      }
    } else if (locale === 'zh-CN') {
      const cjkCandidate =
        item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)
          ? item.nameZh.trim()
          : HAS_CJK_RE.test(rawName)
            ? rawName
            : '';
      if (hasCjkBase && isUnaffixedCjkBaseName(cjkCandidate, enBaseForMagic, cleanBase)) {
        resolvedName = cleanBase;
      } else if (cjkCandidate) {
        resolvedName = toSimplifiedZh(cjkCandidate);
      } else if (hasCjkBase) {
        resolvedName = cleanBase;
      }
    } else {
      // zh-TW
      const cjkCandidate =
        item.nameZhTw?.trim() && HAS_CJK_RE.test(item.nameZhTw)
          ? item.nameZhTw.trim()
          : item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)
            ? item.nameZh.trim()
            : HAS_CJK_RE.test(rawName)
              ? rawName
              : '';
      if (hasCjkBase && isUnaffixedCjkBaseName(cjkCandidate, enBaseForMagic, cleanBase)) {
        resolvedName = cleanBase;
      } else if (cjkCandidate) {
        resolvedName = toTraditionalZh(cjkCandidate);
      } else if (hasCjkBase) {
        resolvedName = cleanBase;
      }
    }
  } else {
    // RARE (or unknown)
    if (locale === 'en') {
      if (HAS_CJK_RE.test(rawName) && cleanBase && !HAS_CJK_RE.test(cleanBase)) {
        resolvedName = cleanBase;
      }
    } else if (locale === 'zh-CN') {
      if (item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)) {
        resolvedName = toSimplifiedZh(item.nameZh.trim());
      } else if (HAS_CJK_RE.test(rawName)) {
        resolvedName = toSimplifiedZh(rawName);
      } else if (hasCjkBase) {
        resolvedName = cleanBase;
      }
    } else if (locale === 'zh-TW') {
      if (item.nameZhTw?.trim() && HAS_CJK_RE.test(item.nameZhTw)) {
        resolvedName = item.nameZhTw.trim();
      } else if (item.nameZh?.trim() && HAS_CJK_RE.test(item.nameZh)) {
        resolvedName = toTraditionalZh(item.nameZh.trim());
      } else if (HAS_CJK_RE.test(rawName)) {
        resolvedName = toTraditionalZh(rawName);
      } else if (hasCjkBase) {
        resolvedName = cleanBase;
      }
    }
  }

  const cleanName = sanitizeSegmentForGggMarkup(resolvedName || cleanBase || 'Item');
  const shouldOmitParentheticalBase =
    !cleanBase ||
    cleanBase.toLowerCase() === cleanName.toLowerCase() ||
    (item.rarity === 'MAGIC' && cleanName.toLowerCase().includes(cleanBase.toLowerCase()));
  return shouldOmitParentheticalBase ? cleanName : `${cleanName} (${cleanBase})`;
}

function resolvePlannerRuneName(rawRune: string, locale: Locale): string {
  const clean = sanitizeSegmentForGggMarkup(rawRune);
  if (!clean) return '';
  const canonicalEn = resolvePoe2RuneNameToEn(clean) || clean;
  if (locale === 'en') return canonicalEn;

  const exactCn = Object.hasOwn(POE2_RUNE_ZH_CN_NAMES, canonicalEn)
    ? POE2_RUNE_ZH_CN_NAMES[canonicalEn]
    : undefined;
  if (locale === 'zh-CN') {
    if (exactCn) return exactCn;
    const legacyCn = lookupPoe2LegacyRuneName(canonicalEn, 'zh-CN');
    if (legacyCn) return legacyCn;
    const baseCn = getLocalizedBaseName(canonicalEn, 'zh-CN', 'poe2');
    if (HAS_CJK_RE.test(baseCn)) return baseCn;
    return HAS_CJK_RE.test(clean) ? toSimplifiedZh(clean) : clean;
  }

  // zh-TW
  const legacyTw = lookupPoe2LegacyRuneName(canonicalEn, 'zh-TW');
  if (legacyTw) return legacyTw;
  const baseTw = getLocalizedBaseName(canonicalEn, 'zh-TW', 'poe2', exactCn);
  if (HAS_CJK_RE.test(baseTw)) return baseTw;
  if (exactCn) return toTraditionalZh(exactCn);
  return HAS_CJK_RE.test(clean) ? toTraditionalZh(clean) : clean;
}

export function formatPoe2BuildPlannerItemHint(item: Item, locale: Locale): string {
  return formatItemHintAdditionalText(item, locale);
}

function formatItemHintAdditionalText(item: Item, locale: Locale): string {
  const color = RARITY_COLOR_TAG[item.rarity] ?? 'silver';
  const titleText = resolvePlannerTitle(item, locale);
  const lines: string[] = [`<${color}>{${titleText}}`];

  if (item.runes && item.runes.length > 0) {
    const cleanRunes = item.runes
      .map((r) => resolvePlannerRuneName(r, locale))
      .filter(Boolean);
    if (cleanRunes.length > 0) {
      const runePrefix = locale === 'zh-CN' ? '符文：' : locale === 'zh-TW' ? '符文：' : 'Runes: ';
      lines.push(`<grey>{${runePrefix}${cleanRunes.join(', ')}}`);
    }
  }

  const activeVariant = item.variant ?? item.selectedVariant;
  const modLines: string[] = [];
  for (const rawEntry of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
    if (typeof rawEntry !== 'string') continue;
    for (const rawLine of rawEntry.split(/\r?\n/)) {
      if (!isVariantActiveForItem(rawLine, activeVariant)) continue;
      const preClean = sanitizeSegmentForGggMarkup(rawLine);
      if (!preClean) continue;
      const cleanLine =
        locale === 'en'
          ? preClean
          : sanitizeSegmentForGggMarkup(localizeStatLine(preClean, locale, 'poe2'));
      if (cleanLine) modLines.push(cleanLine);
    }
  }
  if (modLines.length > 0) {
    lines.push(`<grey>{${modLines.join('\n')}}`);
  }

  return lines.join('\n');
}

function formatGemLevelQuality(level: number, quality: number, locale: Locale = 'en'): string {
  const lv = Math.max(1, Math.trunc(Number.isFinite(level) ? level : 1));
  const q = Math.max(0, Math.trunc(Number.isFinite(quality) ? quality : 0));
  if (locale === 'zh-CN') {
    return q > 0 ? `${lv}级 · ${q}%品质` : `${lv}级`;
  }
  if (locale === 'zh-TW') {
    return q > 0 ? `${lv}級 · ${q}%品質` : `${lv}級`;
  }
  return q > 0 ? `Level ${lv}, ${q}% Quality` : `Level ${lv}`;
}

function isMetaGem(def: GemDefinition): boolean {
  return (
    def.gemType?.toLowerCase() === 'meta' ||
    def.tags.some((tag) => tag.toLowerCase() === 'meta')
  );
}

function sanitizePlannerMetaLabel(raw: string | undefined): string {
  if (!raw) return '';
  return sliceUtf16Safe(
    stripPoe2ClientKeyMarkup(raw).replace(/\r\n?/g, ' ').trim(),
    POE2_PLANNER_MAX_META_LENGTH,
  ).trim();
}

function sanitizePlannerText(raw: string, maxLength = POE2_PLANNER_MAX_TEXT_LENGTH): string {
  return truncatePoe2PlannerRichText(raw, maxLength);
}

/**
 * Exports a PoE 2 `Build` into the official in-game PoE 2 BuildPlanner `.build` JSON format.
 */
export function exportBuildToPoe2BuildPlanner(
  build: Build,
  options?: Poe2BuildPlannerExportOptions,
): Poe2BuildPlannerExportResult {
  if (build.game !== 'poe2') {
    throw new Error('PoE 2 BuildPlanner (.build) export only supports Path of Exile 2 builds.');
  }

  const locale: Locale = options?.locale ?? 'en';
  const warnings: Poe2BuildPlannerWarning[] = [];
  const exportUnique = (item: Item, jewel = false) => {
    const id = plannerUniqueName(item);
    if (id && UNIQUE_ID.test(id) && !lookupUniqueNameByStableId(id, 'poe2')) {
      warnings.push({
        code: jewel ? 'unknown_unique_jewel' : 'unknown_unique_item',
        message: {
          en: 'Unknown unique item. The hint shows its base type.',
          zh: '未识别的传奇物品，提示中显示其底材名称。',
          zhTw: '未識別的傳奇物品，提示中顯示其基底名稱。',
        },
      });
    }
    return id;
  };
  const planner = build.poe2Planner;
  const name =
    sanitizePlannerMetaLabel(options?.name) ||
    sanitizePlannerMetaLabel(planner?.name) ||
    sanitizePlannerMetaLabel(build.name) ||
    'WebPoB Build';
  const author =
    sanitizePlannerMetaLabel(options?.author !== undefined ? options.author : planner?.author) || undefined;
  const link = (options?.link ?? '').trim() || undefined;
  const rawDesc = options?.description !== undefined ? options.description : planner?.description;
  const description = sanitizePlannerText(rawDesc ?? '');
  const ascendancy = resolveAscendancyInternalId(build.ascendancyId);
  const includeItemHints = options?.includeItemHints !== false;

  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const classStartSet = new Set<number>(Object.values(tree.classStartNodeIds));

  const canon = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const sharedSet = new Set((build.tree.allocatedNodeIds ?? []).map(canon));
  const ws1Set = new Set((build.tree.weaponSet1NodeIds ?? []).map(canon));
  const ws2Set = new Set((build.tree.weaponSet2NodeIds ?? []).map(canon));
  const ws3Set = new Set((build.tree.weaponSet3NodeIds ?? []).map(canon));
  const allAllocated = new Set<number>([...sharedSet, ...ws1Set, ...ws2Set, ...ws3Set]);

  const orderedNodeIds: number[] = [];
  const seenExportNodes = new Set<number>();
  const pushOrdered = (rawIds: readonly number[] | undefined, requireAllocated: boolean) => {
    if (!rawIds) return;
    for (const rawId of rawIds) {
      const id = canon(rawId);
      if (seenExportNodes.has(id)) continue;
      if (requireAllocated && !allAllocated.has(id)) continue;
      seenExportNodes.add(id);
      orderedNodeIds.push(id);
    }
  };

  pushOrdered(build.tree.allocationOrder, true);
  pushOrdered(build.tree.ascendancyAllocationOrder, true);
  pushOrdered(build.tree.allocatedNodeIds, false);
  pushOrdered(build.tree.weaponSet1NodeIds, false);
  pushOrdered(build.tree.weaponSet2NodeIds, false);
  pushOrdered(build.tree.weaponSet3NodeIds, false);

  const passives: Poe2BuildPlannerPassiveObject[] = [];
  let skippedPassives = 0;

  for (const nodeId of orderedNodeIds) {
    if (nodeId >= 65536) {
      skippedPassives += 1;
      continue;
    }
    const node = tree.nodes[nodeId];
    if (!node) {
      skippedPassives += 1;
      continue;
    }
    if (node.kind === 'start' || classStartSet.has(nodeId)) {
      continue;
    }
    if (!node.stringId) {
      skippedPassives += 1;
      continue;
    }

    const isShared = sharedSet.has(nodeId) && !node.isOnlyWeaponSet;
    const weaponSet = isShared
      ? undefined
      : ws1Set.has(nodeId)
        ? 1
        : ws2Set.has(nodeId)
          ? 2
          : ws3Set.has(nodeId)
            ? 3
            : undefined;

    const noteParts: string[] = [];
    const attrOverride = build.tree.attributeOverrides?.[nodeId];
    if (attrOverride) {
      noteParts.push(formatAttributeOverrideNote(attrOverride, locale));
    }

    const masteryVal = build.tree.masteryEffects?.[nodeId];
    if (masteryVal && node.variantEffects?.length) {
      const selectedVariant = getSelectedPassiveVariantEffect(node, masteryVal);
      if (selectedVariant) {
        const variantLabel =
          locale === 'zh-CN'
            ? selectedVariant.name.zh || selectedVariant.name.en
            : locale === 'zh-TW'
              ? selectedVariant.name.zhTw || selectedVariant.name.zh || selectedVariant.name.en
              : selectedVariant.name.en;
        // Goddess of Justice has two identically named options. Use the
        // localized stat as the portable option hint in this case.
        const ambiguous = node.variantEffects.some(effect =>
          effect.id !== selectedVariant.id && effect.name.en === selectedVariant.name.en);
        const stats = locale === 'zh-CN' ? selectedVariant.statsZh : locale === 'zh-TW' ? selectedVariant.statsZhTw : undefined;
        const safeVariant = sanitizeSegmentForGggMarkup(ambiguous ? (stats ?? selectedVariant.stats).join(' / ') : variantLabel);
        if (safeVariant) {
          const optionPrefix =
            locale === 'zh-CN' ? '选项：' : locale === 'zh-TW' ? '選項：' : 'Option: ';
          noteParts.push(`${optionPrefix}<blue>{${safeVariant}}`);
        }
      }
    }

    let uniqueName: string | undefined;
    const socketedItemId = build.tree.socketedJewels?.[nodeId];
    if (socketedItemId) {
      const jewelItem = build.items[socketedItemId];
      if (jewelItem) {
        uniqueName = exportUnique(jewelItem, true);
        noteParts.push(formatItemHintAdditionalText(jewelItem, locale));
      }
    }

    passives.push({
      id: node.stringId,
      ...(weaponSet !== undefined ? { weapon_set: weaponSet } : {}),
      ...(uniqueName ? { unique_name: uniqueName } : {}),
      ...(noteParts.length > 0 ? { additional_text: noteParts.join('\n') } : {}),
    });
  }

  const skills: Poe2BuildPlannerSkillObject[] = [];
  let skillCount = 0;
  let supportCount = 0;
  let skippedGems = 0;
  const removedGemsById = new Map<string, GemDefinition>();

  for (const group of build.skills) {
    if (group.enabled === false) continue;

    const resolvedActives: Array<{ gem: GemInstance; def: GemDefinition }> = [];
    const resolvedSupports: Array<{ gem: GemInstance; def: GemDefinition }> = [];
    let preferredActive: { gem: GemInstance; def: GemDefinition } | undefined;
    let activeIndex = 0;

    for (const gem of group.gems) {
      if (gem.enabled === false) continue;
      const def =
        getGemById('poe2', gem.gemId, tree.version) ??
        resolveGemFromPobRef('poe2', { gemId: gem.gemId });
      if (!def) {
        skippedGems += 1;
        continue;
      }
      // The selected active index refers to the original resolved active order.
      if (def.category === 'active') activeIndex += 1;
      if (def.legacyRemoved === true) {
        skippedGems += 1;
        removedGemsById.set(def.id, def);
        continue;
      }
      if (def.internalOnly === true) {
        skippedGems += 1;
        continue;
      }
      if (def.category === 'active') {
        const entry = { gem, def };
        resolvedActives.push(entry);
        if (activeIndex === group.mainActiveSkillIndex) preferredActive = entry;
      } else {
        resolvedSupports.push({ gem, def });
      }
    }

    if (resolvedActives.length === 0) continue;

    let primaryEntry: { gem: GemInstance; def: GemDefinition } | undefined;
    const secondaryActives: Array<{ gem: GemInstance; def: GemDefinition }> = [];

    const metaIdx = resolvedActives.findIndex(
      (entry) => Boolean(entry.def.gameId) && isMetaGem(entry.def),
    );
    if (resolvedActives.length > 1 && metaIdx !== -1) {
      primaryEntry = resolvedActives[metaIdx];
      secondaryActives.push(...resolvedActives.filter((_, i) => i !== metaIdx));
    } else {
      primaryEntry = preferredActive?.def.gameId
        ? preferredActive
        : resolvedActives.find((entry) => Boolean(entry.def.gameId));
    }

    if (!primaryEntry?.def.gameId) {
      skippedGems += 1;
      continue;
    }

    const supportSkills: Poe2BuildPlannerSupport[] = [];
    for (const extraActive of secondaryActives) {
      if (!extraActive.def.gameId) {
        skippedGems += 1;
        continue;
      }
      const lv = Math.max(1, Math.trunc(extraActive.gem.level || 1));
      const q = Math.max(0, Math.trunc(extraActive.gem.quality || 0));
      supportSkills.push({
        id: extraActive.def.gameId,
        additional_text: formatGemLevelQuality(lv, q, locale),
      });
      supportCount += 1;
    }

    for (const sup of resolvedSupports) {
      if (!sup.def.gameId) {
        skippedGems += 1;
        continue;
      }
      const lv = Math.max(1, Math.trunc(sup.gem.level || 1));
      const q = Math.max(0, Math.trunc(sup.gem.quality || 0));
      if (lv === 1 && q === 0) {
        supportSkills.push(sup.def.gameId);
      } else {
        supportSkills.push({
          id: sup.def.gameId,
          additional_text: formatGemLevelQuality(lv, q, locale),
        });
      }
      supportCount += 1;
    }

    skills.push({
      id: primaryEntry.def.gameId,
      additional_text: formatGemLevelQuality(primaryEntry.gem.level, primaryEntry.gem.quality, locale),
      ...(supportSkills.length > 0 ? { support_skills: supportSkills } : {}),
    });
    skillCount += 1;
  }

  const removedGems = [...removedGemsById.values()];
  if (removedGems.length > 0) {
    const namesEn = removedGems.map(gem => gem.name.en).join(', ');
    const namesZh = removedGems.map(gem => gem.name.zh || gem.name.en).join('、');
    const namesZhTw = removedGems.map(gem => gem.name.zhTw || toTraditionalZh(gem.name.zh) || gem.name.en).join('、');
    warnings.push({
      code: 'removed_v1_gem',
      message: {
        en: `Skipped gem(s) removed in PoE 2 1.0 from .build export: ${namesEn}.`,
        zh: `导出 .build 时已跳过 PoE 2 1.0 已移除的宝石：${namesZh}。`,
        zhTw: `匯出 .build 時已略過 PoE 2 1.0 已移除的寶石：${namesZhTw}。`,
      },
    });
  }

  const inventorySlots: Poe2BuildPlannerInventorySlot[] = [];
  if (includeItemHints) {
    for (const mapping of EXPORT_SLOT_MAP) {
      const rawSlotNote = options?.slotNotes && Object.hasOwn(options.slotNotes, mapping.slot)
        ? options.slotNotes[mapping.slot]
        : planner?.slotNotes?.[mapping.slot];
      const slotNote = rawSlotNote?.text
        ? { ...rawSlotNote, text: sanitizePlannerText(rawSlotNote.text, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH) }
        : undefined;
      const itemId = build.equipped[mapping.slot];
      const item = itemId ? build.items[itemId] : undefined;
      const autoHint = item ? formatItemHintAdditionalText(item, locale) : undefined;
      const additionalText = combinePoe2PlannerSlotHint(autoHint, slotNote);
      if (!item && !additionalText) continue;

      const uniqueName = item ? exportUnique(item) : undefined;

      inventorySlots.push({
        inventory_id: mapping.inventory_id,
        slot_x: mapping.slot_x,
        slot_y: 0,
        ...(uniqueName ? { unique_name: uniqueName } : {}),
        ...(additionalText ? { additional_text: additionalText } : {}),
      });
    }
  }

  const file: Poe2BuildPlannerFile = {
    name,
    ...(author ? { author } : {}),
    ...(link ? { link } : {}),
    ...(description ? { description } : {}),
    ...(ascendancy ? { ascendancy } : {}),
    passives,
    skills,
    ...(inventorySlots.length > 0 ? { inventory_slots: inventorySlots } : {}),
  };

  const json = `${JSON.stringify(file, null, 2)}\n`;
  const filename = sanitizePoe2BuildPlannerFilename(name);

  return {
    file,
    json,
    filename,
    warnings,
    stats: {
      passiveCount: passives.length,
      skippedPassives,
      skillCount,
      supportCount,
      skippedGems,
      slotCount: inventorySlots.length,
    },
  };
}

// =============================================================================
// Import helpers
// =============================================================================

interface TreeStringIdIndex {
  byExact: Map<string, number>;
  byLower: Map<string, number>;
}

function buildTreeStringIdIndex(tree: PassiveTreeData): TreeStringIdIndex {
  const byExact = new Map<string, number>();
  const byLower = new Map<string, number>();

  for (const node of Object.values(tree.nodes)) {
    const sid = node.stringId?.trim();
    if (!sid) continue;
    const canonId = resolveCanonicalPassiveNodeId(tree, node.id);
    const sidLower = sid.toLowerCase();

    if (!byExact.has(sid) || !node.isClassOptionShadow) {
      byExact.set(sid, canonId);
    }
    if (!byLower.has(sidLower) || !node.isClassOptionShadow) {
      byLower.set(sidLower, canonId);
    }
  }

  return { byExact, byLower };
}

function lookupNodeByStringId(index: TreeStringIdIndex, rawId: string): number | undefined {
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  return index.byExact.get(trimmed) ?? index.byLower.get(trimmed.toLowerCase());
}

function extractRawPassiveIds(passives: readonly Poe2BuildPlannerPassive[] | undefined): string[] {
  if (!Array.isArray(passives)) return [];
  const ids = new Set<string>();
  for (const entry of passives) {
    const raw = typeof entry === 'string' ? entry : isPlainRecord(entry) && typeof entry.id === 'string' ? entry.id : '';
    const trimmed = raw.trim();
    if (trimmed) ids.add(trimmed);
  }
  return [...ids];
}

function selectPoe2TreeForImport(
  rawPassiveIds: readonly string[],
  targetTreeVersion?: string,
): PassiveTreeData {
  if (targetTreeVersion?.trim()) {
    return getTreeForGame('poe2', targetTreeVersion.trim());
  }

  const candidateVersions: string[] = [];
  if (hasOfficialTreeLoaded('poe2', '1_0')) candidateVersions.push('1_0');
  if (hasOfficialTreeLoaded('poe2', '0_5')) candidateVersions.push('0_5');
  for (const loaded of getLoadedTreeVersions('poe2')) {
    if (!candidateVersions.includes(loaded)) candidateVersions.push(loaded);
  }

  if (candidateVersions.length === 0) {
    return getTreeForGame('poe2');
  }
  if (rawPassiveIds.length === 0 || candidateVersions.length === 1) {
    return getTreeForGame('poe2', candidateVersions[0]);
  }

  let bestTree = getTreeForGame('poe2', candidateVersions[0]);
  let bestScore = -1;

  for (const version of candidateVersions) {
    const tree = getTreeForGame('poe2', version);
    const index = buildTreeStringIdIndex(tree);
    let score = 0;
    for (const sid of rawPassiveIds) {
      if (lookupNodeByStringId(index, sid) !== undefined) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestTree = tree;
    }
  }

  return bestTree;
}

function parseLevelInterval(raw: unknown): [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined;
  const a = Number(raw[0]);
  const b = Number(raw[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  return [Math.min(a, b), Math.max(a, b)];
}

function collectMaxIntervalEnd(file: Poe2BuildPlannerFile): number | undefined {
  let maxEnd: number | undefined;
  const record = (raw: unknown) => {
    const iv = parseLevelInterval(raw);
    if (iv) {
      maxEnd = maxEnd === undefined ? iv[1] : Math.max(maxEnd, iv[1]);
    }
  };
  if (Array.isArray(file.passives)) {
    for (const entry of file.passives) {
      if (isPlainRecord(entry)) record(entry.level_interval);
    }
  }
  if (Array.isArray(file.skills)) {
    for (const entry of file.skills) {
      if (!isPlainRecord(entry)) continue;
      record(entry.level_interval);
      if (Array.isArray(entry.support_skills)) {
        for (const sup of entry.support_skills) {
          if (isPlainRecord(sup)) record(sup.level_interval);
        }
      }
    }
  }
  if (Array.isArray(file.inventory_slots)) {
    for (const entry of file.inventory_slots) {
      if (isPlainRecord(entry)) record(entry.level_interval);
    }
  }
  return maxEnd;
}

function filterEntriesByLevelInterval<T>(
  entries: readonly T[] | undefined,
  getInterval: (entry: T) => [number, number] | undefined,
  targetLevel: number | undefined,
): { active: T[]; maxEnd: number | undefined } {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { active: [], maxEnd: undefined };
  }

  let maxEnd: number | undefined;
  for (const entry of entries) {
    const iv = getInterval(entry);
    if (iv) {
      maxEnd = maxEnd === undefined ? iv[1] : Math.max(maxEnd, iv[1]);
    }
  }

  if (targetLevel !== undefined && Number.isFinite(targetLevel)) {
    const target = Math.max(0, Math.min(100, Math.trunc(targetLevel)));
    return {
      active: entries.filter((entry) => {
        const iv = getInterval(entry);
        return !iv || (iv[0] <= target && target <= iv[1]);
      }),
      maxEnd,
    };
  }

  if (maxEnd === undefined) {
    return { active: [...entries], maxEnd: undefined };
  }

  const effectiveLevel = Math.min(100, Math.max(0, Math.trunc(maxEnd)));
  const filtered = entries.filter((entry) => {
    const iv = getInterval(entry);
    return !iv || (iv[0] <= effectiveLevel && effectiveLevel <= iv[1]);
  });

  return {
    active: filtered.length > 0 ? filtered : [...entries],
    maxEnd,
  };
}

function stripNextNodeLines(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !/^(?:-\s*)?next\s+node\s*:/i.test(stripPoe2BuildPlannerMarkup(line).trim()))
    .join('\n');
}

function isAttributeTravelNode(node: PassiveNode | undefined): boolean {
  if (!node) return false;
  return (
    node.name.en === 'Attribute' ||
    node.stats.some((stat) => /any Attribute/i.test(stat))
  );
}

function parseAttributeOverrideFromNote(
  node: PassiveNode | undefined,
  rawNote: string | undefined,
): 'str' | 'dex' | 'int' | undefined {
  if (!rawNote?.trim() || !isAttributeTravelNode(node)) return undefined;

  const filteredRaw = stripNextNodeLines(rawNote);
  if (!filteredRaw.trim()) return undefined;

  // 1. Maxroll RGB tags on the node's own Option line (never the Next node line).
  const hasStrRgb = MAXROLL_STR_RGB_RE.test(filteredRaw);
  const hasDexRgb = MAXROLL_DEX_RGB_RE.test(filteredRaw);
  const hasIntRgb = MAXROLL_INT_RGB_RE.test(filteredRaw);
  const rgbCount = Number(hasStrRgb) + Number(hasDexRgb) + Number(hasIntRgb);
  if (rgbCount === 1) {
    if (hasStrRgb) return 'str';
    if (hasDexRgb) return 'dex';
    return 'int';
  }

  // 2. Multilingual text patterns (EN / zh-CN / zh-TW).
  const stripped = stripPoe2BuildPlannerMarkup(filteredRaw);
  const hasStrText = /\bStrength\b|力量/i.test(stripped);
  const hasDexText = /\bDexterity\b|敏捷/i.test(stripped);
  const hasIntText = /\bIntelligence\b|智慧|智力/i.test(stripped);
  const textCount = Number(hasStrText) + Number(hasDexText) + Number(hasIntText);
  if (textCount === 1) {
    if (hasStrText) return 'str';
    if (hasDexText) return 'dex';
    return 'int';
  }

  return undefined;
}

function parseVariantEffectFromNote(
  node: PassiveNode | undefined,
  rawNote: string | undefined,
): string | undefined {
  if (!node?.variantEffects?.length || !rawNote?.trim()) return undefined;

  const filteredRaw = stripNextNodeLines(rawNote);
  const stripped = stripPoe2BuildPlannerMarkup(filteredRaw).trim();
  if (!stripped) return undefined;

  // 1. Explicit `Option:` / `选项：` / `選項：` block (Maxroll / WebPoB export format).
  const optionMatch = /(?:^|\n)\s*(?:Option|选项|選項)\s*[:：]\s*([^\n]+(?:\n[^\n]+)*)/i.exec(stripped);
  if (optionMatch?.[1]) {
    const firstNonEmptyLine = optionMatch[1]
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    if (firstNonEmptyLine) {
      const cleaned = firstNonEmptyLine
        .replace(/\s+is\s+recommended\.?$/i, '')
        .replace(/\s+recommended\.?$/i, '')
        .trim();
      const slashParts = cleaned
        .split(/\s*\/\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      const matched = matchPassiveVariantEffect(node.variantEffects, {
        name: cleaned,
        statLists: slashParts.length > 0 ? [slashParts] : undefined,
      });
      if (matched) return String(matched.id);
    }
  }

  // 2. Quoted or localized choice mentions (e.g., `選擇「沙丘之沙」` in community guides).
  const quotedCandidates: string[] = [];
  for (const m of stripped.matchAll(/[「『"“]([^」』"”\n]{2,80})[」』"”]/g)) {
    if (m[1]?.trim()) quotedCandidates.push(m[1].trim());
  }

  for (const candidate of quotedCandidates) {
    const direct = matchPassiveVariantEffect(node.variantEffects, { name: candidate });
    if (direct) return String(direct.id);

    const candLower = candidate.toLowerCase();
    const candSim = toSimplifiedZh(candLower).toLowerCase();
    const skillGrantMatches = node.variantEffects.filter((effect) =>
      [...(effect.stats ?? []), ...(effect.statsZh ?? []), ...(effect.statsZhTw ?? [])].some((line) => {
        const cleanLine = line.trim().toLowerCase();
        const simLine = toSimplifiedZh(cleanLine).toLowerCase();
        return (
          cleanLine === candLower ||
          simLine === candSim ||
          cleanLine.endsWith(`: ${candLower}`) ||
          cleanLine.endsWith(`：${candLower}`) ||
          simLine.endsWith(`：${candSim}`)
        );
      }),
    );
    if (skillGrantMatches.length === 1) {
      return String(skillGrantMatches[0]!.id);
    }
  }

  // 3. Unique direct variant name substring fallback on non-Next-node note text.
  const strippedLower = stripped.toLowerCase();
  const strippedSim = toSimplifiedZh(strippedLower).toLowerCase();
  const substringMatches = node.variantEffects.filter((effect) =>
    [effect.name.en, effect.name.zh, effect.name.zhTw].some((label) => {
      const clean = label?.trim().toLowerCase();
      if (!clean || clean.length < 3) return false;
      return strippedLower.includes(clean) || strippedSim.includes(toSimplifiedZh(clean).toLowerCase());
    }),
  );
  if (substringMatches.length === 1) {
    return String(substringMatches[0]!.id);
  }

  return undefined;
}

function findPoe2UniqueByName(rawName: string): CompactUniqueEntry | undefined {
  const trimmed = rawName.trim();
  if (!trimmed) return undefined;

  const uniques = getUniquesForGame('poe2');
  const lower = (lookupUniqueNameByStableId(trimmed, 'poe2') ?? trimmed).toLowerCase();
  const exact = uniques.find(
    (entry) =>
      entry.en.toLowerCase() === lower ||
      entry.zh?.toLowerCase() === lower ||
      entry.zhTw?.toLowerCase() === lower,
  );
  if (exact) return exact;

  const enFromZh = lookupUniqueNameEnFromZh(trimmed, 'poe2');
  if (enFromZh) {
    const enLower = enFromZh.toLowerCase();
    return uniques.find((entry) => entry.en.toLowerCase() === enLower);
  }

  return undefined;
}

function extractFallbackUniqueModLines(additionalText: string | undefined): string[] {
  if (!additionalText?.trim()) return [];
  const stripped = stripPoe2BuildPlannerMarkup(additionalText).trim();
  if (!stripped) return [];

  // Look for Maxroll/GGG Stat Priority separator block if present.
  const sepIdx = stripped.search(/\n-{3,}\n/);
  if (sepIdx === -1) return [];

  const body = stripped.slice(sepIdx).replace(/^\n-{3,}\n/, '').trim();
  if (!body) return [];

  const lines: string[] = [];
  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const isNumbered = /^\d+\.\s+/.test(trimmed);
    const cleaned = trimmed
      .replace(/^\d+\.\s+/, '')
      .replace(/\s*\(local\)\s*$/i, '')
      .trim();
    if (!cleaned || /^#/.test(cleaned) || /#/.test(cleaned)) continue;
    if (!isNumbered && lines.length > 0 && /^[a-z]/.test(cleaned)) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${cleaned}`;
    } else {
      lines.push(cleaned);
    }
  }
  return lines;
}

function isNonQualitySlot(slot: EquipmentSlotId | 'Any'): boolean {
  return (
    slot === 'Amulet' ||
    slot === 'Ring 1' ||
    slot === 'Ring 2' ||
    slot === 'Ring 3' ||
    slot === 'Belt' ||
    slot === 'Flask 1' ||
    slot === 'Flask 2' ||
    slot.startsWith('Charm ') ||
    slot === 'Any'
  );
}

function synthesizeUniqueItemForPlanner(
  rawUniqueName: string,
  catalogEntry: CompactUniqueEntry | undefined,
  slot: EquipmentSlotId | 'Any',
  itemId: string,
  additionalText?: string,
): Item {
  const protocol = UNIQUE_ID.test(rawUniqueName) ? { plannerUniqueId: rawUniqueName } : {};
  if (catalogEntry) {
    const base = getBaseItemStats(catalogEntry.b, 0, 'poe2');
    const item = buildItemViaCanonicalPipeline({
      game: 'poe2',
      id: itemId,
      rarity: 'UNIQUE',
      name: catalogEntry.en,
      ...(catalogEntry.zh ? { nameZh: catalogEntry.zh } : {}),
      ...(catalogEntry.zhTw ? { nameZhTw: catalogEntry.zhTw } : {}),
      baseName: catalogEntry.b,
      ...(catalogEntry.bz ? { baseNameZh: catalogEntry.bz } : {}),
      ...(catalogEntry.bzTw ? { baseNameZhTw: catalogEntry.bzTw } : {}),
      slotType: slot,
      quality: isNonQualitySlot(slot) ? 0 : 20,
      ...(catalogEntry.sk ? { sockets: catalogEntry.sk } : {}),
      ...(catalogEntry.corrupted ? { corrupted: true } : {}),
      implicitMods: catalogEntry.i ?? [],
      explicitMods: catalogEntry.e ?? [],
      ...(base?.weapon ? { weaponStats: { ...base.weapon } } : {}),
      ...(base?.armour ? { armourStats: { ...base.armour } } : {}),
      localStatsPrecomputed: false,
    });
    return { ...item, ...protocol };
  }

  const knownName = lookupUniqueNameByStableId(rawUniqueName, 'poe2');
  // Loreweave has a client identity but no compact mod template.
  const fallbackBase = knownName === 'Loreweave' ? 'Ornate Ringmail' : FALLBACK_BASE_BY_SLOT[slot] ?? 'Item';
  const canonicalEn = knownName ?? (protocol.plannerUniqueId ? fallbackBase :
    lookupUniqueNameEnFromZh(rawUniqueName.trim(), 'poe2') ?? rawUniqueName.trim());
  const nameZh = lookupUniqueNameZh(canonicalEn, 'poe2');
  const nameZhTw = lookupUniqueNameZhTw(canonicalEn, 'poe2');
  const explicitMods = extractFallbackUniqueModLines(additionalText);

  const item = buildItemViaCanonicalPipeline({
    game: 'poe2',
    id: itemId,
    rarity: 'UNIQUE',
    name: canonicalEn,
    ...(nameZh ? { nameZh } : {}),
    ...(nameZhTw ? { nameZhTw } : {}),
    baseName: fallbackBase,
    slotType: slot,
    quality: 0,
    explicitMods,
    localStatsPrecomputed: false,
  });
  return { ...item, ...protocol };
}

function resolvePoe2PlannerGem(rawId: string, treeVersion: string): GemDefinition | undefined {
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;

  const direct = getGemById('poe2', trimmed, treeVersion);
  if (direct) return direct;

  const tail = trimmed.split('/').pop()?.trim();
  if (tail && tail !== trimmed) {
    const byTail = getGemById('poe2', tail, treeVersion);
    if (byTail) return byTail;
  }

  const viaPobRef = resolveGemFromPobRef('poe2', { gemId: trimmed });
  if (viaPobRef) return viaPobRef;

  if (tail && tail !== trimmed) {
    return resolveGemFromPobRef('poe2', { gemId: tail });
  }

  return undefined;
}

function parseGemLevelAndQuality(
  additionalText: string | undefined,
  defaultLevel: number,
): { level: number; quality: number } {
  let level = defaultLevel;
  let quality = 0;

  if (!additionalText?.trim()) return { level, quality };
  const stripped = stripPoe2BuildPlannerMarkup(additionalText);

  const lvMatch =
    /\bLevel\s+(\d{1,2})\b/i.exec(stripped) ??
    /\bLv\.?\s*(\d{1,2})\b/i.exec(stripped) ??
    /(?:等级|等級)\s*[:：]?\s*(\d{1,2})/.exec(stripped) ??
    /(\d{1,2})\s*[等段级級]/.exec(stripped);
  if (lvMatch?.[1]) {
    const parsed = Number(lvMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 40) {
      level = Math.trunc(parsed);
    }
  }

  const qualMatch =
    /(\d{1,2})%\s*Quality\b/i.exec(stripped) ??
    /\bQuality\s*[:：]?\s*\+?(\d{1,2})%?/i.exec(stripped) ??
    /(?:品质|品質)\s*[:：]?\s*\+?(\d{1,2})%?/.exec(stripped) ??
    /(\d{1,2})%\s*[品品质質]/.exec(stripped);
  if (qualMatch?.[1]) {
    const parsed = Number(qualMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 30) {
      quality = Math.trunc(parsed);
    }
  }

  return { level, quality };
}

function resolvePlannerInventorySlot(
  inventoryId: string,
  slotX?: number,
  trinketZeroBased = false,
): EquipmentSlotId | undefined {
  const key = inventoryId.trim().toLowerCase();
  const x = typeof slotX === 'number' && Number.isFinite(slotX) ? Math.trunc(slotX) : 0;

  switch (key) {
    case 'weapon1':
    case 'weapon':
      return 'Weapon 1';
    case 'offhand1':
    case 'offhand':
      return 'Weapon 2';
    case 'weapon2':
      return 'Weapon 1 Swap';
    case 'offhand2':
      return 'Weapon 2 Swap';
    case 'weapon3':
      return 'Weapon 1 Set 3';
    case 'offhand3':
      return 'Weapon 2 Set 3';
    case 'helm1':
    case 'helm':
    case 'helmet':
      return 'Helmet';
    case 'bodyarmour1':
    case 'bodyarmour':
      return 'Body Armour';
    case 'gloves1':
    case 'gloves':
      return 'Gloves';
    case 'boots1':
    case 'boots':
      return 'Boots';
    case 'amulet1':
    case 'amulet':
      return 'Amulet';
    case 'ring1':
    case 'ring':
      return 'Ring 1';
    case 'ring2':
      return 'Ring 2';
    case 'ring3':
      return 'Ring 3';
    case 'belt1':
    case 'belt':
      return 'Belt';
    case 'flask1':
      if (x === 0) return 'Flask 1';
      if (x === 1) return 'Flask 2';
      if (x === 2) return 'Charm 1';
      if (x === 3) return 'Charm 2';
      if (x === 4) return 'Charm 3';
      if (x === 5) return 'Charm 4';
      if (x === 6) return 'Charm 5';
      if (x === 7) return 'Charm 6';
      return 'Flask 1';
    case 'flask2':
      return 'Flask 2';
    case 'trinket1': {
      // Maxroll emits Trinket1 with slot_x 2/3/4 (offset by 2 flasks); other tools may emit 0/1/2.
      const idx = trinketZeroBased ? x : x - 2;
      if (idx === 0) return 'Charm 1';
      if (idx === 1) return 'Charm 2';
      if (idx === 2) return 'Charm 3';
      if (idx === 3) return 'Charm 4';
      if (idx === 4) return 'Charm 5';
      if (idx === 5) return 'Charm 6';
      return undefined;
    }
    case 'charm1':
      if (x === 0) return 'Charm 1';
      if (x === 1) return 'Charm 2';
      if (x === 2) return 'Charm 3';
      if (x === 3) return 'Charm 4';
      if (x === 4) return 'Charm 5';
      if (x === 5) return 'Charm 6';
      return 'Charm 1';
    case 'charm2':
      return 'Charm 2';
    case 'charm3':
      return 'Charm 3';
    default:
      return undefined;
  }
}

function inferClassFromStartAdjacency(
  tree: PassiveTreeData,
  allocatedSet: ReadonlySet<number>,
): string | undefined {
  let bestClass: string | undefined;
  let bestScore = 0;

  for (const [cls, startId] of Object.entries(tree.classStartNodeIds)) {
    if (!Object.hasOwn(POE2_V1_CLASSES, cls)) continue;
    const startNode = tree.nodes[startId];
    if (!startNode) continue;
    let score = allocatedSet.has(startId) ? 10 : 0;
    for (const adj of startNode.adjacent) {
      if (allocatedSet.has(adj)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestClass = cls;
    }
  }

  return bestClass;
}

function selectMainSkillGroupId(skills: readonly SkillGroup[], treeVersion: string): string {
  if (skills.length === 0) return '';
  const score = (group: SkillGroup): number => {
    if (!group.enabled) return -1;
    const active = group.gems.find(
      (g) => g.enabled && getGemById('poe2', g.gemId, treeVersion)?.category === 'active',
    );
    if (!active) return 0;
    const def = getGemById('poe2', active.gemId, treeVersion);
    if (!def) return 0;
    const utility =
      def.isAuraOrBuff ||
      /Aura|Herald|Banner|Warcry|Parry|Companion|Blink|Berserk/i.test(
        [def.name.en, def.gemType ?? '', ...def.tags].join(' '),
      );
    const supportCount = group.gems.filter(
      (g) => g.enabled && getGemById('poe2', g.gemId, treeVersion)?.category === 'support',
    ).length;
    return utility ? 1 : 10 + supportCount;
  };

  let best = skills[0]!;
  let bestScore = score(best);
  for (let i = 1; i < skills.length; i++) {
    const s = score(skills[i]!);
    if (s > bestScore) {
      bestScore = s;
      best = skills[i]!;
    }
  }
  return best.id;
}

/**
 * Imports an official PoE 2 in-game BuildPlanner (`.build`) JSON string or object into a WebPoB `Build`.
 */
export function importBuildFromPoe2BuildPlanner(
  raw: string | Poe2BuildPlannerFile,
  options?: { targetTreeVersion?: string; targetLevel?: number; locale?: Locale },
): Poe2BuildPlannerImportResult {
  let file: Poe2BuildPlannerFile;
  if (typeof raw === 'string') {
    const trimmed = raw.replace(/^\uFEFF/, '').trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new SyntaxError('Invalid PoE 2 BuildPlanner (.build) syntax.');
    }
    if (!isPlainRecord(parsed)) {
      throw new Error('Unrecognized PoE 2 BuildPlanner (.build) payload: expected an object.');
    }
    if (!isValidPoe2BuildPlannerRecord(parsed)) {
      throw new Error('Unrecognized PoE 2 BuildPlanner (.build) file structure.');
    }
    file = parsed as unknown as Poe2BuildPlannerFile;
  } else if (isPlainRecord(raw)) {
    if (!isValidPoe2BuildPlannerRecord(raw as unknown as Record<string, unknown>)) {
      throw new Error('Unrecognized PoE 2 BuildPlanner (.build) file structure.');
    }
    file = raw;
  } else {
    throw new Error('Unrecognized PoE 2 BuildPlanner (.build) payload: expected an object or string.');
  }

  const warnings: Poe2BuildPlannerWarning[] = [];
  const rawPassiveIds = extractRawPassiveIds(file.passives);
  const tree = selectPoe2TreeForImport(rawPassiveIds, options?.targetTreeVersion);
  const sidIndex = buildTreeStringIdIndex(tree);

  // Compute one unified effective level across all sections before filtering by level_interval
  const globalMaxIntervalEnd = collectMaxIntervalEnd(file);
  const unifiedTargetLevel =
    options?.targetLevel !== undefined && Number.isFinite(options.targetLevel)
      ? Math.max(0, Math.min(100, Math.trunc(options.targetLevel)))
      : globalMaxIntervalEnd !== undefined
        ? Math.max(0, Math.min(100, Math.trunc(globalMaxIntervalEnd)))
        : undefined;

  const { active: activePassives } = filterEntriesByLevelInterval(
    file.passives,
    (entry) => (isPlainRecord(entry) ? parseLevelInterval(entry.level_interval) : undefined),
    unifiedTargetLevel,
  );
  const { active: activeSkills } = filterEntriesByLevelInterval(
    file.skills,
    (entry) => (isPlainRecord(entry) ? parseLevelInterval(entry.level_interval) : undefined),
    unifiedTargetLevel,
  );
  const { active: activeSlots } = filterEntriesByLevelInterval(
    file.inventory_slots,
    (entry) => (isPlainRecord(entry) ? parseLevelInterval(entry.level_interval) : undefined),
    unifiedTargetLevel,
  );

  // Resolve passives (preserving first-seen allocation order & weapon set ownership)
  const skippedPassives: string[] = [];
  const seenSkippedPassives = new Set<string>();
  const orderedNodes: number[] = [];
  const nodeMeta = new Map<
    number,
    { weaponSet: 0 | 1 | 2 | 3; uniqueName?: string; additionalText?: string }
  >();

  for (const entry of activePassives) {
    const rawId =
      typeof entry === 'string'
        ? entry
        : isPlainRecord(entry) && typeof entry.id === 'string'
          ? entry.id
          : '';
    const trimmedId = rawId.trim();
    if (!trimmedId) continue;

    const nodeId = lookupNodeByStringId(sidIndex, trimmedId);
    if (nodeId === undefined) {
      if (!seenSkippedPassives.has(trimmedId)) {
        seenSkippedPassives.add(trimmedId);
        skippedPassives.push(trimmedId);
      }
      continue;
    }

    const rawWs = isPlainRecord(entry) ? entry.weapon_set : undefined;
    const weaponSet: 0 | 1 | 2 | 3 = rawWs === 1 || rawWs === 2 || rawWs === 3 ? rawWs : 0;
    const uniqueName =
      isPlainRecord(entry) && typeof entry.unique_name === 'string' && entry.unique_name.trim()
        ? entry.unique_name.trim()
        : undefined;
    const additionalText =
      isPlainRecord(entry) && typeof entry.additional_text === 'string' && entry.additional_text.trim()
        ? entry.additional_text
        : undefined;

    const existing = nodeMeta.get(nodeId);
    if (!existing) {
      orderedNodes.push(nodeId);
      nodeMeta.set(nodeId, { weaponSet, uniqueName, additionalText });
    } else {
      if (!existing.uniqueName && uniqueName) existing.uniqueName = uniqueName;
      if (!existing.additionalText && additionalText) existing.additionalText = additionalText;
    }
  }

  // Resolve class & ascendancy
  const fromAscField = resolveAscendancyFlexible(file.ascendancy);
  const fromNodes =
    !fromAscField
      ? inferClassAndAscendancyFromNodes(tree, getClassesForGame('poe2'), orderedNodes)
      : undefined;
  const allocatedLookupSet = new Set<number>(orderedNodes);
  const fromAdjacency =
    !fromAscField && !fromNodes && orderedNodes.length > 0
      ? inferClassFromStartAdjacency(tree, allocatedLookupSet)
      : undefined;

  let classId: string;
  let ascendancyId: string;
  if (fromAscField) {
    classId = fromAscField.classId;
    ascendancyId = fromAscField.ascendancyId;
  } else if (fromNodes) {
    classId = fromNodes.classId;
    ascendancyId = fromNodes.ascendancyId;
  } else if (fromAdjacency) {
    classId = fromAdjacency;
    ascendancyId = '';
  } else {
    classId = 'Warrior';
    ascendancyId = '';
    warnings.push({
      code: 'ascendancy_defaulted',
      message: {
        en: 'Ascendancy was omitted and could not be inferred from passive nodes; defaulted class to Warrior.',
        zh: '该 .build 文件未指定升华且无法从天赋点推断职业，已默认使用战士。',
        zhTw: '該 .build 檔案未指定昇華且無法從天賦點推斷職業，已預設使用戰士。',
      },
    });
  }

  // Partition nodes into shared + Weapon Set 1/2/3 & parse overrides / variants / jewels
  const sharedNodeIds: number[] = [];
  const ws1NodeIds: number[] = [];
  const ws2NodeIds: number[] = [];
  const ws3NodeIds: number[] = [];
  const attributeOverrides: NonNullable<TreeSpec['attributeOverrides']> = {};
  const masteryEffects: Record<number, string> = {};
  const socketedJewels: Record<number, string> = {};
  const items: Record<string, Item> = {};
  let socketedJewelCount = 0;

  for (const nodeId of orderedNodes) {
    const meta = nodeMeta.get(nodeId)!;
    if (meta.weaponSet === 1) ws1NodeIds.push(nodeId);
    else if (meta.weaponSet === 2) ws2NodeIds.push(nodeId);
    else if (meta.weaponSet === 3) ws3NodeIds.push(nodeId);
    else sharedNodeIds.push(nodeId);

    const node = tree.nodes[nodeId];
    const attr = parseAttributeOverrideFromNote(node, meta.additionalText);
    if (attr) {
      attributeOverrides[nodeId] = attr;
    }

    const variantId = parseVariantEffectFromNote(node, meta.additionalText);
    if (variantId) {
      masteryEffects[nodeId] = variantId;
    }

    if (meta.uniqueName) {
      const catalogEntry = findPoe2UniqueByName(meta.uniqueName);
      if (!catalogEntry) {
        warnings.push({
          code: 'unknown_unique_jewel',
          message: {
            en: 'Unrecognized unique jewel. A placeholder was created.',
            zh: '未识别的传奇珠宝，已生成占位珠宝。',
            zhTw: '未識別的傳奇珠寶，已產生佔位珠寶。',
          },
        });
      }
      const jewelItemId = `bp_jewel_${nodeId}`;
      items[jewelItemId] = synthesizeUniqueItemForPlanner(
        meta.uniqueName,
        catalogEntry,
        'Any',
        jewelItemId,
        meta.additionalText,
      );
      socketedJewels[nodeId] = jewelItemId;
      socketedJewelCount += 1;
    }
  }

  // Ensure class start node (and ascendancy start node if ascendancy passives are allocated)
  const startNodeId = tree.classStartNodeIds[classId];
  if (
    startNodeId !== undefined &&
    tree.nodes[startNodeId] &&
    !sharedNodeIds.includes(startNodeId) &&
    !ws1NodeIds.includes(startNodeId) &&
    !ws2NodeIds.includes(startNodeId) &&
    !ws3NodeIds.includes(startNodeId)
  ) {
    sharedNodeIds.unshift(startNodeId);
  }

  const ascStartNodeId = getAscendancyStartNodeId(tree, ascendancyId);
  const hasAscendancyNodes = orderedNodes.some((id) => Boolean(tree.nodes[id]?.ascendancyId));
  if (
    hasAscendancyNodes &&
    ascStartNodeId !== undefined &&
    tree.nodes[ascStartNodeId] &&
    !sharedNodeIds.includes(ascStartNodeId) &&
    !ws1NodeIds.includes(ascStartNodeId) &&
    !ws2NodeIds.includes(ascStartNodeId) &&
    !ws3NodeIds.includes(ascStartNodeId)
  ) {
    sharedNodeIds.push(ascStartNodeId);
  }

  const allocationOrder = orderedNodes.filter(
    (id) => id !== startNodeId && tree.nodes[id]?.kind !== 'start' && !tree.nodes[id]?.ascendancyId,
  );
  const ascendancyAllocationOrder = orderedNodes.filter(
    (id) =>
      Boolean(tree.nodes[id]?.ascendancyId) &&
      tree.nodes[id]?.kind !== 'start' &&
      id !== ascStartNodeId,
  );

  // Parse skills & supports
  const skills: SkillGroup[] = [];
  const skippedGems: Poe2BuildPlannerImportDiagnostics['skippedGems'] = [];
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang;
  const locale = options?.locale ?? (lang === 'zh-CN' || lang === 'zh-TW' ? lang : 'en');
  let matchedSkills = 0;
  let matchedSupports = 0;

  for (const [groupIdx, rawSkill] of activeSkills.entries()) {
    const skillId =
      typeof rawSkill === 'string'
        ? rawSkill
        : isPlainRecord(rawSkill) && typeof rawSkill.id === 'string'
          ? rawSkill.id
          : '';
    const trimmedSkillId = skillId.trim();
    if (!trimmedSkillId) continue;

    const rawSkillNote =
      isPlainRecord(rawSkill) && typeof rawSkill.additional_text === 'string'
        ? rawSkill.additional_text
        : undefined;
    const rawSupports =
      isPlainRecord(rawSkill) && Array.isArray(rawSkill.support_skills)
        ? rawSkill.support_skills
        : [];
    const { active: activeSupports } = filterEntriesByLevelInterval(
      rawSupports,
      (entry) => (isPlainRecord(entry) ? parseLevelInterval(entry.level_interval) : undefined),
      unifiedTargetLevel,
    );

    const activeDef = resolvePoe2PlannerGem(trimmedSkillId, tree.version);
    if (!activeDef) {
      skippedGems.push({
        id: trimmedSkillId,
        name: uiText(locale, '未识别的主动技能宝石', 'Unrecognized active gem', '未識別的主動技能寶石'),
        kind: 'active',
        skippedSupportCount: activeSupports.length,
      });
      continue;
    }

    matchedSkills += 1;
    const activeLvQ = parseGemLevelAndQuality(rawSkillNote, 20);
    const gems: GemInstance[] = [
      {
        instanceId: `bp_g_${groupIdx}_0`,
        gemId: activeDef.id,
        level: activeLvQ.level,
        quality: activeLvQ.quality,
        enabled: true,
      },
    ];

    for (const [supIdx, rawSup] of activeSupports.entries()) {
      const supId =
        typeof rawSup === 'string'
          ? rawSup
          : isPlainRecord(rawSup) && typeof rawSup.id === 'string'
            ? rawSup.id
            : '';
      const trimmedSupId = supId.trim();
      if (!trimmedSupId) continue;

      const supNote =
        isPlainRecord(rawSup) && typeof rawSup.additional_text === 'string'
          ? rawSup.additional_text
          : undefined;
      const supDef = resolvePoe2PlannerGem(trimmedSupId, tree.version);
      if (!supDef) {
        skippedGems.push({
          id: trimmedSupId,
          name: uiText(locale, '未识别的辅助宝石', 'Unrecognized support gem', '未識別的輔助寶石'),
          kind: 'support',
          parentSkillName: localizeText(activeDef.name, locale),
        });
        continue;
      }

      matchedSupports += 1;
      const defaultSupLv = supDef.category === 'active' ? 20 : 1;
      const supLvQ = parseGemLevelAndQuality(supNote, defaultSupLv);
      gems.push({
        instanceId: `bp_g_${groupIdx}_${supIdx + 1}`,
        gemId: supDef.id,
        level: supLvQ.level,
        quality: supLvQ.quality,
        enabled: true,
      });
    }

    skills.push({
      id: `bp_sg_${groupIdx}`,
      label: activeDef.name.en,
      enabled: true,
      weaponSets: [1, 2, 3],
      gems,
    });
  }

  // Parse inventory slots & equipped uniques
  const equipped: Build['equipped'] = {};
  const importedSlotTexts: Partial<Record<EquipmentSlotId, string>> = {};
  const slotHintLines: string[] = [];
  let equippedUniqueCount = 0;
  let slotHintCount = 0;

  // Detect 0-based (0, 1, 2) vs Maxroll 2-based (2, 3, 4) Trinket1 charm indexing across activeSlots
  const trinketZeroBased = activeSlots.some(
    (s) =>
      isPlainRecord(s) &&
      typeof s.inventory_id === 'string' &&
      s.inventory_id.trim().toLowerCase() === 'trinket1' &&
      typeof s.slot_x === 'number' &&
      Number.isFinite(s.slot_x) &&
      (Math.trunc(s.slot_x) === 0 || Math.trunc(s.slot_x) === 1),
  );

  for (const [slotIdx, rawSlot] of activeSlots.entries()) {
    if (!isPlainRecord(rawSlot) || typeof rawSlot.inventory_id !== 'string') continue;
    const slot = resolvePlannerInventorySlot(rawSlot.inventory_id, rawSlot.slot_x, trinketZeroBased);
    if (!slot) {
      const slotXVal = rawSlot.slot_x ?? 0;
      warnings.push({
        code: 'unknown_inventory_slot',
        message: {
          en: `Unrecognized BuildPlanner inventory_id "${rawSlot.inventory_id}" (slot_x=${slotXVal}).`,
          zh: `未识别的 BD 规划器装备槽位「${rawSlot.inventory_id}」（slot_x=${slotXVal}）。`,
          zhTw: `未識別的 BD 規劃器裝備欄位「${rawSlot.inventory_id}」（slot_x=${slotXVal}）。`,
        },
      });
    }

    const uniqueName =
      typeof rawSlot.unique_name === 'string' && rawSlot.unique_name.trim()
        ? rawSlot.unique_name.trim()
        : undefined;
    const rawSlotText =
      typeof rawSlot.additional_text === 'string' && rawSlot.additional_text.trim()
        ? rawSlot.additional_text
        : undefined;

    if (uniqueName && slot) {
      const catalogEntry = findPoe2UniqueByName(uniqueName);
      if (!catalogEntry) {
        const slotLabel = SLOT_LABELS[slot] ?? { en: slot, zh: slot, zhTw: slot };
        warnings.push({
          code: 'unknown_unique_item',
          message: {
            en: `No unique item template for ${slotLabel.en}. A placeholder was equipped.`,
            zh: `${slotLabel.zh}槽位缺少传奇装备模板，已生成占位装备。`,
            zhTw: `${slotLabel.zhTw ?? slotLabel.zh}欄位缺少傳奇裝備範本，已產生佔位裝備。`,
          },
        });
      }
      const itemId = `bp_item_${slotIdx}_${slot.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      items[itemId] = synthesizeUniqueItemForPlanner(
        uniqueName,
        catalogEntry,
        slot,
        itemId,
        rawSlotText,
      );
      equipped[slot] = itemId;
      equippedUniqueCount += 1;
    }

    if (rawSlotText) {
      if (isValidPoe2PlannerSlot(slot)) {
        const text = sanitizePlannerText(rawSlotText, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH);
        if (text) importedSlotTexts[slot] = text;
      }
      const cleanedHint = stripPoe2ClientKeyMarkup(stripPoe2BuildPlannerMarkup(rawSlotText)).trim();
      if (cleanedHint) {
        slotHintCount += 1;
        slotHintLines.push(`[${slot ?? rawSlot.inventory_id}]\n${cleanedHint}`);
      }
    }
  }

  // Resolve imported slot note mode after all active slots have been processed so entry order
  // (e.g. a note-only Helm1 entry followed by a separate Helm1 unique entry) never changes the mode.
  const importedSlotNotes: Partial<Record<EquipmentSlotId, Poe2PlannerSlotNote>> = {};
  for (const [slot, text] of Object.entries(importedSlotTexts) as Array<[EquipmentSlotId, string]>) {
    importedSlotNotes[slot] = { text, mode: equipped[slot] ? 'replace' : 'prepend' };
  }

  // Compute effective build level
  const rawLevel = unifiedTargetLevel !== undefined ? unifiedTargetLevel : 90;
  const level = Math.max(1, Math.min(100, Math.trunc(rawLevel)));

  const plannerName =
    typeof file.name === 'string' && file.name.trim()
      ? stripPoe2ClientKeyMarkup(stripPoe2BuildPlannerMarkup(file.name)).trim()
      : undefined;
  const buildName = plannerName || 'PoE 2 BuildPlanner Import';
  const plannerAuthor =
    typeof file.author === 'string' && file.author.trim()
      ? stripPoe2ClientKeyMarkup(stripPoe2BuildPlannerMarkup(file.author)).trim()
      : undefined;
  const poe2Planner = sanitizePoe2BuildPlannerMetadata({
    name: plannerName || undefined,
    author: plannerAuthor || undefined,
    description: typeof file.description === 'string' && file.description.trim()
      ? sanitizePlannerText(file.description)
      : undefined,
    slotNotes: importedSlotNotes,
  });

  // Assemble clean notes
  const noteSections: string[] = [];
  const metaLines: string[] = [];
  if (plannerAuthor) {
    metaLines.push(`Author: ${plannerAuthor}`);
  }
  if (typeof file.link === 'string' && file.link.trim()) {
    metaLines.push(`Link: ${file.link.trim()}`);
  }
  if (metaLines.length > 0) {
    noteSections.push(metaLines.join('\n'));
  }
  if (typeof file.description === 'string' && file.description.trim()) {
    const cleanDesc = stripPoe2ClientKeyMarkup(stripPoe2BuildPlannerMarkup(file.description)).trim();
    if (cleanDesc) noteSections.push(cleanDesc);
  }
  if (slotHintLines.length > 0) {
    noteSections.push(`Equipment Hints:\n\n${slotHintLines.join('\n\n')}`);
  }
  if (skippedGems.length > 0) {
    const summary = skippedGems
      .map((g) =>
        g.kind === 'active' && g.skippedSupportCount
          ? uiText(locale, `${g.name}（含 ${g.skippedSupportCount} 颗辅助宝石）`,
            `${g.name} (+${g.skippedSupportCount} supports)`, `${g.name}（含 ${g.skippedSupportCount} 顆輔助寶石）`)
          : g.name,
      )
      .join(', ');
    noteSections.push(uiText(locale, `已跳过 ${skippedGems.length} 颗未识别宝石：${summary}。`,
      `Skipped unrecognized gems (${skippedGems.length}): ${summary}.`, `已略過 ${skippedGems.length} 顆未識別寶石：${summary}。`));
  }

  const treeSpec: TreeSpec = {
    title: buildName,
    treeVersion: tree.version,
    allocatedNodeIds: sharedNodeIds,
    weaponSet1NodeIds: ws1NodeIds,
    weaponSet2NodeIds: ws2NodeIds,
    weaponSet3NodeIds: ws3NodeIds,
    allocationOrder,
    ascendancyAllocationOrder,
    masteryEffects,
    attributeOverrides,
    socketedJewels,
  };

  const mainSkillGroupId = selectMainSkillGroupId(skills, tree.version);
  const itemSet: ItemSetSpec = {
    id: '1',
    title: 'Default',
    weaponSet: 1,
    equipped,
  };
  const skillSet: SkillSetSpec = {
    id: '1',
    title: 'Default',
    skills,
    mainSkillGroupId,
  };

  const slug = buildName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  const build: Build = {
    id: `poe2_bp_${slug || 'import'}`,
    name: buildName,
    game: 'poe2',
    level,
    classId,
    ascendancyId,
    activeWeaponSet: 1,
    bandit: 'None',
    tree: treeSpec,
    treeSpecs: [treeSpec],
    activeTreeSpecIndex: 0,
    skills,
    mainSkillGroupId,
    skillSets: [skillSet],
    activeSkillSetIndex: 0,
    items,
    equipped,
    itemSets: [itemSet],
    activeItemSetIndex: 0,
    config: {
      ...createDefaultConfig(),
      usePowerCharges: false,
      powerCharges: 0,
      enemyShocked: false,
      shockValue: 0,
      ...resolveCharacterDefaultEnemyConfig('poe2', level),
    },
    notes: noteSections.join('\n\n'),
    ...(poe2Planner ? { poe2Planner } : {}),
  };

  return {
    build,
    diagnostics: {
      treeVersion: tree.version,
      matchedPassives: orderedNodes.length,
      skippedPassives,
      matchedSkills,
      matchedSupports,
      skippedGems,
      equippedUniqueCount,
      socketedJewelCount,
      slotHintCount,
      warnings,
    },
  };
}
