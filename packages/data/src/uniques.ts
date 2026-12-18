import { isVariantActiveForItem, stripItemModTags, type EquipmentSlotId, type GameId, type Item } from '@webpob/core';
import { toTraditionalZh } from '@webpob/i18n';
import { getBaseItemStats, resolveBaseItemName } from './baseItems.js';
import { applyLocaleOverlayToUniques, getLocaleOverlay } from './localeOverlay.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export interface CompactUniqueVariant {
  id: string;
  en: string;
  zh?: string;
  zhTw?: string;
  i?: string[];
  e: string[];
}

export interface CompactUniqueEntry {
  en: string;
  zh?: string;
  zhTw?: string;
  b: string;
  bz?: string;
  bzTw?: string;
  s: string;
  i?: string[];
  e: string[];
  /** Explicit item sockets string from upstream unique definition (e.g. `S S S S S`). */
  sk?: string;
  limit?: number;
  corrupted?: boolean;
  variants?: CompactUniqueVariant[];
}

export interface CompactUniquesPayload {
  game: GameId;
  count: number;
  uniques: CompactUniqueEntry[];
}

const registeredUniques: Record<GameId, CompactUniqueEntry[]> = {
  poe1: [],
  poe2: [],
};
const loadedUniquesFlag: Partial<Record<GameId, boolean>> = {};

const uniqueNameEnToZh: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const uniqueNameZhToEn: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const uniqueNameZhToCandidates: Record<GameId, Map<string, Array<{ en: string; baseLower: string }>>> = {
  poe1: new Map(),
  poe2: new Map(),
};
const uniqueNameEnToZhTw: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const uniqueNameEnToOfficialBaseZh: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const uniqueBaseEnToZh: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const uniqueBaseEnToZhTw: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };

/** Iconic multi-variant unique jewels omitted from compact static catalogs. */
const CURATED_UNIQUE_LOCALIZATIONS: Record<GameId, Readonly<Record<string, { zh: string; zhTw: string }>>> = {
  poe1: {
    "watcher's eye": { zh: '守望之眼', zhTw: '看守之眼' },
    'forbidden flame': { zh: '禁断之火', zhTw: '禁斷之火' },
    'forbidden flesh': { zh: '禁断之肉', zhTw: '禁斷之肉' },
    megalomaniac: { zh: '妄想症', zhTw: '妄想症' },
    'impossible escape': { zh: '无路可逃', zhTw: '無路可逃' },
    'sublime vision': { zh: '崇高愿景', zhTw: '崇高願景' },
    'that which was taken': { zh: '被夺之物', zhTw: '被奪之物' },
  },
  poe2: {
    'against the darkness': { zh: '抗衡黑暗', zhTw: '力抗黑暗' },
    'from nothing': { zh: '无根之源', zhTw: '無中生有' },
    'prism of belief': { zh: '信念的棱镜', zhTw: '信仰稜鏡' },
    megalomaniac: { zh: '妄想症', zhTw: '妄想症' },
    'flesh crucible': { zh: '血肉玄炉', zhTw: '血肉熔爐' },
    'heart of the well': { zh: '泉井之心', zhTw: '深井之心' },
    "pale sovereign's demand": { zh: '苍白王谕', zhTw: '蒼白王諭' },
    'the flame of hope': { zh: '希望之火', zhTw: '希望之火' },
    greentusk: { zh: '绿獠牙', zhTw: '綠獠牙' },
  },
};

/** Legacy/community zh-CN unique aliases retained for reverse lookup when importing Chinese text. */
const LEGACY_UNIQUE_ZH_TO_EN: Record<GameId, Readonly<Record<string, string>>> = {
  poe1: {},
  poe2: {
    抗击黑暗: 'Against the Darkness',
    无中生有: 'From Nothing',
    从无到有: 'From Nothing',
    信念棱镜: 'Prism of Belief',
    禁忌凝视: 'Forbidden Gaze',
    禁忌凝視: 'Forbidden Gaze',
    沙瀑面纱: 'Sandstorm Visage',
    沙瀑面紗: 'Sandstorm Visage',
    引导之掌: 'Guiding Palm',
    引導之掌: 'Guiding Palm',
    血肉熔炉: 'Flesh Crucible',
    血肉熔爐: 'Flesh Crucible',
    深井之心: 'Heart of the Well',
  },
};

export function refreshUniqueLocaleIndex(game: GameId): void {
  uniqueNameEnToZh[game].clear();
  uniqueNameZhToEn[game].clear();
  uniqueNameZhToCandidates[game].clear();
  uniqueNameEnToZhTw[game].clear();
  uniqueNameEnToOfficialBaseZh[game].clear();
  uniqueBaseEnToZh[game].clear();
  uniqueBaseEnToZhTw[game].clear();
  const baseByEnLower = new Map<string, string>();
  const addZhCandidate = (zhAlias: string, en: string, baseLower: string) => {
    const key = zhAlias.trim();
    if (!key) return;
    if (!uniqueNameZhToEn[game].has(key)) uniqueNameZhToEn[game].set(key, en);
    const list = uniqueNameZhToCandidates[game].get(key) ?? [];
    if (!list.some((item) => item.en === en && item.baseLower === baseLower)) {
      list.push({ en, baseLower });
      uniqueNameZhToCandidates[game].set(key, list);
    }
  };
  for (const u of registeredUniques[game]) {
    const enKey = u.en.trim().toLowerCase();
    const baseKey = u.b.trim().toLowerCase();
    if (baseKey && !baseByEnLower.has(enKey)) baseByEnLower.set(enKey, baseKey);
    if (u.zh) {
      if (!uniqueNameEnToZh[game].has(enKey)) uniqueNameEnToZh[game].set(enKey, u.zh);
      addZhCandidate(u.zh, u.en, baseKey);
      if (u.bz && !uniqueNameEnToOfficialBaseZh[game].has(enKey)) {
        uniqueNameEnToOfficialBaseZh[game].set(enKey, u.bz);
      }
    }
    if (u.zhTw && /[\u3400-\u9fff]/.test(u.zhTw)) {
      if (!uniqueNameEnToZhTw[game].has(enKey)) uniqueNameEnToZhTw[game].set(enKey, u.zhTw);
      addZhCandidate(u.zhTw, u.en, baseKey);
    }
    if (u.bz && !uniqueBaseEnToZh[game].has(baseKey)) {
      uniqueBaseEnToZh[game].set(baseKey, u.bz);
    }
    if (u.bzTw && /[\u3400-\u9fff]/.test(u.bzTw) && !uniqueBaseEnToZhTw[game].has(baseKey)) {
      uniqueBaseEnToZhTw[game].set(baseKey, u.bzTw);
    }
  }
  const twOverlay = getLocaleOverlay(game, 'zh-TW');
  if (twOverlay?.uniques) {
    for (const [en, tw] of Object.entries(twOverlay.uniques)) {
      const twTrim = typeof tw === 'string' ? tw.trim() : '';
      if (twTrim && /[\u3400-\u9fff]/.test(twTrim)) {
        addZhCandidate(twTrim, en, baseByEnLower.get(en.trim().toLowerCase()) ?? '');
      }
    }
  }
  // Match the display fallback too. Add it after exact client names so converted
  // aliases cannot steal the canonical name of another unique.
  for (const u of registeredUniques[game]) {
    if (u.zh) addZhCandidate(toTraditionalZh(u.zh), u.en, u.b.trim().toLowerCase());
  }
}

export function lookupUniqueNameZh(enName: string, game: GameId): string | undefined {
  const key = enName.trim().toLowerCase();
  if (!key) return undefined;
  return uniqueNameEnToZh[game].get(key) ?? CURATED_UNIQUE_LOCALIZATIONS[game][key]?.zh;
}

export function lookupUniqueNameZhTw(enName: string, game: GameId): string | undefined {
  const key = enName.trim().toLowerCase();
  if (!key) return undefined;
  return uniqueNameEnToZhTw[game].get(key) ?? CURATED_UNIQUE_LOCALIZATIONS[game][key]?.zhTw;
}

export function lookupUniqueNameEnFromZh(zhName: string, game: GameId, baseName?: string): string | undefined {
  const trimmed = zhName.trim();
  if (!trimmed) return undefined;
  const candidates = uniqueNameZhToCandidates[game].get(trimmed);
  if (candidates?.length) {
    if (baseName?.trim()) {
      const rawBase = baseName.trim();
      const canonicalBase = (/[\u3400-\u9fff]/.test(rawBase) ? resolveBaseItemName(rawBase, game) : undefined) ?? rawBase;
      const baseLower = canonicalBase.trim().toLowerCase();
      const byBase = candidates.find((item) => item.baseLower === baseLower);
      if (byBase) return byBase.en;
    }
    if (candidates.length === 1 || !baseName?.trim()) {
      return candidates[0]!.en;
    }
  }
  const fromCatalog = uniqueNameZhToEn[game].get(trimmed);
  if (fromCatalog) return fromCatalog;
  const fromLegacy = LEGACY_UNIQUE_ZH_TO_EN[game][trimmed];
  if (fromLegacy) return fromLegacy;
  for (const [enKey, entry] of Object.entries(CURATED_UNIQUE_LOCALIZATIONS[game])) {
    if (entry.zh === trimmed || entry.zhTw === trimmed) {
      return enKey.replace(/(^|\s)([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
    }
  }
  return undefined;
}

/**
 * Returns the verified Simplified Chinese base type paired with a specific Unique item
 * in the synced catalog (used to avoid sending mismatched `(name, type)` pairs to Tencent Trade).
 */
export function lookupUniqueOfficialBaseZh(enName: string, game: GameId): string | undefined {
  const key = enName.trim().toLowerCase();
  if (!key) return undefined;
  return uniqueNameEnToOfficialBaseZh[game].get(key);
}

export function lookupUniqueBaseNameZh(enBaseName: string, game: GameId): string | undefined {
  const key = enBaseName.trim().toLowerCase();
  if (!key) return undefined;
  return uniqueBaseEnToZh[game].get(key);
}

export function lookupUniqueBaseNameZhTw(enBaseName: string, game: GameId): string | undefined {
  const key = enBaseName.trim().toLowerCase();
  if (!key) return undefined;
  return uniqueBaseEnToZhTw[game].get(key);
}

export const OFFICIAL_UNIQUES_FILES: Record<GameId, string> = {
  poe1: 'poe1-uniques.json',
  poe2: 'poe2-uniques.json',
};

export function registerUniques(payload: CompactUniquesPayload): number {
  for (const entry of payload.uniques) {
    entry.i = entry.i?.filter(isUniqueModifier);
    entry.e = entry.e.filter(isUniqueModifier);
    for (const variant of entry.variants ?? []) {
      variant.i = variant.i?.filter(isUniqueModifier);
      variant.e = variant.e.filter(isUniqueModifier);
    }
  }
  applyLocaleOverlayToUniques(payload.game, payload.uniques);
  registeredUniques[payload.game] = payload.uniques;
  loadedUniquesFlag[payload.game] = true;
  refreshUniqueLocaleIndex(payload.game);
  return payload.uniques.length;
}

const uniquesLoadPromises: Partial<Record<GameId, Promise<number>>> = {};

export async function loadOfficialUniques(game: GameId, basePath = '/data'): Promise<number> {
  if (loadedUniquesFlag[game]) return registeredUniques[game].length;
  if (uniquesLoadPromises[game]) return uniquesLoadPromises[game]!;
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.uniques ?? OFFICIAL_UNIQUES_FILES[game];
    try {
      const payload = await fetchVersionedDataJson<CompactUniquesPayload>(basePath, file, manifest);
      return registerUniques(payload);
    } catch {
      return 0;
    }
  })().finally(() => {
    delete uniquesLoadPromises[game];
  });
  uniquesLoadPromises[game] = promise;
  return promise;
}

export function getUniquesForGame(game: GameId): CompactUniqueEntry[] {
  return registeredUniques[game];
}

/** PoB catalog instructions describe variants, not item modifiers. */
function isUniqueModifier(line: string): boolean {
  return !/^\s*Allow Duplicate Variants:/i.test(line);
}

/**
 * Instantiates a live WebPoB `Item` from a compact Unique catalog entry,
 * hydrating official base stats & local weapon/armour modifiers at Quality 20%.
 */
export function instantiateUniqueItem(
  game: GameId,
  entry: CompactUniqueEntry,
  quality = 20,
  variantId?: string,
): Item {
  const slotType = (entry.s === 'Jewel' ? 'Any' : entry.s) as EquipmentSlotId | 'Any';
  const matchedVariant =
    variantId && entry.variants
      ? entry.variants.find((v) => v.id.toLowerCase() === variantId.toLowerCase())
      : undefined;
  const implicits = (matchedVariant?.i ?? entry.i ?? []).filter(isUniqueModifier);
  const explicits = (matchedVariant?.e ?? entry.e ?? []).filter(isUniqueModifier);
  const base = getBaseItemStats(entry.b, 0, game);
  if (game === 'poe2' && base && (base.weapon || /Shield|Buckler|Targe|Defender/i.test(base.itemType ?? ''))) {
    // Uniques inherit innate weapon/shield skills even when their catalog or variant omits them.
    const skillKey = (line: string) => stripItemModTags(line).replace(/^Grants Skill:\s*(?:Level\s+(?:\d+|\(\d+-\d+\))\s+)?/i, '').trim().toLowerCase();
    const existing = new Set(implicits.flatMap(line => line.split(/\\n|\r?\n/))
      .filter(line => /^Grants Skill:/i.test(stripItemModTags(line))).map(skillKey));
    const activeVariant = matchedVariant ? entry.variants!.indexOf(matchedVariant) + 1 : undefined;
    for (const line of base.implicit?.split(/\\n|\r?\n/) ?? []) {
      if (!isVariantActiveForItem(line, activeVariant)) continue;
      const clean = stripItemModTags(line);
      if (!/^Grants Skill:/i.test(clean) || existing.has(skillKey(clean))) continue;
      implicits.push(clean);
      existing.add(skillKey(clean));
    }
  }
  const rawMetaLines: string[] = [];
  if (typeof entry.sk === 'string' && entry.sk.trim().length > 0) {
    rawMetaLines.push(`Sockets: ${entry.sk.trim()}`);
  }
  if (typeof entry.limit === 'number' && entry.limit > 0) {
    rawMetaLines.push(`Limited to: ${entry.limit}`);
  }
  const socketTokens =
    typeof entry.sk === 'string' && entry.sk.trim().length > 0
      ? entry.sk.trim().match(/[RGBWASJ]/gi) ?? []
      : [];
  const rawText =
    rawMetaLines.length > 0 || entry.corrupted
      ? [
          'Rarity: UNIQUE',
          entry.en,
          entry.b,
          ...rawMetaLines,
          `Implicits: ${implicits.length}`,
          ...implicits,
          ...explicits,
          ...(entry.corrupted ? ['Corrupted'] : []),
        ].join('\n')
      : undefined;

  return {
    id: `uniq_${game}_${entry.en.toLowerCase().replace(/[^a-z0-9]+/g, '_')}${matchedVariant ? `_${matchedVariant.id.toLowerCase()}` : ''}_${Date.now()}`,
    name: entry.en,
    nameZh: entry.zh,
    nameZhTw: entry.zhTw,
    baseName: entry.b,
    baseNameZh: entry.bz,
    baseNameZhTw: entry.bzTw,
    rarity: 'UNIQUE',
    slotType,
    quality: slotType === 'Amulet' || slotType === 'Ring 1' || slotType === 'Belt' || slotType === 'Flask 1' || slotType.startsWith('Charm ') || entry.s === 'Jewel' ? 0 : quality,
    ...(matchedVariant ? {
      variant: entry.variants!.indexOf(matchedVariant) + 1,
      selectedVariant: entry.variants!.indexOf(matchedVariant) + 1,
    } : {}),
    ...(socketTokens.length > 0 ? { sockets: entry.sk!.trim(), socketCount: socketTokens.length } : {}),
    armourStats: base?.armour ? { ...base.armour } : undefined,
    weaponStats: base?.weapon ? { ...base.weapon } : undefined,
    implicits,
    explicits,
    ...(entry.corrupted ? { corrupted: true } : {}),
    ...(rawText ? { rawText } : {}),
    localStatsPrecomputed: false,
  };
}
