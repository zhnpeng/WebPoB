import { isVariantActiveForItem, stripItemModTags, type EquipmentSlotId, type GameId, type Item, type ItemModLine } from '@webpob/core';
import { toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import { getBaseItemStats, resolveBaseItemName } from './baseItems.js';
import { applyLocaleOverlayToUniques, getLocaleOverlay } from './localeOverlay.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export interface UniqueCultivationContract {
  /** Ordered UniqueMutated* mod IDs from poe2-item-mods.json (p === 'cultivated'). */
  mods: string[];
  /** Zero-based indices into e / er eligible for replacement by Vaal Cultivation Orb. */
  mutatable?: number[];
}

interface UniqueSelection {
  cultivated?: UniqueCultivationContract;
  /** Uninterpolated rolls, aligned with i/e. Omitted for fixed-value sections. */
  ir?: string[];
  er?: string[];
  /** Explicit sockets from the selected upstream unique definition. */
  sk?: string;
  variant?: number;
  variantGroups?: Record<string, number>;
  variantAlts?: number[];
  modTags?: Record<string, string>;
}

export interface CompactUniqueVariant extends UniqueSelection {
  b?: string;
  id: string;
  en: string;
  zh?: string;
  zhTw?: string;
  i?: string[];
  e: string[];
}

export type UniqueItemTemplate = CompactUniqueEntry;

export interface CompactUniqueEntry extends UniqueSelection {
  league?: string;
  variantNames?: string[];
  legacyVersions?: CompactUniqueVariant[];
  en: string;
  zh?: string;
  zhTw?: string;
  b: string;
  bz?: string;
  bzTw?: string;
  s: string;
  i?: string[];
  e: string[];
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

/** Renamed PoE 2 uniques remain importable without extra picker entries. */
const POE2_RENAMED_UNIQUES = new Map<string, { en: string; oldZh: string; base?: string }>([
  ['Infernoclasp', { en: 'Molten Tenet', oldZh: '狱焰之握' }],
  ['Kingsguard', { en: 'The Biting Gale', oldZh: '皇家卫甲' }],
  ['The Dancing Mirage', { en: 'Vow of Naoma', oldZh: '跃舞蜃影' }],
  ["Aerisvane's Wings", { en: 'Pledge of Absolution', oldZh: '艾瑞斯维恩之翼' }],
  ['Horns of Bynden', { en: 'Horns of Brynden', oldZh: '柏安登的犄角' }],
  ["Conqueror's Demand", { en: "Pale Sovereign's Demand", oldZh: '苍白君王的苛求', base: 'Diamond' }],
]);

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
    'lethal pride': { zh: '致命的骄傲', zhTw: '致命的驕傲' },
    'brutal restraint': { zh: '残酷的约束', zhTw: '殘酷的紀律' },
    'militant faith': { zh: '好战的信仰', zhTw: '激進的信仰' },
    'elegant hubris': { zh: '优雅的狂妄', zhTw: '優雅的高傲' },
    'glorious vanity': { zh: '光彩夺目', zhTw: '輝煌的虛榮' },
    'heroic tragedy': { zh: '英勇悲剧', zhTw: '英勇的悲劇' },
  },
  poe2: {
    'against the darkness': { zh: '抗衡黑暗', zhTw: '力抗黑暗' },
    'from nothing': { zh: '无根之源', zhTw: '無中生有' },
    'prism of belief': { zh: '信念的棱镜', zhTw: '信仰稜鏡' },
    megalomaniac: { zh: '妄想症', zhTw: '妄想症' },
    'flesh crucible': { zh: '血肉玄炉', zhTw: '血肉熔爐' },
    'heart of the well': { zh: '泉井之心', zhTw: '深井之心' },
    'undying hate': { zh: '不朽之恨', zhTw: '不朽恨意' },
    'heroic tragedy': { zh: '英雄的悲歌', zhTw: '英雄悲劇' },
    "pale sovereign's demand": { zh: '苍白王谕', zhTw: '蒼白君主的號令' },
    'the flame of hope': { zh: '希望之火', zhTw: '希望之火' },
    loreweave: { zh: '满溢之甲', zhTw: '智者織衫' },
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
    信念的稜鏡: 'Prism of Belief',
    禁忌凝视: 'Forbidden Gaze',
    禁忌凝視: 'Forbidden Gaze',
    沙瀑面纱: 'Sandstorm Visage',
    沙瀑面紗: 'Sandstorm Visage',
    引导之掌: 'Guiding Palm',
    引導之掌: 'Guiding Palm',
    血肉熔炉: 'Flesh Crucible',
    血肉熔爐: 'Flesh Crucible',
    深井之心: 'Heart of the Well',
    札尔特之怒: "Zalatl's Ire",
    不朽之恨: 'Undying Hate',
    不朽恨意: 'Undying Hate',
    英雄的悲歌: 'Heroic Tragedy',
    英雄悲剧: 'Heroic Tragedy',
    英雄悲劇: 'Heroic Tragedy',
    苍白王谕: "Pale Sovereign's Demand",
    蒼白君主的號令: "Pale Sovereign's Demand",
    苍白君主的号令: "Pale Sovereign's Demand",
    蒼白王諭: "Pale Sovereign's Demand",
    苍白君王的苛求: "Pale Sovereign's Demand",
    蒼白君王的苛求: "Pale Sovereign's Demand",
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
  if (game === 'poe2') {
    for (const [oldEn, { en, oldZh }] of POE2_RENAMED_UNIQUES) {
      const key = en.toLowerCase();
      const base = baseByEnLower.get(key);
      if (!base) continue;
      addZhCandidate(oldZh, en, base);
      addZhCandidate(toTraditionalZh(oldZh), en, base);
      for (const index of [uniqueNameEnToZh, uniqueNameEnToZhTw, uniqueNameEnToOfficialBaseZh]) {
        const value = index[game].get(key);
        if (value) index[game].set(oldEn.toLowerCase(), value);
      }
    }
  }
  const twOverlay = getLocaleOverlay(game, 'zh-TW');
  if (twOverlay?.uniques) {
    for (const [en, tw] of Object.entries(twOverlay.uniques)) {
      const twTrim = typeof tw === 'string' ? tw.trim() : '';
      if (twTrim && /[\u3400-\u9fff]/.test(twTrim)) {
        const current = game === 'poe2' ? POE2_RENAMED_UNIQUES.get(en)?.en ?? en : en;
        addZhCandidate(twTrim, current, baseByEnLower.get(current.trim().toLowerCase()) ?? '');
      }
    }
  }
  // Match the display fallback too. Add it after exact client names so converted
  // aliases cannot steal the canonical name of another unique.
  for (const u of registeredUniques[game]) {
    if (u.zh) addZhCandidate(toTraditionalZh(u.zh), u.en, u.b.trim().toLowerCase());
    if (u.zhTw && /[\u3400-\u9fff]/.test(u.zhTw)) {
      addZhCandidate(toSimplifiedZh(u.zhTw), u.en, u.b.trim().toLowerCase());
    }
  }
  // Nightfall moved to Glacial Fortress in 1.0 and shares its CN title
  // with Darkness Enthroned. Retain the old shield hint after current names.
  if (game === 'poe2' && baseByEnLower.has('nightfall')) {
    addZhCandidate('夜临', 'Nightfall', 'fortress tower shield');
    addZhCandidate('夜臨', 'Nightfall', 'fortress tower shield');
  }
}

// PoE 2 visual identities from RePoE 1.0.0.5.3 (data/uniques.json).
// The compact catalog is keyed by English name and omits visual_identity.id.
// Older exports differ in trailing underscores. Never infer an ID from its base.
const POE2_UNIQUE_NAMES_BY_ID = new Map([
  ['FourUniqueAmulet14', 'Yoke of Suffering'],
  ['FourUniqueAmulet24', 'Bonemeld'],
  ['FourUniqueAmulet7', 'Surefooted Sigil'],
  ['FourUniqueAmulet8', 'Defiance of Destiny'],
  ['FourUniqueBelt10', 'Goregirdle'],
  ['FourUniqueBelt18', 'Headhunter'],
  ['FourUniqueBelt21', "Shavronne's Satchel"],
  ['FourUniqueBelt23', 'Darkness Enthroned'],
  ['FourUniqueBelt24', 'Mageblood'],
  ['FourUniqueBodyDex15', "Hyrri's Ire"],
  ['FourUniqueBodyInt5', 'Cloak of Flame'],
  ['FourUniqueBodyStr12', 'The Brass Dome'],
  ['FourUniqueBodyStrInt12', 'Sacrosanctum'],
  ['FourUniqueBodyStrInt14', 'Loreweave'],
  ['FourUniqueBodyStrInt1', 'Enfolding Dawn'],
  ['FourUniqueBootsDex2', 'Briarpatch'],
  ['FourUniqueBootsDexInt2', 'Ghostmarch'],
  ['FourUniqueBootsInt3', 'Bones of Ullr'],
  ['FourUniqueBootsStrInt9', 'Decree of Flight'],
  ['FourUniqueBow7', 'Voltaxic Rift'],
  ['FourUniqueCharm1', 'Nascent Hope'],
  ['FourUniqueCharm10', "Valako's Roar"],
  ['FourUniqueCharm11', 'Forsaken Bangle'],
  ['FourUniqueCharm2', 'Sanguis Heroum'],
  ['FourUniqueCharm4', "Beira's Anguish"],
  ['FourUniqueCharm6', 'For Utopia'],
  ['FourUniqueCharm7', 'The Fall of the Axe'],
  ['FourUniqueCharm8', "Ngamahu's Chosen"],
  ['FourUniqueExpedition3', "Olroth's Resolve"],
  ['FourUniqueGlovesDex6', "Maligaro's Virtuosity"],
  ['FourUniqueGlovesDexInt1', 'Plaguefinger'],
  ['FourUniqueGlovesInt1', "Painter's Servant"],
  ['FourUniqueGlovesInt3', "Doedre's Tenure"],
  ['FourUniqueHelmetDex11', "Alpha's Howl"],
  ['FourUniqueHelmetStr4', 'Thrillsteel'],
  ['FourUniqueHelmetStrInt9', 'Vestige of Darkness'],
  ['FourUniqueJewel12', 'Heart of the Well'],
  ['FourUniqueJewel14', 'Split Personality'],
  ['FourUniqueJewel8', 'Prism of Belief'],
  ['FourUniqueLifeFlask1', 'Blood of the Warrior'],
  ['FourUniqueManaFlask1', "Lavianga's Spirits"],
  ['FourUniqueOneHandMace4', 'Trenchtimbre'],
  ['FourUniquePinnacle1', 'Morior Invictus'],
  ['FourUniquePinnacle3', 'Sine Aequo'],
  ['FourUniquePinnacle5', 'Sacred Flame'],
  ['FourUniqueQuiver8', "Cadiro's Gambit"],
  ['FourUniqueRing1', 'Blackheart'],
  ['FourUniqueRing10', 'Polcirkeln'],
  ['FourUniqueRing17', 'Blackflame'],
  ['FourUniqueRing22', 'Evergrasping Ring'],
  ['FourUniqueRing24', 'Snakepit'],
  ['FourUniqueRing3', 'Prized Pain'],
  ['FourUniqueRing32', "Kalandra's Touch"],
  ['FourUniqueSceptre6c', 'Guiding Palm of the Mind'],
  ['FourUniqueSceptre6d', 'Palm of the Dreamer'],
  ['FourUniqueShieldStrInt5', 'Prism Guardian'],
  ['FourUniqueSpirit1', 'Rite of Passage'],
  ['FourUniqueTalisman1', 'Amor Mandragora'],
  ['FourUniqueTalisman14', 'Fury of the King'],
]);

export function lookupUniqueNameByStableId(id: string, game: GameId): string | undefined {
  return game === 'poe2' ? POE2_UNIQUE_NAMES_BY_ID.get(id.trim().replace(/_+$/, '')) : undefined;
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
  const renamed = game === 'poe2' ? POE2_RENAMED_UNIQUES.get(trimmed) : undefined;
  if (renamed) {
    const base = baseName?.trim();
    if (!base || !renamed.base || (resolveBaseItemName(base, game) ?? base).toLowerCase() === renamed.base.toLowerCase()) {
      return renamed.en;
    }
  }
  const candidates = uniqueNameZhToCandidates[game].get(trimmed);
  if (candidates?.length) {
    if (baseName?.trim()) {
      const rawBase = baseName.trim();
      const canonicalBase = (/[\u3400-\u9fff]/.test(rawBase) ? resolveBaseItemName(rawBase, game) : undefined) ?? rawBase;
      const baseLower = canonicalBase.trim().toLowerCase();
      const byBase = candidates.find((item) => item.baseLower === baseLower);
      if (byBase) return byBase.en;
      // Native unique labels can load before the full base locale overlay.
      const byLabel = candidates.find(({ baseLower }) => {
        const bzTw = uniqueBaseEnToZhTw[game].get(baseLower);
        return uniqueBaseEnToZh[game].get(baseLower) === rawBase ||
          bzTw === rawBase ||
          (bzTw ? toSimplifiedZh(bzTw) === rawBase : false);
      });
      if (byLabel) return byLabel.en;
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
    for (const variant of [entry, ...(entry.variants ?? []), ...(entry.legacyVersions ?? [])]) {
      if (variant.ir) variant.ir = variant.ir.filter(isUniqueModifier);
      if (variant.er) variant.er = variant.er.filter(isUniqueModifier);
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

export function findUniqueTemplate(game: GameId, name: string, baseName?: string): CompactUniqueEntry | undefined {
  const key = (lookupUniqueNameEnFromZh(name, game, baseName) ?? name).trim().toLowerCase();
  const rawBase = baseName?.trim();
  const resolvedBase = rawBase ? resolveBaseItemName(rawBase, game) : undefined;
  const base = resolvedBase?.trim().toLowerCase();
  return registeredUniques[game].find(u => u.en.toLowerCase() === key &&
    (!rawBase || (base
      ? (u.b.toLowerCase() === base || u.legacyVersions?.some(v => v.b?.toLowerCase() === base))
      : (u.b.toLowerCase() === rawBase.toLowerCase() || u.bz === rawBase || u.bzTw === rawBase ||
         (u.bzTw ? toSimplifiedZh(u.bzTw) === rawBase : false)))));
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
): Item & { modLines?: (ItemModLine & { rawTaggedLine: string })[] } {
  const slotType = (entry.s === 'Jewel' ? 'Any' : entry.s) as EquipmentSlotId | 'Any';
  const legacy = entry.legacyVersions?.find(v => v.id === variantId || v.en === variantId);
  const matchedVariant = legacy ?? entry.variants?.find(v => v.id.toLowerCase() === variantId?.toLowerCase());
  const selection = matchedVariant ?? entry;
  // A missing choice uses the catalog default. An unrecognized explicit ID
  // must not be reported as a successful selection of that default.
  const unknownVariant = Boolean(variantId && !matchedVariant);
  const variant = unknownVariant ? undefined :
    selection.variant ?? (matchedVariant && !legacy ? entry.variants!.indexOf(matchedVariant) + 1 : undefined);
  const variantAlts = unknownVariant ? undefined : selection.variantAlts;
  const baseName = matchedVariant?.b ?? entry.b;
  // Generated options carry a base and describe a complete template. The
  // curated presets omit unchanged implicits and sockets to inherit them.
  const completeTemplate = Boolean(legacy || (game === 'poe2' && matchedVariant?.b));
  const implicits = (selection.i ?? (completeTemplate ? [] : entry.i) ?? []).filter(isUniqueModifier);
  const explicits = (matchedVariant?.e ?? entry.e ?? []).filter(isUniqueModifier);
  const base = getBaseItemStats(baseName, 0, game);
  if (!legacy && game === 'poe2' && base && (base.weapon || /Shield|Buckler|Targe|Defender/i.test(base.itemType ?? ''))) {
    // Uniques inherit innate weapon/shield skills even when their catalog or variant omits them.
    const skillKey = (line: string) => stripItemModTags(line).replace(/^Grants Skill:\s*(?:Level\s+(?:\d+|\(\d+-\d+\))\s+)?/i, '').trim().toLowerCase();
    const existing = new Set(implicits.flatMap(line => line.split(/\\n|\r?\n/))
      .filter(line => /^Grants Skill:/i.test(stripItemModTags(line))).map(skillKey));
    const activeVariant = variant ? [variant, ...(variantAlts ?? [])] : undefined;
    for (const line of base.implicit?.split(/\\n|\r?\n/) ?? []) {
      if (!isVariantActiveForItem(line, activeVariant)) continue;
      const clean = stripItemModTags(line);
      if (!/^Grants Skill:/i.test(clean) || existing.has(skillKey(clean))) continue;
      implicits.push(clean);
      existing.add(skillKey(clean));
    }
  }
  const rawMetaLines: string[] = [];
  const sockets = (selection.sk ?? (completeTemplate ? undefined : entry.sk))?.trim();
  if (sockets) rawMetaLines.push(`Sockets: ${sockets}`);
  if (typeof entry.limit === 'number' && entry.limit > 0) {
    rawMetaLines.push(`Limited to: ${entry.limit}`);
  }
  const socketTokens = sockets?.match(/[RGBWASJ]/gi) ?? [];
  const jewelSocketCount = game === 'poe2' ? socketTokens.filter(t => t.toUpperCase() === 'J').length : 0;
  const mods = [...implicits, ...explicits];
  const modLines = selection.modTags || (!completeTemplate && entry.modTags) ? mods.map((line, i) => {
    const tags = selection.modTags?.[line] ?? (!completeTemplate ? entry.modTags?.[line] : undefined);
    const modTags = tags?.split(',');
    const mutated = game === 'poe2' && modTags?.includes('mutatedunique_vaal');
    return {
      line, bucket: i < implicits.length ? 'implicit' as const : 'explicit' as const,
      modTags, ...(mutated ? { mutated: true } : {}),
      rawTaggedLine: (mutated ? '{mutated}' : '') + (tags ? `{tags:${tags}}${line}` : line),
    };
  }) : undefined;
  const corrupted = entry.corrupted || modLines?.some(mod => mod.mutated);
  const rawText =
    rawMetaLines.length > 0 || corrupted || modLines
      ? [
          'Rarity: UNIQUE',
          entry.en,
          baseName,
          ...rawMetaLines,
          `Implicits: ${implicits.length}`,
          ...(modLines?.map(mod => mod.rawTaggedLine) ?? mods),
          ...(corrupted ? ['Corrupted'] : []),
        ].join('\n')
      : undefined;

  return {
    id: `uniq_${game}_${entry.en.toLowerCase().replace(/[^a-z0-9]+/g, '_')}${matchedVariant ? `_${matchedVariant.id.toLowerCase()}` : ''}_${Date.now()}`,
    name: entry.en,
    nameZh: entry.zh,
    nameZhTw: entry.zhTw,
    baseName,
    baseNameZh: baseName === entry.b ? entry.bz : uniqueBaseEnToZh[game].get(baseName.toLowerCase()),
    baseNameZhTw: baseName === entry.b ? entry.bzTw : uniqueBaseEnToZhTw[game].get(baseName.toLowerCase()),
    ...(entry.league ? { league: entry.league } : {}),
    ...(modLines ? { modLines } : {}),
    rarity: 'UNIQUE',
    slotType,
    quality: slotType === 'Amulet' || slotType === 'Ring 1' || slotType === 'Belt' || slotType === 'Flask 1' || slotType.startsWith('Charm ') || entry.s === 'Jewel' ? 0 : quality,
    ...(variant ? { variant, selectedVariant: variant } : {}),
    ...(variantAlts ? { variantAlts: [...variantAlts] } : {}),
    ...(socketTokens.length > 0 ? { sockets, socketCount: socketTokens.length - jewelSocketCount } : {}),
    ...(jewelSocketCount ? { jewelSocketCount } : {}),
    armourStats: base?.armour ? { ...base.armour } : undefined,
    weaponStats: base?.weapon ? { ...base.weapon } : undefined,
    implicits,
    explicits,
    ...(corrupted ? { corrupted: true } : {}),
    ...(rawText ? { rawText } : {}),
    localStatsPrecomputed: false,
  };
}

export { instantiateUniqueItem as createItemFromUniqueEntry };
