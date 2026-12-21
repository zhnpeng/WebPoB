import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export type DesecrationModOrigin = 'abyss' | 'base' | 'mixed';

export function classifyDesecrationChoiceOrigin(pool: string): 'abyss' | 'base' {
  return pool === 'desecrated' ? 'abyss' : 'base';
}

export function classifyDesecrationGroupOrigin(pools: readonly string[]): DesecrationModOrigin {
  if (!pools.includes('desecrated')) return 'base';
  return pools.some(pool => pool !== 'desecrated') ? 'mixed' : 'abyss';
}

export function getDesecrationOriginLabel(origin: DesecrationModOrigin, locale: Locale, compact = false): string {
  switch (origin) {
    case 'abyss':
      return uiText(locale, '渎灵专属', compact ? 'Abyss' : 'Abyss Exclusive', '褻瀆專屬');
    case 'base':
      return compact ? uiText(locale, '基础', 'Base', '基礎') : uiText(locale, '基础词缀', 'Base Mod', '基礎詞綴');
    case 'mixed':
      return uiText(locale, '基础+渎灵', 'Base + Abyss', '基礎+褻瀆');
  }
}

function getLichName(tag: string, locale: Locale): string {
  switch (tag) {
    case 'amanamu_mod': return uiText(locale, '阿姆那姆', 'Amanamu', '阿姆那姆');
    case 'ulaman_mod': return uiText(locale, '乌拉曼', 'Ulaman', '烏拉曼');
    case 'kurgal_mod': return uiText(locale, '古加尔', 'Kurgal', '古加爾');
    default: return uiText(locale, '对应领主', 'Lich', '對應領主');
  }
}

export function getDesecrationPoolBannerText(bossTag: string | undefined, locale: Locale): string {
  if (!bossTag) {
    return uiText(
      locale,
      '常规渎灵揭露同时包含基础词缀与渎灵专属词缀；勾选深渊领主预兆后仅抽取对应领主专属词缀。',
      "Regular Desecration draws from both base explicit and Abyss-exclusive modifiers; activating a Lich Omen restricts the pool to that Lich's exclusive modifiers.",
      '常規褻瀆揭露同時包含基礎詞綴與褻瀆專屬詞綴；勾選深淵領主預兆後僅抽取對應領主專屬詞綴。',
    );
  }
  const bossName = getLichName(bossTag, locale);
  return uiText(
    locale,
    `已启用领主预兆：当前渎灵揭露池仅包含「${bossName}」专属词缀（不含常规基础词缀）。`,
    `Lich Omen active: this Desecration pool is restricted to exclusive ${bossName} modifiers (base modifiers excluded).`,
    `已啟用領主預兆：目前褻瀆揭露池僅包含「${bossName}」專屬詞綴（不含常規基礎詞綴）。`,
  );
}
