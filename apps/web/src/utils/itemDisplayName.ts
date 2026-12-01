import type { GameId, Item, Locale } from '@webpob/core';
import {
  getLocalizedBaseName,
  getLocalizedUniqueName,
  lookupUniqueNameEnFromZh,
  resolveBaseItemName,
} from '@webpob/data';
import { toTraditionalZh } from '@webpob/i18n';

const HAS_CJK_RE = /[\u3400-\u9fff]/;

export type TradeRealm = 'intl' | 'tencent';
export type TradeLeague = 'current' | 'standard';
export type TradeStatusOption = 'any' | 'securable' | 'online';

export interface LocalizedItemDisplay {
  displayName: string;
  displayBase: string;
  subtitle: string;
}

type LocalizableItemFields = Pick<
  Item,
  'name' | 'nameZh' | 'nameZhTw' | 'baseName' | 'baseNameZh' | 'baseNameZhTw' | 'rarity'
>;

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
  if (baseNameZhTw?.trim()) return baseNameZhTw.trim();
  const twFromOverlay = getLocalizedBaseName(rawBase, 'zh-TW', game);
  if (twFromOverlay !== rawBase && HAS_CJK_RE.test(twFromOverlay)) return twFromOverlay;
  if (baseNameZh?.trim()) return toTraditionalZh(baseNameZh.trim());
  const cnFromDict = getLocalizedBaseName(rawBase, 'zh-CN', game);
  if (cnFromDict !== rawBase && HAS_CJK_RE.test(cnFromDict)) return toTraditionalZh(cnFromDict);
  return rawBase;
}

/**
 * Unified trilingual item display helper (`en`, `zh-CN`, `zh-TW`) for PoE 1 & PoE 2.
 *
 * - For `zh-CN`: honors `item.nameZh` / `item.baseNameZh` when present, otherwise resolves
 *   official Chinese unique & base names from loaded dictionaries (preserving random English
 *   Rare item names while localizing their base type).
 * - For `zh-TW`: honors `item.nameZhTw` / `item.baseNameZhTw` and official TW overlays,
 *   falling back cleanly to Traditional-converted CN catalog names when an overlay entry is
 *   missing or untranslated.
 */
export function resolveLocalizedItemDisplay(
  item: LocalizableItemFields,
  locale: Locale,
  game: GameId,
): LocalizedItemDisplay {
  const displayBase = resolveLocalizedBaseName(
    item.baseName,
    locale,
    game,
    item.baseNameZh,
    item.baseNameZhTw,
  );

  let displayName = item.name;
  const isBaseNamedNonUnique =
    (item.rarity === 'NORMAL' || item.rarity === 'MAGIC') &&
    item.name.trim().toLowerCase() === item.baseName.trim().toLowerCase();

  if (locale === 'zh-CN') {
    if (item.nameZh?.trim()) {
      displayName = item.nameZh.trim();
    } else if (item.rarity === 'UNIQUE') {
      const cnUnique = getLocalizedUniqueName(item.name, 'zh-CN', game);
      if (cnUnique !== item.name && HAS_CJK_RE.test(cnUnique)) {
        displayName = cnUnique;
      }
    } else if (isBaseNamedNonUnique) {
      displayName = displayBase;
    }
  } else if (locale === 'zh-TW') {
    if (item.nameZhTw?.trim()) {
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
    } else if (isBaseNamedNonUnique) {
      displayName = displayBase;
    }
  }

  let subtitle = displayBase;
  if (locale !== 'en' && item.rarity === 'UNIQUE' && displayName !== item.name) {
    subtitle = displayBase ? `${displayBase} (${item.name})` : item.name;
  }

  return { displayName, displayBase, subtitle };
}

/**
 * Returns the official Trade search base URL without hardcoded `/Standard` for the
 * default active league (`league = 'current'`). Permanent Standard uses `/Standard` on
 * Global and `/%E6%B0%B8%E4%B9%85` (`永久`) on Tencent CN.
 */
export function getOfficialTradeBaseUrl(
  game: GameId,
  realm: TradeRealm = 'intl',
  league: TradeLeague = 'current',
): string {
  if (game === 'poe2') {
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

/**
 * Builds an official Trade search URL for an individual item.
 *
 * - Omits `/Standard` by default so official Trade opens the player's current active league.
 * - Uses `status: { option: 'any' }` by default so instant-buyout / active listings are not missed.
 * - For PoE 1 Tencent CN (`poe.game.qq.com`), always resolves Unique `name` and base `type`
 *   to official Simplified Chinese (`zh-CN`) and never sends raw English names/bases.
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
  const status: TradeStatusOption = options?.status ?? 'any';

  const queryFields: Record<string, string> = {};

  if (game === 'poe1' && realm === 'tencent') {
    const zh = resolveLocalizedItemDisplay(item, 'zh-CN', game);
    if (item.rarity === 'UNIQUE' && HAS_CJK_RE.test(zh.displayName)) {
      queryFields.name = zh.displayName;
    }
    if (HAS_CJK_RE.test(zh.displayBase)) {
      queryFields.type = zh.displayBase;
    }
  } else {
    const enBase = HAS_CJK_RE.test(item.baseName)
      ? (resolveBaseItemName(item.baseName, game) ?? item.baseName)
      : item.baseName;
    if (item.rarity === 'UNIQUE') {
      const enName = HAS_CJK_RE.test(item.name)
        ? (lookupUniqueNameEnFromZh(item.name, game) ?? item.name)
        : item.name;
      if (enName.trim()) queryFields.name = enName.trim();
    }
    if (enBase.trim()) queryFields.type = enBase.trim();
  }

  const payload = {
    query: {
      status: { option: status },
      ...queryFields,
    },
    sort: { price: 'asc' },
  };

  return buildTradeSearchUrlWithPayload(game, realm, payload, league);
}
