import { isOffHandWeaponSlot, isMainHandWeaponSlot } from '@webpob/core';
import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import {
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getUniquesForGame,
  lookupUniqueNameByStableId,
  type CompactUniqueVariant,
  lookupUniqueNameEnFromZh,
  lookupUniqueOfficialBaseZh,
  resolveBaseItemName,
} from '@webpob/data';
import { toTraditionalZh, uiText } from '@webpob/i18n';
import { inferWeaponTradeCategory } from './tradeWeightedSum';

const HAS_CJK_RE = /[\u3400-\u9fff]/;

export function isMeaningfulTraditionalName(value: string | undefined, _english?: string): value is string {
  return Boolean(value?.trim() && HAS_CJK_RE.test(value));
}

export type TradeRealm = 'intl' | 'tencent';
export type TradeLeague = 'current' | 'standard';
export type TradeStatusOption = 'any' | 'securable' | 'online';

export interface LocalizedItemDisplay {
  displayName: string;
  displayBase: string;
  subtitle: string;
  /** Primary title for compact gear lists (base-first for EN-imported Rare/Magic in CJK locales). */
  listTitle: string;
  /** Secondary muted label for compact gear lists (e.g. random EN Rare name or Unique base). */
  listSecondary: string;
}

type LocalizableItemFields = Pick<
  Item,
  'name' | 'nameZh' | 'nameZhTw' | 'baseName' | 'baseNameZh' | 'baseNameZhTw' | 'rarity'
> &
  Partial<Pick<Item, 'slotType' | 'armourStats' | 'weaponStats'>>;

export function getDefaultTradeStatus(realm: TradeRealm): TradeStatusOption {
  // Tencent CN Trade (PoE 1 & PoE 2) only accepts `securable` ("立即购买") in `/api/trade{,2}/data/filters`.
  return realm === 'tencent' ? 'securable' : 'any';
}

/**
 * Resolves a base item type name into the requested locale (`en`, `zh-CN`, or `zh-TW`),
 * honoring explicit `baseNameZh` / `baseNameZhTw` overrides when present and falling back
 * to loaded official base/unique dictionaries for English-imported builds.
 */
export function resolveLocalizedBaseName(
  baseName: string,
  locale: Locale,
  game: GameId,
  baseNameZh?: string,
  baseNameZhTw?: string,
): string {
  const rawBase = baseName.trim();
  if (!rawBase) return '';
  if (locale === 'en') {
    return HAS_CJK_RE.test(rawBase) ? (resolveBaseItemName(rawBase, game) ?? rawBase) : rawBase;
  }
  if (locale === 'zh-CN') {
    if (baseNameZh?.trim()) return baseNameZh.trim();
    const cnFromDict = getLocalizedBaseName(rawBase, 'zh-CN', game);
    if (cnFromDict !== rawBase && HAS_CJK_RE.test(cnFromDict)) return cnFromDict;
    return rawBase;
  }
  // zh-TW
  if (isMeaningfulTraditionalName(baseNameZhTw, rawBase)) return baseNameZhTw.trim();
  const twFromOverlay = getLocalizedBaseName(rawBase, 'zh-TW', game);
  if (twFromOverlay !== rawBase && HAS_CJK_RE.test(twFromOverlay)) return twFromOverlay;
  if (baseNameZh?.trim()) return toTraditionalZh(baseNameZh.trim());
  const cnFromDict = getLocalizedBaseName(rawBase, 'zh-CN', game);
  if (cnFromDict !== rawBase && HAS_CJK_RE.test(cnFromDict)) return toTraditionalZh(cnFromDict);
  return rawBase;
}

export function localizedVariantCaption(
  variant: Pick<CompactUniqueVariant, 'en' | 'zh' | 'zhTw'> & { vz?: string; vtw?: string },
  locale: Locale,
): string {
  const cn = variant.zh?.trim() || variant.vz?.trim();
  const tw = variant.zhTw?.trim() || variant.vtw?.trim();
  return uiText(locale, cn || variant.en, variant.en, tw || (cn ? toTraditionalZh(cn) : variant.en));
}

const PLANNER_UNIQUE_ID = /^FourUnique\w+$/i;

// Only infer an imported unique from its base when that base identifies one catalog entry.
function plannerUniqueName(item: LocalizableItemFields, game: GameId): string | undefined {
  const exact = lookupUniqueNameByStableId(item.name, game);
  if (exact) return exact;
  const base = resolveLocalizedBaseName(item.baseName, 'en', game);
  if (!base || PLANNER_UNIQUE_ID.test(base)) return undefined;
  const matches = getUniquesForGame(game).filter(entry => entry.b === base && !PLANNER_UNIQUE_ID.test(entry.en));
  return matches.length === 1 ? matches[0]!.en : undefined;
}

/**
 * Unified trilingual item display helper (`en`, `zh-CN`, `zh-TW`) for PoE 1 & PoE 2.
 *
 * - For `zh-CN`: honors `item.nameZh` / `item.baseNameZh` when present, otherwise resolves
 *   official Chinese unique & base names from loaded dictionaries. Magic/Normal items with
 *   English affixes display their localized Chinese base name; Rare items preserve their
 *   random English name while prioritizing the Chinese base in `listTitle`.
 * - For `zh-TW`: honors `item.nameZhTw` / `item.baseNameZhTw` and official TW overlays,
 *   falling back cleanly to Traditional-converted CN catalog names when an overlay entry is
 *   missing or untranslated.
 */
export function resolveLocalizedItemDisplay(
  item: LocalizableItemFields,
  locale: Locale,
  game: GameId,
): LocalizedItemDisplay {
  const plannerId = PLANNER_UNIQUE_ID.test(item.name.trim());
  const displayBase = resolveLocalizedBaseName(
    PLANNER_UNIQUE_ID.test(item.baseName.trim()) ? '' : item.baseName,
    locale,
    game,
    item.baseNameZh,
    item.baseNameZhTw,
  );

  if (plannerId) {
    const unique = plannerUniqueName(item, game);
    const localized = unique && getLocalizedUniqueName(unique, locale, game);
    const displayName = localized && (locale === 'en' || HAS_CJK_RE.test(localized))
      ? localized
      : displayBase || uiText(locale, '传奇物品', 'Unique Item', '傳奇物品');
    const subtitle = displayBase !== displayName ? displayBase : '';
    return { displayName, displayBase, subtitle, listTitle: displayName, listSecondary: subtitle };
  }

  let displayName = item.name;
  const isNormalOrMagic = item.rarity === 'NORMAL' || item.rarity === 'MAGIC';
  const hasCjkBase = HAS_CJK_RE.test(displayBase);

  if (locale === 'en') {
    if (HAS_CJK_RE.test(item.name)) {
      const enUnique = lookupUniqueNameEnFromZh(item.name, game);
      if (enUnique) {
        displayName = enUnique;
      } else if (isNormalOrMagic && displayBase && !HAS_CJK_RE.test(displayBase)) {
        displayName = displayBase;
      }
    }
  } else if (locale === 'zh-CN') {
    if (item.nameZh?.trim()) {
      displayName = item.nameZh.trim();
    } else if (item.rarity === 'UNIQUE') {
      const cnUnique = getLocalizedUniqueName(item.name, 'zh-CN', game);
      if (cnUnique !== item.name && HAS_CJK_RE.test(cnUnique)) {
        displayName = cnUnique;
      }
    } else if (isNormalOrMagic && hasCjkBase) {
      displayName = displayBase;
    }
  } else if (locale === 'zh-TW') {
    if (isMeaningfulTraditionalName(item.nameZhTw, item.name)) {
      displayName = item.nameZhTw.trim();
    } else if (item.rarity === 'UNIQUE') {
      const twUnique = getLocalizedUniqueName(item.name, 'zh-TW', game);
      if (twUnique !== item.name && HAS_CJK_RE.test(twUnique)) {
        displayName = twUnique;
      } else if (item.nameZh?.trim()) {
        displayName = toTraditionalZh(item.nameZh.trim());
      } else {
        const cnUnique = getLocalizedUniqueName(item.name, 'zh-CN', game);
        if (cnUnique !== item.name && HAS_CJK_RE.test(cnUnique)) {
          displayName = toTraditionalZh(cnUnique);
        }
      }
    } else if (item.nameZh?.trim()) {
      displayName = toTraditionalZh(item.nameZh.trim());
    } else if (isNormalOrMagic && hasCjkBase) {
      displayName = displayBase;
    }
  }

  let subtitle = displayBase;
  if (locale !== 'en' && item.rarity === 'UNIQUE' && displayName !== item.name) {
    subtitle = displayBase;
  } else if (locale !== 'en' && isNormalOrMagic && hasCjkBase && item.name.trim() && item.name.trim() !== displayBase) {
    subtitle = item.name.trim();
  }

  let listTitle = displayName;
  let listSecondary = displayBase && displayBase !== displayName ? displayBase : '';
  if (
    locale !== 'en' &&
    item.rarity === 'RARE' &&
    !HAS_CJK_RE.test(displayName) &&
    hasCjkBase
  ) {
    listTitle = displayBase;
    listSecondary = displayName.trim();
  } else if (locale !== 'en' && isNormalOrMagic && hasCjkBase) {
    listTitle = displayBase;
    listSecondary = '';
  }

  return { displayName, displayBase, subtitle, listTitle, listSecondary };
}

/**
 * Returns the official Trade search base URL without hardcoded `/Standard` for the
 * default active league (`league = 'current'`). Permanent Standard uses `/Standard` on
 * Global and `/%E6%B0%B8%E4%B9%85` (`永久`) on Tencent CN (PoE 1 & PoE 2).
 */
export function getOfficialTradeBaseUrl(
  game: GameId,
  realm: TradeRealm = 'intl',
  league: TradeLeague = 'current',
): string {
  if (game === 'poe2') {
    if (realm === 'tencent') {
      const root = 'https://poe.game.qq.com/trade2/search/poe2';
      return league === 'standard' ? `${root}/%E6%B0%B8%E4%B9%85` : root;
    }
    const root = 'https://www.pathofexile.com/trade2/search/poe2';
    return league === 'standard' ? `${root}/Standard` : root;
  }
  if (realm === 'tencent') {
    const root = 'https://poe.game.qq.com/trade/search';
    return league === 'standard' ? `${root}/%E6%B0%B8%E4%B9%85` : root;
  }
  const root = 'https://www.pathofexile.com/trade/search';
  return league === 'standard' ? `${root}/Standard` : root;
}

/**
 * Builds an official Trade search URL from an arbitrary Trade API query payload.
 */
export function buildTradeSearchUrlWithPayload(
  game: GameId,
  realm: TradeRealm,
  payload: unknown,
  league: TradeLeague = 'current',
): string {
  const base = getOfficialTradeBaseUrl(game, realm, league);
  return `${base}?q=${encodeURIComponent(JSON.stringify(payload))}`;
}

function inferFallbackTradeCategory(item: LocalizableItemFields, game: GameId): string | undefined {
  const slot = item.slotType as EquipmentSlotId | 'Any' | 'Jewel' | undefined;
  const hint = `${item.baseName ?? ''} ${item.baseNameZh ?? ''} ${item.baseNameZhTw ?? ''} ${item.name ?? ''}`;
  if (slot === 'Jewel' || /\bjewel\b|珠宝|珠寶|宝钻|寶鑽/i.test(hint)) return 'jewel';
  if (slot?.startsWith('Flask') || /\bflask\b|药剂|藥劑/i.test(hint)) {
    if (/\blife\s+flask\b|生命药剂|生命藥劑/i.test(hint)) return 'flask.life';
    if (/\bmana\s+flask\b|魔力药剂|魔力藥劑/i.test(hint)) return 'flask.mana';
    return 'flask';
  }
  if (slot?.startsWith('Charm') || /\bcharm\b|咒符|护符/i.test(hint)) return game === 'poe2' ? 'flask' : undefined;
  if (slot === 'Body Armour') return 'armour.chest';
  if (slot === 'Helmet') return 'armour.helmet';
  if (slot === 'Gloves') return 'armour.gloves';
  if (slot === 'Boots') return 'armour.boots';
  if (slot === 'Amulet') return 'accessory.amulet';
  if (slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3') return 'accessory.ring';
  if (slot === 'Belt') return 'accessory.belt';
  if (isOffHandWeaponSlot(slot)) {
    if (/\bquiver\b|箭袋/i.test(hint)) return 'armour.quiver';
    if (/\bfocus\b|法器/i.test(hint)) return 'armour.focus';
    if (/\bbuckler\b|轻盾|輕盾/i.test(hint)) return game === 'poe2' ? 'armour.buckler' : 'armour.shield';
    if (/\bshield\b|盾/i.test(hint) || (!item.weaponStats && Boolean(item.armourStats))) {
      return 'armour.shield';
    }
    return inferWeaponTradeCategory(item, game) ?? 'weapon';
  }
  if (isMainHandWeaponSlot(slot) || item.weaponStats) return inferWeaponTradeCategory(item, game) ?? 'weapon';
  return inferWeaponTradeCategory(item, game);
}

/**
 * Builds an official Trade search URL for an individual item.
 *
 * - Omits `/Standard` by default so official Trade opens the player's current active league.
 * - Uses `status: { option: 'securable' }` on Tencent CN (PoE 1 & PoE 2, where `any` is rejected)
 *   and `status: { option: 'any' }` on Global.
 * - For Tencent CN (`poe.game.qq.com`), always resolves Unique `name` and base `type`
 *   to official Simplified Chinese (`zh-CN`), verifies Unique `(name, type)` pairs against the
 *   synced catalog (omitting unverified `type` to avoid invalid-query errors), never leaks raw
 *   English names/bases, and falls back to `type_filters.category` when a base is unknown.
 */
export function buildItemTradeSearchUrl(
  item: LocalizableItemFields,
  game: GameId,
  options?: {
    realm?: TradeRealm;
    league?: TradeLeague;
    status?: TradeStatusOption;
  },
): string {
  const realm: TradeRealm = options?.realm ?? 'intl';
  const league: TradeLeague = options?.league ?? 'current';
  const status: TradeStatusOption = options?.status ?? getDefaultTradeStatus(realm);

  const queryFields: Record<string, string> = {};
  // An ambiguous planner ID can only be searched by base, never as a unique name.
  if (PLANNER_UNIQUE_ID.test(item.name.trim())) {
    const name = plannerUniqueName(item, game);
    item = {
      ...item,
      name: name ?? '',
      rarity: name ? 'UNIQUE' : 'NORMAL',
      baseName: PLANNER_UNIQUE_ID.test(item.baseName.trim()) ? '' : item.baseName,
    };
  }

  if (realm === 'tencent') {
    const zh = resolveLocalizedItemDisplay(item, 'zh-CN', game);
    if (item.rarity === 'UNIQUE') {
      if (HAS_CJK_RE.test(zh.displayName)) {
        queryFields.name = zh.displayName;
        const verifiedBase = lookupUniqueOfficialBaseZh(item.name, game);
        if (verifiedBase && HAS_CJK_RE.test(verifiedBase)) {
          queryFields.type = verifiedBase;
        } else if (HAS_CJK_RE.test(zh.displayBase) && !verifiedBase && item.baseNameZh) {
          queryFields.type = zh.displayBase;
        }
      } else if (HAS_CJK_RE.test(zh.displayBase)) {
        queryFields.type = zh.displayBase;
      }
    } else if (HAS_CJK_RE.test(zh.displayBase)) {
      queryFields.type = zh.displayBase;
    }
  } else {
    const enBase = HAS_CJK_RE.test(item.baseName)
      ? (resolveBaseItemName(item.baseName, game) ?? item.baseName)
      : item.baseName;
    if (item.rarity === 'UNIQUE') {
      const enName = HAS_CJK_RE.test(item.name)
        ? (lookupUniqueNameEnFromZh(item.name, game, enBase) ?? item.name)
        : item.name;
      if (enName.trim()) queryFields.name = enName.trim();
    }
    if (enBase.trim()) queryFields.type = enBase.trim();
  }

  const fallbackCategory =
    Object.keys(queryFields).length === 0 ? inferFallbackTradeCategory(item, game) : undefined;

  const payload = {
    query: {
      status: { option: status },
      ...queryFields,
      ...(fallbackCategory
        ? {
            filters: {
              type_filters: {
                filters: {
                  category: { option: fallbackCategory },
                },
              },
            },
          }
        : {}),
    },
    sort: { price: 'asc' },
  };

  return buildTradeSearchUrlWithPayload(game, realm, payload, league);
}
