import type { LocalizedText, Locale } from '@webpob/core';
import { toTraditionalZh } from './traditional.js';

export * from './clientItemFormat.js';
export * from './messages.js';
export * from './normalizer.js';
export * from './poe2/poe2Affinities.js';
export {
  POE2_TIMELESS_DESECRATED_OVERRIDES,
  POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS,
  type Poe2TimelessDesecratedPassiveGrant,
} from './poe2/statTemplates.js';
export * from './statProjection.js';
export * from './traditional.js';

export function isChineseLocale(locale: Locale): boolean {
  return locale === 'zh-CN' || locale === 'zh-TW';
}

export function localizeText(text: LocalizedText, locale: Locale): string {
  const localized = locale === 'en' ? text.en
    : locale === 'zh-TW' ? text.zhTw?.trim() || (text.zh?.trim() ? toTraditionalZh(text.zh) : text.en)
    : text.zh || text.en;
  return localized
    .replace(/\s*[:：]\s*\{\d+\}\s*$/, '')
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, '$1')
    .replace(/\[([A-Za-z][A-Za-z0-9_]*)\]/g, '$1');
}

/**
 * Picks UI copy for the active locale. When `zhTw` is omitted, converts `zhCn`
 * into idiomatic PoE Traditional Chinese automatically.
 */
export function uiText(locale: Locale, zhCn: string, en: string, zhTw?: string): string {
  if (locale === 'en') return en;
  if (locale === 'zh-TW') return zhTw ?? toTraditionalZh(zhCn);
  return zhCn;
}
