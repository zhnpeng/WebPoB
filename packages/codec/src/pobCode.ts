import {
  inferClassAndAscendancyFromNodes,
  isDisconnectedWrongStartNode,
  isPoe2V1Tree,
  matchPassiveVariantEffect,
  POE2_ASCENDANCY_META,
  POE2_CLASS_META,
  POE2_CLASS_ZH_ALIASES,
  POE2_V1_CLASSES,
  POE2_V1_NEW_ASCENDANCIES,
  resolvePoe2ClassFromSpecAttrs,
} from './poe2/exportMetadata.js';
import { activePoe2Allocations, exportablePoe2Overrides } from './poe2/timelessConquest.js';
import { deflate, Inflate } from 'pako';
import {
  CLIENT_ALT_VARIANT_SUFFIXES,
  clientAltVariantSlot,
  inspectModProvenanceTags,
  isClientAdvancedModHeaderLine,
  isClientItemHeaderOrMetaLine,
  isStructuredClientItemHeader,
  matchClientKeyValueHeader,
  matchClientStateOrInfluenceLine,
  normalizeStatLineToEn,
  normalizeStatLineToPoe2En,
  parseClientRarity,
  toSimplifiedZh,
} from '@webpob/i18n';
import {
  getConfigNumericFieldsForContext,
  getImportedChargeOverride,
  getOwnedRawConfigKeys,
  recordImportedChargeOverride,
  KeywordFlag,
  ModFlag,
  POE1_NESTED_EXPANSION_SOCKET_IDS,
  POE2_PLANNER_SLOTS,
  isValidPoe2PlannerSlot,
  normalizePoe2PlannerSlotNoteMode,
  findBossSkillPreset,
  reconcileBossPresetRawInputs,
  reconcileBuildBossPresetConfig,
  resolveBossSkillPresetFromUpstreamName,
  resolveNativeConvertedPresetBasePhysical,
  resolveUpstreamPoe1SkillForPresetId,
  sanitizePoe2BuildPlannerMetadata,
  sanitizeOrderIdsForSpec,
  getWeaponSetForSlot,
  type Build,
  type BuildConfig,
  type EquipmentSlotId,
  type GameId,
  type GemInstance,
  type Item,
  type ItemModLine,
  type ItemSetSpec,
  type Mod,
  type ModTag,
  type ModType,
  type PassiveNodeVariantEffect,
  type SkillGroup,
  type SkillSetSpec,
  type TreeSpec,
  type WeaponSetId,
} from '@webpob/core';
import {
  createDefaultConfig,
  findSpectreCompanionEntry,
  getAscendancyStartNodeId,
  getBloodlineById,
  getClassesForGame,
  getGemById,
  getGemsForGame,
  getRuleset,
  getTreeForGame,
  hasOfficialPoe2SpectresLoaded,
  resolveCanonicalPassiveNodeId,
  getSelectedPassiveVariantEffect,
  inferPassiveVariantEffects,
  promoteExplicitPassiveVariantNodes,
  resolveBloodlineAscendancyId,
  resolveDefaultEnemyDefences,
  resolveDefaultEnemyLevel,
  resolveGemFromPobRef,
} from '@webpob/data';
import { itemGrantIdOverrides, parseItemGrantIds, poe2ItemEffect } from './poe2/itemSkillEffects.js';
import { resolvePoe2EquipmentSkillId } from './characterImporter.js';
import { formatItemToPobText, normalizePoe2MinionLife, parseItemText, type ParseItemOptions } from './itemParser.js';
import {
  escapeXml,
  extractActiveConfigSetXml,
  extractCustomModifierBlocks,
  findFirstXmlElement,
  findMatchingXmlClose,
  interpolateModRanges,
  iterateXmlElements,
  matchXmlCloseTag,
  MAX_TAG_HEADER_CHARS,
  parseAttributes,
  parseMasteryEffectsAttr,
  parseNodeOverrides,
  parseSkillWeaponSets,
  popXmlTagStack,
  pushXmlTagStack,
  readXmlOpenTag,
  serializeMasteryEffectsAttr,
  serializeNodeOverrides,
  skipXmlSpecial,
  unescapeXml,
} from './pobXmlHelpers.js';

/**
 * Computes Desktop Path of Building's exact `ItemClass.name` (`Item.lua:568-592, 1132-1165, 1491-1493`)
 * from the serialized `<Item>` text so `<Skill source="Item:<id>:<name>">` matches `item.modSource`.
 */
function resolveDesktopItemTitleFromPobText(item: Item, itemText: string, game: GameId): string {
  const rawLines = itemText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const startIdx = matchClientKeyValueHeader(rawLines[0] ?? '')?.key === 'itemClass' ? 1 : 0;
  const header = matchClientKeyValueHeader(rawLines[startIdx] ?? '');
  const hasRarity = header?.key === 'rarity';
  const rarity = (hasRarity ? parseClientRarity(header.value) : undefined) ?? item.rarity ?? 'NORMAL';
  const titleIdx = hasRarity ? startIdx + 1 : startIdx;
  const titleLine = rawLines[titleIdx] ?? (item.name || item.baseName || '?');
  if (rarity === 'NORMAL' || rarity === 'MAGIC') {
    return titleLine.replace(/ \(.+\)/, '');
  }
  if (game === 'poe2') {
    const implicitsIdx = rawLines.findIndex(line => matchClientKeyValueHeader(line)?.key === 'implicits');
    if (implicitsIdx > titleIdx && rawLines.slice(titleIdx + 1, implicitsIdx)
      .some(line => /^\{(?:base|variant|version|group):/i.test(line))) {
      // A selectable base can replace the base written directly below the title.
      return titleLine + ', ' + item.baseName.replace(/ \(.+\)/, '');
    }
  }
  const baseLine = rawLines[titleIdx + 1];
  if (baseLine && !isClientItemHeaderOrMetaLine(baseLine) && !baseLine.startsWith('{ ')) {
    return `${titleLine}, ${baseLine.replace(/ \(.+\)/, '')}`;
  }
  return titleLine;
}
function getItemAltVariants(text: string, attrs: Record<string, string> = {}): number[] {
  const slots: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const header = matchClientKeyValueHeader(line);
    if (header?.key === 'selectedAltVariant' && /^\d+$/.test(header.value) && Number(header.value) > 0) {
      slots[clientAltVariantSlot(header.rawKey)] = Number(header.value);
    }
  }
  // An explicit XML selection overrides the corresponding raw header only.
  CLIENT_ALT_VARIANT_SUFFIXES.forEach((_, i) => {
    const value = Number(attrs['variantAlt' + (i ? i + 1 : '')]);
    if (Number.isSafeInteger(value) && value > 0) slots[i] = value;
  });
  return slots;
}

function getItemParseOptions(text: string, attrs: Record<string, string>, game: GameId): ParseItemOptions {
  const variant = attrs.variant !== undefined ? Number(attrs.variant) : undefined;
  const variantAlts = getItemAltVariants(text, attrs);
  const grantSkillIds = game === 'poe2' ? parseItemGrantIds(attrs.webpobGrantIds) : undefined;
  return {
    ...(variant !== undefined && Number.isFinite(variant) ? { variant } : {}),
    ...(variantAlts.length ? { variantAlts } : {}),
    grantSkillIds,
  };
}

function normalizeItemAltVariantHeaders(text: string): string {
  // Accept numeric suffixes as well as PoB's "Two" through "Five".
  return text.replace(/^(Selected Alt Variant)\s*([2-5])(?=\s*[:：])/gim,
    (_, prefix, n) => prefix + CLIENT_ALT_VARIANT_SUFFIXES[Number(n) - 1]);
}

function matchPassiveVariantEffectFromOverride(
  variantEffects: readonly PassiveNodeVariantEffect[],
  override: { name?: string; stats: string[] },
): PassiveNodeVariantEffect | undefined {
  return matchPassiveVariantEffect(variantEffects, {
    name: override.name,
    statLists: [override.stats],
  });
}

function normalizePoe1CustomMods(text: string): string {
  // Keep comments, free text and unknown syntax intact. Try a wrapped
  // description only if its first physical line is not a complete modifier.
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  const isCandidate = (raw: string) => /\p{Script=Han}/u.test(raw) && !/^\s*(?:#|\/\/)/.test(raw);
  const translate = (raw: string) => {
    const en = normalizeStatLineToEn(raw, 'poe1');
    return en && !/\p{Script=Han}/u.test(en) ? en : undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    let en: string | undefined;
    if (isCandidate(raw)) {
      en = translate(raw);
      const next = lines[i + 1];
      if (!en && next && isCandidate(next)) {
        en = translate(raw + '\n' + next) ?? translate(raw.trimEnd() + next.trimStart());
        if (en) i++;
      }
    }
    result.push(en ?? raw);
  }
  return result.join('\n');
}

function itemSourceTagKey(line: string, game: GameId): string {
  return normalizedItemModKey(interpolateModRanges(inspectModProvenanceTags(line, game).strippedLine), game);
}

function normalizedItemModKey(line: string, game: GameId): string {
  const normalized = normalizeStatLineToEn(line.trim(), game);
  const key = game === 'poe2'
    ? normalizePoe2MinionLife(normalizeStatLineToPoe2En(normalized, { item: true }), 'export')
    : normalized;
  return key.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Recovers per-resolved-modifier source tag queues, including Forgemark IDs
 * and sides, from `item.rawText` by reusing `parseItemText` so
 * rolled ranges, catalyst scaling, corruption scalars, `ModRange`, `{disabled}`,
 * and active unique variants stay aligned with `item.implicits` / `item.explicits`.
 */
export function recoverItemModSourceTagQueues(item: Item, game: GameId): Map<string, string[]> {
  const sources = new Map<string, string[]>();
  if (!item.rawText) return sources;
  const rawLines = item.rawText.split(/\r?\n/);
  const provenance = rawLines.map(line => inspectModProvenanceTags(line, game));
  if (!provenance.some(tags => tags.hasNonRuneSourceTag && !tags.isRune)) return sources;
  const keyFor = (line: string) => itemSourceTagKey(line, game);
  const options = { variant: item.variant ?? item.selectedVariant, variantAlts: item.variantAlts };
  const hasStructuredHeader = rawLines.some(isStructuredClientItemHeader);
  const parsed = hasStructuredHeader ? parseItemText(item.rawText, item.id, game, options) : null;
  const parsedKeys = parsed ? [...parsed.implicits, ...parsed.explicits].map(keyFor) : [];
  const useParserProbe = Boolean(parsed && parsedKeys.length > 0);
  const nameHeaderEnd = (() => {
    const impIdx = rawLines.findIndex(line => matchClientKeyValueHeader(line)?.key === 'implicits');
    if (impIdx >= 0) return impIdx;
    const sepIdx = rawLines.findIndex((l) => /^-{4,}$/.test(l.trim()));
    if (sepIdx >= 0) return sepIdx;
    return -1;
  })();

  for (const [index, line] of rawLines.entries()) {
    if (index <= nameHeaderEnd || isClientItemHeaderOrMetaLine(line) || isClientAdvancedModHeaderLine(line)) continue;
    const source = provenance[index]!;
    if (source.isRune) continue;
    const tags = source.canonicalSourceTagString;
    if (useParserProbe) {
      // Disable in place to preserve ModRange indexes and implicit boundaries.
      // Reusing the parser also honors variants, disabled lines, catalysts, ranges, and corruption scalars.
      const probe = parseItemText(
        rawLines.map((raw, i) => (i === index ? `{disabled}${raw}` : raw)).join('\n'),
        item.id,
        game,
        options,
      );
      if (!probe) continue;
      const remaining = new Map<string, number>();
      for (const mod of [...probe.implicits, ...probe.explicits]) {
        const probeKey = keyFor(mod);
        remaining.set(probeKey, (remaining.get(probeKey) ?? 0) + 1);
      }
      const missing: string[] = [];
      for (const parsedKey of parsedKeys) {
        const count = remaining.get(parsedKey) ?? 0;
        if (count === 0) {
          missing.push(parsedKey);
        } else {
          remaining.set(parsedKey, count - 1);
        }
      }
      if (missing.length === 0) continue; // inactive variant, disabled line, or non-mod text
      for (const resolvedKey of missing) {
        const occurrences = sources.get(resolvedKey) ?? [];
        occurrences.push(tags);
        sources.set(resolvedKey, occurrences);
      }
      continue;
    }
    const key = keyFor(line);
    const occurrences = sources.get(key) ?? [];
    occurrences.push(tags);
    sources.set(key, occurrences);
  }
  return sources;
}

function isVariantItemText(raw: string): boolean {
  return /^Rarity:\s+/im.test(raw) && /^Implicits?\s*:\s*\d+/im.test(raw) &&
    (/^(?:Variant|Selected Variant|Selected Variant Group|Has Alt Variant|Selected Alt Variant|Version|Selected Version|Base Variant|Selected Base Variant|Allow Duplicate Variants)\s*:/im.test(raw) ||
      /\{(?:variant|group|version|base|disabled)(?::[^}]*)?\}/i.test(raw));
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

function isJewelHeader(line: string): boolean {
  const key = matchClientKeyValueHeader(line)?.key;
  return key === 'limitedTo' || key === 'radius' || matchClientStateOrInfluenceLine(line) === 'historic';
}

function poe2VariantModKey(line: string): string {
  const rolled = interpolateModRanges(inspectModProvenanceTags(line, 'poe2').strippedLine);
  return normalizedItemModKey(rolled.replace(/\{[^}]*\}/g, ''), 'poe2');
}

function poe2VariantMods(lines: readonly string[]): string[] {
  return lines.flatMap(line => line.split(/\r?\n/))
    .filter(line => !isJewelHeader(line))
    .map(poe2VariantModKey)
    .filter(Boolean)
    .sort();
}

const POE2_ORDER_SENSITIVE_MOD_RE = /^one conquered notable passive skill becomes\b/i;

function poe2OrderSensitiveMods(lines: readonly string[]): string[] {
  return lines.flatMap(line => line.split(/\r?\n/))
    .filter(line => !isJewelHeader(line))
    .map(poe2VariantModKey)
    .filter(key => POE2_ORDER_SENSITIVE_MOD_RE.test(key));
}

function poe2VariantProvenance(lines: readonly ItemModLine[] = []): string[] {
  return lines.filter(mod => !isJewelHeader(mod.line)).map(mod => JSON.stringify([
    poe2VariantModKey(mod.line), mod.bucket, !!mod.crafted, !!mod.fractured, !!mod.desecrated,
    !!mod.mutated, !!mod.veiled, !!mod.unscalable, !!mod.bloodforged, mod.forgemarkId, mod.forgemarkSide,
  ])).sort();
}

function matchesPoe2VariantItem(item: Item, parsed: Item): boolean {
  const fields = ['name', 'baseName', 'baseTypeId', 'rarity', 'quality', 'catalyst', 'catalystQuality',
    'sockets', 'socketCount', 'jewelSocketCount', 'levelReq', 'itemLevel', 'spiritBase', 'charmSlots'] as const;
  const flags = ['corrupted', 'doubleCorrupted', 'mirrored', 'sanctified', 'fractured'] as const;
  // Workshop includes the equip-limit header in its flat modifiers. The parser skips it.
  // Timeless desecrated overrides select targets in modifier order, so their relative order must also match.
  return fields.every(key => item[key] === parsed[key]) &&
    flags.every(key => Boolean(item[key]) === Boolean(parsed[key])) &&
    sameLines(item.runes ?? [], parsed.runes ?? []) &&
    sameLines(poe2VariantMods(item.implicits), poe2VariantMods(parsed.implicits)) &&
    sameLines(poe2VariantMods(item.explicits), poe2VariantMods(parsed.explicits)) &&
    sameLines(poe2OrderSensitiveMods(item.implicits), poe2OrderSensitiveMods(parsed.implicits)) &&
    sameLines(poe2OrderSensitiveMods(item.explicits), poe2OrderSensitiveMods(parsed.explicits)) &&
    sameLines(
      poe2OrderSensitiveMods((item.modLines ?? []).map(mod => mod.line)),
      poe2OrderSensitiveMods((parsed.modLines ?? []).map(mod => mod.line)),
    ) &&
    sameLines(poe2VariantProvenance(item.modLines), poe2VariantProvenance(parsed.modLines));
}

/** Item parsing keeps source annotations in rawText and calculation mods tag-free. */
function formatItemWithSourceTags(item: Item, game: GameId, attrs: Record<string, string>): string {
  const rawText = item.rawText;
  const hasVariantText = game === 'poe2' && rawText && isVariantItemText(rawText);
  if (hasVariantText) {
    const candidateRaw = normalizeItemAltVariantHeaders(rawText.replace(/^Implicit(?=\s*:)/gim, 'Implicits'));
    // XML selections can override the saved choices, even on grouped items.
    const parsed = parseItemText(candidateRaw, item.id, game, getItemParseOptions(candidateRaw, attrs, game));
    if (parsed && matchesPoe2VariantItem(item, parsed)) return candidateRaw;
  }
  const itemText = formatItemToPobText(item, game);
  // A stale template must not restore provenance removed from the structured modifiers.
  if (hasVariantText && item.modLines) return itemText;
  const sources = recoverItemModSourceTagQueues(item, game);
  if (sources.size === 0) return itemText;
  const keyFor = (line: string) => itemSourceTagKey(line, game);
  return itemText.split(/\r?\n/).map((line) => {
    const emitted = inspectModProvenanceTags(line, game);
    if (emitted.isRune) return line;
    // Consume even untagged occurrences so equal rolls keep their own sources.
    const tags = sources.get(keyFor(line))?.shift() ?? '';
    if (!tags) return line;
    if (!emitted.hasNonRuneSourceTag) return tags + line;
    // An older structured modifier can already carry flags while its Forgemark fields live in rawText.
    const recovered = inspectModProvenanceTags(tags, game);
    let missing = '';
    if (recovered.forgemarkId && !emitted.forgemarkId) missing += '{forgemark:' + recovered.forgemarkId + '}';
    if (recovered.forgemarkSide && !emitted.forgemarkSide) missing += '{forgemarkside:' + recovered.forgemarkSide + '}';
    return missing + line;
  }).join('\n');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input
    .trim()
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

const POE1_CLASS_TO_NUM: Record<string, number> = {
  Scion: 0,
  Marauder: 1,
  Ranger: 2,
  Witch: 3,
  Duelist: 4,
  Templar: 5,
  Shadow: 6,
};

// Official PoB 1 3.30 tree.lua ascendancy indices (`classes[i].ascendancies[1..3]`)
const POE1_ASCENDANCY_TO_NUM: Record<string, number> = {
  Ascendant: 1,
  Reliquarian: 2,
  Luminary: 3,
  Juggernaut: 1,
  Berserker: 2,
  Chieftain: 3,
  Warden: 1,
  Raider: 1,
  Deadeye: 2,
  Pathfinder: 3,
  Occultist: 1,
  Elementalist: 2,
  Necromancer: 3,
  Slayer: 1,
  Gladiator: 2,
  Champion: 3,
  Inquisitor: 1,
  Hierophant: 2,
  Guardian: 3,
  Assassin: 1,
  Trickster: 2,
  Saboteur: 3,
};

const POE1_NUM_TO_CLASS: Record<number, string> = Object.fromEntries(
  Object.entries(POE1_CLASS_TO_NUM).map(([name, id]) => [id, name]),
);

const POE2_DEFAULT_SKILL_IDS: Record<string, string> = {
  poe2_playerdefault1hmace: 'Melee1HMacePlayer',
  poe2_playerdefault2hmace: 'Melee2HMacePlayer',
  poe2_playerdefaultspear: 'MeleeSpearPlayer',
  poe2_playerdefaultspearthrow: 'SpearThrowPlayer',
};

const POE2_SPECTRE_COMPANION_XML_REFS: Readonly<Record<string, { skillId: string; gemId?: string; boundSkillId?: string; boundGemId?: string }>> = {
  poe2_summonspectre: {
    skillId: 'BindSpectrePlayer',
    boundSkillId: 'SummonSpectrePlayer',
    boundGemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
  },
  poe2_bindspectre: {
    skillId: 'BindSpectrePlayer',
    boundSkillId: 'SummonSpectrePlayer',
    boundGemId: 'Metadata/Items/Gems/SkillGemSummonSpectre',
  },
  poe2_summonbeast: {
    skillId: 'TameBeastPlayer',
    gemId: 'Metadata/Items/Gems/SkillGemTameBeast',
    boundSkillId: 'SummonBeastPlayer',
    boundGemId: 'Metadata/Items/Gems/SkillGemSummonBeast',
  },
  poe2_tamebeast: {
    skillId: 'TameBeastPlayer',
    gemId: 'Metadata/Items/Gems/SkillGemTameBeast',
    boundSkillId: 'SummonBeastPlayer',
    boundGemId: 'Metadata/Items/Gems/SkillGemSummonBeast',
  },
};

function resolveExportedMinionId(game: GameId, gm: GemInstance): string | undefined {
  const direct = gm.skillMinion?.trim();
  if (direct && !/^(?:none|nil)$/i.test(direct)) return direct;
  if (
    game === 'poe2' &&
    (gm.gemId === 'poe2_summonspectre' ||
      gm.gemId === 'poe2_bindspectre' ||
      gm.gemId === 'poe2_summonbeast' ||
      gm.gemId === 'poe2_tamebeast') &&
    gm.nameSpec?.trim()
  ) {
    return findSpectreCompanionEntry('poe2', undefined, gm.nameSpec)?.id;
  }
  return undefined;
}

function isValidBoundPoe2Summon(gm: GemInstance, resolvedMinionId: string | undefined): boolean {
  if (!resolvedMinionId) return false;
  const isCompanion = gm.gemId === 'poe2_summonbeast' || gm.gemId === 'poe2_tamebeast';
  const entry = findSpectreCompanionEntry('poe2', resolvedMinionId);
  if (entry) {
    return isCompanion ? entry.monsterCategory === 'Beast' : true;
  }
  // Not in official payload or curated catalog: reject any unresolved ID (including bare tails or lowercase paths)
  // once the official catalog is loaded, while preserving unresolved bindings until official data is available.
  return !hasOfficialPoe2SpectresLoaded();
}

function globalSlots(gem: GemInstance, game: GameId): Record<number, boolean> {
  const slots = { ...gem.enableGlobalSlots };
  for (const [slot, value, fallback] of [[1, gem.enableGlobal1, true], [2, gem.enableGlobal2, false]] as const) {
    if (value !== undefined && (!gem.enableGlobalSlots || (slots[slot] === undefined && value !== fallback))) {
      slots[slot] = value;
    }
  }
  if (game === 'poe2' && !gem.enableGlobalSlots && gem.enableGlobal2 === undefined) {
    const def = getGemById(game, gem.gemId);
    if (def?.category === 'support' && def.grants?.some(g => g.slot === 2 && !g.support && g.global)) {
      slots[2] = true;
    }
  }
  return slots;
}

// Editor indices place support-granted effects after native actives. XML
// enumerates effects by socket then grant slot. Keep explicit XML order intact.
function editorSocketIndex(gems: readonly GemInstance[], index: number): number {
  if (gems.some(g => g.enableGlobalSlots)) return index;
  const slots = gems.flatMap((gem, socket) => {
    const def = gem.enabled && getGemById('poe2', gem.gemId);
    if (!def || def.skillTypes?.includes('Meta')) return [];
    const support = def.category === 'support';
    if (!def.grants?.length) return support || def.isAuraOrBuff ? [] : [{ socket, support }];
    if (!support && def.isAuraOrBuff && !def.minionBase && def.grants.length === 1) return [];
    const enabled = globalSlots(gem, 'poe2');
    const grants = def.grantVariants?.find(v => gem.variantId && v.variantId === gem.variantId)?.grants ?? def.grants;
    const active = grants.filter(g => !g.support && !g.hidden && g.hasStatSet !== false &&
      (!g.global || (enabled[g.slot] ?? g.slot === 1)));
    // Attack and spell alternatives produce one context for a single native skill.
    const count = support && active.length > 1 && gems.filter(g =>
      g.enabled && getGemById('poe2', g.gemId)?.category === 'active').length === 1 ? 1 : active.length;
    return Array.from({ length: count }, () => ({ socket, support }));
  });
  const chosen = [...slots].sort((a, b) => Number(a.support) - Number(b.support))[index - 1];
  return chosen ? slots.indexOf(chosen) + 1 : index;
}

function getPoe2GroupActiveSlots(gems: readonly GemInstance[]): {
  upstreamSlots: number[];
  webSlots: number[];
} {
  const upstreamSlots: number[] = [];
  const webSlots: number[] = [];
  for (let i = 0; i < gems.length; i++) {
    const gm = gems[i]!;
    if (!gm.enabled) continue;
    const def = getGemById('poe2', gm.gemId);
    if (!def || def.category !== 'active') continue;
    if (def.skillTypes?.includes('Meta')) {
      // Upstream PoB2 counts Meta skills (e.g. Blasphemy, Cast on ...) as active slots in displaySkillList,
      // whereas WebPoB filters Meta wrapper gems out of activeCandidates.
      upstreamSlots.push(i);
      continue;
    }
    const isSpectre = gm.gemId === 'poe2_summonspectre' || gm.gemId === 'poe2_bindspectre';
    const isCompanion = gm.gemId === 'poe2_summonbeast' || gm.gemId === 'poe2_tamebeast';
    if (!isSpectre && !isCompanion) {
      if (def.isAuraOrBuff && !def.minionBase) continue;
      upstreamSlots.push(i);
      webSlots.push(i);
      continue;
    }
    const resolvedId = resolveExportedMinionId('poe2', gm);
    const hasValidSummon = isValidBoundPoe2Summon(gm, resolvedId);
    // Upstream PoB2 counts TameBeastPlayer (even unbound) and any valid bound SummonSpectre/SummonBeast,
    // while unbound BindSpectrePlayer is absent from upstream Data/Skills/.
    if (isCompanion || hasValidSummon) {
      upstreamSlots.push(i);
    }
    if (hasValidSummon) {
      webSlots.push(i);
    }
  }
  return { upstreamSlots, webSlots };
}

/**
 * Translates PoE 2 `mainActiveSkill` indices between WebPoB's filtered active list
 * (which skips Meta gems and unbound/invalid Spectre & Companion gems) and upstream PoB2's XML active list
 * (where Meta gems and unbound `TameBeastPlayer` occupy active slots while unbound `BindSpectrePlayer` does not).
 */
function translatePoe2GroupMainActiveIndex(
  gems: readonly GemInstance[],
  index: number,
  direction: 'toXml' | 'fromXml',
): number {
  const safeIndex = Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1;
  const { upstreamSlots, webSlots } = getPoe2GroupActiveSlots(gems);
  if (upstreamSlots.length === webSlots.length || webSlots.length === 0) {
    return safeIndex;
  }
  const delta = upstreamSlots.length - webSlots.length;
  if (direction === 'toXml') {
    if (safeIndex > webSlots.length) {
      return Math.max(1, safeIndex + delta);
    }
    const gemIdx = webSlots[safeIndex - 1]!;
    const upstreamPos = upstreamSlots.indexOf(gemIdx);
    return upstreamPos >= 0 ? upstreamPos + 1 : safeIndex;
  }
  if (safeIndex > upstreamSlots.length) {
    return Math.max(1, safeIndex - delta);
  }
  const gemIdx = upstreamSlots[safeIndex - 1]!;
  const webPos = webSlots.indexOf(gemIdx);
  return webPos >= 0 ? webPos + 1 : 1;
}

/** Desktop PoB ignores our Override extension, but accepts additive custom modifiers. */
function exportPoe2NodeOverrideMods(build: Build): string[] {
  const spec = build.tree;
  const tree = getTreeForGame('poe2', spec.treeVersion);
  const allocated = activePoe2Allocations(build);
  const result: string[] = [];
  for (const [id, override] of Object.entries(exportablePoe2Overrides(build, tree, allocated))) {
    const nodeId = Number(id);
    const node = tree.nodes[nodeId];
    if (!allocated.has(nodeId) || !node) continue;
    const original = node.stats.map(line => normalizeStatLineToPoe2En(line));
    const replacement = override.stats.flatMap(line => normalizeStatLineToPoe2En(line).split('\n'));
    // Transport additive numeric stats only. Unchosen Attribute travel nodes
    // have no allocated attribute bonus in Desktop PoB; explicit selections do.
    const unchosenAttribute = !spec.attributeOverrides?.[nodeId] &&
      original.every(line => /^\+\d+ to any Attribute$/i.test(line));
    if (!unchosenAttribute && !original.every(line => replacement.includes(line))) continue;
    const added = replacement.filter(line => !original.includes(line));
    if (!added.length || !added.every(line => /^[+-]?\d+(?:\.\d+)?(?:%| to )/.test(line))) continue;
    result.push(`# [WebPoB:NodeOverride:${nodeId}:${added.length}]`, ...added);
  }
  return result;
}

function stripPoe2NodeOverrideMods(text: string, overrides: TreeSpec['nodeOverrides']): string {
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i]!.match(/^# \[WebPoB:NodeOverride:(\d+):(\d+)\]$/);
    if (marker && overrides?.[Number(marker[1])]) {
      const count = Number(marker[2]);
      // Verify the payload before dropping it; unrelated user text stays intact.
      const expected = overrides[Number(marker[1])]!.stats.flatMap(line => normalizeStatLineToPoe2En(line).split('\n'));
      if (count > 0 && count <= expected.length && lines.slice(i + 1, i + 1 + count).every(line => expected.includes(line))) {
        i += count;
        continue;
      }
    }
    result.push(lines[i]!);
  }
  return result.join('\n');
}

function primaryCountGem(game: GameId, gems: GemInstance[]): GemInstance | undefined {
  return gems.find(gem => gem.enabled && getGemById(game, gem.gemId)?.category === 'active') ??
    gems.find(gem => getGemById(game, gem.gemId)?.category !== 'support');
}

/** Serialize already-scaled effects as flat sections. Structured Aura sections would
 * reapply scaling and synthesize a second AffectedBy flag on the next import. */
function appendPartyMods(lines: string[], mods: readonly Mod[]): void {
  if (!mods.length) return;
  lines.push('  <Party destination="All">');
  let section: string | undefined;
  for (const mod of mods) {
    const target = mod.target === 'enemy' ? 'EnemyMods' : 'PlayerMods';
    if (section !== target) {
      if (section) lines.push('    </ImportedBuffs>');
      lines.push(`    <ImportedBuffs name="${target}">`);
      section = target;
    }
    const tags = mod.tags?.map(tag => Object.entries(tag)
      .filter(([, value]) => value !== undefined && !Array.isArray(value))
      .map(([key, value]) => `${key}=${String(value).replace(/[,/]/g, ' ')}`)
      .join('/')).join(',');
    const fields = [mod.value, mod.source, mod.name, mod.type, mod.flags || 0, mod.keywordFlags || 0, tags || '-'];
    lines.push('      ' + escapeXml(fields.map(field => String(field).replace(/[|\r\n]/g, ' ')).join('|')));
  }
  lines.push('    </ImportedBuffs>', '  </Party>');
}

const POE2_COUNT_PLACEHOLDERS = ['demonFormStacks', 'multiplierSacrificialFlame'] as const;
/** Serializes a build into official Path of Building XML for its game. */
export function buildToPobXml(build: Build): string {
  const rootTag = build.game === 'poe2' ? 'PathOfBuilding2' : 'PathOfBuilding';
  let mainIdx = Math.max(
    1,
    build.skills.findIndex((s) => s.id === build.mainSkillGroupId) + 1,
  );
  if (build.game === 'poe2') {
    const chosenGrp = build.skills[mainIdx - 1];
    const isEligibleWeaponSet = (grp: SkillGroup): boolean =>
      !grp.weaponSets || grp.weaponSets.includes(build.activeWeaponSet);
    const hasOnlyInactiveOrInvalidPoe2Summons = (grp: SkillGroup | undefined): boolean => {
      if (!grp) return false;
      const hasSummonGem = grp.gems.some(
        (gm) =>
          gm.gemId === 'poe2_summonspectre' ||
          gm.gemId === 'poe2_bindspectre' ||
          gm.gemId === 'poe2_summonbeast' ||
          gm.gemId === 'poe2_tamebeast',
      );
      if (!hasSummonGem) return false;
      return getPoe2GroupActiveSlots(grp.gems).webSlots.length === 0;
    };
    if (hasOnlyInactiveOrInvalidPoe2Summons(chosenGrp)) {
      const fallbackIdx = build.skills.findIndex(
        (grp) =>
          grp.enabled &&
          isEligibleWeaponSet(grp) &&
          getPoe2GroupActiveSlots(grp.gems).webSlots.length > 0,
      );
      if (fallbackIdx >= 0) {
        mainIdx = fallbackIdx + 1;
      }
    }
  }
  const tree = getTreeForGame(build.game);
  const targetVersion = build.game === 'poe2' ? '0_1' : '3_0';

  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(`<${rootTag}>`);

  // <Build>
  const allSkillGroupsForBuildBank = [
    ...build.skills,
    ...(build.skillSets?.flatMap((ss) => ss.skills) ?? []),
  ];
  const activeSpectreIds: string[] = [];
  const activeBeastCompanionIds: string[] = [];
  for (const grp of allSkillGroupsForBuildBank) {
    for (const gm of grp.gems) {
      const mid = resolveExportedMinionId(build.game, gm);
      if (!mid) continue;
      if (build.game === 'poe2' && !isValidBoundPoe2Summon(gm, mid)) continue;
      if (
        (build.game === 'poe1' && /^poe1_raisespectre/i.test(gm.gemId)) ||
        (build.game === 'poe2' && (gm.gemId === 'poe2_summonspectre' || gm.gemId === 'poe2_bindspectre'))
      ) {
        if (!activeSpectreIds.includes(mid)) {
          activeSpectreIds.push(mid);
        }
      } else if (
        build.game === 'poe2' &&
        (gm.gemId === 'poe2_summonbeast' || gm.gemId === 'poe2_tamebeast')
      ) {
        if (!activeBeastCompanionIds.includes(mid)) {
          activeBeastCompanionIds.push(mid);
        }
      }
    }
  }
  const mergeCappedMinionIds = (rawCsv: unknown, activeIds: readonly string[]): string[] => {
    const banked =
      typeof rawCsv === 'string' && rawCsv.trim().length > 0
        ? rawCsv
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const id of banked) {
      if (!seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    }
    for (const id of activeIds) {
      if (!seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    }
    if (merged.length <= MAX_XML_MINION_IDS) return merged;
    const capped: string[] = [];
    const cappedSet = new Set<string>();
    for (const id of activeIds) {
      if (capped.length >= MAX_XML_MINION_IDS) break;
      if (!cappedSet.has(id)) {
        cappedSet.add(id);
        capped.push(id);
      }
    }
    for (const id of banked) {
      if (capped.length >= MAX_XML_MINION_IDS) break;
      if (!cappedSet.has(id)) {
        cappedSet.add(id);
        capped.push(id);
      }
    }
    return capped;
  };
  const spectreIdsToWrite = mergeCappedMinionIds(build.config.rawInputs?.spectreIds, activeSpectreIds);
  const beastCompanionIdsToWrite = mergeCappedMinionIds(
    build.config.rawInputs?.beastCompanionIds,
    activeBeastCompanionIds,
  );
  const buildSecondaryBloodline =
    build.game === 'poe1' ? getBloodlineById(build.secondaryAscendancyId) : undefined;
  const secondaryAscBuildAttr = buildSecondaryBloodline
    ? ` secondaryAscendClassName="${escapeXml(buildSecondaryBloodline.pobName)}"`
    : '';
  const buildPantheonAttrs =
    build.game === 'poe1'
      ? ` pantheonMajorGod="${escapeXml(
          build.config.pantheonMajor === 'BrineKing'
            ? 'TheBrineKing'
            : (build.config.pantheonMajor ?? 'None'),
        )}" pantheonMinorGod="${escapeXml(build.config.pantheonMinor ?? 'None')}"`
      : '';
  const buildOpenAttrs = `level="${build.level}" targetVersion="${targetVersion}" className="${escapeXml(build.classId)}" ascendClassName="${escapeXml(build.ascendancyId)}" ascendancyName="${escapeXml(build.ascendancyId)}"${secondaryAscBuildAttr}${buildPantheonAttrs} mainSocketGroup="${mainIdx}" activeWeaponSet="${build.activeWeaponSet}" bandit="${escapeXml(build.bandit ?? 'None')}" buildName="${escapeXml(build.name)}"`;
  if (spectreIdsToWrite.length > 0 || beastCompanionIdsToWrite.length > 0) {
    lines.push(`  <Build ${buildOpenAttrs}>`);
    for (const sid of spectreIdsToWrite) {
      lines.push(`    <Spectre id="${escapeXml(sid)}" />`);
    }
    for (const bid of beastCompanionIdsToWrite) {
      lines.push(`    <BeastCompanion id="${escapeXml(bid)}" />`);
    }
    lines.push(`  </Build>`);
  } else {
    lines.push(`  <Build ${buildOpenAttrs} />`);
  }

  // Pre-assign numeric item IDs, <ItemSet> loadouts, and formatted <Item> bodies so <Tree>,
  // <Skills> (Desktop PoB `Item:<id>:<fullName>` modSource references), and <Items> share exact IDs.
  const itemEntries = Object.values(build.items);
  const idToNum = new Map<string, number>();
  itemEntries.forEach((item, index) => {
    idToNum.set(item.id, index + 1);
  });
  const itemSetsToWrite: ItemSetSpec[] =
    build.itemSets && build.itemSets.length > 0
      ? build.itemSets.map((setSpec, i) =>
          i === (build.activeItemSetIndex ?? 0)
            ? { ...setSpec, equipped: build.equipped, activeFlaskSlots: build.activeFlaskSlots }
            : setSpec,
        )
      : [{ id: '1', title: 'Default', equipped: build.equipped, activeFlaskSlots: build.activeFlaskSlots }];
  const activeItemSetIdx = Math.max(
    0,
    Math.min(itemSetsToWrite.length - 1, build.activeItemSetIndex ?? 0),
  );
  const activeItemSetId = itemSetsToWrite[activeItemSetIdx]?.id || String(activeItemSetIdx + 1);
  const activeItemSetSpec = itemSetsToWrite[activeItemSetIdx];
  const desktopModSourceById = new Map<string, string>();
  const desktopItemTitleById = new Map<string, string>();
  const serializedItemXmlLines = itemEntries.map((item, index) => {
    const numId = index + 1;
    const itemVariant = item.variant ?? item.selectedVariant;
    const attrs: Record<string, string> = {};
    if (itemVariant !== undefined) attrs.variant = String(itemVariant);
    const selections = item.variantAlts ?? getItemAltVariants(item.rawText ?? '');
    selections.slice(0, CLIENT_ALT_VARIANT_SUFFIXES.length).forEach((value, i) => {
      if (!Number.isSafeInteger(value) || value <= 0) return;
      attrs['variantAlt' + (i ? i + 1 : '')] = String(value);
    });
    const grantIds = build.game === 'poe2' && itemGrantIdOverrides(item.grantedSkills);
    if (grantIds) attrs.webpobGrantIds = grantIds;
    const itemText = formatItemWithSourceTags(item, build.game, attrs);
    const desktopTitle = resolveDesktopItemTitleFromPobText(item, itemText, build.game);
    desktopItemTitleById.set(item.id, desktopTitle);
    desktopModSourceById.set(item.id, `Item:${numId}:${desktopTitle}`);
    const itemLines = itemText.split('\n');
    const itemHeaders = itemLines.map(matchClientKeyValueHeader);
    const usesGroupHeaders = build.game === 'poe2' && itemHeaders.some(header => header?.key === 'selectedVariantGroup');
    const textAlts = getItemAltVariants(itemText);
    const xmlAlts = getItemAltVariants(itemText, attrs);
    const syncAlts = !usesGroupHeaders && xmlAlts.some((value, i) => textAlts[i] !== value);
    const league = item.league?.replace(/[\r\n]+/g, ' ');
    const syncLeague = itemHeaders.filter(header => header?.key === 'league').at(-1)?.value !== league;
    const headers = syncAlts ? xmlAlts.flatMap((value, i) =>
      ['Selected Alt Variant' + CLIENT_ALT_VARIANT_SUFFIXES[i] + ': ' + value]) : [];
    if (syncLeague && league) headers.push('League: ' + league);
    const body = syncAlts || syncLeague ? itemLines.filter((_, i) => {
      const key = itemHeaders[i]?.key;
      return !(syncAlts && key === 'selectedAltVariant') && !(syncLeague && key === 'league');
    }).join('\n').replace(/^Implicits\s*:/im, marker => [...headers, marker].join('\n')) : itemText;
    const itemAttrs = Object.entries(attrs).map(([key, value]) => ` ${key}="${escapeXml(value)}"`).join('');
    return `    <Item id="${numId}"${itemAttrs}>\n${escapeXml(body)}\n    </Item>`;
  });
  const parseItemGrantCandidates = (
    item: Item,
  ): Array<{ nameLower: string; skillId?: string; level?: number }> => {
    const entries: Array<{ nameLower: string; skillId?: string; level?: number }> = [];
    for (const g of item.grantedSkills ?? []) {
      const nameLower = g.name?.trim().toLowerCase() ?? '';
      if (nameLower || g.skillId) {
        entries.push({ nameLower, skillId: g.skillId, level: g.level });
      }
    }
    for (const rawLine of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      if (typeof rawLine !== 'string') continue;
      const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
      const mLeveled =
        clean.match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i) ??
        clean.match(/^Grants Level\s+(\d+)\s+(.+?)(?:\s+Skill)?$/i) ??
        clean.match(/^Trigger Level\s+(\d+)\s+([A-Za-z ':-]+?)\s+(?:on|when|from)\b/i);
      if (mLeveled) {
        entries.push({ nameLower: mLeveled[2]!.trim().toLowerCase(), level: Number(mLeveled[1]) });
        continue;
      }
      const mPlain = clean.match(/^Grants Skill:\s*(.+)$/i);
      if (mPlain) {
        entries.push({ nameLower: mPlain[1]!.trim().toLowerCase() });
      }
    }
    return entries;
  };
  const resolveBestSlotItemIdForSkillGroup = (
    group: SkillGroup,
    slot: string | undefined,
    sourceTitleHint: string | undefined,
  ): string | undefined => {
    if (!slot) return undefined;
    const s = slot as EquipmentSlotId;
    const orderedCandidates: Array<{ itemId: string; isActiveSet: boolean }> = [];
    const seen = new Set<string>();
    const pushCandidate = (itemId: string | undefined, isActiveSet: boolean) => {
      if (!itemId || seen.has(itemId) || !desktopModSourceById.has(itemId)) return;
      seen.add(itemId);
      orderedCandidates.push({ itemId, isActiveSet });
    };
    pushCandidate(activeItemSetSpec?.equipped[s] ?? build.equipped[s], true);
    for (const [idx, setSpec] of itemSetsToWrite.entries()) {
      pushCandidate(setSpec.equipped[s], idx === activeItemSetIdx);
    }
    if (orderedCandidates.length <= 1) return orderedCandidates[0]?.itemId;

    const primary = group.gems[0];
    const primaryDef = primary ? getGemById(build.game, primary.gemId) : undefined;
    const primarySkillId = primary?.skillIdAttr;
    const primaryNameEn = (primaryDef?.name.en ?? primary?.nameSpec ?? '').trim();
    const primaryNameLower = primaryNameEn.toLowerCase();
    const primaryLevel = primary?.level;
    const hintLower = sourceTitleHint?.trim().toLowerCase();

    let bestId = orderedCandidates[0]!.itemId;
    let bestScore = -1;
    for (const { itemId, isActiveSet } of orderedCandidates) {
      const item = build.items[itemId];
      if (!item) continue;
      let score = isActiveSet ? 1 : 0;
      if (
        hintLower &&
        (item.name?.trim().toLowerCase() === hintLower ||
          item.baseName?.trim().toLowerCase() === hintLower ||
          desktopItemTitleById.get(itemId)?.toLowerCase() === hintLower)
      ) {
        score += 2;
      }
      let matchesSkill = false;
      let matchesLevel = false;
      for (const g of parseItemGrantCandidates(item)) {
        const skillMatch =
          Boolean(primarySkillId && g.skillId && g.skillId === primarySkillId) ||
          Boolean(primaryNameLower && g.nameLower && g.nameLower === primaryNameLower);
        if (skillMatch) {
          matchesSkill = true;
          if (primaryLevel !== undefined && g.level !== undefined && g.level === primaryLevel) {
            matchesLevel = true;
          }
        }
      }
      if (!matchesSkill && build.game === 'poe2' && primaryNameEn) {
        const eqSkillId = resolvePoe2EquipmentSkillId(primaryNameEn, item);
        if (eqSkillId && (!primarySkillId || eqSkillId === primarySkillId)) {
          matchesSkill = true;
        }
      }
      if (matchesSkill) score += 4;
      if (matchesLevel) score += 8;
      if (score > bestScore) {
        bestScore = score;
        bestId = itemId;
      }
    }
    return bestId;
  };
  const slotHasAnyEquippedItem = (slot: string | undefined): slot is EquipmentSlotId => {
    if (!slot) return false;
    const s = slot as EquipmentSlotId;
    return Boolean(build.equipped[s]) || itemSetsToWrite.some((setSpec) => Boolean(setSpec.equipped[s]));
  };
  const resolveExportedSkillSource = (group: SkillGroup): string | undefined => {
    const rawSource = group.source;
    if (!rawSource) return undefined;
    const match = rawSource.match(/^Item:([^:]+)(?::(.*))?$/i);
    if (!match) return rawSource;
    const token = match[1]!.trim();
    const sourceRest = match[2];
    let targetItemId: string | undefined;
    if (/^\d+$/.test(token)) {
      const impId = `imp_item_${token}`;
      if (desktopModSourceById.has(impId)) {
        targetItemId = impId;
      } else if (desktopModSourceById.has(token)) {
        targetItemId = token;
      }
    } else if (desktopModSourceById.has(token)) {
      targetItemId = token;
    } else {
      const targetSlot = slotHasAnyEquippedItem(token) ? token : group.slot;
      if (
        group.sourceItemId &&
        desktopModSourceById.has(group.sourceItemId) &&
        (!targetSlot ||
          build.equipped[targetSlot] === group.sourceItemId ||
          itemSetsToWrite.some((setSpec) => setSpec.equipped[targetSlot] === group.sourceItemId))
      ) {
        targetItemId = group.sourceItemId;
      } else {
        targetItemId =
          resolveBestSlotItemIdForSkillGroup(group, targetSlot, sourceRest) ??
          resolveBestSlotItemIdForSkillGroup(group, group.slot, sourceRest) ??
          (group.sourceItemId && desktopModSourceById.has(group.sourceItemId) ? group.sourceItemId : undefined);
      }
    }
    return (targetItemId ? desktopModSourceById.get(targetItemId) : undefined) ?? rawSource;
  };

  // <Tree> (supports multiple <Spec> plans with activeSpec index)
  const specsToWrite: TreeSpec[] =
    build.treeSpecs && build.treeSpecs.length > 0
      ? build.treeSpecs.map((s, i) => (i === (build.activeTreeSpecIndex ?? 0) ? build.tree : s))
      : [build.tree];
  const activeSpecAttr = Math.max(1, Math.min(specsToWrite.length, (build.activeTreeSpecIndex ?? 0) + 1));

  lines.push(`  <Tree activeSpec="${activeSpecAttr}">`);
  for (const spec of specsToWrite) {
    const poe2ClassMeta = build.game === 'poe2' ? (isPoe2V1Tree(spec.treeVersion) ? POE2_V1_CLASSES : POE2_CLASS_META)[build.classId] : undefined;
    const poe2AscMeta =
      build.game === 'poe2' && build.ascendancyId
        ? (isPoe2V1Tree(spec.treeVersion) ? { ...POE2_ASCENDANCY_META, ...POE2_V1_NEW_ASCENDANCIES } : POE2_ASCENDANCY_META)[build.ascendancyId]
        : undefined;
    const classNum =
      build.game === 'poe2'
        ? (poe2ClassMeta?.treeClassId ?? 3)
        : (POE1_CLASS_TO_NUM[build.classId] ?? 3);
    const ascendClassNum =
      build.game === 'poe2'
        ? (poe2AscMeta?.ascendClassId ?? 0)
        : (POE1_ASCENDANCY_TO_NUM[build.ascendancyId] ?? 0);
    const poe2InternalClassAttrs =
      build.game === 'poe2'
        ? `${poe2ClassMeta ? ` classInternalId="${poe2ClassMeta.internalId}"` : ''} ascendancyInternalId="${escapeXml(poe2AscMeta?.internalId ?? '')}"`
        : '';

    const allNodesSet = new Set<number>(spec.allocatedNodeIds);
    for (const cid of spec.clusterNodeIds ?? []) allNodesSet.add(cid);
    if (build.game === 'poe2') {
      for (const id of spec.weaponSet1NodeIds) allNodesSet.add(id);
      for (const id of spec.weaponSet2NodeIds) allNodesSet.add(id);
      for (const id of spec.weaponSet3NodeIds ?? []) allNodesSet.add(id);
    }
    const nodesStr = [...allNodesSet].join(',');
    const allocOrder = sanitizeOrderIdsForSpec(spec.allocationOrder, allNodesSet);
    const ascOrder = sanitizeOrderIdsForSpec(spec.ascendancyAllocationOrder, allNodesSet);
    const allocationOrderAttrs =
      (allocOrder?.length ? ` webpobAllocationOrder="${allocOrder.join(',')}"` : '') +
      (ascOrder?.length ? ` webpobAscendancyOrder="${ascOrder.join(',')}"` : '');
    const ws1Str = spec.weaponSet1NodeIds.join(',');
    const ws2Str = spec.weaponSet2NodeIds.join(',');
    const ws3Str = (spec.weaponSet3NodeIds ?? []).join(',');
    const wsAttrs =
      build.game === 'poe2' ? ` weaponSet1Nodes="${ws1Str}" weaponSet2Nodes="${ws2Str}"${ws3Str ? ` weaponSet3Nodes="${ws3Str}"` : ''}` : '';
    const specTree = getTreeForGame(build.game, spec.treeVersion);
    const isFullSpecTree = Object.keys(specTree.nodes).length >= 500;
    const isColdPoe2VariantEntry = (id: string, value: string): boolean => {
      if (build.game !== 'poe2' || isFullSpecTree) return false;
      const nodeId = Number(id);
      const effectId = Number(value);
      return (
        Number.isSafeInteger(nodeId) &&
        nodeId > 0 &&
        Number.isSafeInteger(effectId) &&
        effectId > 0 &&
        !specTree.nodes[nodeId]?.masteryEffects?.length
      );
    };
    const variantPairs = Object.entries(spec.masteryEffects ?? {}).filter(([id, value]) =>
      build.game === 'poe2' &&
      (Boolean(getSelectedPassiveVariantEffect(specTree.nodes[Number(id)], value)) ||
        isColdPoe2VariantEntry(id, value)),
    );
    const variantIdSet = new Set(variantPairs.map(([id]) => id));
    // Retain the legacy extension for older WebPoB readers alongside native overrides.
    const variantAttr = variantPairs.length
      ? ` webpobVariantEffects="${variantPairs.map(([id, value]) => `{${id},${value}}`).join(',')}"` : '';
    const masteryAttrStr = serializeMasteryEffectsAttr(Object.fromEntries(
      Object.entries(spec.masteryEffects ?? {}).filter(([id]) => !variantIdSet.has(id) && !specTree.nodes[Number(id)]?.variantEffects?.length)), specTree);
    const masteryAttr = masteryAttrStr ? ` masteryEffects="${escapeXml(masteryAttrStr)}"` : '';
    const jewelSockets = Object.entries(spec.socketedJewels ?? {})
      .map(([nodeId, itemId]) => ({ nodeId, numId: idToNum.get(itemId) }))
      .filter((s): s is { nodeId: string; numId: number } => Boolean(s.numId));
    const hasWsChildren =
      build.game === 'poe2' && (spec.weaponSet1NodeIds.length > 0 || spec.weaponSet2NodeIds.length > 0 || (spec.weaponSet3NodeIds?.length ?? 0) > 0);
    const attrOverrideEntries = Object.entries(spec.attributeOverrides ?? {});
    const strOverrides = attrOverrideEntries.filter(([, v]) => v === 'str').map(([k]) => k);
    const dexOverrides = attrOverrideEntries.filter(([, v]) => v === 'dex').map(([k]) => k);
    const intOverrides = attrOverrideEntries.filter(([, v]) => v === 'int').map(([k]) => k);
    const hasAttrOverrides =
      strOverrides.length > 0 || dexOverrides.length > 0 || intOverrides.length > 0;
    const nodeOverrideLines = serializeNodeOverrides(spec.nodeOverrides);
    const hasNodeOverrides = nodeOverrideLines.length > 0;
    const hasVariantOverrides = variantPairs.length > 0;
    const hasOverrides = hasAttrOverrides || hasNodeOverrides || hasVariantOverrides;

    const specBloodline =
      build.game === 'poe1'
        ? getBloodlineById(spec.secondaryAscendancyId ?? build.secondaryAscendancyId)
        : undefined;
    const secondaryAscSpecAttr = specBloodline ? ` secondaryAscendClassId="${specBloodline.pobId}"` : '';

    if (jewelSockets.length > 0 || hasWsChildren || hasOverrides) {
      lines.push(
        `    <Spec title="${escapeXml(spec.title)}" treeVersion="${escapeXml(spec.treeVersion)}" classId="${classNum}" ascendClassId="${ascendClassNum}"${secondaryAscSpecAttr}${poe2InternalClassAttrs} nodes="${nodesStr}"${wsAttrs}${masteryAttr}${variantAttr}${allocationOrderAttrs}>`,
      );
      if (build.game === 'poe2' && spec.weaponSet1NodeIds.length > 0) {
        lines.push(`      <WeaponSet1 nodes="${ws1Str}" />`);
      }
      if (build.game === 'poe2' && spec.weaponSet2NodeIds.length > 0) {
        lines.push(`      <WeaponSet2 nodes="${ws2Str}" />`);
      }
      if (build.game === 'poe2' && (spec.weaponSet3NodeIds?.length ?? 0) > 0) {
        lines.push(`      <WeaponSet3 nodes="${ws3Str}" />`);
      }
      if (jewelSockets.length > 0) {
        lines.push(`      <Sockets>`);
        for (const s of jewelSockets) {
          lines.push(`        <Socket nodeId="${s.nodeId}" itemId="${s.numId}" />`);
        }
        lines.push(`      </Sockets>`);
      }
      if (hasOverrides) {
        lines.push(`      <Overrides>`);
        if (hasAttrOverrides) {
          lines.push(
            `        <AttributeOverride strNodes="${strOverrides.join(',')}" dexNodes="${dexOverrides.join(',')}" intNodes="${intOverrides.join(',')}" />`,
          );
        }
        for (const overrideLine of nodeOverrideLines) {
          lines.push(overrideLine);
        }
        for (const [id, value] of variantPairs) {
          lines.push(`        <VariantOverride nodeId="${id}" effectId="${escapeXml(value)}" />`);
        }
        lines.push(`      </Overrides>`);
      }
      lines.push(`    </Spec>`);
    } else {
      lines.push(
        `    <Spec title="${escapeXml(spec.title)}" treeVersion="${escapeXml(spec.treeVersion)}" classId="${classNum}" ascendClassId="${ascendClassNum}"${secondaryAscSpecAttr}${poe2InternalClassAttrs} nodes="${nodesStr}"${wsAttrs}${masteryAttr}${variantAttr}${allocationOrderAttrs} />`,
      );
    }
  }
  lines.push(`  </Tree>`);

  // <Skills> (supports multiple <SkillSet> loadouts with activeSkillSet)
  const skillSetsToWrite: SkillSetSpec[] =
    build.skillSets && build.skillSets.length > 0
      ? build.skillSets.map((setSpec, i) =>
          i === (build.activeSkillSetIndex ?? 0)
            ? { ...setSpec, skills: build.skills, mainSkillGroupId: build.mainSkillGroupId }
            : setSpec,
        )
      : [{ id: '1', title: 'Default', skills: build.skills, mainSkillGroupId: build.mainSkillGroupId }];
  const activeSkillSetIdx = Math.max(
    0,
    Math.min(skillSetsToWrite.length - 1, build.activeSkillSetIndex ?? 0),
  );
  const activeSkillSetId = skillSetsToWrite[activeSkillSetIdx]?.id || String(activeSkillSetIdx + 1);

  lines.push(`  <Skills activeSkillSet="${escapeXml(activeSkillSetId)}" defaultGemQuality="0">`);
  skillSetsToWrite.forEach((setSpec, idx) => {
    const setId = setSpec.id || String(idx + 1);
    const titleAttr = setSpec.title ? ` title="${escapeXml(setSpec.title)}"` : '';
    lines.push(`    <SkillSet id="${escapeXml(setId)}"${titleAttr}>`);
    for (const group of setSpec.skills) {
      const slotAttr = group.slot ? ` slot="${escapeXml(group.slot)}"` : '';
      const sets = group.weaponSets ?? (build.game === 'poe2' ? [1, 2, 3] : undefined);
      const wsAttr =
        sets !== undefined
          ? ` weaponSets="${sets.join(',')}"`
          : '';
      const poe2SetAttrs =
        build.game === 'poe2' && sets !== undefined
          ? ` set1="${sets.includes(1)}" set2="${sets.includes(2)}" set3="${sets.includes(3)}"`
          : '';
      const rawMainActive = group.mainActiveSkillIndex ?? 1;
      const mainActive =
        build.game === 'poe2'
          ? translatePoe2GroupMainActiveIndex(group.gems, editorSocketIndex(group.gems, rawMainActive), 'toXml')
          : rawMainActive;
      const fullDpsAttr = group.includeInFullDps ? ' includeInFullDPS="true"' : '';
      const groupPartAttr =
        group.skillPart !== undefined && group.skillPart >= 1
          ? ` skillPart="${group.skillPart}" skillPartCalcs="${group.skillPart}"`
          : '';
      const groupStatSetAttr =
        group.statSetIndex !== undefined && group.statSetIndex >= 1
          ? ` statSetIndex="${group.statSetIndex}" statSetIndexCalcs="${group.statSetIndex}"`
          : '';
      // Desktop PoB builds `item.modSource` as `Item:<numId>:<fullName>` (`Item.lua:3013`).
      // Remap compacted numeric IDs, internal item IDs, and slot-scoped WebPoB grant sources.
      const source = resolveExportedSkillSource(group);
      const groupSourceAttr = source ? ` source="${escapeXml(source)}"` : '';
      const primary = primaryCountGem(build.game, group.gems);
      const primaryCount = primary?.count;
      const groupCountAttr = primaryCount !== undefined && primaryCount >= 1
        ? ` groupCount="${primaryCount}"` : '';
      lines.push(
        `      <Skill enabled="${group.enabled}" mainActiveSkill="${mainActive}" mainActiveSkillCalcs="${mainActive}"${fullDpsAttr}${groupPartAttr}${groupStatSetAttr}${groupSourceAttr}${groupCountAttr} label="${escapeXml(group.label)}"${slotAttr}${wsAttr}${poe2SetAttrs}>`,
      );
      for (const gem of group.gems) {
        const def = getGemById(build.game, gem.gemId);
        const resolvedMinionId = resolveExportedMinionId(build.game, gem);
        const spectreCompanionXmlRef =
          build.game === 'poe2' ? POE2_SPECTRE_COMPANION_XML_REFS[gem.gemId] : undefined;
        const hasBoundMinion =
          build.game === 'poe2' && spectreCompanionXmlRef
            ? isValidBoundPoe2Summon(gem, resolvedMinionId)
            : Boolean(resolvedMinionId);
        const unboundPoe2SummonNameSpec =
          spectreCompanionXmlRef && !hasBoundMinion
            ? gem.gemId === 'poe2_summonbeast' || gem.gemId === 'poe2_tamebeast'
              ? 'Tame Beast'
              : 'Bind Spectre'
            : undefined;
        const nameSpec =
          unboundPoe2SummonNameSpec ??
          (build.game === 'poe2' && gem.fromItem && !def ? gem.nameSpec : undefined) ??
          (gem.nameSpec &&
          (/^(?:companion|spectre|伴侣|伴侶|盟友|伙伴|夥伴|幽魂|灵体|靈體)\s*[：:]/i.test(gem.nameSpec) ||
            (build.game === 'poe2' && gem.gemId === 'poe2_bindspectre' && Boolean(gem.nameSpec.trim())))
            ? gem.nameSpec
            : def
              ? def.name.en.replace(/\s+Support$/i, '')
              : gem.gemId);
        // A shared group has only one groupCount. Mark explicit ones on secondary
        // socketed skills independently of the primary skill's count.
        const secondaryOne = gem.count === 1 && primary !== gem && primaryCount !== 1 &&
          !gem.fromItem && !source?.startsWith('Item:') && def?.category === 'active';
        const countAttr = (gem.count !== undefined && gem.count >= 1 ? ` count="${gem.count}"` : '') +
          (secondaryOne ? ' webpobExplicitCount="true"' : '') +
          (gem.noReservation !== undefined ? ` noReservation="${gem.noReservation}"` : '');
        const gemPartAttr =
          gem.skillPart !== undefined && gem.skillPart >= 1
            ? ` skillPart="${gem.skillPart}" skillPartCalcs="${gem.skillPart}"`
            : '';
        const gemStageCountAttr =
          gem.stageCount !== undefined && gem.stageCount >= 1
            ? ` skillStageCount="${gem.stageCount}"`
            : '';
        const gemSkillMinionAttr =
          resolvedMinionId ? ` skillMinion="${escapeXml(resolvedMinionId)}"` : '';
        const gemSkillMinionSkillAttr =
          gem.skillMinionSkill !== undefined && gem.skillMinionSkill >= 1
            ? ` skillMinionSkill="${gem.skillMinionSkill}"`
            : '';
        const gemSkillMinionSkillCalcsAttr =
          gem.skillMinionSkillCalcs !== undefined && gem.skillMinionSkillCalcs >= 1
            ? ` skillMinionSkillCalcs="${gem.skillMinionSkillCalcs}"`
            : '';
        const gemSkillMinionItemSetAttr = gem.skillMinionItemSet
          ? ` skillMinionItemSet="${escapeXml(gem.skillMinionItemSet)}"` : '';
        const resolveCanonicalPoe2SkillId = (gemId: string, altIds?: readonly string[]): string | undefined => {
          if (POE2_DEFAULT_SKILL_IDS[gemId]) return POE2_DEFAULT_SKILL_IDS[gemId];
          if (!altIds?.length) return undefined;
          const candidates = altIds.filter((id) => /Player$/.test(id) && !/^(SkillGem|PlayerDefault)/.test(id));
          if (candidates.length === 0) return undefined;
          const stem = gemId.replace(/^poe2_/, '').replace(/_/g, '').toLowerCase();
          return (
            candidates.find((id) => id.replace(/Player$/i, '').toLowerCase() === stem) ??
            [...candidates].sort((a, b) => a.length - b.length)[0]
          );
        };
        const spectreResolvedSkillId = spectreCompanionXmlRef
          ? hasBoundMinion && spectreCompanionXmlRef.boundSkillId
            ? spectreCompanionXmlRef.boundSkillId
            : spectreCompanionXmlRef.skillId
          : undefined;
        const spectreResolvedGemId = spectreCompanionXmlRef
          ? hasBoundMinion && spectreCompanionXmlRef.boundGemId
            ? spectreCompanionXmlRef.boundGemId
            : spectreCompanionXmlRef.gemId
          : undefined;
        const isPoe2InnateOrItemSkill =
          build.game === 'poe2' &&
          (gem.gemId.startsWith('poe2_playerdefault') ||
            gem.fromItem ||
            (def?.category !== 'support' && group.source?.startsWith('Item:')) ||
            Boolean(def?.category !== 'support' && def?.color === 'white' && def.tags?.includes('shapeshift')) ||
            Boolean(def && def.category !== 'support' && def.uncutTier === undefined && def.gemType !== undefined));
        const poe1Grant = build.game === 'poe1' && (gem.fromItem || /^Item:/i.test(group.source ?? ''));
        const grantAlias = poe1Grant && def?.altIds?.length === 1 && !/^(?:SkillGem|SupportGem|poe1_)/.test(def.altIds[0]!)
          ? def.altIds[0] : undefined;
        const exportedSkillId = spectreCompanionXmlRef
          ? spectreResolvedSkillId
          : gem.skillIdAttr ||
            (isPoe2InnateOrItemSkill
              ? def?.grantedEffectId ?? resolveCanonicalPoe2SkillId(gem.gemId, def?.altIds)
              : grantAlias);
        // Desktop PoB 1 only consults skillId when gemId is absent. A local
        // catalogue key here would hide item grants such as Raise Spiders.
        const upstreamId = [gem.upstreamGemId, def?.gameId, gem.gemId].find(isUpstreamGemId);
        const xmlGemId = spectreCompanionXmlRef ? spectreResolvedGemId
          : isPoe2InnateOrItemSkill && exportedSkillId ? undefined
          : build.game === 'poe1' ? upstreamId : gem.upstreamGemId ?? gem.gemId;
        const gemIdAttr = xmlGemId ? ` gemId="${escapeXml(xmlGemId)}"` : '';
        const effectId = build.game === 'poe2'
          ? exportedSkillId ?? def?.grantedEffectId ?? def?.grants?.find(grant => grant.origin === 'primary')?.effectId ??
            resolveCanonicalPoe2SkillId(gem.gemId, def?.altIds)
          : undefined;
        const { attrs: gemStatSetAttr, close } = serializeStatSets(build.game, gem, effectId);
        const gemSkillIdAttr = exportedSkillId ? ` skillId="${escapeXml(exportedSkillId)}"` : '';
        const variantAttr = gem.variantId ? ` variantId="${escapeXml(gem.variantId)}"` : '';
        const gemCorrupted = gem.corrupted;
        const gemCorruptedAttr =
          gemCorrupted !== undefined ? ` corrupted="${gemCorrupted}"` : '';
        const slots = globalSlots(gem, build.game);
        const globalAttrs = Object.entries(slots)
          .filter(([slot, value]) => /^[1-9]\d*$/.test(slot) && Number.isSafeInteger(Number(slot)) && typeof value === 'boolean')
          .map(([slot, value]) => ` enableGlobal${slot}="${value}"`).join('');
        const xmlBaseLevel = gem.corruptLevel ? gem.level - gem.corruptLevel : gem.level;
        const corruptLevelAttr =
          gem.corruptLevel !== undefined && gem.corruptLevel !== 0
            ? ` corruptLevel="${gem.corruptLevel}"`
            : '';
        lines.push(
          `        <Gem${gemIdAttr}${gemSkillIdAttr}${variantAttr}${gem.fromItem ? ' fromItem="true"' : ''} nameSpec="${escapeXml(nameSpec)}" level="${xmlBaseLevel}"${corruptLevelAttr} quality="${gem.quality}" enabled="${gem.enabled}"${gemCorruptedAttr}${countAttr}${gem.mineCount !== undefined ? ` skillMineCount="${gem.mineCount}"` : ''}${gemPartAttr}${gemStatSetAttr}${gemStageCountAttr}${gemSkillMinionAttr}${gemSkillMinionSkillAttr}${gemSkillMinionSkillCalcsAttr}${gemSkillMinionItemSetAttr}${globalAttrs}${close}`,
        );
      }
      lines.push(`      </Skill>`);
    }
    lines.push(`    </SkillSet>`);
  });
  lines.push(`  </Skills>`);

  // <Items> (supports multiple <ItemSet> loadouts with activeItemSet)
  const activeWsRaw = activeItemSetSpec?.rawWeaponSet ?? build.activeWeaponSet;
  const itemsWsAttr = build.game === 'poe2'
    ? ` weaponSet="${activeWsRaw}" useSecondWeaponSet="${activeWsRaw === 2 ? 'true' : 'false'}"`
    : build.activeWeaponSet === 2 ? ' useSecondWeaponSet="true"' : '';

  lines.push(`  <Items activeItemSet="${escapeXml(activeItemSetId)}"${itemsWsAttr}>`);
  for (const itemXml of serializedItemXmlLines) {
    lines.push(itemXml);
  }
  itemSetsToWrite.forEach((setSpec, idx) => {
    const setId = setSpec.id || String(idx + 1);
    const titleAttr = setSpec.title ? ` title="${escapeXml(setSpec.title)}"` : '';
    const setWsRaw = idx === activeItemSetIdx
      ? (setSpec.rawWeaponSet && setSpec.rawWeaponSet > 3 && build.activeWeaponSet === 1
          ? setSpec.rawWeaponSet
          : build.activeWeaponSet)
      : (setSpec.rawWeaponSet ?? setSpec.weaponSet ?? 1);
    const itemSetWsAttr = build.game === 'poe2'
      ? ` weaponSet="${setWsRaw}" useSecondWeaponSet="${setWsRaw === 2 ? 'true' : 'false'}"`
      : setWsRaw === 2 || build.activeWeaponSet === 2 ? ` useSecondWeaponSet="${setWsRaw === 2}"` : '';
    lines.push(`    <ItemSet id="${escapeXml(setId)}"${titleAttr}${itemSetWsAttr}>`);
    for (const [slot, itemId] of Object.entries(setSpec.equipped)) {
      if (!itemId) continue;
      const numId = idToNum.get(itemId);
      if (numId) {
        const isActiveFlask =
          (slot.startsWith('Flask ') || slot.startsWith('Charm ')) &&
          setSpec.activeFlaskSlots?.[slot as EquipmentSlotId];
        lines.push(
          `      <Slot name="${escapeXml(slot)}" itemId="${numId}"${isActiveFlask ? ' active="true"' : ''} />`,
        );
      }
    }
    lines.push(`    </ItemSet>`);
  });
  lines.push(`  </Items>`);

  // <Config>
  const cfg = reconcileBuildBossPresetConfig(build).config;
  const poe2 = build.game === 'poe2';
  const activeNativePreset = findBossSkillPreset(
    build.game,
    typeof cfg.rawInputs?.bossSkillPreset === 'string' ? cfg.rawInputs.bossSkillPreset : undefined,
  );
  const mappedUpstream = !poe2 ? resolveUpstreamPoe1SkillForPresetId(activeNativePreset?.id) : undefined;
  const effectiveEnemyTier: BuildConfig['enemyIsBoss'] = activeNativePreset?.enemyIsBoss ?? cfg.enemyIsBoss;
  const isUber =
    Boolean(activeNativePreset?.isUber) ||
    (effectiveEnemyTier === 'Pinnacle' &&
      (Boolean(cfg.rawInputs?.__enemyIsUber) || cfg.rawInputs?.enemyIsBoss === 'Uber'));
  const boss = isUber
    ? 'Uber'
    : effectiveEnemyTier === 'Guardian'
      ? 'Boss'
      : effectiveEnemyTier;
  const exportEnemyTier: BuildConfig['enemyIsBoss'] = boss === 'Uber' ? 'Pinnacle' : effectiveEnemyTier;
  const defaultEnemyLevel = resolveDefaultEnemyLevel(build.game, exportEnemyTier, build.level, { isUber: boss === 'Uber' });
  const effectiveExportEnemyLevel = !poe2
    ? (typeof cfg.enemyLevel === 'number' && Number.isFinite(cfg.enemyLevel) && cfg.enemyLevel > 0
      ? Math.min(85, Math.round(cfg.enemyLevel))
      : defaultEnemyLevel)
    : cfg.enemyLevel;
  const defaultEnemyDefences = resolveDefaultEnemyDefences(
    build.game,
    exportEnemyTier,
    effectiveExportEnemyLevel,
    { isUber: boss === 'Uber' },
  );
  lines.push(`  <Config activeConfigSet="1">`);
  lines.push(`    <ConfigSet id="1">`);

  // Build deduplicated ordered <Input> map: seed canonical BuildConfig entries first, then merge
  // generic `cfg.rawInputs` pass-through keys without losing non-whitelisted PoB config inputs.
  type ConfigInputEntry =
    | { kind: 'boolean'; value: boolean }
    | { kind: 'number'; value: number }
    | { kind: 'string'; value: string };
  const configInputs = new Map<string, ConfigInputEntry>();
  const setBool = (name: string, value: boolean) => configInputs.set(name, { kind: 'boolean', value });
  const setNum = (name: string, value: number) => {
    if (Number.isFinite(value)) configInputs.set(name, { kind: 'number', value });
  };
  const setStr = (name: string, value: string) => configInputs.set(name, { kind: 'string', value });

  // Canonical BuildConfig keys (owned by typed fields above rawInputs so UI/config mutations always win).
  const numericContext = { game: build.game, treeVersion: build.tree?.treeVersion };
  const CANONICAL_CONFIG_KEYS = new Set<string>([
    'decayInflictedPerSecond',
    'adhesiveGrenadesStationary',
    'conditionEnemyAlwaysDecayed',
    'conditionEnemyHasDecay',
    'enemyLevel',
    'enemyIsBoss',
    'enemyFireResist',
    'enemyColdResist',
    'enemyLightningResist',
    'enemyChaosResist',
    'enemyArmour',
    'enemyEvasion',
    'usePowerCharges',
    'powerCharges',
    'overridePowerCharges',
    'useFrenzyCharges',
    'frenzyCharges',
    'overrideFrenzyCharges',
    'useEnduranceCharges',
    'enduranceCharges',
    'overrideEnduranceCharges',
    'buffOnslaught',
    'conditionEnemyShocked',
    'conditionShockEffect',
    'haveMountainsTeachings',
    'hollowFormChannelDps',
    'hollowBellsTriggerDps',
    'poe2MartyrPassivePoint',
    'conditionEnemyChilled',
    'conditionLowLife',
    'conditionFullLife',
    'buffArcaneSurge',
    'buffTailwind',
    'conditionEnemyIntimidated',
    'conditionEnemyUnnerved',
    'conditionEnemyBlinded',
    'conditionEnemyTaunted',
    ...getOwnedRawConfigKeys(numericContext),
    'conditionEnemyFireExposure',
    'conditionEnemyColdExposure',
    'conditionEnemyLightningExposure',
    'buffFortification',
    'overrideFortification',
    'activeGuardSkill',
    'pantheonMajorGod',
    'pantheonMajor',
    'pantheonMinorGod',
    'pantheonMinor',
    'resistancePenalty',
    'bandit',
    'customMods',
  ]);
  const INTERNAL_RAW_INPUT_KEYS = new Set<string>([
    'spectreIds',
    'beastCompanionIds',
    'enemyDistancePlaceholder',
    'selfCurseCount',
    '_prePresetEnemyLevel',
    '_prePresetEnemyIsBoss',
    '_prePresetRawEnemyIsBoss',
    '__enemyIsUber',
  ]);

  setNum('enemyLevel', effectiveExportEnemyLevel);
  setStr('enemyIsBoss', boss);
  for (const field of [
    'enemyFireResist',
    'enemyColdResist',
    'enemyLightningResist',
    'enemyChaosResist',
    'enemyArmour',
    'enemyEvasion',
  ] as const) {
    const val = cfg[field];
    if (typeof val === 'number' && Number.isFinite(val) && val !== defaultEnemyDefences[field]) {
      setNum(field, val);
    }
  }
  const exportChargeInput = (charge: 'Power' | 'Frenzy' | 'Endurance', typedVal: number) => {
    const plainKey = `${charge.toLowerCase()}Charges`;
    const overrideKey = `override${charge}Charges`;
    const imported = getImportedChargeOverride(cfg, charge);
    const raw = Number(cfg.rawInputs?.[overrideKey]);
    if (poe2) {
      const val =
        imported !== undefined && raw === imported && Number.isFinite(typedVal) && typedVal !== imported
          ? typedVal
          : Number.isFinite(raw) && imported === undefined && typedVal === 3
            ? raw
            : typedVal;
      setNum(overrideKey, val);
      return;
    }
    setNum(plainKey, typedVal);
    if (cfg.rawInputs && Object.hasOwn(cfg.rawInputs, overrideKey)) {
      const val =
        imported !== undefined && raw === imported && Number.isFinite(typedVal) && typedVal !== imported
          ? typedVal
          : Number.isFinite(raw)
            ? raw
            : typedVal;
      setNum(overrideKey, val);
    }
  };
  setBool('usePowerCharges', cfg.usePowerCharges);
  exportChargeInput('Power', cfg.powerCharges);
  setBool('useFrenzyCharges', cfg.useFrenzyCharges);
  exportChargeInput('Frenzy', cfg.frenzyCharges);
  setBool('useEnduranceCharges', cfg.useEnduranceCharges);
  exportChargeInput('Endurance', cfg.enduranceCharges);
  setBool('buffOnslaught', cfg.onslaught);
  if (poe2) {
    if (cfg.configBossFaceBroken !== undefined) {
      CANONICAL_CONFIG_KEYS.add('configBossFaceBroken');
      setNum('configBossFaceBroken', cfg.configBossFaceBroken);
    }
    if (cfg.conditionUsedGlorySkillInPast20Sec !== undefined) {
      CANONICAL_CONFIG_KEYS.add('conditionUsedGlorySkillInPast20Sec');
      setBool('conditionUsedGlorySkillInPast20Sec', cfg.conditionUsedGlorySkillInPast20Sec);
    }
    if (cfg.conditionBlazingCritical !== undefined) {
      CANONICAL_CONFIG_KEYS.add('conditionBlazingCritical');
      setBool('conditionBlazingCritical', cfg.conditionBlazingCritical);
    }
    const stationary = cfg.adhesiveGrenadesStationary ?? Number(cfg.rawInputs?.adhesiveGrenadesStationary ?? 0);
    if (Number.isFinite(stationary)) setNum('adhesiveGrenadesStationary', Math.max(0, stationary));
    const decay = cfg.decayInflictedPerSecond ?? Number(cfg.rawInputs?.decayInflictedPerSecond ?? 0);
    if (Number.isFinite(decay) && decay >= 0) setNum('decayInflictedPerSecond', decay);
    setBool('conditionEnemyAlwaysDecayed', cfg.conditionEnemyAlwaysDecayed ??
      Boolean(cfg.rawInputs?.conditionEnemyAlwaysDecayed ?? cfg.rawInputs?.conditionEnemyHasDecay));
  }
  setBool('conditionEnemyShocked', cfg.enemyShocked);
  if (cfg.shockValue > 0 || poe2) {
    setNum('conditionShockEffect', cfg.shockValue);
  }
  if (cfg.haveMountainsTeachings) setBool('haveMountainsTeachings', true);
  if (cfg.hollowFormChannelDps) setBool('hollowFormChannelDps', true);
  if (cfg.hollowBellsTriggerDps) setBool('hollowBellsTriggerDps', true);
  if (poe2 && typeof cfg.poe2MartyrPassivePoint === 'boolean') {
    setBool('poe2MartyrPassivePoint', cfg.poe2MartyrPassivePoint);
  }
  if (cfg.enemyChilled) setBool('conditionEnemyChilled', true);
  if (cfg.conditionLowLife) setBool('conditionLowLife', true);
  if (cfg.conditionFullLife) setBool('conditionFullLife', true);
  if (cfg.buffArcaneSurge) setBool('buffArcaneSurge', true);
  if (cfg.buffTailwind) setBool('buffTailwind', true);
  if (cfg.enemyIntimidated) setBool('conditionEnemyIntimidated', true);
  if (cfg.enemyUnnerved) setBool('conditionEnemyUnnerved', true);
  if (cfg.enemyBlinded) setBool('conditionEnemyBlinded', true);
  if (cfg.enemyTaunted) setBool('conditionEnemyTaunted', true);
  // Claim only explicitly configured controls so legacy raw inputs still round-trip.
  if (cfg.stance !== undefined) {
    CANONICAL_CONFIG_KEYS.add('bloodSandStance');
    CANONICAL_CONFIG_KEYS.add('stance');
    setStr('bloodSandStance', cfg.stance.toUpperCase());
  }
  for (const key of ['conditionSurrounded', 'conditionInStealth'] as const) {
    if (cfg[key] !== undefined) {
      CANONICAL_CONFIG_KEYS.add(key);
      setBool(key, cfg[key]);
    }
  }
  for (const [field, key] of [['valour', 'multiplierValour'], ['glory', 'multiplierGlory'], ['darkness', 'multiplierDarkness']] as const) {
    if (cfg[field] !== undefined) {
      CANONICAL_CONFIG_KEYS.add(key);
      setNum(key, cfg[field]);
    }
  }
  for (const spec of getConfigNumericFieldsForContext(numericContext)) {
    const input = spec.serializeXmlValue(cfg, numericContext);
    if (input) setNum(input.key, input.value);
  }
  if (cfg.enemyFireExposure) setBool('conditionEnemyFireExposure', true);
  if (cfg.enemyColdExposure) setBool('conditionEnemyColdExposure', true);
  if (cfg.enemyLightningExposure) setBool('conditionEnemyLightningExposure', true);
  if (cfg.fortified) {
    setBool('buffFortification', true);
    if (cfg.fortificationStacks !== undefined && cfg.fortificationStacks !== 20) {
      setNum('overrideFortification', cfg.fortificationStacks);
    }
  }
  if (cfg.activeGuardSkill && cfg.activeGuardSkill !== 'None') {
    setStr('activeGuardSkill', cfg.activeGuardSkill);
  }
  if (cfg.pantheonMajor && cfg.pantheonMajor !== 'None') {
    const pobMajorGod = cfg.pantheonMajor === 'BrineKing' ? 'TheBrineKing' : cfg.pantheonMajor;
    setStr('pantheonMajorGod', pobMajorGod);
  }
  if (cfg.pantheonMinor && cfg.pantheonMinor !== 'None') {
    setStr('pantheonMinorGod', cfg.pantheonMinor);
  }
  if (
    !poe2 &&
    typeof cfg.rawInputs?.resistancePenalty === 'number' &&
    Number.isFinite(cfg.rawInputs.resistancePenalty) &&
    cfg.rawInputs.resistancePenalty !== -60
  ) {
    setNum('resistancePenalty', cfg.rawInputs.resistancePenalty);
  }

  if (cfg.guardAmount !== undefined) {
    CANONICAL_CONFIG_KEYS.add('guardAmount');
    if (cfg.guardAmount > 0) setNum('guardAmount', cfg.guardAmount);
  }

  if (cfg.reservedNightguard !== undefined) {
    CANONICAL_CONFIG_KEYS.add('reservedNightguard');
    CANONICAL_CONFIG_KEYS.add('reservedDarkness');
    if (cfg.reservedNightguard > 0) setNum('reservedNightguard', cfg.reservedNightguard);
  }

  // Generic pass-through for all non-canonical, non-internal PoB `<Input>` keys in `cfg.rawInputs`.
  if (cfg.rawInputs) {
    const hasNumericStationary =
      typeof cfg.rawInputs.multiplierStationarySeconds === 'number' &&
      Number.isFinite(cfg.rawInputs.multiplierStationarySeconds);
    for (const [key, value] of Object.entries(cfg.rawInputs)) {
      if (!key || key.startsWith('__') || INTERNAL_RAW_INPUT_KEYS.has(key) || CANONICAL_CONFIG_KEYS.has(key)) {
        continue;
      }
      // A Desktop skill survives individual overrides, but a new WebPoB selection supersedes it.
      if (!poe2 && key === 'presetBossSkills' && typeof value === 'string') {
        const native = cfg.rawInputs.bossSkillPreset;
        if (value === 'None' || (native !== undefined && resolveBossSkillPresetFromUpstreamName(value, boss)?.id !== native)) continue;
      }
      // Re-serialize PoB 1 numeric `conditionStationary` cleanly (avoid emitting synthetic `multiplierStationarySeconds` separately).
      if (key === 'multiplierStationarySeconds' && hasNumericStationary) {
        setNum('conditionStationary', value as number);
        continue;
      }
      if (key === 'conditionStationary' && hasNumericStationary) {
        setNum('conditionStationary', cfg.rawInputs.multiplierStationarySeconds as number);
        continue;
      }
      if (typeof value === 'boolean') {
        setBool(key, value);
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        setNum(key, value);
      } else if (typeof value === 'string') {
        setStr(key, value);
      }
    }
  }

  // Synthesize Desktop PoB 1 `presetBossSkills` and pre-conversion Physical inputs for active native WebPoB presets
  // and emit explicit 0% elemental penetrations for non-upstream PoE 1 & PoE 2 Pinnacle/Uber presets so Desktop PoB
  // preserves 0% penetration instead of falling back to generic 3% Pinnacle / 8% Uber tier penetration.
  if (activeNativePreset) {
    const raw = cfg.rawInputs ?? {};
    const isConvertingDesktopSkill =
      !poe2 && (mappedUpstream?.upstreamName === 'Maven Memory Game' || mappedUpstream?.upstreamName === 'Sirus Meteor');
    const convertedBasePhys = isConvertingDesktopSkill
      ? resolveNativeConvertedPresetBasePhysical(activeNativePreset, raw, 'Average')
      : undefined;
    if (!poe2 && mappedUpstream && (!isConvertingDesktopSkill || convertedBasePhys !== undefined)) {
      setStr('presetBossSkills', mappedUpstream.upstreamName);
      if (convertedBasePhys !== undefined) {
        setNum('enemyPhysicalDamage', Math.round(convertedBasePhys));
        setNum('enemyFireDamage', 0);
        setNum('enemyColdDamage', 0);
        setNum('enemyLightningDamage', 0);
        setNum('enemyChaosDamage', 0);
      }
    } else if (boss === 'Pinnacle' || boss === 'Uber') {
      for (const ele of ['Fire', 'Cold', 'Lightning'] as const) {
        const penKey = `enemy${ele}Pen`;
        if (!configInputs.has(penKey)) {
          setNum(penKey, activeNativePreset.penetration?.[ele] ?? 0);
        }
      }
    }
  }

  for (const [name, entry] of configInputs.entries()) {
    if (entry.kind === 'boolean') {
      lines.push(`      <Input name="${escapeXml(name)}" boolean="${entry.value}" />`);
    } else if (entry.kind === 'number') {
      lines.push(`      <Input name="${escapeXml(name)}" number="${entry.value}" />`);
    } else {
      lines.push(`      <Input name="${escapeXml(name)}" string="${escapeXml(entry.value)}" />`);
    }
  }
  if (poe2) {
    for (const name of POE2_COUNT_PLACEHOLDERS) {
      const value = cfg.rawInputs?.[`__pobPlaceholder:${name}`];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        lines.push(`      <Placeholder name="${name}" number="${value}" />`);
      }
    }
  }
  let customMods = poe2 ? normalizeStatLineToPoe2En(cfg.customMods) : normalizePoe1CustomMods(cfg.customMods);
  if (poe2 && cfg.rawInputs) {
    // The original quest inputs above reproduce these lines on reimport.
    const lines = customMods.split(/\r?\n/);
    for (const [key, value] of Object.entries(cfg.rawInputs)) {
      if (!/^__questMods\d+$/.test(key) || typeof value !== 'string') continue;
      for (const line of value.split('\n')) {
        const index = lines.lastIndexOf(line);
        if (index >= 0) lines.splice(index, 1);
      }
    }
    customMods = lines.join('\n');
  }
  const overrideMods = poe2 ? exportPoe2NodeOverrideMods(build) : [];
  if (customMods.trim() || overrideMods.length) {
    // Desktop reads plain English. Retain source annotations separately for
    // WebPoB editing when normalization would discard them.
    const input = `      <Input name="customMods" string="${escapeXml([customMods, ...overrideMods].filter(Boolean).join('\n'))}"`;
    const original = !poe2 && customMods !== cfg.customMods && /\{[^}]+\}/.test(cfg.customMods)
      ? ` webpobPoe1CustomMods="${escapeXml(cfg.customMods)}"` : '';
    lines.push(input + (input.length + original.length + 3 <= MAX_TAG_HEADER_CHARS ? original : '') + ' />');
  }
  lines.push(`    </ConfigSet>`);
  lines.push(`  </Config>`);

  appendPartyMods(lines, build.config.importedPartyMods ?? []);

  // <Notes>
  lines.push(`  <Notes>${escapeXml(build.notes)}</Notes>`);
  const plannerMeta = poe2 ? sanitizePoe2BuildPlannerMetadata(build.poe2Planner) : undefined;
  if (plannerMeta) {
    const attrs = ['version="1"'];
    if (plannerMeta.name) attrs.push(`name="${escapeXml(plannerMeta.name)}"`);
    if (plannerMeta.author) attrs.push(`author="${escapeXml(plannerMeta.author)}"`);
    lines.push(`  <WebPoBPlanner ${attrs.join(' ')}>`);
    if (plannerMeta.description) {
      lines.push(`    <Description>${escapeXml(plannerMeta.description)}</Description>`);
    }
    for (const slot of POE2_PLANNER_SLOTS) {
      const note = plannerMeta.slotNotes?.[slot];
      if (!note) continue;
      const mode = normalizePoe2PlannerSlotNoteMode(note.mode);
      lines.push(`    <SlotNote slot="${escapeXml(slot)}" mode="${mode}">${escapeXml(note.text)}</SlotNote>`);
    }
    lines.push('  </WebPoBPlanner>');
  }
  lines.push(`</${rootTag}>`);
  return lines.join('\n');
}

/**
 * Compresses and Base64URL-encodes a `Build` into a standard Path of Building share code.
 */
export function encodeBuildToPobCode(build: Build): string {
  const xml = buildToPobXml(build);
  const compressed = deflate(new TextEncoder().encode(xml));
  return bytesToBase64Url(compressed);
}

/** Security bounds for PoB share code & XML decoding (guards against zip bombs / browser OOM). */
export const MAX_POB_ENCODED_CHARS = 2 * 1024 * 1024;
export const MAX_POB_COMPRESSED_BYTES = 1_572_864;
export const MAX_POB_INFLATED_BYTES = 8 * 1024 * 1024;
export const MAX_POB_XML_CHARS = 8 * 1024 * 1024;
export const MAX_XML_ITEMS = 1000;
export const MAX_XML_ITEM_SETS = 32;
export const MAX_XML_SPECS = 64;
export const MAX_XML_SKILL_SETS = 32;
export const MAX_XML_SKILL_GROUPS = 256;
export const MAX_XML_GEMS_PER_GROUP = 64;
export const MAX_XML_MINION_IDS = 128;
export const MAX_XML_CONFIG_INPUTS = 1000;
const INFLATE_INPUT_SLICE_BYTES = 64 * 1024;
const REMOTE_BUILD_FETCH_TIMEOUT_MS = 20_000;

export interface DecodePobOptions {
  maxEncodedChars?: number;
  maxCompressedBytes?: number;
  maxInflatedBytes?: number;
}

/**
 * Decodes a Path of Building share code (Base64URL + zlib) back into raw XML string
 * using streaming bounded inflation so malicious high-ratio payloads abort immediately.
 */
export function decodePobCodeToXml(code: string, options: DecodePobOptions = {}): string {
  const maxEncoded = options.maxEncodedChars ?? MAX_POB_ENCODED_CHARS;
  const maxCompressed = options.maxCompressedBytes ?? MAX_POB_COMPRESSED_BYTES;
  const maxInflated = options.maxInflatedBytes ?? MAX_POB_INFLATED_BYTES;

  if (code.length > maxEncoded) {
    throw new Error(`PoB share code exceeds maximum allowed length (${maxEncoded} chars).`);
  }
  const bytes = base64UrlToBytes(code);
  if (bytes.byteLength > maxCompressed) {
    throw new Error(`Compressed PoB payload exceeds maximum allowed size (${maxCompressed} bytes).`);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let overflowError: Error | null = null;

  const inflator = new Inflate();
  inflator.onData = (chunk: Uint8Array | ArrayBuffer | string) => {
    if (overflowError) return;
    const buf =
      chunk instanceof Uint8Array
        ? chunk
        : chunk instanceof ArrayBuffer
          ? new Uint8Array(chunk)
          : new TextEncoder().encode(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxInflated) {
      overflowError = new Error(
        `Decompressed PoB XML exceeds maximum allowed size (${maxInflated} bytes).`,
      );
      throw overflowError;
    }
    // Copy slice because pako may reuse internal output buffers across onData calls
    chunks.push(buf.slice());
  };

  try {
    for (let offset = 0; offset < bytes.byteLength; offset += INFLATE_INPUT_SLICE_BYTES) {
      const end = Math.min(offset + INFLATE_INPUT_SLICE_BYTES, bytes.byteLength);
      const isLast = end >= bytes.byteLength;
      inflator.push(bytes.subarray(offset, end), isLast);
      if (overflowError) throw overflowError;
      if (inflator.err) {
        throw new Error(inflator.msg || `zlib inflate failed (code ${inflator.err})`);
      }
    }
  } catch (err) {
    if (overflowError) throw overflowError;
    throw err;
  }

  const combined = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    combined.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

function parseNodeList(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function parseAllocationOrderIds(raw: string | undefined): number[] {
  return (raw ?? '').split(',')
    .map((token) => token.trim())
    .filter((token) => /^\d+$/.test(token))
    .map(Number);
}

function isUpstreamGemId(id: string | undefined): id is string {
  return !!id && /^Metadata\/Items\/Gems?\/.+/.test(id);
}

function validIndex(index: number | undefined): index is number {
  return index !== undefined && Number.isSafeInteger(index) && index > 0;
}

function parseStatSets(game: GameId, attrs: Record<string, string>, inner: string) {
  function selections(tag: string) {
    const entries = new Map<string, number>();
    if (game === 'poe2' && inner) {
      for (const el of iterateXmlElements(inner, tag, { headerOnly: true })) {
        const { grantedEffect, index } = parseAttributes(el.attrText);
        if (grantedEffect && validIndex(Number(index))) entries.set(grantedEffect, Number(index));
      }
    }
    const selected = attrs.skillId && attrs.skillId !== 'nil' ? entries.get(attrs.skillId)
      : entries.size === 1 ? entries.values().next().value : undefined;
    return { selected, map: entries.size ? Object.fromEntries(entries) : undefined };
  }
  const main = selections('StatSetIndex');
  const calcs = selections('StatSetCalcsIndex');
  const scalar = Number(attrs.statSetIndex);
  const scalarCalcs = Number(attrs.statSetIndexCalcs);
  const statSetIndex = main.selected ?? (validIndex(scalar) ? scalar : validIndex(scalarCalcs) ? scalarCalcs : undefined);
  const statSetIndexCalcs = calcs.selected ?? (validIndex(scalarCalcs) ? scalarCalcs : undefined);
  return {
    ...(statSetIndex && { statSetIndex }),
    ...(statSetIndexCalcs && { statSetIndexCalcs }),
    ...(main.map && { statSetByEffect: main.map }),
    ...(calcs.map && { statSetCalcsByEffect: calcs.map }),
  };
}

function serializeStatSets(game: GameId, gem: GemInstance, effectId?: string) {
  const main = gem.statSetIndex ?? (effectId ? gem.statSetByEffect?.[effectId] : undefined);
  const calcs = gem.statSetIndexCalcs ?? (effectId ? gem.statSetCalcsByEffect?.[effectId] : undefined) ?? main;
  const attrs = (validIndex(main) ? ` statSetIndex="${main}"` : '') +
    (validIndex(calcs) ? ` statSetIndexCalcs="${calcs}"` : '');
  const children: string[] = [];
  function write(tag: string, map: Record<string, number> | undefined, selected?: number) {
    const entries = new Map(Object.entries(map ?? {}));
    if (effectId && validIndex(selected)) entries.set(effectId, selected);
    for (const [id, index] of entries) {
      if (id && validIndex(index)) children.push(`<${tag} grantedEffect="${escapeXml(id)}" index="${index}"/>`);
    }
  }
  if (game === 'poe2') {
    write('StatSetIndex', gem.statSetByEffect, main);
    write('StatSetCalcsIndex', gem.statSetCalcsByEffect, calcs);
  }
  return { attrs, close: children.length ? '>' + children.join('') + '</Gem>' : ' />' };
}

function parsePositiveIntAttr(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : undefined;
}

const POE2_EXPLICIT_SPECTRE_COMPANION_REF_MAP: Readonly<Record<string, string>> = {
  summonspectreplayer: 'poe2_summonspectre',
  skillgemsummonspectre: 'poe2_summonspectre',
  'metadata/items/gems/skillgemsummonspectre': 'poe2_summonspectre',
  poe2_summonspectre: 'poe2_summonspectre',
  bindspectreplayer: 'poe2_bindspectre',
  skillgembindspectre: 'poe2_bindspectre',
  'metadata/items/gems/skillgembindspectre': 'poe2_bindspectre',
  poe2_bindspectre: 'poe2_bindspectre',
  summonbeastplayer: 'poe2_summonbeast',
  skillgemsummonbeast: 'poe2_summonbeast',
  'metadata/items/gems/skillgemsummonbeast': 'poe2_summonbeast',
  poe2_summonbeast: 'poe2_summonbeast',
  tamebeastplayer: 'poe2_tamebeast',
  skillgemtamebeast: 'poe2_tamebeast',
  'metadata/items/gems/skillgemtamebeast': 'poe2_tamebeast',
  'metadata/items/gem/skillgemtamebeast': 'poe2_tamebeast',
  poe2_tamebeast: 'poe2_tamebeast',
};

function matchGemId(
  game: GameId,
  rawGemId?: string,
  rawNameSpec?: string,
  rawSkillId?: string,
  rawVariantId?: string,
  itemActive = false,
): string | null {
  if (game === 'poe2') {
    const skillKey = rawSkillId?.trim().toLowerCase();
    if (skillKey && POE2_EXPLICIT_SPECTRE_COMPANION_REF_MAP[skillKey]) {
      return POE2_EXPLICIT_SPECTRE_COMPANION_REF_MAP[skillKey]!;
    }
    const variantKey = rawVariantId?.trim().toLowerCase();
    if (!skillKey && variantKey) {
      if (variantKey === 'tamebeast') return 'poe2_tamebeast';
      if (variantKey === 'summonbeast') return 'poe2_summonbeast';
      if (variantKey === 'bindspectre') return 'poe2_bindspectre';
      if (variantKey === 'summonspectre') return 'poe2_summonspectre';
    }
    const gemKey = rawGemId?.trim().toLowerCase();
    if (!skillKey && gemKey && POE2_EXPLICIT_SPECTRE_COMPANION_REF_MAP[gemKey]) {
      return POE2_EXPLICIT_SPECTRE_COMPANION_REF_MAP[gemKey]!;
    }
  }
  const resolved = resolveGemFromPobRef(game, {
    gemId: rawGemId,
    nameSpec: rawNameSpec,
    skillId: rawSkillId,
    variantId: rawVariantId,
  });
  // An unknown item effect can share a display name with a support. Preserve
  // its own ID, while allowing an explicitly identified support to stay linked.
  if (game === 'poe2' && (!resolved || resolved.category === 'support')) {
    const skillId = rawSkillId && rawSkillId !== 'nil' ? rawSkillId : undefined;
    const explicitSupport = /^Support/i.test(skillId ?? '') ||
      [skillId, rawGemId, rawVariantId].some(id => id && getGemById(game, id)?.category === 'support');
    if (!explicitSupport && (itemActive || (skillId && resolved?.category === 'support'))) {
      return skillId ?? rawNameSpec ?? null;
    }
  }
  return resolved?.id ?? null;
}

/**
 * PoE 1 Legacy of Phrecia (`*_alternate`) ascendancy node stats for Aristocrat, Paladin, and Whisperer.
 * Used when an imported build references a `3_25_alternate`..`3_28_alternate` tree whose alternate
 * ascendancy node IDs are absent from the standard PoE 1 passive tree JSON.
 */
const PHRECIA_ALTERNATE_NODE_STATS: Readonly<Record<number, readonly string[]>> = {
  // Aristocrat (alternate Duelist / Slayer slot)
  2748: ['40% increased Strength'], // Illicit Gains
  50743: ['40% increased Intelligence'], // Private Tuition
  11154: ['40% increased Dexterity'], // Fancy Foil
  30851: ['+20% to Quality of all Skill Gems'], // Centerpiece
  46836: ['+1 to Level of all Skill Gems'], // Family Heirlooms
  35022: ['+4 to Level of all non-Exceptional Support Gems'], // Gem-lined Cap
  // Paladin (alternate Duelist / Champion slot)
  2134: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  2437: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  38874: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  49271: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  11127: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  363: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  29126: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  54067: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  43835: ['Regenerate 0.5% of Life per second', '5% increased effect of Non-Curse Auras from your Skills'],
  13763: ['Nearby Enemies take 25% increased Elemental Damage'], // Light of Divinity
  42396: ['Magic Utility Flasks applied to you have 40% increased Effect'], // Field Medicine
  40171: ['40% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target'], // Absolution
  46492: ['Enemies Taunted by you take 20% increased Damage'], // Bring the Battle
  // Whisperer (alternate Ranger / Deadeye slot)
  1116: ['10% increased Attack Damage', '6% increased maximum Mana'],
  21095: ['10% increased Attack Damage', '6% increased maximum Mana'],
  540: ['10% increased Attack Damage', '6% increased maximum Mana'],
  24726: ['10% increased Attack Damage', '6% increased maximum Mana'],
  15390: ['10% increased Attack Damage', '6% increased maximum Mana'],
  9982: ['10% increased Attack Damage', '6% increased maximum Mana'],
  27553: ['10% increased Attack Damage', '6% increased maximum Mana'],
  17123: ['10% increased Attack Damage', '6% increased maximum Mana'],
  30419: ['10% increased Attack Damage', '6% increased maximum Mana'],
  2266: [
    '+4 to Minimum Frenzy Charges',
    '+4 to Minimum Power Charges',
    '+1 to Maximum Frenzy Charges',
    '+1 to Maximum Power Charges',
  ], // there is more
  26415: ['20% of Damage taken Recouped as Mana', '100% of Physical Damage is taken from Mana before Life'], // don't panic yet
  // Harbinger (alternate Witch / Occultist slot)
  63336: ['10% increased Energy Shield Recharge Rate', '15% increased Mana Regeneration Rate'],
  1811: ['10% increased Energy Shield Recharge Rate', '15% increased Mana Regeneration Rate'],
  23770: ['10% increased Energy Shield Recharge Rate', '15% increased Mana Regeneration Rate'],
  58661: ['10% increased Energy Shield Recharge Rate', '15% increased Mana Regeneration Rate'],
  39702: [
    '30% of Non-Chaos Damage taken bypasses Energy Shield',
    'Gain 20% of Maximum Mana as Extra Maximum Energy Shield',
    'Gain 10% of Maximum Life as Extra Maximum Energy Shield',
  ],
  34822: ['100% increased Area of Effect of Hex Skills'],
  3702: ['55% increased Cooldown Recovery Rate'],
};

function unwrapXmlTextContent(raw: string): string {
  if (!raw) return '';
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const lt = raw.indexOf('<', i);
    if (lt === -1) {
      out += unescapeXml(raw.slice(i));
      break;
    }
    if (lt > i) {
      out += unescapeXml(raw.slice(i, lt));
    }
    if (raw.startsWith('<![CDATA[', lt)) {
      const end = raw.indexOf(']]>', lt + 9);
      if (end === -1) {
        out += unescapeXml(raw.slice(lt));
        break;
      }
      out += raw.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (raw.startsWith('<!--', lt)) {
      const end = raw.indexOf('-->', lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (raw.startsWith('<?', lt)) {
      const end = raw.indexOf('?>', lt + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    out += '<';
    i = lt + 1;
  }
  return out;
}

/**
 * Locates a direct root child `<WebPoBPlanner ...>...</WebPoBPlanner>` element (`stack.length === 1`)
 * using quote-aware tag scanning while tracking element nesting and consistently skipping
 * processing instructions (`<?...?>`), comments (`<!--...-->`), and `<![CDATA[...]]>` blocks.
 */
function findRootWebPoBPlannerXml(xml: string): { attrText: string; body: string } | null {
  const stack: string[] = [];
  const counts = new Map<string, number>();
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) return null;
    const skipped = skipXmlSpecial(xml, lt);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    if (xml.startsWith('</', lt)) {
      const close = matchXmlCloseTag(xml, lt);
      if (!close) {
        i = lt + 2;
        continue;
      }
      popXmlTagStack(stack, counts, close.tagLower);
      i = close.nextIndex;
      continue;
    }
    const open = readXmlOpenTag(xml, lt);
    if (!open) {
      i = lt + 1;
      continue;
    }

    if (stack.length === 1 && open.tagLower === 'webpobplanner') {
      if (open.selfClosing) return { attrText: open.attrText, body: '' };
      const matched = findMatchingXmlClose(xml, open.nextIndex, 'webpobplanner');
      return matched ? { attrText: open.attrText, body: xml.slice(open.nextIndex, matched.contentEnd) } : null;
    }

    if (!open.selfClosing) {
      pushXmlTagStack(stack, counts, open.tagLower);
    }
    i = open.nextIndex;
  }
  return null;
}

function parsePoe2PlannerXml(xml: string): Build['poe2Planner'] {
  const planner = findRootWebPoBPlannerXml(xml);
  if (!planner) return undefined;
  const { name, author } = parseAttributes(planner.attrText);
  const body = planner.body;
  let description: string | undefined;
  const slotNotes: Partial<Record<EquipmentSlotId, { text: string; mode?: string }>> = {};

  let i = 0;
  while (i < body.length) {
    const lt = body.indexOf('<', i);
    if (lt === -1) break;
    const skipped = skipXmlSpecial(body, lt);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    if (body.startsWith('</', lt)) {
      const close = matchXmlCloseTag(body, lt);
      i = close ? close.nextIndex : lt + 2;
      continue;
    }
    const open = readXmlOpenTag(body, lt);
    if (!open) {
      i = lt + 1;
      continue;
    }
    if (open.selfClosing) {
      i = open.nextIndex;
      continue;
    }
    const matched = findMatchingXmlClose(body, open.nextIndex, open.tagLower);
    if (!matched) break;
    if (open.tagLower === 'description') {
      description = unwrapXmlTextContent(body.slice(open.nextIndex, matched.contentEnd));
    } else if (open.tagLower === 'slotnote') {
      const content = unwrapXmlTextContent(body.slice(open.nextIndex, matched.contentEnd));
      if (content) {
        const { slot, mode } = parseAttributes(open.attrText);
        if (isValidPoe2PlannerSlot(slot)) {
          slotNotes[slot] = { text: content, mode };
        }
      }
    }
    i = matched.nextIndex;
  }

  return sanitizePoe2BuildPlannerMetadata({
    name,
    author,
    description,
    slotNotes,
  });
}

/**
 * Parses official Path of Building XML (PoE 1 or PoE 2) into a WebPoB `Build` object.
 */
export function xmlToBuild(xml: string): Build {
  if (xml.length > MAX_POB_XML_CHARS) {
    throw new Error(`PoB XML exceeds maximum allowed length (${MAX_POB_XML_CHARS} chars).`);
  }
  const trimmedXml = xml.trim();
  if (/^(?:<!doctype\s+html\b|<html\b)/i.test(trimmedXml)) {
    throw new Error(
      'Received an HTML webpage instead of a Path of Building XML/code. If this is a poe.ninja character page, click "Copy PoB code" on the page and paste the PoB code or poe.ninja/poe2/pob/... link instead.',
    );
  }
  const hasPobRoot = /<PathOfBuilding2?\b/i.test(trimmedXml);
  const hasBuildTag = /<Build\b/i.test(trimmedXml);
  if (!hasPobRoot && !hasBuildTag) {
    throw new Error(
      'Invalid Path of Building XML: missing <PathOfBuilding> or <PathOfBuilding2> root element.',
    );
  }

  const hasPoe2Markers =
    /treeVersion="(?:0_\d+|1_0(?:[_."]|$))/i.test(trimmedXml) ||
    /targetVersion="0_\d+"/i.test(trimmedXml) ||
    /\b(?:classInternalId|ascendancyInternalId)="/i.test(trimmedXml) ||
    /weaponSet[123]Nodes="/i.test(trimmedXml) ||
    /<WeaponSet[123]\b/i.test(trimmedXml);
  const isPoe2 =
    /<PathOfBuilding2\b/i.test(trimmedXml) ||
    /className="(?:Sorceress|Monk|Warrior|Mercenary|Huntress|Druid)"/i.test(trimmedXml) ||
    /(?:ascendClassName|ascendancyName)="(?:Master at Arms|Knight|Infiltrator)"/i.test(trimmedXml) ||
    hasPoe2Markers;
  const game: GameId = isPoe2 ? 'poe2' : 'poe1';

  const buildTag = findFirstXmlElement(trimmedXml, 'Build', { headerOnly: true });
  const buildAttrs = buildTag ? parseAttributes(buildTag.attrText) : {};

  const classes = getClassesForGame(game);
  const matchBuildClassOrAsc = (
    raw: string | undefined,
  ): { classId?: string; ascendancyId?: string } => {
    const clean = (raw ?? '').trim();
    if (!clean || /^none$/i.test(clean)) return {};
    const simplified = toSimplifiedZh(clean);
    const aliased = game === 'poe2' ? POE2_CLASS_ZH_ALIASES[simplified] : undefined;
    const candidates = [clean, simplified, ...(aliased ? [aliased] : [])];
    const compact = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '');
    const candidateCompacts = new Set(candidates.map(compact));
    const directClass = classes.find((c) =>
      [c.id, c.name.en, c.name.zh, c.name.zhTw].some((v) => v && candidateCompacts.has(compact(v))),
    );
    if (directClass) return { classId: directClass.id };
    for (const c of classes) {
      const asc = c.ascendancies.find((a) =>
        [a.id, a.name.en, a.name.zh, a.name.zhTw].some((v) => v && candidateCompacts.has(compact(v))),
      );
      if (asc) return { classId: c.id, ascendancyId: asc.id };
    }
    return {};
  };

  let classDef = classes[0]!;
  let matchedBuildClass = false;
  let ascendancyId = '';

  const matchedFromClassName = matchBuildClassOrAsc(buildAttrs.className);
  if (matchedFromClassName.classId) {
    classDef = classes.find((c) => c.id === matchedFromClassName.classId) ?? classDef;
    matchedBuildClass = true;
    if (matchedFromClassName.ascendancyId) {
      ascendancyId = matchedFromClassName.ascendancyId;
    }
  }

  const rawBuildAsc = (buildAttrs.ascendClassName || buildAttrs.ascendancyName || '').trim();
  if (rawBuildAsc && !/^none$/i.test(rawBuildAsc)) {
    const matchedFromAscName = matchBuildClassOrAsc(rawBuildAsc);
    if (matchedFromAscName.ascendancyId) {
      ascendancyId = matchedFromAscName.ascendancyId;
      if (matchedFromAscName.classId && (!matchedBuildClass || classDef.id !== matchedFromAscName.classId)) {
        classDef = classes.find((c) => c.id === matchedFromAscName.classId) ?? classDef;
        matchedBuildClass = true;
      }
    } else if (!matchedFromAscName.classId) {
      // Preserve unlisted alternate ascendancy names (e.g. PoE 1 Phrecia Aristocrat / Harbinger).
      ascendancyId = rawBuildAsc;
    }
  }

  const initialClassId = classDef.id;
  const initialAscendancyId = ascendancyId;
  const level = Math.max(1, Math.min(100, Number(buildAttrs.level ?? 90) || 90));
  const buildSecondaryAscendancyId =
    game === 'poe1'
      ? resolveBloodlineAscendancyId(
          buildAttrs.secondaryAscendClassName || buildAttrs.secondaryAscendancyName,
        )
      : '';
  const mainSocketGroupIdx = Math.max(1, Number(buildAttrs.mainSocketGroup ?? 1) || 1);

  // Parse <Item> elements first so both <Tree><Spec><Sockets> and <Items><ItemSet> can resolve itemIds
  const items: Record<string, Item> = {};
  const numIdToItemId = new Map<string, string>();
  let itemCount = 0;
  for (const itemEl of iterateXmlElements(xml, 'Item', { pairedOnly: true })) {
    itemCount++;
    if (itemCount > MAX_XML_ITEMS) {
      throw new Error(`PoB XML exceeds maximum allowed <Item> count (${MAX_XML_ITEMS}).`);
    }
    const attrs = parseAttributes(itemEl.attrText);
    const numId = attrs.id ?? String(numIdToItemId.size + 1);
    const body = unescapeXml(itemEl.innerXml).trim();
    const itemId = `imp_item_${numId}`;
    const itemOptions = getItemParseOptions(body, attrs, game);
    const parsed = parseItemText(normalizeItemAltVariantHeaders(body), itemId, game, itemOptions);
    if (parsed) {
      if (itemOptions.variantAlts) parsed.variantAlts = itemOptions.variantAlts;
      if (attrs.league) parsed.league = attrs.league;
      items[itemId] = parsed;
      numIdToItemId.set(numId, itemId);
    }
  }

  // Parse <Items activeItemSet="..."> & all <ItemSet> blocks (scoped to <Items>...</Items>)
  const parseXmlWeaponSet = (
    attrs: Record<string, string>,
  ): { raw: number; active: WeaponSetId } | undefined => {
    const raw = Number(attrs.weaponSet);
    if (Number.isInteger(raw) && raw >= 1) {
      return { raw, active: raw === 3 ? 3 : raw === 2 ? 2 : 1 };
    }
    if (attrs.useSecondWeaponSet === 'true') return { raw: 2, active: 2 };
    if (attrs.useSecondWeaponSet === 'false') return { raw: 1, active: 1 };
    return undefined;
  };
  const itemsSectionMatch = findFirstXmlElement(xml, 'Items');
  const itemsHeaderAttrs = itemsSectionMatch ? parseAttributes(itemsSectionMatch.attrText) : {};
  const itemsSectionXml = itemsSectionMatch && !itemsSectionMatch.selfClosing ? itemsSectionMatch.innerXml : xml;
  const requestedItemSetId = itemsHeaderAttrs.activeItemSet || '1';
  const itemSets: ItemSetSpec[] = [];
  const itemSetJewelsList: Array<Record<number, string>> = [];
  const parseSlotsFromBlock = (
    blockXml: string,
  ): {
    eq: Partial<Record<EquipmentSlotId, string>>;
    fl: Partial<Record<EquipmentSlotId, boolean>>;
    jewels: Record<number, string>;
  } => {
    const eq: Partial<Record<EquipmentSlotId, string>> = {};
    const fl: Partial<Record<EquipmentSlotId, boolean>> = {};
    const jewels: Record<number, string> = {};
    for (const slotEl of iterateXmlElements(blockXml, 'Slot', { headerOnly: true })) {
      const attrs = parseAttributes(slotEl.attrText);
      const rawSlotName = attrs.name?.trim();
      const itemId = attrs.itemId ? numIdToItemId.get(attrs.itemId) : undefined;
      if (rawSlotName && itemId) {
        const jewelSlotMatch = rawSlotName.match(/^Jewel(?:\s+Socket)?\s+(\d+)$/i);
        if (jewelSlotMatch) {
          const jewelNodeId = Number(jewelSlotMatch[1]);
          if (Number.isSafeInteger(jewelNodeId) && jewelNodeId > 0) {
            jewels[jewelNodeId] = itemId;
          }
          continue;
        }
        const slotName = rawSlotName as EquipmentSlotId;
        eq[slotName] = itemId;
        if ((slotName.startsWith('Flask ') || slotName.startsWith('Charm ')) && attrs.active === 'true') {
          fl[slotName] = true;
        }
      }
    }
    return { eq, fl, jewels };
  };
  for (const itemSetEl of iterateXmlElements(itemsSectionXml, 'ItemSet')) {
    if (itemSets.length >= MAX_XML_ITEM_SETS) {
      throw new Error(`PoB XML exceeds maximum allowed <ItemSet> count (${MAX_XML_ITEM_SETS}).`);
    }
    const isAttrs = parseAttributes(itemSetEl.attrText);
    const isInner = itemSetEl.innerXml;
    const { eq, fl, jewels } = parseSlotsFromBlock(isInner);
    const ws = parseXmlWeaponSet(isAttrs) ?? parseXmlWeaponSet(itemsHeaderAttrs);
    itemSets.push({
      id: isAttrs.id || String(itemSets.length + 1),
      title: isAttrs.title || (itemSets.length === 0 ? 'Default' : `Set ${itemSets.length + 1}`),
      equipped: eq,
      ...(ws ? { weaponSet: ws.active, ...(ws.raw > 3 ? { rawWeaponSet: ws.raw } : {}) } : {}),
      ...(Object.keys(fl).length > 0 ? { activeFlaskSlots: fl } : {}),
    });
    itemSetJewelsList.push(jewels);
  }
  let legacyItemSetJewels: Record<number, string> = {};
  if (itemSets.length === 0) {
    // Legacy PoB XML without <ItemSet> wrappers: parse direct <Slot> children of <Items>
    const { eq, fl, jewels } = parseSlotsFromBlock(itemsSectionXml);
    legacyItemSetJewels = jewels;
    const ws = parseXmlWeaponSet(itemsHeaderAttrs);
    if (Object.keys(eq).length > 0 || (game === 'poe2' && ws)) {
      itemSets.push({
        id: '1',
        title: 'Default',
        equipped: eq,
        ...(ws ? { weaponSet: ws.active, ...(ws.raw > 3 ? { rawWeaponSet: ws.raw } : {}) } : {}),
        ...(Object.keys(fl).length > 0 ? { activeFlaskSlots: fl } : {}),
      });
      itemSetJewelsList.push(jewels);
    }
  }
  let activeItemSetIndex = itemSets.findIndex((s) => s.id === requestedItemSetId);
  if (activeItemSetIndex < 0) {
    const numericIdx = Number(requestedItemSetId) - 1;
    activeItemSetIndex =
      Number.isFinite(numericIdx) && numericIdx >= 0 && numericIdx < itemSets.length ? numericIdx : 0;
  }
  const activeItemSet = itemSets[activeItemSetIndex];
  // Limb sides are encoded by Slot, not by the item's base. Shared IDs take
  // their active side first, then the first reference for inactive items.
  const assignedLimbs = new Set<string>();
  for (const set of itemSets) {
    for (const [slot, id] of Object.entries(set.equipped)) {
      if (!/^(Arm|Leg)( [12])?$/.test(slot) || !id) continue;
      if (set !== activeItemSet && assignedLimbs.has(id)) continue;
      const item = items[id];
      if (!item) continue;
      item.slotType = slot as EquipmentSlotId;
      assignedLimbs.add(id);
    }
  }
  const activeItemSetJewels = itemSetJewelsList[activeItemSetIndex] ?? legacyItemSetJewels;
  const equipped: Partial<Record<EquipmentSlotId, string>> = activeItemSet ? { ...activeItemSet.equipped } : {};
  const activeFlaskSlots: Partial<Record<EquipmentSlotId, boolean>> = activeItemSet?.activeFlaskSlots
    ? { ...activeItemSet.activeFlaskSlots }
    : {};
  const activeWeaponSet: WeaponSetId =
    buildAttrs.activeWeaponSet === '3'
      ? 3
      : buildAttrs.activeWeaponSet === '2'
        ? 2
        : buildAttrs.activeWeaponSet === '1'
          ? 1
          : activeItemSet?.weaponSet ?? parseXmlWeaponSet(itemsHeaderAttrs)?.active ?? 1;

  // Parse <Tree activeSpec="..."> & ALL <Spec> elements (scoped to <Tree>...</Tree>)
  const defaultTree = getTreeForGame(game);
  const defaultStartNodeId = defaultTree.classStartNodeIds[classDef.id];
  const treeSectionMatch = findFirstXmlElement(xml, 'Tree');
  const treeHeaderAttrs = treeSectionMatch ? parseAttributes(treeSectionMatch.attrText) : {};
  const treeSectionXml = treeSectionMatch && !treeSectionMatch.selfClosing ? treeSectionMatch.innerXml : xml;
  const requestedSpecId = treeHeaderAttrs.activeSpec || '1';
  const requestedSpecIdx = Math.max(1, Number(requestedSpecId) || 1) - 1;

  const treeSpecs: TreeSpec[] = [];
  const treeSpecIds: Array<string | undefined> = [];
  const treeSpecPhreciaModLines: string[][] = [];
  const treeSpecResolvedMeta: Array<{ classId: string; ascendancyId: string }> = [];
  const resolvePoe1ClassFromSpecAttrs = (
    specAttrs: Record<string, string>,
    knownClassId?: string,
  ): { classId?: string; ascendancyId?: string } => {
    const classNum = specAttrs.classId !== undefined && specAttrs.classId !== '' ? Number(specAttrs.classId) : NaN;
    const resolvedClassId = Number.isInteger(classNum) ? POE1_NUM_TO_CLASS[classNum] : undefined;
    const effectiveClassId = resolvedClassId ?? knownClassId;
    const ascNum =
      specAttrs.ascendClassId !== undefined && specAttrs.ascendClassId !== ''
        ? Number(specAttrs.ascendClassId)
        : NaN;
    let resolvedAscId: string | undefined;
    if (effectiveClassId && Number.isInteger(ascNum) && ascNum > 0) {
      const cls = classes.find((c) => c.id === effectiveClassId);
      resolvedAscId = cls?.ascendancies.find((a) => POE1_ASCENDANCY_TO_NUM[a.id] === ascNum)?.id;
    }
    return {
      ...(resolvedClassId ? { classId: resolvedClassId } : {}),
      ...(resolvedAscId ? { ascendancyId: resolvedAscId } : {}),
    };
  };
  const fullSpecTreeCache = new WeakMap<object, boolean>();
  for (const specEl of iterateXmlElements(treeSectionXml, 'Spec')) {
    if (treeSpecs.length >= MAX_XML_SPECS) {
      throw new Error(`PoB XML exceeds maximum allowed <Spec> count (${MAX_XML_SPECS}).`);
    }
    const specAttrs = parseAttributes(specEl.attrText);
    const specInner = specEl.innerXml;
    const specTree = getTreeForGame(game, specAttrs.treeVersion);
    const canonicalNodeId = (id: number) => game === 'poe2' ? resolveCanonicalPassiveNodeId(specTree, id) : id;
    const canonicalNodeIds = (ids: number[]) => game === 'poe2' ? [...new Set(ids.map(canonicalNodeId))] : ids;
    const canonicalNodeRecord = <T>(record: Record<number, T>): Record<number, T> => {
      const result: Record<number, T> = {};
      for (const [key, value] of Object.entries(record)) {
        const id = canonicalNodeId(Number(key));
        // Explicit primary entries take precedence regardless of input/key order.
        result[id] = record[id] ?? value;
      }
      return result;
    };
    let isFullSpecTree = fullSpecTreeCache.get(specTree);
    if (isFullSpecTree === undefined) {
      isFullSpecTree = Object.keys(specTree.nodes).length >= 500;
      fullSpecTreeCache.set(specTree, isFullSpecTree);
    }
    const keepSpecNode = (id: number): boolean =>
      isFullSpecTree ? Boolean(specTree.nodes[id]) : id > 0 && id < 65536;
    const ws1Child = findFirstXmlElement(specInner, 'WeaponSet1', { headerOnly: true });
    const ws2Child = findFirstXmlElement(specInner, 'WeaponSet2', { headerOnly: true });
    const ws3Child = findFirstXmlElement(specInner, 'WeaponSet3', { headerOnly: true });
    const rawWs1NodeIds = parseNodeList((ws1Child ? parseAttributes(ws1Child.attrText).nodes : undefined) ?? specAttrs.weaponSet1Nodes);
    const rawWs2NodeIds = parseNodeList((ws2Child ? parseAttributes(ws2Child.attrText).nodes : undefined) ?? specAttrs.weaponSet2Nodes);
    const rawWs3NodeIds = parseNodeList((ws3Child ? parseAttributes(ws3Child.attrText).nodes : undefined) ?? specAttrs.weaponSet3Nodes);
    const weaponSet1NodeIds = canonicalNodeIds(rawWs1NodeIds).filter(keepSpecNode);
    const weaponSet2NodeIds = canonicalNodeIds(rawWs2NodeIds).filter(keepSpecNode);
    const weaponSet3NodeIds = canonicalNodeIds(rawWs3NodeIds).filter(keepSpecNode);
    const wsExclusiveSet = new Set<number>([...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds]);
    const rawUnmappedSpecNodes = parseNodeList(specAttrs.nodes);
    const rawSpecNodes = canonicalNodeIds(rawUnmappedSpecNodes);
    let allocatedNodeIds = rawSpecNodes.filter(
      (id) => keepSpecNode(id) && !wsExclusiveSet.has(id),
    );
    const phreciaModLines: string[] = [];
    if (game === 'poe1' && /_alternate$/i.test(specAttrs.treeVersion ?? '')) {
      for (const id of rawSpecNodes) {
        if (specTree.nodes[id]) continue;
        const altStats = PHRECIA_ALTERNATE_NODE_STATS[id];
        if (altStats) {
          phreciaModLines.push(...altStats);
        }
      }
    }
    const clusterNodeIds =
      game === 'poe1'
        ? rawSpecNodes.filter(
            (id) => (id >= 65536 || POE1_NESTED_EXPANSION_SOCKET_IDS.has(id)) && !specTree.nodes[id],
          )
        : [];

    let specClassId = initialClassId;
    let specAscendancyId = initialAscendancyId;
    if (!matchedBuildClass || !specAscendancyId) {
      const fromSpecAttrs =
        game === 'poe2'
          ? resolvePoe2ClassFromSpecAttrs({
              treeVersion: specAttrs.treeVersion || specTree.version,
              classId: specAttrs.classId,
              ascendClassId: specAttrs.ascendClassId,
              classInternalId: specAttrs.classInternalId,
              ascendancyInternalId: specAttrs.ascendancyInternalId,
              knownClassId: matchedBuildClass ? specClassId : undefined,
            })
          : resolvePoe1ClassFromSpecAttrs(specAttrs, matchedBuildClass ? specClassId : undefined);
      if (!matchedBuildClass) {
        if (fromSpecAttrs.classId) specClassId = fromSpecAttrs.classId;
        if (!specAscendancyId && fromSpecAttrs.ascendancyId) {
          specAscendancyId = fromSpecAttrs.ascendancyId;
        }
      } else if (!specAscendancyId) {
        if (fromSpecAttrs.ascendancyId) {
          specAscendancyId = fromSpecAttrs.ascendancyId;
          if (fromSpecAttrs.classId) specClassId = fromSpecAttrs.classId;
        } else if (
          game === 'poe2' &&
          specAttrs.classInternalId &&
          fromSpecAttrs.classId &&
          initialClassId === classes[0]!.id
        ) {
          specClassId = fromSpecAttrs.classId;
        }
      }
    }
    if (isFullSpecTree && !specAscendancyId) {
      // Inspect pre-canonical IDs first so ascendancy class-option shadow nodes
      // (e.g. PoE 2 Abyssal Lich shadows) retain their distinct ascendancy identity.
      const inferred =
        inferClassAndAscendancyFromNodes(specTree, classes, [
          ...rawUnmappedSpecNodes,
          ...rawWs1NodeIds,
          ...rawWs2NodeIds,
          ...rawWs3NodeIds,
        ]) ??
        inferClassAndAscendancyFromNodes(specTree, classes, [
          ...allocatedNodeIds,
          ...weaponSet1NodeIds,
          ...weaponSet2NodeIds,
          ...weaponSet3NodeIds,
        ]);
      if (inferred) {
        specClassId = inferred.classId;
        specAscendancyId = inferred.ascendancyId;
      }
    }

    const oldSpecStartNodeId = specTree.classStartNodeIds[initialClassId] ?? defaultStartNodeId;
    const specStartNodeId = specTree.classStartNodeIds[specClassId] ?? defaultStartNodeId;
    if (oldSpecStartNodeId !== specStartNodeId) {
      const currentSpecNodeSet = new Set([
        ...allocatedNodeIds,
        ...weaponSet1NodeIds,
        ...weaponSet2NodeIds,
        ...weaponSet3NodeIds,
      ]);
      if (isDisconnectedWrongStartNode(specTree, oldSpecStartNodeId, specStartNodeId, currentSpecNodeSet)) {
        allocatedNodeIds = allocatedNodeIds.filter((id) => id !== oldSpecStartNodeId);
      }
    }
    if (specStartNodeId && !allocatedNodeIds.includes(specStartNodeId)) {
      allocatedNodeIds = [specStartNodeId, ...allocatedNodeIds];
    }
    const specAscStartNodeId =
      specTree.isOfficialFull && specAscendancyId
        ? getAscendancyStartNodeId(specTree, specAscendancyId)
        : undefined;
    if (
      specAscStartNodeId !== undefined &&
      !allocatedNodeIds.includes(specAscStartNodeId) &&
      allocatedNodeIds.some((id) => specTree.nodes[id]?.ascendancyId)
    ) {
      allocatedNodeIds = [...allocatedNodeIds, specAscStartNodeId];
    }
    // Preserve imported order before official tree hydration; membership in this spec is sufficient.
    const specAllocatedSet = new Set([
      ...allocatedNodeIds, ...clusterNodeIds, ...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds,
    ]);
    const allocationOrder = sanitizeOrderIdsForSpec(
      canonicalNodeIds(parseAllocationOrderIds(specAttrs.webpobAllocationOrder)), specAllocatedSet,
    );
    const ascendancyAllocationOrder = sanitizeOrderIdsForSpec(
      canonicalNodeIds(parseAllocationOrderIds(specAttrs.webpobAscendancyOrder)), specAllocatedSet,
    );
    // Preserve ALL <Spec><Sockets> jewel nodeIds (including Voices / cluster jewel / legacy socket IDs absent from tree.nodes)
    let specJewels: Record<number, string> = {};
    for (const jsEl of iterateXmlElements(specInner, 'Socket', { headerOnly: true })) {
      const attrs = parseAttributes(jsEl.attrText);
      const nodeId = Number(attrs.nodeId);
      const itemId = attrs.itemId ? numIdToItemId.get(attrs.itemId) : undefined;
      if (Number.isFinite(nodeId) && nodeId > 0 && itemId) {
        specJewels[nodeId] = itemId;
      }
    }
    specJewels = canonicalNodeRecord(specJewels);
    for (const [rawJewelNodeId, jewelItemId] of Object.entries(activeItemSetJewels)) {
      const jewelNodeId = canonicalNodeId(Number(rawJewelNodeId));
      if (Number.isSafeInteger(jewelNodeId) && jewelNodeId > 0 && !specJewels[jewelNodeId]) {
        specJewels[jewelNodeId] = jewelItemId;
      }
    }
    let specAttributeOverrides: Record<number, 'str' | 'dex' | 'int'> = {};
    for (const aoEl of iterateXmlElements(specInner, 'AttributeOverride', { headerOnly: true })) {
      const attrs = parseAttributes(aoEl.attrText);
      for (const id of parseNodeList(attrs.strNodes)) specAttributeOverrides[id] = 'str';
      for (const id of parseNodeList(attrs.dexNodes)) specAttributeOverrides[id] = 'dex';
      for (const id of parseNodeList(attrs.intNodes)) specAttributeOverrides[id] = 'int';
    }
    specAttributeOverrides = canonicalNodeRecord(specAttributeOverrides);
    let masteryEffects = canonicalNodeRecord(parseMasteryEffectsAttr(specAttrs.masteryEffects, specTree));
    if (game === 'poe2') {
      for (const [id, value] of Object.entries(canonicalNodeRecord(parseMasteryEffectsAttr(specAttrs.webpobVariantEffects)))) {
        if (getSelectedPassiveVariantEffect(specTree.nodes[Number(id)], value)) masteryEffects[Number(id)] = value;
      }
      for (const variantEl of iterateXmlElements(specInner, 'VariantOverride', { headerOnly: true })) {
        const attrs = parseAttributes(variantEl.attrText);
        const nodeId = canonicalNodeId(Number(attrs.nodeId));
        const effectId = Number(attrs.effectId);
        if (!Number.isSafeInteger(nodeId) || nodeId <= 0 || !Number.isSafeInteger(effectId) || effectId <= 0) continue;
        const value = String(effectId);
        // Cold imports must retain choices until the official tree is hydrated.
        if (!isFullSpecTree || getSelectedPassiveVariantEffect(specTree.nodes[nodeId], value)) {
          masteryEffects[nodeId] = value;
        }
      }
      if (isFullSpecTree) {
        masteryEffects = promoteExplicitPassiveVariantNodes(
          specTree, allocatedNodeIds, [...rawSpecNodes, ...rawWs1NodeIds, ...rawWs2NodeIds, ...rawWs3NodeIds],
          masteryEffects, specAscendancyId,
        );
        masteryEffects = inferPassiveVariantEffects(specTree,
          [...allocatedNodeIds, ...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds], masteryEffects, specAscendancyId);
      }
    }
    const specNodeOverrides = parseNodeOverrides(specInner);
    if (game === 'poe2' && isFullSpecTree && Object.keys(specNodeOverrides).length > 0) {
      for (const [nodeIdStr, ov] of Object.entries(specNodeOverrides)) {
        const nodeId = canonicalNodeId(Number(nodeIdStr));
        const node = specTree.nodes[nodeId];
        if (!node?.variantEffects?.length) continue;
        if (!getSelectedPassiveVariantEffect(node, masteryEffects[nodeId])) {
          const matched = matchPassiveVariantEffectFromOverride(node.variantEffects, ov);
          if (matched) {
            masteryEffects[nodeId] = String(matched.id);
          }
        }
        if (getSelectedPassiveVariantEffect(node, masteryEffects[nodeId])) {
          delete specNodeOverrides[Number(nodeIdStr)];
        }
      }
    }
    let specSecondaryAscendancyId =
      game === 'poe1'
        ? resolveBloodlineAscendancyId(specAttrs.secondaryAscendClassId)
        : '';
    if (game === 'poe1' && !specSecondaryAscendancyId) {
      for (const nid of allocatedNodeIds) {
        const asc = specTree.nodes[nid]?.ascendancyId;
        if (asc && asc.toLowerCase().startsWith('bloodline_')) {
          specSecondaryAscendancyId = resolveBloodlineAscendancyId(asc);
          if (specSecondaryAscendancyId) break;
        }
      }
    }
    treeSpecs.push({
      title: specAttrs.title || (treeSpecs.length === 0 ? 'Default' : `Spec ${treeSpecs.length + 1}`),
      treeVersion: specAttrs.treeVersion || specTree.version,
      allocatedNodeIds,
      ...(allocationOrder ? { allocationOrder } : {}),
      ...(ascendancyAllocationOrder ? { ascendancyAllocationOrder } : {}),
      ...(clusterNodeIds.length > 0 ? { clusterNodeIds } : {}),
      weaponSet1NodeIds,
      weaponSet2NodeIds,
      ...(game === 'poe2' || weaponSet3NodeIds.length > 0 ? { weaponSet3NodeIds } : {}),
      masteryEffects,
      ...(specSecondaryAscendancyId ? { secondaryAscendancyId: specSecondaryAscendancyId } : {}),
      ...(Object.keys(specJewels).length > 0 ? { socketedJewels: specJewels } : {}),
      ...(Object.keys(specAttributeOverrides).length > 0
        ? { attributeOverrides: specAttributeOverrides }
        : {}),
      ...(Object.keys(specNodeOverrides).length > 0
        ? { nodeOverrides: specNodeOverrides }
        : {}),
    });
    treeSpecIds.push(specAttrs.id);
    treeSpecPhreciaModLines.push(phreciaModLines);
    treeSpecResolvedMeta.push({ classId: specClassId, ascendancyId: specAscendancyId });
  }
  if (treeSpecs.length === 0) {
    treeSpecs.push({
      title: 'Default',
      treeVersion: defaultTree.version,
      allocatedNodeIds: defaultStartNodeId ? [defaultStartNodeId] : [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      ...(Object.keys(activeItemSetJewels).length > 0 ? { socketedJewels: { ...activeItemSetJewels } } : {}),
    });
    treeSpecIds.push(undefined);
    treeSpecPhreciaModLines.push([]);
    treeSpecResolvedMeta.push({ classId: initialClassId, ascendancyId: initialAscendancyId });
  }
  const specIdMatchIdx = treeSpecIds.findIndex((id) => id !== undefined && id === requestedSpecId);
  const activeTreeSpecIndex =
    specIdMatchIdx >= 0 ? specIdMatchIdx : Math.max(0, Math.min(treeSpecs.length - 1, requestedSpecIdx));
  const activeTreeSpec = treeSpecs[activeTreeSpecIndex]!;
  const activeSpecPhreciaModLines = treeSpecPhreciaModLines[activeTreeSpecIndex] ?? [];
  const activeSpecResolvedMeta = treeSpecResolvedMeta[activeTreeSpecIndex];
  if (activeSpecResolvedMeta) {
    classDef = classes.find((c) => c.id === activeSpecResolvedMeta.classId) ?? classDef;
    ascendancyId = activeSpecResolvedMeta.ascendancyId;
  }

  // Parse <Skills activeSkillSet="..."> & all <SkillSet> blocks
  // Track exact 1-based XML <Skill> ordinal so `mainSocketGroup` never shifts when empty or item-source <Skill/> tags precede it.
  const parseSkillGroupsFromBlock = (
    blockXml: string,
    prefix: string,
  ): { groups: SkillGroup[]; byXmlOrdinal: Map<number, string>; groupMineCounts: Map<string, number> } => {
    const parsed: SkillGroup[] = [];
    let hasGemEntry = false;
    const byXmlOrdinal = new Map<number, string>();
    const groupMineCounts = new Map<string, number>();
    let xmlOrdinal = 0;
    let groupCounter = 1;
    for (const skillEl of iterateXmlElements(blockXml, 'Skill')) {
      xmlOrdinal++;
      if (xmlOrdinal > MAX_XML_SKILL_GROUPS) {
        throw new Error(`PoB XML exceeds maximum allowed <Skill> group count (${MAX_XML_SKILL_GROUPS}).`);
      }
      const attrs = parseAttributes(skillEl.attrText);
      const parsedGroupCount = parsePositiveIntAttr(attrs.groupCount);
      const inner = skillEl.innerXml;
      const gems: GemInstance[] = [];
      let firstEnabledGemMineCount: number | undefined;
      let gemCounter = 1;
      let gemCount = 0;
      for (const gemEl of iterateXmlElements(inner, 'Gem')) {
        hasGemEntry = true;
        gemCount++;
        if (gemCount > MAX_XML_GEMS_PER_GROUP) {
          throw new Error(`PoB XML exceeds maximum allowed <Gem> count per group (${MAX_XML_GEMS_PER_GROUP}).`);
        }
        const gAttrs = parseAttributes(gemEl.attrText);
        const gemInner = gemEl.innerXml;
        const itemActive = gAttrs.fromItem === 'true' ||
          (gemCount === 1 && !gAttrs.gemId && /^Item:/i.test(attrs.source ?? ''));
        const effect = game === 'poe2' && gemCount === 1
          ? poe2ItemEffect(gAttrs.skillId) ?? (!gAttrs.gemId && !gAttrs.skillId && itemActive
            ? poe2ItemEffect(gAttrs.nameSpec) : undefined)
          : undefined;
        const matchedId = effect?.gemId ?? matchGemId(
          game,
          gAttrs.gemId,
          gAttrs.nameSpec,
          gAttrs.skillId,
          gAttrs.variantId,
          itemActive,
        );
        if (matchedId) {
          const parsedCount = Number(gAttrs.count ?? 1);
          const gemSkillPart =
            parsePositiveIntAttr(gAttrs.skillPart) ?? parsePositiveIntAttr(gAttrs.skillPartCalcs);
          // Official PoB 1 CalcActiveSkill.lua:686 only reads skillStageCount in MAIN mode (not skillStageCountCalcs).
          const gemStageCount =
            parsePositiveIntAttr(gAttrs.skillStageCount) ??
            (game === 'poe2' ? parsePositiveIntAttr(gAttrs.skillStageCountCalcs) : undefined);
          const gemMineCount = parsePositiveIntAttr(gAttrs.skillMineCount) ?? (gAttrs.skillMineCount === '0' ? 0 : undefined);
          if (gAttrs.enabled !== 'false' && firstEnabledGemMineCount === undefined) {
            if (gemMineCount !== undefined) {
              firstEnabledGemMineCount = gemMineCount;
            }
          }
          const statSets = parseStatSets(game, gAttrs, gemInner);
          const enableGlobalSlots: Record<number, boolean> = {};
          for (const [key, value] of Object.entries(gAttrs)) {
            const match = /^enableGlobal([1-9]\d*)$/.exec(key);
            if (match && Number.isSafeInteger(Number(match[1])) && value !== 'nil') {
              enableGlobalSlots[Number(match[1])] = value !== 'false';
            }
          }
          const baseGemLevel = Number(gAttrs.level ?? 20) || 20;
          const rawCorruptLevel =
            gAttrs.corruptLevel !== undefined ? Number(gAttrs.corruptLevel) : 0;
          const corruptLevel = Number.isFinite(rawCorruptLevel) ? Math.round(rawCorruptLevel) : 0;
          const gemCorrupted =
            gAttrs.corrupted === 'true' ? true : gAttrs.corrupted === 'false' ? false : undefined;
          const gemSkillMinion =
            gAttrs.skillMinion && gAttrs.skillMinion !== 'nil'
              ? gAttrs.skillMinion
              : gAttrs.skillMinionCalcs && gAttrs.skillMinionCalcs !== 'nil'
                ? gAttrs.skillMinionCalcs
                : undefined;
          const gemSkillMinionSkill =
            game === 'poe1'
              ? (parsePositiveIntAttr(gAttrs.skillMinionSkill) ??
                parsePositiveIntAttr(gAttrs.skillMinionSkillCalcs))
              : parsePositiveIntAttr(gAttrs.skillMinionSkill);
          const gemSkillMinionSkillCalcs = parsePositiveIntAttr(gAttrs.skillMinionSkillCalcs);
          gems.push({
            instanceId: `${prefix}_g_${groupCounter}_${gemCounter++}`,
            gemId: matchedId,
            level: Math.max(1, baseGemLevel + corruptLevel),
            quality: Number(gAttrs.quality ?? 0) || 0,
            enabled: gAttrs.enabled !== 'false',
            ...(corruptLevel !== 0 ? { corruptLevel } : {}),
            ...(gemCorrupted !== undefined ? { corrupted: gemCorrupted } : {}),
            ...(gAttrs.noReservation !== undefined ? { noReservation: gAttrs.noReservation === 'true' } : {}),
            ...(gemSkillMinion ? { skillMinion: gemSkillMinion } : {}),
            ...(gemSkillMinionSkill !== undefined ? { skillMinionSkill: gemSkillMinionSkill } : {}),
            ...(gemSkillMinionSkillCalcs !== undefined
              ? { skillMinionSkillCalcs: gemSkillMinionSkillCalcs }
              : {}),
            ...(gAttrs.skillMinionItemSet && gAttrs.skillMinionItemSet !== 'nil'
              ? { skillMinionItemSet: gAttrs.skillMinionItemSet } : {}),
            ...(gAttrs.nameSpec ? { nameSpec: gAttrs.nameSpec } : {}),
            ...(gAttrs.skillId && gAttrs.skillId !== 'nil' ? { skillIdAttr: gAttrs.skillId } : {}),
            ...(effect ? { nameSpec: effect.name, skillIdAttr: effect.skillId, fromItem: true } : {}),
            ...(gAttrs.count !== undefined &&
              Number.isFinite(parsedCount) &&
              (parsedCount > 1 ||
                (parsedCount === 1 && (gAttrs.fromItem === 'true' || /^Item:/i.test(attrs.source ?? '') ||
                  parsedGroupCount === 1 || gAttrs.webpobExplicitCount === 'true')))
              ? { count: Math.round(parsedCount) }
              : {}),
            ...(gemSkillPart !== undefined ? { skillPart: gemSkillPart } : {}),
            ...statSets,
            ...(isUpstreamGemId(gAttrs.gemId) ? { upstreamGemId: gAttrs.gemId } : {}),
            ...(gemStageCount !== undefined ? { stageCount: gemStageCount } : {}),
            ...(gemMineCount !== undefined ? { mineCount: gemMineCount } : {}),
            ...(gAttrs.fromItem === 'true' || ((game === 'poe1' || gems.length === 0) && Boolean(attrs.source && /^(?:Item:|Default Attack$)/i.test(attrs.source)))
              ? { fromItem: true }
              : {}),
            ...(gAttrs.variantId && gAttrs.variantId !== 'nil' ? { variantId: gAttrs.variantId } : {}),
            enableGlobalSlots,
            enableGlobal1: enableGlobalSlots[1] ?? true,
            enableGlobal2: enableGlobalSlots[2] ?? false,
          } as GemInstance);
        }
      }
      // PoE 1 3.28+ Imbued Support Gem on <Skill imbuedSupport="..."> (Level 1 support linked to the skill group)
      if (game === 'poe1' && attrs.imbuedSupport && attrs.imbuedSupport !== 'nil') {
        const imbuedId =
          matchGemId(game, undefined, attrs.imbuedSupport, undefined, undefined) ??
          matchGemId(game, undefined, `${attrs.imbuedSupport} Support`, undefined, undefined);
        if (imbuedId && !gems.some((g) => g.gemId === imbuedId)) {
          gems.push({
            instanceId: `${prefix}_g_${groupCounter}_${gemCounter++}`,
            gemId: imbuedId,
            level: 1,
            quality: 0,
            enabled: true,
            fromItem: true,
          });
        }
      }
      if (gems.length === 0 && attrs.skillId) {
        const effect = game === 'poe2' ? poe2ItemEffect(attrs.skillId) : undefined;
        const isFreeSceptreOrItemAura = /^Item:/i.test(attrs.source ?? '');
        const itemSkillMatched = effect?.gemId ?? matchGemId(game, undefined, attrs.label, attrs.skillId, undefined, isFreeSceptreOrItemAura);
        if (itemSkillMatched) {
          gems.push({
            instanceId: `${prefix}_g_${groupCounter}_1`,
            gemId: itemSkillMatched,
            level: Number(attrs.level ?? 20) || 20,
            quality: 0,
            enabled: true,
            ...(isFreeSceptreOrItemAura ? { fromItem: true } : {}),
            ...(isFreeSceptreOrItemAura && game === 'poe2' ? { nameSpec: attrs.label, skillIdAttr: attrs.skillId } : {}),
            ...(effect ? { nameSpec: effect.name, skillIdAttr: effect.skillId, fromItem: true } : {}),
            ...(isFreeSceptreOrItemAura && game === 'poe2' ? { spiritReservationOverride: 0 } : {}),
          });
        }
      }
      if (gems.length === 0 && (attrs.source || attrs.slot)) {
        // Resolve item-granted <Skill source="Item:1:Relic of the Pact, ..." slot="Weapon 1"/> when <Gem> & skillId are omitted
        let sourceItem: Item | undefined;
        const mSrcItem = attrs.source?.match(/^Item:(\d+):/i);
        if (mSrcItem?.[1]) {
          const mappedId = numIdToItemId.get(mSrcItem[1]);
          if (mappedId) sourceItem = items[mappedId];
        }
        if (!sourceItem && attrs.slot) {
          const slotItemId = equipped[attrs.slot as EquipmentSlotId];
          if (slotItemId) sourceItem = items[slotItemId];
        }
        if (sourceItem) {
          let grantedName: string | undefined;
          let grantedLevel = Number(attrs.level ?? 0) || 0;
          const sourceModLines = [
            ...(Array.isArray(sourceItem.implicits) ? sourceItem.implicits : []),
            ...(Array.isArray(sourceItem.explicits) ? sourceItem.explicits : []),
          ];
          for (const rawLine of sourceModLines) {
            if (typeof rawLine !== 'string') continue;
            const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
            let mGrant = cleanLine.match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i);
            if (mGrant) {
              grantedLevel = Number(mGrant[1]);
              grantedName = mGrant[2]!.trim();
              break;
            }
            mGrant = cleanLine.match(/^Grants Level\s+(\d+)\s+(.+?)(?:\s+Skill)?$/i);
            if (mGrant) {
              grantedLevel = Number(mGrant[1]);
              grantedName = mGrant[2]!.trim();
              break;
            }
            mGrant = cleanLine.match(/^Grants Skill:\s*(.+)$/i);
            if (mGrant) {
              grantedName = mGrant[1]!.trim();
              break;
            }
            mGrant = cleanLine.match(/^Trigger Level\s+(\d+)\s+([A-Za-z ':-]+?)\s+(?:on|when|from)\b/i);
            if (mGrant) {
              grantedLevel = Number(mGrant[1]);
              grantedName = mGrant[2]!.trim();
              break;
            }
          }
          if (!grantedName) {
            const itemLower = sourceItem.name.trim().toLowerCase();
            if (itemLower.includes('relic of the pact')) {
              grantedName = 'Blood Sacrament';
              grantedLevel = grantedLevel || 1;
            } else if (itemLower.includes("death's oath")) {
              grantedName = 'Death Aura';
              grantedLevel = grantedLevel || 20;
            } else if (itemLower.includes('whispering ice')) {
              grantedName = 'Icestorm';
              grantedLevel = grantedLevel || 1;
            } else if (itemLower.includes("arakaali's fang")) {
              grantedName = 'Raise Spiders';
              grantedLevel = grantedLevel || 1;
            } else if (itemLower.includes("doryani's fist")) {
              grantedName = "Doryani's Touch";
              grantedLevel = grantedLevel || 20;
            }
          }
          if (grantedName) {
            const grantId = game === 'poe2' ? sourceItem.grantedSkills?.find(g => g.name === grantedName)?.skillId : undefined;
            const effect = game === 'poe2' ? poe2ItemEffect(grantId ?? grantedName) : undefined;
            const itemSkillMatched = effect?.gemId ??
              matchGemId(game, undefined, grantedName, grantId, undefined, true) ??
              matchGemId(game, undefined, attrs.label, grantedName.replace(/\s+/g, ''), undefined);
            if (itemSkillMatched) {
              gems.push({
                instanceId: `${prefix}_g_${groupCounter}_1`,
                gemId: itemSkillMatched,
                level: grantedLevel || 20,
                ...(grantId ? { nameSpec: grantedName, skillIdAttr: grantId } : {}),
                ...(effect ? { nameSpec: effect.name, skillIdAttr: effect.skillId } : {}),
                quality: 0,
                enabled: true,
                fromItem: true,
                ...(game === 'poe2' ? { spiritReservationOverride: 0 } : {}),
              });
            }
          }
        }
      }
      if (gems.length > 0) {
        // PoB2 can store an item's army size only on Skill, with a default Gem count of one.
        const countGem = primaryCountGem(game, gems);
        if (countGem && parsedGroupCount !== undefined &&
          (countGem.count === undefined || countGem.fromItem || /^Item:/i.test(attrs.source ?? ''))) {
          countGem.count = parsedGroupCount;
        }
        let weaponSets = parseSkillWeaponSets(attrs, game);
        const slotSet = getWeaponSetForSlot(attrs.slot);
        const primary = gems[0]!;
        const rawTrimmedSource = attrs.source?.trim();
        const mNumericItemSource = rawTrimmedSource?.match(/^Item:(\d+):/i);
        const mappedSourceItemId = mNumericItemSource?.[1]
          ? numIdToItemId.get(mNumericItemSource[1])
          : undefined;
        const activeSlotItem = attrs.slot ? items[equipped[attrs.slot as EquipmentSlotId] ?? ''] : undefined;
        const sourceItem = mNumericItemSource
          ? (mappedSourceItemId ? items[mappedSourceItemId] : undefined)
          : activeSlotItem;
        let inferredItemSource: string | undefined;
        if (game === 'poe2' && sourceItem && (primary.fromItem || attrs.source === 'Default Attack' || primary.skillIdAttr)) {
          const name = getGemById(game, primary.gemId)?.name.en ?? primary.nameSpec ?? '';
          const equipmentSkillId = resolvePoe2EquipmentSkillId(name, sourceItem);
          if (equipmentSkillId) {
            primary.skillIdAttr = equipmentSkillId;
            primary.fromItem = true;
            inferredItemSource = `Item:${attrs.slot}:${sourceItem.name || sourceItem.baseName}`;
          }
          if (primary.fromItem && slotSet !== null && attrs.set1 === undefined && attrs.set2 === undefined &&
              attrs.set3 === undefined && !attrs.weaponSets) weaponSets = [slotSet];
        }
        const mainActiveRaw = Number(attrs.mainActiveSkill ?? attrs.mainActiveSkillCalcs ?? 1);
        const groupSkillPart =
          parsePositiveIntAttr(attrs.skillPart) ?? parsePositiveIntAttr(attrs.skillPartCalcs);
        const groupStatSetIndex =
          parsePositiveIntAttr(attrs.statSetIndex) ??
          parsePositiveIntAttr(attrs.statSetIndexCalcs);
        const groupStageCount =
          parsePositiveIntAttr(attrs.skillStageCount) ??
          (game === 'poe2' ? parsePositiveIntAttr(attrs.skillStageCountCalcs) : undefined);
        const canonicalSlotItemSource =
          game === 'poe2' &&
          attrs.slot &&
          activeSlotItem &&
          mappedSourceItemId === activeSlotItem.id
            ? `Item:${attrs.slot}:${activeSlotItem.name || activeSlotItem.baseName}`
            : undefined;
        const resolvedSourceItemId =
          mappedSourceItemId ?? (inferredItemSource && sourceItem ? sourceItem.id : undefined);
        const groupSource =
          canonicalSlotItemSource ||
          rawTrimmedSource ||
          inferredItemSource ||
          (attrs.mercenary === 'true' ? 'Mercenary' : undefined);
        const groupEnabled =
          attrs.enabled !== undefined ? attrs.enabled !== 'false' : attrs.active !== 'false';
        const groupId = `${prefix}_sg_${groupCounter}`;
        const legacyGroupMineCount =
          parsePositiveIntAttr(attrs.skillMineCount) ?? (attrs.skillMineCount === '0' ? 0 : undefined);
        const resolvedMineCount = legacyGroupMineCount ?? firstEnabledGemMineCount;
        if (legacyGroupMineCount !== undefined) {
          const isMineGem = (g: GemInstance) => {
            const def = getGemById(game, g.gemId);
            if (def?.category === 'support') return false;
            return Boolean(
              def?.tags.some((t: string) => t.toLowerCase() === 'mine') ||
              def?.skillTypes?.some((t: string) => t.toLowerCase() === 'mine') ||
              (/\bmine\b/i.test(g.nameSpec ?? g.gemId) && !/support/i.test(g.nameSpec ?? g.gemId)),
            );
          };
          const mineTargets = gems.filter(isMineGem);
          const targets =
            mineTargets.length > 0
              ? mineTargets
              : gems.filter((g) => g.enabled && getGemById(game, g.gemId)?.category !== 'support').slice(0, 1);
          for (const g of targets) {
            if (g.mineCount === undefined) {
              g.mineCount = legacyGroupMineCount;
            }
          }
        }
        if (resolvedMineCount !== undefined) {
          groupMineCounts.set(groupId, resolvedMineCount);
        }
        const translatedMainActive =
          game === 'poe2' && Number.isFinite(mainActiveRaw) && mainActiveRaw >= 1
            ? translatePoe2GroupMainActiveIndex(gems, mainActiveRaw, 'fromXml')
            : mainActiveRaw;
        parsed.push({
          id: groupId,
          label: attrs.label || `Skill Group ${groupCounter}`,
          enabled: groupEnabled,
          ...(attrs.includeInFullDPS === 'true' ? { includeInFullDps: true } : {}),
          slot: attrs.slot as EquipmentSlotId | undefined,
          weaponSets,
          ...(Number.isFinite(translatedMainActive) && translatedMainActive > 1
            ? { mainActiveSkillIndex: translatedMainActive }
            : {}),
          ...(groupSkillPart !== undefined ? { skillPart: groupSkillPart } : {}),
          ...(groupStatSetIndex !== undefined ? { statSetIndex: groupStatSetIndex } : {}),
          ...(groupStageCount !== undefined ? { stageCount: groupStageCount } : {}),
          ...(groupSource ? { source: groupSource } : {}),
          ...(resolvedSourceItemId ? { sourceItemId: resolvedSourceItemId } : {}),
          gems,
        });
        byXmlOrdinal.set(xmlOrdinal, groupId);
        groupCounter++;
      }
    }
    if (game === 'poe2') {
      // Older imports stored a same-name support as the first gem of an
      // otherwise support-only group. Bind only unclaimed equipped grants.
      for (const group of parsed) {
        const primary = group.gems[0];
        if (!primary || group.source || group.slot || primary.gemId !== 'poe2_elementaldischarge' ||
            group.gems.some(g => getGemById(game, g.gemId)?.category === 'active')) continue;
        const effect = poe2ItemEffect('Elemental Discharge')!;
        for (const [slot, itemId] of Object.entries(equipped)) {
          const item = items[itemId];
          const grant = item?.grantedSkills?.find(g => g.skillId === effect.skillId || g.name === effect.name);
          if (!item || !grant || parsed.some(other => (other.sourceItemId === itemId || other.slot === slot) &&
              other.gems.some(g => g.gemId === effect.gemId || g.skillIdAttr === effect.skillId))) continue;
          const set = getWeaponSetForSlot(slot);
          if (set && group.weaponSets && !group.weaponSets.includes(set)) continue;
          group.slot = slot as EquipmentSlotId;
          group.sourceItemId = itemId;
          group.source = `Item:${itemId}:${item.name}, ${item.baseName}`;
          if (set) group.weaponSets = [set];
          Object.assign(primary, { gemId: effect.gemId, skillIdAttr: effect.skillId, nameSpec: effect.name,
            fromItem: true, level: grant.level });
          break;
        }
      }
    }
    // Recover only when actual gem entries failed to resolve. Empty groups,
    // empty sets and builds with only virtual grants have no socketed skill.
    if (!parsed.length && hasGemEntry) {
      const fallback = makeFallbackSkillGroup(prefix);
      if (fallback) parsed.push(fallback);
    }
    return { groups: parsed, byXmlOrdinal, groupMineCounts };
  };

  const makeFallbackSkillGroup = (prefix: string): SkillGroup | undefined => {
    const fallbackGem = getGemsForGame(game)[0];
    if (!fallbackGem) return;
    return {
      id: `${prefix}_sg_1`,
      label: 'Main Skill',
      enabled: true,
      slot: game === 'poe1' ? 'Body Armour' : undefined,
      weaponSets: game === 'poe2' ? [1, 2, 3] : undefined,
      gems: [{ instanceId: `${prefix}_g_1`, gemId: fallbackGem.id, level: 20, quality: 20, enabled: true }],
    };
  };

  const skillsSectionMatch = findFirstXmlElement(xml, 'Skills');
  const skillsHeaderAttrs = skillsSectionMatch ? parseAttributes(skillsSectionMatch.attrText) : {};
  const skillsSectionXml = skillsSectionMatch?.innerXml ?? xml;
  const requestedSkillSetId = skillsHeaderAttrs.activeSkillSet || '1';
  const skillSets: SkillSetSpec[] = [];
  const skillSetMineCounts: Map<string, number>[] = [];
  for (const skillSetEl of iterateXmlElements(skillsSectionXml, 'SkillSet')) {
    if (skillSets.length >= MAX_XML_SKILL_SETS) {
      throw new Error(`PoB XML exceeds maximum allowed <SkillSet> count (${MAX_XML_SKILL_SETS}).`);
    }
    const ssAttrs = parseAttributes(skillSetEl.attrText);
    const ssInner = skillSetEl.innerXml;
    const setId = ssAttrs.id || String(skillSets.length + 1);
    const {
      groups: setSkills,
      byXmlOrdinal,
      groupMineCounts,
    } = parseSkillGroupsFromBlock(ssInner, `imp_ss${setId}`);
    const resolvedMainId =
      byXmlOrdinal.get(mainSocketGroupIdx) ??
      setSkills[mainSocketGroupIdx - 1]?.id ??
      setSkills[0]?.id ?? '';
    skillSets.push({
      id: setId,
      title: ssAttrs.title || (skillSets.length === 0 ? 'Default' : `Skill Set ${skillSets.length + 1}`),
      skills: setSkills,
      mainSkillGroupId: resolvedMainId,
    });
    skillSetMineCounts.push(groupMineCounts);
  }

  let activeSkillSetIndex = 0;
  let skills: SkillGroup[];
  let mainSkillGroupId: string;
  let activeGroupMineCounts = new Map<string, number>();
  if (skillSets.length > 0) {
    activeSkillSetIndex = skillSets.findIndex((s) => s.id === requestedSkillSetId);
    if (activeSkillSetIndex < 0) {
      const numericIdx = Number(requestedSkillSetId) - 1;
      activeSkillSetIndex =
        Number.isFinite(numericIdx) && numericIdx >= 0 && numericIdx < skillSets.length ? numericIdx : 0;
    }
    const activeSkillSet = skillSets[activeSkillSetIndex]!;
    skills = activeSkillSet.skills;
    mainSkillGroupId = activeSkillSet.mainSkillGroupId ?? skills[0]?.id ?? '';
    activeGroupMineCounts = skillSetMineCounts[activeSkillSetIndex] ?? new Map<string, number>();
  } else {
    const {
      groups: parsedGroups,
      byXmlOrdinal,
      groupMineCounts,
    } = parseSkillGroupsFromBlock(skillsSectionXml, 'imp');
    skills = parsedGroups;
    mainSkillGroupId =
      byXmlOrdinal.get(mainSocketGroupIdx) ??
      skills[mainSocketGroupIdx - 1]?.id ??
      skills[0]?.id ?? '';
    activeGroupMineCounts = groupMineCounts;
  }

  // Parse <Config> inputs using clean official PoB defaults (`enemyIsBoss` defaults to Pinnacle in both PoB1 & PoB2!)
  const ruleset = getRuleset(game);
  const normalizePantheonMajor = (
    raw: string | undefined,
  ): Build['config']['pantheonMajor'] | undefined => {
    if (!raw) return undefined;
    const normalized = raw.trim().replace(/^The/, '');
    if (
      normalized === 'None' ||
      normalized === 'BrineKing' ||
      normalized === 'Lunaris' ||
      normalized === 'Solaris' ||
      normalized === 'Arakaali'
    ) {
      return normalized;
    }
    return undefined;
  };
  const normalizePantheonMinor = (
    raw: string | undefined,
  ): Build['config']['pantheonMinor'] | undefined => {
    if (!raw) return undefined;
    const normalized = raw.trim();
    if (
      normalized === 'None' ||
      normalized === 'Abberath' ||
      normalized === 'Gruthkul' ||
      normalized === 'Ralakesh' ||
      normalized === 'Shakari' ||
      normalized === 'Tukohama' ||
      normalized === 'Garukhan' ||
      normalized === 'Yugul' ||
      normalized === 'Ryslatha'
    ) {
      return normalized;
    }
    return undefined;
  };
  const buildPantheonMajor =
    game === 'poe1' ? normalizePantheonMajor(buildAttrs.pantheonMajorGod || buildAttrs.pantheonMajor) : undefined;
  const buildPantheonMinor =
    game === 'poe1' ? normalizePantheonMinor(buildAttrs.pantheonMinorGod || buildAttrs.pantheonMinor) : undefined;
  const config: Build['config'] = {
    ...createDefaultConfig(),
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyFireResist: ruleset.defaultEnemyEleResist,
    enemyColdResist: ruleset.defaultEnemyEleResist,
    enemyLightningResist: ruleset.defaultEnemyEleResist,
    enemyChaosResist: game === 'poe1' ? 30 : 0,
    enemyArmour: game === 'poe1' ? 61989 : 8063,
    enemyEvasion: game === 'poe1' ? 10143 : 1175,
    usePowerCharges: false,
    useFrenzyCharges: false,
    useEnduranceCharges: false,
    onslaught: false,
    enemyShocked: false,
    shockValue: 0,
    enemyChilled: false,
    ...(buildPantheonMajor ? { pantheonMajor: buildPantheonMajor } : {}),
    ...(buildPantheonMinor ? { pantheonMinor: buildPantheonMinor } : {}),
  };
  let banditFromConfig: Build['bandit'] | undefined;
  let explicitEnemyLevel = false;
  let explicitEnemyFireRes = false;
  let explicitEnemyColdRes = false;
  let explicitEnemyLightningRes = false;
  let explicitEnemyChaosRes = false;
  let explicitEnemyArmour = false;
  let explicitEnemyEvasion = false;
  // Quest config predates detached passives. Resolve by area as well as
  // choice name, including cold XML imports before the tree is available.
  const rewardKeys: [number, RegExp][] = [
    [34570, /clearfell|winter wolf/i], [46213, /freythorn|gembloom/i], [17386, /ogham manor|candlemass/i],
    [22820, /valley of the titans|medallion|clan relic/i], [49308, /spires of deshar|garukhan/i],
    [14354, /azak bog|gemrot/i], [52660, /venom/i], [49123, /jiquani|flame core/i],
    [9654, /silent hall/i], [61963, /tribal medicine|karui lesson/i], [30762, /tawhoa/i],
    [61559, /tasalio/i], [7855, /ngamahu/i], [64768, /abandoned prison|goddess of justice/i],
    [48343, /khari crossing|mysterious vial/i], [55625, /kriar village|gemcrust/i],
    [7753, /uhtred/i], [44745, /vorana/i], [57906, /medved/i],
  ];
  const rewards = new Set(game === 'poe2' && !/^0[_.]/.test(activeTreeSpec.treeVersion)
    ? activeTreeSpec.allocatedNodeIds : []);
  const explicitRewards = rewardKeys.some(([id]) => rewards.has(id));
  const questCustomModLines: string[] = [...activeSpecPhreciaModLines];
  let rawInputs: Record<string, boolean | number | string> = {};
  const spectreIdSet = new Set<string>();
  const beastIdSet = new Set<string>();
  const buildSectionMatch = findFirstXmlElement(trimmedXml, 'Build', { pairedOnly: true });
  const spectreSearchBlocks = [
    ...(buildSectionMatch ? [buildSectionMatch.innerXml] : []),
    ...Array.from(iterateXmlElements(trimmedXml, 'Spectres', { pairedOnly: true }), (el) => el.innerXml),
    ...(game === 'poe2'
      ? Array.from(iterateXmlElements(trimmedXml, 'BeastCompanions', { pairedOnly: true }), (el) => el.innerXml)
      : []),
  ];
  for (const sBlock of spectreSearchBlocks) {
    for (const spEl of iterateXmlElements(sBlock, 'Spectre', { headerOnly: true })) {
      const spAttrs = parseAttributes(spEl.attrText);
      const sid = spAttrs.id?.trim();
      if (sid) {
        if (!spectreIdSet.has(sid) && spectreIdSet.size >= MAX_XML_MINION_IDS) {
          throw new Error(`PoB XML exceeds maximum allowed <Spectre> count (${MAX_XML_MINION_IDS}).`);
        }
        spectreIdSet.add(sid);
      }
    }
    if (game === 'poe2') {
      for (const bcEl of iterateXmlElements(sBlock, 'BeastCompanion', { headerOnly: true })) {
        const bcAttrs = parseAttributes(bcEl.attrText);
        const bid = bcAttrs.id?.trim();
        if (bid) {
          if (!beastIdSet.has(bid) && beastIdSet.size >= MAX_XML_MINION_IDS) {
            throw new Error(`PoB XML exceeds maximum allowed <BeastCompanion> count (${MAX_XML_MINION_IDS}).`);
          }
          beastIdSet.add(bid);
        }
      }
    }
  }
  if (spectreIdSet.size > 0) {
    rawInputs.spectreIds = [...spectreIdSet].join(',');
  }
  if (game === 'poe2' && beastIdSet.size > 0) {
    // Store the `<Build><BeastCompanion>` bank in `rawInputs.beastCompanionIds` without
    // overwriting unconfigured `SummonBeast` / `TameBeast` gems whose `skillMinion` was intentionally unset.
    rawInputs.beastCompanionIds = [...beastIdSet].join(',');
  }
  const decodeCustomModString = (raw: string): string =>
    raw
      .replace(/&#x0*a;/gi, '\n')
      .replace(/&#0*10;/g, '\n')
      .replace(/&#x0*d;/gi, '')
      .replace(/&#0*13;/g, '')
      .replace(/\r\n/g, '\n');
  const collectedCustomModInputs: string[] = [];
  let selfCurseCount = 0;
  let hasDesktopConfigPlaceholders = false;
  if (game === 'poe2' && activeTreeSpec.treeVersion === '1_0') {
    rawInputs.__questCharmSlots = 0;
  }
  const activeConfigXml = extractActiveConfigSetXml(xml);
  let inputCount = 0;
  for (const inputEl of iterateXmlElements(activeConfigXml, ['Input', 'Placeholder'], { headerOnly: true })) {
    inputCount++;
    if (inputCount > MAX_XML_CONFIG_INPUTS) {
      throw new Error(`PoB XML exceeds maximum allowed <Input> count (${MAX_XML_CONFIG_INPUTS}).`);
    }
    const elemTag = inputEl.tagLower;
    const attrs = parseAttributes(inputEl.attrText);
    const key = attrs.name;
    // Preserve PoB 2 count hints separately from explicit inputs, including when the input is zero.
    if (elemTag === 'placeholder') {
      if (key && key !== 'customMods' && key !== 'enemyDistance') {
        hasDesktopConfigPlaceholders = true;
      }
      if (key === 'customMods' && attrs.string) {
        const decoded = decodeCustomModString(attrs.string).trim();
        if (decoded && !collectedCustomModInputs.includes(decoded)) {
          collectedCustomModInputs.push(decoded);
        }
      } else if (key === 'enemyDistance' && attrs.number !== undefined) {
        const parsedDist = Number(attrs.number);
        if (Number.isFinite(parsedDist) && parsedDist >= 0) {
          rawInputs.enemyDistancePlaceholder = parsedDist;
        }
      } else if (game === 'poe2' && POE2_COUNT_PLACEHOLDERS.some(name => name === key) && attrs.number?.trim()) {
        const count = Number(attrs.number);
        if (Number.isFinite(count) && count >= 0) rawInputs[`__pobPlaceholder:${key}`] = count;
      }
      continue;
    }
    // Validate once before either raw or typed assignments (including explicit enemy overrides).
    if (attrs.number !== undefined && (!attrs.number.trim() || !Number.isFinite(Number(attrs.number)))) continue;
    if (key && !/^quest/i.test(key) && key !== 'customMods') {
      if (attrs.boolean !== undefined) {
        const boolVal = attrs.boolean === 'true';
        rawInputs[key] = boolVal;
        if (/^playerCursedWith/i.test(key) && boolVal) {
          selfCurseCount += 1;
        }
        if (key === 'conditionImpaledRecently' && boolVal && rawInputs.conditionImpaledEnemyRecently === undefined) {
          rawInputs.conditionImpaledEnemyRecently = true;
        }
        if (key === 'conditionAdrenaline' && boolVal && rawInputs.buffAdrenaline === undefined) {
          rawInputs.buffAdrenaline = true;
        }
      } else if (attrs.number !== undefined) {
        const parsedNum = Number(attrs.number);
        if (Number.isFinite(parsedNum)) {
          if (key === 'conditionStationary') {
            // PoB 1 ConfigOptions.lua:158-170: numeric conditionStationary sets both StationarySeconds & Condition:Stationary
            rawInputs.multiplierStationarySeconds = parsedNum;
            rawInputs.conditionStationary = parsedNum > 0;
          } else {
            rawInputs[key] = parsedNum;
            if (key === 'multiplierChannelling' && parsedNum > 0) {
              if (rawInputs.channellingTime === undefined) rawInputs.channellingTime = parsedNum;
              if (rawInputs.conditionChannelling === undefined) rawInputs.conditionChannelling = true;
            } else if (key === 'ActiveBrands' && parsedNum > 0) {
              if (rawInputs.multiplierActiveBrand === undefined) rawInputs.multiplierActiveBrand = parsedNum;
            } else if (/^playerCursedWith/i.test(key) && parsedNum > 0) {
              selfCurseCount += 1;
            }
          }
        }
      } else if (attrs.string !== undefined) {
        rawInputs[key] = attrs.string;
      }
    }
    // PoE 2 campaign quest rewards stored as <Input name="quest..." boolean="false"|string="..."/>
    // Skip legacy PoE 2 v0.1 Cruel difficulty quest rewards (removed in PoB 2 v0.3+/v0.5 Data/QuestRewards.lua)
    if (game === 'poe2' && key && /^quest/i.test(key) && !/^questAct\d+Cruel/i.test(key)) {
      const rewardId = rewardKeys.find(([id, name]) => name.test(key) || key.includes(String(id)))?.[0];
      if (rewardId && !/^0[_.]/.test(activeTreeSpec.treeVersion)) {
        rawInputs[key] = attrs.string ?? (attrs.boolean === 'true');
        if (rewards.has(rewardId) || (explicitRewards && attrs.boolean !== undefined)) continue;
      }
      const start = questCustomModLines.length;
      if (attrs.boolean === 'false') {
        if (/clearfell/i.test(key)) questCustomModLines.push('-10% to Cold Resistance');
        else if (/freythorn|azak bog/i.test(key)) questCustomModLines.push('-30 to Spirit');
        else if (/kriar village/i.test(key)) questCustomModLines.push('-40 to Spirit');
        else if (/ogham manor/i.test(key)) questCustomModLines.push('-20 to maximum Life');
        else if (/spires of deshar/i.test(key)) questCustomModLines.push('-10% to Lightning Resistance');
        else if (/jiquani/i.test(key)) questCustomModLines.push('-10% to Fire Resistance');
        else if (/eye of hinekora.*silent hall/i.test(key)) questCustomModLines.push('5% reduced maximum Mana');
        else if (/khari crossing/i.test(key)) questCustomModLines.push('5% reduced maximum Life');
      } else if (attrs.string) {
        for (const rawQuestLine of attrs.string.split(/\r?\n/)) {
          const ql = rawQuestLine.trim();
          if (!ql) continue;
          const mCharmSlot = ql.match(/^\+(\d+)\s*Charm Slots?$/i);
          if (mCharmSlot) {
            rawInputs.__questCharmSlots =
              Number(rawInputs.__questCharmSlots ?? 0) + Number(mCharmSlot[1]);
            continue;
          }
          if (
            /^\+?100\s*(?:to\s+)?Spirit$/i.test(ql) ||
            /^\+?20\s*to maximum Life$/i.test(ql) ||
            /^5%\s*increased maximum (?:Life|Mana)$/i.test(ql) ||
            /^\+10%\s*to (?:Fire|Cold|Lightning) Resistance$/i.test(ql) ||
            /Charm Slot/i.test(ql)
          ) {
            continue;
          }
          questCustomModLines.push(ql);
        }
      }
      // Remember which visible custom lines came from config. A later tree
      // edit can then supersede the reward without removing user-entered mods.
      if (rewardId && key in rawInputs && questCustomModLines.length > start) {
        rawInputs['__questMods' + rewardId] = questCustomModLines.slice(start).join('\n');
      }
    }
    if (key === 'bandit' && attrs.string) {
      if (attrs.string === 'None' || attrs.string === 'Alira' || attrs.string === 'Kraityn' || attrs.string === 'Oak') {
        banditFromConfig = attrs.string;
      }
    }
    if (game === 'poe2' && key === 'configBossFaceBroken' && Number.isFinite(Number(attrs.number))) {
      config.configBossFaceBroken = Number(attrs.number);
    }
    if (game === 'poe2' && key === 'conditionUsedGlorySkillInPast20Sec' && attrs.boolean !== undefined) {
      config.conditionUsedGlorySkillInPast20Sec = attrs.boolean === 'true';
    }
    if (game === 'poe2' && key === 'conditionBlazingCritical' && attrs.boolean !== undefined) {
      config.conditionBlazingCritical = attrs.boolean === 'true';
    }
    if (game === 'poe2' && key === 'reservedNightguard' && attrs.number !== undefined && Number.isFinite(Number(attrs.number))) {
      config.reservedNightguard = Math.max(0, Number(attrs.number));
    }
    if (game === 'poe2' && key === 'guardAmount' && attrs.number !== undefined && Number.isFinite(Number(attrs.number))) {
      config.guardAmount = Number(attrs.number);
    }
    if (key === 'enemyLevel' && attrs.number !== undefined) {
      const parsedEnemyLevel = Number(attrs.number);
      if (Number.isFinite(parsedEnemyLevel) && parsedEnemyLevel > 0) {
        config.enemyLevel = game === 'poe1' ? Math.min(85, Math.round(parsedEnemyLevel)) : parsedEnemyLevel;
        explicitEnemyLevel = true;
      } else {
        delete rawInputs.enemyLevel;
      }
    }
    if (key === 'enemyFireResist' && attrs.number !== undefined) {
      config.enemyFireResist = Number(attrs.number);
      explicitEnemyFireRes = true;
    }
    if (key === 'enemyColdResist' && attrs.number !== undefined) {
      config.enemyColdResist = Number(attrs.number);
      explicitEnemyColdRes = true;
    }
    if (key === 'enemyLightningResist' && attrs.number !== undefined) {
      config.enemyLightningResist = Number(attrs.number);
      explicitEnemyLightningRes = true;
    }
    if (key === 'enemyChaosResist' && attrs.number !== undefined) {
      config.enemyChaosResist = Number(attrs.number);
      explicitEnemyChaosRes = true;
    }
    if (key === 'enemyArmour' && attrs.number !== undefined) {
      config.enemyArmour = Number(attrs.number);
      explicitEnemyArmour = true;
    }
    if (key === 'enemyEvasion' && attrs.number !== undefined) {
      config.enemyEvasion = Number(attrs.number);
      explicitEnemyEvasion = true;
    }
    if (key === 'enemyIsBoss' && attrs.string) {
      const normalizedBoss = attrs.string.trim().toLowerCase();
      if (normalizedBoss === 'none') {
        config.enemyIsBoss = 'None';
      } else if (normalizedBoss === 'guardian' || normalizedBoss === 'boss') {
        config.enemyIsBoss = 'Guardian';
      } else if (
        normalizedBoss === 'pinnacle' ||
        normalizedBoss === 'uber' ||
        normalizedBoss === 'shaper' ||
        normalizedBoss === 'sirus'
      ) {
        config.enemyIsBoss = 'Pinnacle';
      }
      if (normalizedBoss === 'uber') {
        rawInputs.__enemyIsUber = true;
      }
    }
    if (key === 'usePowerCharges' && attrs.boolean) config.usePowerCharges = attrs.boolean === 'true';
    if ((key === 'powerCharges' || key === 'overridePowerCharges') && attrs.number !== undefined) {
      config.powerCharges = Number(attrs.number);
      if (key === 'overridePowerCharges') recordImportedChargeOverride(config, 'Power', config.powerCharges);
    }
    if (key === 'useFrenzyCharges' && attrs.boolean) config.useFrenzyCharges = attrs.boolean === 'true';
    if ((key === 'frenzyCharges' || key === 'overrideFrenzyCharges') && attrs.number !== undefined) {
      config.frenzyCharges = Number(attrs.number);
      if (key === 'overrideFrenzyCharges') recordImportedChargeOverride(config, 'Frenzy', config.frenzyCharges);
    }
    if (key === 'useEnduranceCharges' && attrs.boolean) config.useEnduranceCharges = attrs.boolean === 'true';
    if ((key === 'enduranceCharges' || key === 'overrideEnduranceCharges') && attrs.number !== undefined) {
      config.enduranceCharges = Number(attrs.number);
      if (key === 'overrideEnduranceCharges') recordImportedChargeOverride(config, 'Endurance', config.enduranceCharges);
    }
    if ((key === 'onslaught' || key === 'buffOnslaught') && attrs.boolean) config.onslaught = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'adhesiveGrenadesStationary' && attrs.number !== undefined) {
      const stationary = Number(attrs.number);
      if (Number.isFinite(stationary)) config.adhesiveGrenadesStationary = Math.max(0, stationary);
    }
    if (game === 'poe2' && key === 'decayInflictedPerSecond' && attrs.number !== undefined) {
      const decay = Number(attrs.number);
      if (Number.isFinite(decay)) config.decayInflictedPerSecond = Math.max(0, decay);
    }
    if (game === 'poe2' && key === 'conditionEnemyAlwaysDecayed' && attrs.boolean !== undefined) {
      config.conditionEnemyAlwaysDecayed = attrs.boolean === 'true';
    }
    if ((key === 'enemyShocked' || key === 'conditionEnemyShocked') && attrs.boolean) {
      config.enemyShocked = attrs.boolean === 'true';
    }
    if ((key === 'shockValue' || key === 'conditionShockEffect') && attrs.number) {
      config.shockValue = Number(attrs.number);
    }
    if ((key === 'enemyChilled' || key === 'conditionEnemyChilled') && attrs.boolean) {
      config.enemyChilled = attrs.boolean === 'true';
    }
    if (game === 'poe2' && key === 'haveMountainsTeachings' && attrs.boolean) config.haveMountainsTeachings = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'hollowFormChannelDps' && attrs.boolean) config.hollowFormChannelDps = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'hollowBellsTriggerDps' && attrs.boolean) config.hollowBellsTriggerDps = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'poe2MartyrPassivePoint' && attrs.boolean !== undefined) {
      config.poe2MartyrPassivePoint = attrs.boolean === 'true';
    }
    if (key === 'conditionLowLife' && attrs.boolean) config.conditionLowLife = attrs.boolean === 'true';
    if (key === 'conditionFullLife' && attrs.boolean) config.conditionFullLife = attrs.boolean === 'true';
    if (key === 'buffArcaneSurge' && attrs.boolean) config.buffArcaneSurge = attrs.boolean === 'true';
    if (key === 'buffTailwind' && attrs.boolean) config.buffTailwind = attrs.boolean === 'true';
    if (key === 'conditionEnemyIntimidated' && attrs.boolean) config.enemyIntimidated = attrs.boolean === 'true';
    if (key === 'conditionEnemyUnnerved' && attrs.boolean) config.enemyUnnerved = attrs.boolean === 'true';
    if (key === 'conditionEnemyBlinded' && attrs.boolean) config.enemyBlinded = attrs.boolean === 'true';
    if (key === 'conditionEnemyTaunted' && attrs.boolean) config.enemyTaunted = attrs.boolean === 'true';
    if ((key === 'bloodSandStance' || key === 'stance') && attrs.string) {
      const stance = attrs.string.trim().toLowerCase();
      if (stance === 'blood') config.stance = 'Blood';
      else if (stance === 'sand') config.stance = 'Sand';
      else if (stance === 'ready') config.stance = 'Ready';
      else if (stance === 'none') config.stance = 'None';
    }
    if (game === 'poe2' && key === 'conditionSurrounded' && attrs.boolean) config.conditionSurrounded = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'conditionInStealth' && attrs.boolean) config.conditionInStealth = attrs.boolean === 'true';
    if (game === 'poe2' && key === 'multiplierValour' && attrs.number) config.valour = Number(attrs.number);
    if (game === 'poe2' && key === 'multiplierGlory' && attrs.number) config.glory = Number(attrs.number);
    if (game === 'poe2' && key === 'multiplierDarkness' && attrs.number) config.darkness = Number(attrs.number);
    if (key === 'conditionEnemyFireExposure' && attrs.boolean) config.enemyFireExposure = attrs.boolean === 'true';
    if (key === 'conditionEnemyColdExposure' && attrs.boolean) config.enemyColdExposure = attrs.boolean === 'true';
    if (key === 'conditionEnemyLightningExposure' && attrs.boolean) config.enemyLightningExposure = attrs.boolean === 'true';
    if (game === 'poe1' && key === 'buffFortification' && attrs.boolean) config.fortified = attrs.boolean === 'true';
    if (game === 'poe1' && key === 'overrideFortification' && attrs.number) config.fortificationStacks = Number(attrs.number);
    if (game === 'poe1' && key === 'activeGuardSkill' && attrs.string) {
      if (
        attrs.string === 'None' ||
        attrs.string === 'MoltenShell' ||
        attrs.string === 'Steelskin' ||
        attrs.string === 'ArcaneCloak'
      ) {
        config.activeGuardSkill = attrs.string;
      }
    }
    if (game === 'poe1' && (key === 'pantheonMajorGod' || key === 'pantheonMajor') && attrs.string) {
      const normalized = normalizePantheonMajor(attrs.string);
      if (normalized) {
        config.pantheonMajor = normalized;
      }
    }
    if (game === 'poe1' && (key === 'pantheonMinorGod' || key === 'pantheonMinor') && attrs.string) {
      const normalized = normalizePantheonMinor(attrs.string);
      if (normalized) {
        config.pantheonMinor = normalized;
      }
    }
    if (key === 'customMods' && attrs.string) {
      const desktop = decodeCustomModString(attrs.string).trim();
      const original = attrs.webpobPoe1CustomMods && decodeCustomModString(attrs.webpobPoe1CustomMods).trim();
      // Never replace edits made by a desktop client with stale metadata.
      const decoded = original && normalizePoe1CustomMods(original) === desktop ? original : desktop;
      if (decoded && !collectedCustomModInputs.includes(decoded)) {
        collectedCustomModInputs.push(decoded);
      }
    }
  }
  // Resolve the legacy alias after all inputs so the canonical key wins in either XML order.
  if (game === 'poe2') {
    if (config.reservedNightguard === undefined && typeof rawInputs.reservedDarkness === 'number') {
      config.reservedNightguard = Math.max(0, rawInputs.reservedDarkness);
    }
    if (config.reservedNightguard !== undefined) delete rawInputs.reservedDarkness;
  }
  // Old trees intentionally drop disabled fields. Other games' inputs remain opaque.
  const numericContext = { game, treeVersion: activeTreeSpec.treeVersion };
  const numericInputs: NonNullable<BuildConfig['rawInputs']> = {};
  for (const key of getOwnedRawConfigKeys(numericContext)) {
    if (rawInputs[key] === undefined) continue;
    numericInputs[key] = rawInputs[key];
    delete rawInputs[key];
  }
  for (const spec of getConfigNumericFieldsForContext(numericContext)) {
    const value = spec.storedValue({ rawInputs: numericInputs }, numericContext);
    if (value === undefined) continue;
    const { rawInputs: rawPatch, ...typedPatch } = spec.writeEdit(config, value, numericContext);
    Object.assign(rawInputs, rawPatch);
    Object.assign(config, typedPatch);
  }
  const customModifierBlocks = extractCustomModifierBlocks(activeConfigXml);
  const customModParts: string[] = [];
  for (const part of collectedCustomModInputs) {
    if (!customModParts.includes(part)) {
      customModParts.push(part);
    }
  }
  for (const block of customModifierBlocks) {
    if (!customModParts.includes(block)) {
      customModParts.push(block);
    }
  }
  for (const qLine of questCustomModLines) {
    customModParts.push(qLine);
  }
  if (customModParts.length > 0) {
    config.customMods = game === 'poe2'
      ? stripPoe2NodeOverrideMods(customModParts.join('\n'), activeTreeSpec.nodeOverrides)
      : customModParts.join('\n');
  }
  // Resolve default enemyLevel per official PoB 1 (`CalcSetup.lua:523`) & PoB 2 (`ConfigOptions.lua:1987-2123`)
  if (!explicitEnemyLevel) {
    config.enemyLevel = resolveDefaultEnemyLevel(game, config.enemyIsBoss, level, {
      isUber: Boolean(rawInputs.__enemyIsUber),
    });
  }
  // Only WebPoB shares materialize the hit. Desktop skill placeholders depend on
  // level, tier and roll range and must never be saved as explicit overrides.
  let reconciledNativePreset: ReturnType<typeof findBossSkillPreset>;
  if (rawInputs.bossSkillPreset !== undefined) {
    rawInputs =
      reconcileBossPresetRawInputs(game, rawInputs, {
        enemyLevel: config.enemyLevel,
        desktopConfigSave: hasDesktopConfigPlaceholders,
      }) ?? rawInputs;
    reconciledNativePreset = findBossSkillPreset(game, typeof rawInputs.bossSkillPreset === 'string' ? rawInputs.bossSkillPreset : undefined);
  }
  const isUber = Boolean(rawInputs.__enemyIsUber);
  // Apply official PoB 1 & PoB 2 default enemy resists, armour & evasion for any non-explicit field
  const defaultEnemy = resolveDefaultEnemyDefences(
    game,
    config.enemyIsBoss,
    config.enemyLevel,
    { isUber },
  );
  if (!explicitEnemyFireRes) config.enemyFireResist = defaultEnemy.enemyFireResist;
  if (!explicitEnemyColdRes) config.enemyColdResist = defaultEnemy.enemyColdResist;
  if (!explicitEnemyLightningRes) config.enemyLightningResist = defaultEnemy.enemyLightningResist;
  if (!explicitEnemyChaosRes) config.enemyChaosResist = defaultEnemy.enemyChaosResist;
  if (!explicitEnemyArmour) config.enemyArmour = defaultEnemy.enemyArmour;
  if (!explicitEnemyEvasion) config.enemyEvasion = defaultEnemy.enemyEvasion;
  if (reconciledNativePreset?.isUber && reconciledNativePreset.enemyIsBoss === 'Guardian') {
    config.enemyIsBoss = 'Guardian';
  }

  // Parse optional PoB <Party><ImportedBuffs> aurabot / party buffs
  const partyMatch = findFirstXmlElement(xml, 'Party', { pairedOnly: true });
  if (partyMatch) {
    const partyAttrs = parseAttributes(partyMatch.attrText);
    const dest = (partyAttrs.destination ?? 'All').trim().toLowerCase();
    if (dest !== 'none') {
      const importedMods: Mod[] = [];
      for (const ibEl of iterateXmlElements(partyMatch.innerXml, 'ImportedBuffs', { pairedOnly: true })) {
        const ibAttrs = parseAttributes(ibEl.attrText);
        const bufName = (ibAttrs.name ?? '').trim();
        if (dest !== 'all' && dest !== bufName.toLowerCase()) continue;
        const target: Mod['target'] =
          bufName === 'Curse' || bufName === 'EnemyMods' || bufName === 'EnemyConditions'
            ? 'enemy'
            : 'player';
        const rawBuf = unescapeXml(ibEl.innerXml);
        const isStructuredSection =
          bufName === 'Aura' ||
          bufName === 'Curse' ||
          bufName === 'Warcry Skills' ||
          bufName === 'Link Skills';
        let sectionMode: 'CurseLimit' | 'Name' | 'Effect' | 'isMark' | 'Stats' =
          bufName === 'Curse' ? 'CurseLimit' : isStructuredSection ? 'Name' : 'Stats';
        let currentName = '';
        let currentEffectPct = 100;
        let currentModType = '';
        const seenAuraEffects = new Map<string, number>();

        for (const rawLine of rawBuf.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line) continue;
          if (isStructuredSection) {
            if (line !== '---' && line.includes('---')) {
              continue;
            }
            if (line === '---') {
              sectionMode = 'Name';
              continue;
            }
            if (sectionMode === 'CurseLimit') {
              sectionMode = 'Name';
              continue;
            }
            if (sectionMode === 'Name') {
              currentName = line.replace(/_Debuff$/, '');
              currentEffectPct = 100;
              if (line === 'extraAura' || line === 'otherEffects') {
                currentModType = line;
                sectionMode = 'Stats';
              } else {
                currentModType = '';
                sectionMode = 'Effect';
              }
              continue;
            }
            if (sectionMode === 'Effect') {
              const eff = Number(line);
              currentEffectPct = Number.isFinite(eff) ? eff : 100;
              const prevEff = seenAuraEffects.get(currentName);
              if (prevEff !== undefined && prevEff >= currentEffectPct) {
                currentName = '__SKIP__';
              } else {
                seenAuraEffects.set(currentName, currentEffectPct);
                if (bufName === 'Aura' && currentName && !currentName.startsWith('__')) {
                  importedMods.push({
                    name: `AffectedBy${currentName.replace(/\s+/g, '')}`,
                    type: 'FLAG',
                    value: true,
                    flags: 0,
                    keywordFlags: 0,
                    source: `Party (Aura): ${currentName}`,
                    target: 'player',
                  });
                }
              }
              sectionMode = bufName === 'Curse' ? 'isMark' : 'Stats';
              continue;
            }
            if (sectionMode === 'isMark') {
              sectionMode = 'Stats';
              continue;
            }
          }
          if (currentName === '__SKIP__' || !line.includes('|') || line.includes('MinionModifier|LIST')) {
            continue;
          }
          let modLine = line;
          let lineEffectPct = currentEffectPct;
          if (currentModType === 'otherEffects') {
            const firstPipe = line.indexOf('|');
            const secondPipe = firstPipe > 0 ? line.indexOf('|', firstPipe + 1) : -1;
            if (secondPipe > 0) {
              const parsedEff = Number(line.slice(firstPipe + 1, secondPipe));
              lineEffectPct = Number.isFinite(parsedEff) ? parsedEff : 100;
              modLine = line.slice(secondPipe + 1);
            }
          }
          const parts = modLine.split('|');
          if (parts.length < 6) continue;
          const [valStr, srcStr, statName, modTypeStr, flagsStr, kwFlagsStr, tagsStr] = parts;
          if (!statName || !modTypeStr) continue;
          if (modTypeStr !== 'BASE' && modTypeStr !== 'INC' && modTypeStr !== 'MORE' && modTypeStr !== 'FLAG' && modTypeStr !== 'OVERRIDE' && !(game === 'poe1' && modTypeStr === 'MAX')) {
            continue;
          }
          let value: number | boolean | string =
            modTypeStr === 'FLAG' ? valStr === 'true' || valStr === '1' : Number(valStr);
          if (typeof value === 'number') {
            if (!Number.isFinite(value)) continue;
            if (
              isStructuredSection &&
              currentModType !== 'extraAura' &&
              lineEffectPct !== 100 &&
              (modTypeStr === 'BASE' || modTypeStr === 'INC' || modTypeStr === 'MORE')
            ) {
              const scaled = value * (lineEffectPct / 100);
              value =
                statName === 'LifeRegen' || statName === 'ManaRegen'
                  ? Math.round(scaled * 100) / 100
                  : Math.trunc(scaled + Math.sign(scaled) * 1e-9);
            }
          }
          const parseNamedBitmask = (
            rawMask: string | undefined,
            table: Record<string, number>,
          ): number => {
            if (!rawMask || rawMask === '-') return 0;
            const asNum = Number(rawMask);
            if (!Number.isNaN(asNum)) return asNum;
            let mask = 0;
            for (const tok of rawMask.split(/[,|+/]/)) {
              const k = tok.trim().toLowerCase();
              if (k && table[k] !== undefined) mask |= table[k]!;
            }
            return mask;
          };
          const flags = parseNamedBitmask(flagsStr, {
            attack: ModFlag.Attack,
            spell: ModFlag.Spell,
            cast: ModFlag.Cast,
            hit: ModFlag.Hit,
            dot: ModFlag.Dot,
            melee: ModFlag.Melee,
            area: ModFlag.Area,
            projectile: ModFlag.Projectile,
            ailment: ModFlag.Ailment,
            weapon: ModFlag.Attack,
            bow: ModFlag.Bow,
            wand: ModFlag.Wand,
          });
          const keywordFlags = parseNamedBitmask(kwFlagsStr, {
            aura: KeywordFlag.Aura,
            curse: KeywordFlag.Curse,
            warcry: KeywordFlag.Warcry,
            spell: KeywordFlag.Spell,
            attack: KeywordFlag.Attack,
            physical: KeywordFlag.Physical,
            fire: KeywordFlag.Fire,
            cold: KeywordFlag.Cold,
            lightning: KeywordFlag.Lightning,
            chaos: KeywordFlag.Chaos,
            hit: KeywordFlag.Hit,
            ailment: KeywordFlag.Ailment,
            bleed: KeywordFlag.Bleed,
            ignite: KeywordFlag.Ignite,
            poison: KeywordFlag.Poison,
          });
          const tags: ModTag[] = [];
          if (tagsStr && tagsStr !== '-') {
            for (const rawTag of tagsStr.split(',')) {
              const kv: Record<string, string> = {};
              for (const seg of rawTag.split('/')) {
                const eqIdx = seg.indexOf('=');
                if (eqIdx > 0) {
                  kv[seg.slice(0, eqIdx)] = seg.slice(eqIdx + 1);
                }
              }
              if (kv.type === 'Condition' && kv.var) {
                tags.push({
                  type: 'Condition',
                  var: kv.var,
                  ...(kv.neg === 'true' ? { neg: true } : {}),
                });
              } else if (kv.type === 'Multiplier' && kv.var) {
                tags.push({
                  type: 'Multiplier',
                  var: kv.var,
                  ...(kv.div ? { div: Number(kv.div) || 1 } : {}),
                  ...(kv.noFloor === 'true' ? { noFloor: true } : {}),
                  ...(kv.limit ? { limit: Number(kv.limit) } : {}),
                  ...(kv.base ? { base: Number(kv.base) } : {}),
                });
              } else if (kv.type === 'PerStat' && kv.stat) {
                tags.push({
                  type: 'PerStat',
                  stat: kv.stat,
                  div: Number(kv.div ?? 1) || 1,
                  ...(kv.base ? { base: Number(kv.base) } : {}),
                  ...(kv.limit ? { limit: Number(kv.limit) } : {}),
                });
              } else if (kv.type === 'SkillType' && kv.skillType) {
                tags.push({
                  type: 'SkillType',
                  skillType: kv.skillType,
                  ...(kv.neg === 'true' ? { neg: true } : {}),
                });
              }
            }
          }
          // Flat exports already carry their original Party source, including Aura attribution.
          const flatSource = (bufName === 'PlayerMods' || bufName === 'EnemyMods') &&
            /^Party(?:$|:| \([^)]+\):)/.test(srcStr ?? '');
          importedMods.push({
            name: statName,
            type: modTypeStr as ModType,
            value,
            flags,
            keywordFlags,
            source: flatSource ? srcStr! : `Party (${bufName}): ${srcStr || 'Buff'}`,
            target,
            ...(tags.length > 0 ? { tags } : {}),
          });
          if (!flatSource && statName === 'Condition:ChampionIntimidate' && value === true) {
            importedMods.push({
              name: 'DamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Party: Worthy Foe (Champion)',
              target: 'enemy',
            });
          }
        }
      }
      if (importedMods.length > 0) {
        config.importedPartyMods = importedMods;
      }
    }
  }

  if (selfCurseCount > 0) {
    if (rawInputs.multiplierCurseOnSelf === undefined) {
      rawInputs.multiplierCurseOnSelf = selfCurseCount;
    }
    if (rawInputs.conditionCursed === undefined) {
      rawInputs.conditionCursed = true;
    }
  }
  const mainMineCount = activeGroupMineCounts.get(mainSkillGroupId);
  if (
    mainMineCount !== undefined &&
    rawInputs.activeMineCount === undefined &&
    rawInputs.multiplierActiveMines === undefined
  ) {
    rawInputs.activeMineCount = mainMineCount;
    rawInputs.multiplierActiveMines = mainMineCount;
  }

  if (game === 'poe1') {
    for (const fSlot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
      const fItemId = equipped[fSlot];
      const fItem = fItemId ? items[fItemId] : undefined;
      const base = fItem?.baseName?.trim().toLowerCase() ?? '';
      if (base === 'diamond flask' && rawInputs.conditionHaveDiamondFlask === undefined) {
        rawInputs.conditionHaveDiamondFlask = true;
      } else if (base === 'bismuth flask' && rawInputs.conditionHaveBismuthFlask === undefined) {
        rawInputs.conditionHaveBismuthFlask = true;
      } else if (base === 'amethyst flask' && rawInputs.conditionHaveAmethystFlask === undefined) {
        rawInputs.conditionHaveAmethystFlask = true;
      }
    }
  }

  if (game === 'poe2' && config.conditionEnemyAlwaysDecayed === undefined && rawInputs.conditionEnemyHasDecay === true) {
    config.conditionEnemyAlwaysDecayed = true;
  }
  if (Object.keys(rawInputs).length > 0) {
    config.rawInputs = rawInputs;
  }

  // Parse <Notes>
  const notesMatch = xml.match(/<Notes>([\s\S]*?)<\/Notes>/i);
  const notes = notesMatch ? unescapeXml(notesMatch[1]!).trim() : '';
  const poe2Planner = game === 'poe2' ? parsePoe2PlannerXml(xml) : undefined;

  const secondaryAscendancyId =
    game === 'poe1'
      ? (activeTreeSpec.secondaryAscendancyId || buildSecondaryAscendancyId || undefined)
      : undefined;

  return {
    id: `imported_${Date.now()}`,
    name: buildAttrs.buildName || `${classDef.name.en} (Lv.${level})`,
    game,
    level,
    classId: classDef.id,
    ascendancyId,
    ...(secondaryAscendancyId ? { secondaryAscendancyId } : {}),
    activeWeaponSet,
    bandit: banditFromConfig ?? (buildAttrs.bandit as Build['bandit']) ?? 'None',
    tree: activeTreeSpec,
    ...(treeSpecs.length > 1 ? { treeSpecs, activeTreeSpecIndex } : {}),
    skills,
    mainSkillGroupId,
    ...(skillSets.length > 1 ? { skillSets, activeSkillSetIndex } : {}),
    items,
    equipped,
    ...(Object.keys(activeFlaskSlots).length > 0 ? { activeFlaskSlots } : {}),
    ...(itemSets.length > 1 || (
      game === 'poe2' &&
      (activeItemSet?.weaponSet !== undefined || activeItemSet?.rawWeaponSet !== undefined)
    )
      ? { itemSets, activeItemSetIndex }
      : {}),
    config,
    notes,
    ...(poe2Planner ? { poe2Planner } : {}),
  };
}

/**
 * Convenience function: decodes a PoB share code (or raw XML) directly into a `Build`.
 */
export function importBuildFromCode(input: string): { build: Build; xml: string } {
  const trimmed = input.trim();
  const xml = trimmed.startsWith('<') ? trimmed : decodePobCodeToXml(trimmed);
  if (xml.length > MAX_POB_XML_CHARS) {
    throw new Error(`PoB XML exceeds maximum allowed length (${MAX_POB_XML_CHARS} chars).`);
  }
  const build = xmlToBuild(xml);
  return { build, xml };
}

export interface PoeNinjaCharacterUrlInfo {
  game: GameId;
  league: string;
  account: string;
  character: string;
}

/**
 * Detects a `poe.ninja` character detail webpage URL (PoE 1 or PoE 2),
 * e.g. `https://poe.ninja/poe2/builds/forbiddenrites/character/brazwv-1435/ArkkFR`.
 */
export function parsePoeNinjaCharacterUrl(inputUrl: string): PoeNinjaCharacterUrlInfo | null {
  const trimmed = inputUrl.trim();
  const match = trimmed.match(
    /^https?:\/\/(?:www\.)?poe\.ninja\/(?:(poe[12])\/)?builds\/([^/?#]+)\/character\/([^/?#]+)\/([^/?#]+)/i,
  );
  if (!match) return null;
  const game: GameId = match[1]?.toLowerCase() === 'poe2' ? 'poe2' : 'poe1';
  return {
    game,
    league: decodeURIComponent(match[2]!),
    account: decodeURIComponent(match[3]!),
    character: decodeURIComponent(match[4]!),
  };
}

const POE2DB_SHARE_HOSTS = new Set(['poe2db.tw', 'www.poe2db.tw']);
const POE2DB_RESERVED_IDS = new Set(['raw', 'api', 'gen', 'paste']);

/**
 * Resolves `pob.codes`, `pobb.in`, `poe2db.tw`, `poe.ninja` (PoE 1 & PoE 2), `maxroll.gg` (PoE 1 & PoE 2), and `pastebin.com`
 * share URLs to their raw PoB code endpoints.
 */
export function resolveShareUrl(inputUrl: string): string | null {
  const trimmed = inputUrl.trim();
  try {
    const url = new URL(trimmed);
    if (['pob.codes', 'www.pob.codes', 'api.pob.codes'].includes(url.hostname)) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
      // Upstream PoB2 #2641 downloads /b/<id> shares from the separate API host.
      const match = url.pathname.match(url.hostname === 'api.pob.codes'
        ? /^\/([A-Za-z0-9_-]+)\/raw\/?$/
        : url.pathname.startsWith('/b/')
          ? /^\/b\/([A-Za-z0-9_-]+)(?:\/raw)?\/?$/
          : /^\/([A-Za-z0-9_-]+)(?:\/raw)?\/?$/);
      return match ? `https://api.pob.codes/${match[1]}/raw` : null;
    }
    if (POE2DB_SHARE_HOSTS.has(url.hostname)) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
      const match = url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?pob\/([A-Za-z0-9_-]+)(?:\/raw)?\/?$/i);
      const id = match?.[1];
      if (!id || POE2DB_RESERVED_IDS.has(id.toLowerCase())) return null;
      return `https://poe2db.tw/pob/${id}/raw`;
    }
  } catch {
    return null;
  }
  const pobbin = trimmed.match(/^https?:\/\/(?:www\.)?pobb\.in\/([A-Za-z0-9_-]+)/i);
  if (pobbin) {
    return `https://pobb.in/${pobbin[1]}/raw`;
  }
  const ninja = trimmed.match(/^https?:\/\/(?:www\.)?poe\.ninja\/(?:(poe[12])\/)?pob\/(?:raw\/)?([A-Za-z0-9_-]+)/i);
  if (ninja) {
    const gamePath = ninja[1] ? `${ninja[1].toLowerCase()}/` : '';
    return `https://poe.ninja/${gamePath}pob/raw/${ninja[2]}`;
  }
  const maxroll = trimmed.match(
    /^https?:\/\/(?:www\.)?maxroll\.gg\/(poe2?|poe1)\/(?:api\/)?pob\/([A-Za-z0-9_-]+)/i,
  );
  if (maxroll) {
    const gamePath = maxroll[1]!.toLowerCase() === 'poe2' ? 'poe2' : 'poe';
    return `https://maxroll.gg/${gamePath}/api/pob/${maxroll[2]}`;
  }
  const pastebin = trimmed.match(/^https?:\/\/(?:www\.)?pastebin\.com\/(?:raw\/)?([A-Za-z0-9]+)/i);
  if (pastebin) {
    return `https://pastebin.com/raw/${pastebin[1]}`;
  }
  return null;
}

export type RemoteBuildFetchErrorCode =
  | 'POE_NINJA_CHARACTER_PAGE'
  | 'POE_NINJA_CHALLENGE'
  | 'UPSTREAM_HTML'
  | 'HTTP_ERROR'
  | 'WEGAME_RATE_LIMITED'
  | 'WEGAME_RPC_ERROR'
  | 'WEGAME_INVALID_LINK'
  | 'WEGAME_EMPTY_ROLE';

export class RemoteBuildFetchError extends Error {
  readonly code: RemoteBuildFetchErrorCode;
  readonly status?: number;
  readonly endpoint?: string;
  readonly sourceUrl?: string;
  readonly attempts?: number;
  readonly detail?: string;

  constructor(
    code: RemoteBuildFetchErrorCode,
    message: string,
    details: {
      status?: number;
      endpoint?: string;
      sourceUrl?: string;
      attempts?: number;
      detail?: string;
    } = {},
  ) {
    super(message);
    this.name = 'RemoteBuildFetchError';
    this.code = code;
    this.status = details.status;
    this.endpoint = details.endpoint;
    this.sourceUrl = details.sourceUrl;
    this.attempts = details.attempts;
    this.detail = details.detail;
  }
}

export function isPoeNinjaUrl(inputUrl: string): boolean {
  try {
    const parsed = new URL(inputUrl.trim());
    return parsed.hostname === 'poe.ninja' || parsed.hostname === 'www.poe.ninja';
  } catch {
    return false;
  }
}

function hasCloudflareChallengeHeader(headers: Headers | undefined): boolean {
  if (!headers || typeof headers.get !== 'function') return false;
  if (headers.get('cf-mitigated')?.trim()) return true;
  if (headers.get('x-webpob-upstream-challenge')?.toLowerCase() === 'cloudflare') return true;
  return false;
}

function looksLikeCloudflareChallengeHtml(text: string): boolean {
  return /cf-challenge|__cf_chl_|Attention Required!\s*\|\s*Cloudflare|<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(
    text,
  );
}

/**
 * Fetches a PoB code from a `pob.codes`, `pobb.in`, `poe2db.tw`, `poe.ninja`, `maxroll.gg`, or `pastebin.com` URL, optionally routing through
 * a lightweight CORS proxy (e.g. `https://proxy.example.workers.dev/?url=...`).
 */
export async function fetchRemoteBuildCode(url: string, corsProxyBase?: string): Promise<string> {
  const ninjaChar = parsePoeNinjaCharacterUrl(url);
  if (ninjaChar) {
    throw new RemoteBuildFetchError(
      'POE_NINJA_CHARACTER_PAGE',
      `poe.ninja character webpage (${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}) cannot be fetched directly because poe.ninja protects character pages behind Cloudflare. Open the page in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB.`,
      { sourceUrl: url },
    );
  }
  const rawEndpoint = resolveShareUrl(url) ?? url.trim();
  const poeNinjaTarget = isPoeNinjaUrl(rawEndpoint) || isPoeNinjaUrl(url);
  const target = corsProxyBase?.trim()
    ? `${corsProxyBase.replace(/\/+$/, '')}/?url=${encodeURIComponent(rawEndpoint)}`
    : rawEndpoint;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REMOTE_BUILD_FETCH_TIMEOUT_MS) : null;
  try {
    const response = await fetch(target, controller ? { signal: controller.signal } : undefined);
    const challengeHeader = hasCloudflareChallengeHeader(response.headers);
    if (!response.ok) {
      if (poeNinjaTarget && (challengeHeader || response.status === 403 || response.status === 503)) {
        throw new RemoteBuildFetchError(
          'POE_NINJA_CHALLENGE',
          `poe.ninja blocked automated fetching (${rawEndpoint}, HTTP ${response.status}) with Cloudflare verification. Open the link in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB (or use a pobb.in / maxroll.gg link).`,
          { status: response.status, endpoint: rawEndpoint, sourceUrl: url },
        );
      }
      throw new RemoteBuildFetchError(
        'HTTP_ERROR',
        `HTTP ${response.status} fetching ${rawEndpoint}`,
        { status: response.status, endpoint: rawEndpoint, sourceUrl: url },
      );
    }
    let text: string;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_POB_XML_CHARS) {
            await reader.cancel().catch(() => undefined);
            throw new Error(`Remote PoB response exceeds maximum allowed size (${MAX_POB_XML_CHARS} bytes).`);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      text = new TextDecoder('utf-8').decode(merged).trim();
    } else {
      text = (await response.text()).trim();
      if (text.length > MAX_POB_XML_CHARS) {
        throw new Error(`Remote PoB response exceeds maximum allowed size (${MAX_POB_XML_CHARS} chars).`);
      }
    }
    if (/^(?:<!doctype\s+html\b|<html\b)/i.test(text)) {
      if (poeNinjaTarget && (challengeHeader || looksLikeCloudflareChallengeHtml(text))) {
        throw new RemoteBuildFetchError(
          'POE_NINJA_CHALLENGE',
          `poe.ninja returned a Cloudflare verification page instead of raw PoB code (${rawEndpoint}). Open the link in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB (or use a pobb.in / maxroll.gg link).`,
          { status: response.status, endpoint: rawEndpoint, sourceUrl: url },
        );
      }
      throw new RemoteBuildFetchError(
        'UPSTREAM_HTML',
        `The URL returned an HTML webpage instead of a raw PoB share code (${rawEndpoint}). Please paste a raw PoB code or a supported share link (pob.codes / pobb.in / poe2db.tw / poe.ninja/pob / maxroll.gg / WeGame).`,
        { status: response.status, endpoint: rawEndpoint, sourceUrl: url },
      );
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
