import { describe, expect, it } from 'vitest';
import {
  classifyDesecrationChoiceOrigin,
  classifyDesecrationGroupOrigin,
  getDesecrationOriginLabel,
  getDesecrationPoolBannerText,
} from './desecrationUiHelpers';

describe('Desecration modifier origins', () => {
  it.each([
    ['desecrated', 'abyss'],
    ['item', 'base'],
    ['jewel', 'base'],
  ])('classifies a revealed %s modifier by its source pool', (pool, expected) => {
    expect(classifyDesecrationChoiceOrigin(pool)).toBe(expected);
  });

  it.each([
    { pools: ['desecrated', 'desecrated'], expected: 'abyss' },
    { pools: ['item', 'jewel'], expected: 'base' },
    { pools: ['item', 'desecrated'], expected: 'mixed' },
    { pools: ['desecrated', 'jewel'], expected: 'mixed' },
  ])('classifies all tiers in $pools as $expected', ({ pools, expected }) => {
    expect(classifyDesecrationGroupOrigin(pools)).toBe(expected);
  });
});

describe.each([
  {
    locale: 'zh-CN',
    full: ['渎灵专属', '基础词缀', '基础+渎灵'],
    compact: ['渎灵专属', '基础', '基础+渎灵'],
    regular: '常规渎灵揭露同时包含基础词缀与渎灵专属词缀；勾选深渊领主预兆后仅抽取对应领主专属词缀。',
    names: { amanamu_mod: '阿姆那姆', ulaman_mod: '乌拉曼', kurgal_mod: '古加尔' },
    restricted: (name: string) => `已启用领主预兆：当前渎灵揭露池仅包含「${name}」专属词缀（不含常规基础词缀）。`,
  },
  {
    locale: 'zh-TW',
    full: ['褻瀆專屬', '基礎詞綴', '基礎+褻瀆'],
    compact: ['褻瀆專屬', '基礎', '基礎+褻瀆'],
    regular: '常規褻瀆揭露同時包含基礎詞綴與褻瀆專屬詞綴；勾選深淵領主預兆後僅抽取對應領主專屬詞綴。',
    names: { amanamu_mod: '阿姆那姆', ulaman_mod: '烏拉曼', kurgal_mod: '古加爾' },
    restricted: (name: string) => `已啟用領主預兆：目前褻瀆揭露池僅包含「${name}」專屬詞綴（不含常規基礎詞綴）。`,
  },
  {
    locale: 'en',
    full: ['Abyss Exclusive', 'Base Mod', 'Base + Abyss'],
    compact: ['Abyss', 'Base', 'Base + Abyss'],
    regular: "Regular Desecration draws from both base explicit and Abyss-exclusive modifiers; activating a Lich Omen restricts the pool to that Lich's exclusive modifiers.",
    names: { amanamu_mod: 'Amanamu', ulaman_mod: 'Ulaman', kurgal_mod: 'Kurgal' },
    restricted: (name: string) => `Lich Omen active: this Desecration pool is restricted to exclusive ${name} modifiers (base modifiers excluded).`,
  },
] as const)('Desecration guidance in $locale', ({ locale, full, compact, regular, names, restricted }) => {
  const origins = ['abyss', 'base', 'mixed'] as const;

  it('uses full labels on choices and compact labels in the pool', () => {
    expect(origins.map(origin => getDesecrationOriginLabel(origin, locale))).toEqual(full);
    expect(origins.map(origin => getDesecrationOriginLabel(origin, locale, true))).toEqual(compact);
  });

  it('explains the combined pool without an Omen', () => {
    expect(getDesecrationPoolBannerText(undefined, locale)).toBe(regular);
  });

  it.each(Object.entries(names))('names the Lich and excludes base mods for %s', (tag, name) => {
    expect(getDesecrationPoolBannerText(tag, locale)).toBe(restricted(name));
  });

  if (locale !== 'en') {
    it('keeps English, internal tags and markup out of localized guidance', () => {
      for (const tag of [undefined, ...Object.keys(names), 'unknown_mod']) {
        expect(getDesecrationPoolBannerText(tag, locale)).not.toMatch(/[a-zA-Z\[\]|]/);
      }
    });
  }
});
