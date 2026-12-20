import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Locale } from '@webpob/core';
import { UI_MESSAGES } from '@webpob/i18n';
import type { Poe2PassivePointSummary } from '../../utils/poe2/poe2PassivePoints';
import {
  formatPoe2PassivePointsTooltip,
  Poe2PassivePointsBar,
  type Poe2PassivePointsBarProps,
} from './Poe2PassivePointsBar';

const BASE_SUMMARY: Poe2PassivePointSummary = {
  level: 90,
  levelPoints: 89,
  questPoints: 24,
  martyrPoints: 0,
  extraPassivePoints: 0,
  extraWeaponSetPoints: 0,
  sharedUsed: 100,
  normalUsed: 108,
  totalBudget: 113,
  maxEndgameTotal: 123,
  weaponSet1Used: 0,
  weaponSet2Used: 8,
  weaponSet3Used: 0,
  hasThirdWeaponSet: false,
  weaponSetBudget: 24,
  ascendancyUsed: 8,
  ascendancyBudget: 8,
  requiredLevel: 85,
  spareWeaponSet: { set: 1, count: 8 },
  spareWeaponSets: [{ set: 1, count: 8 }],
  isNormalOverCap: false,
  isWeaponSet1OverCap: false,
  isWeaponSet2OverCap: false,
  isWeaponSet3OverCap: false,
  isAscendancyOverCap: false,
  isAnyOverCap: false,
};

const OVER_CAP_SUMMARY: Poe2PassivePointSummary = {
  ...BASE_SUMMARY,
  level: 90,
  extraPassivePoints: 2,
  extraWeaponSetPoints: 4,
  sharedUsed: 106,
  normalUsed: 114,
  totalBudget: 113,
  maxEndgameTotal: 125,
  weaponSet1Used: 25,
  weaponSet2Used: 8,
  weaponSetBudget: 24,
  ascendancyUsed: 9,
  ascendancyBudget: 8,
  requiredLevel: 91,
  spareWeaponSet: { set: 2, count: 16 },
  spareWeaponSets: [{ set: 2, count: 16 }],
  isNormalOverCap: true,
  isWeaponSet1OverCap: true,
  isWeaponSet2OverCap: false,
  isWeaponSet3OverCap: false,
  isAscendancyOverCap: true,
  isAnyOverCap: true,
};

function renderBar(overrides: Partial<Poe2PassivePointsBarProps> = {}): string {
  const props: Poe2PassivePointsBarProps = {
    variant: 'desktop',
    locale: 'zh-CN',
    summary: BASE_SUMMARY,
    paintMode: 'shared',
    onSelectPaintMode: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(createElement(Poe2PassivePointsBar, props));
}

describe('Poe2PassivePointsBar & formatPoe2PassivePointsTooltip', () => {
  it('keeps trilingual UI_MESSAGES key parity for all tree.points* keys', () => {
    const keys = [
      'tree.pointsGroupLabel',
      'tree.pointsSharedShort',
      'tree.pointsSet1Short',
      'tree.pointsSet2Short',
      'tree.pointsSet3Short',
      'tree.pointsAscShort',
      'tree.pointsShortcutHint',
    ] as const;
    for (const key of keys) {
      expect(UI_MESSAGES.en[key]).toBeTruthy();
      expect(UI_MESSAGES['zh-CN'][key]).toBeTruthy();
      expect(UI_MESSAGES['zh-TW'][key]).toBeTruthy();
    }
  });

  it.each<Locale>(['zh-CN', 'zh-TW', 'en'])(
    'formats normal state tooltip with budget breakdown, spare set hint, and shortcut (%s)',
    (locale) => {
      const tooltip = formatPoe2PassivePointsTooltip(BASE_SUMMARY, locale);
      expect(tooltip).toContain('108/113');
      expect(tooltip).toContain('Lv.90');
      expect(tooltip).toContain('89');
      expect(tooltip).toContain('24');
      expect(tooltip).toContain('123');
      expect(tooltip).toContain('Lv.85');
      expect(tooltip).toContain('0/24');
      expect(tooltip).toContain('8/24');
      expect(tooltip).toContain('8/8');
      expect(tooltip).toContain('Ctrl/Cmd + Shift');

      if (locale === 'zh-CN') {
        expect(tooltip).toContain('通用天赋');
        expect(tooltip).toContain('所需等级 Lv.85');
        expect(tooltip).toContain('武器组 I 尚有 8 点可免费分配');
        expect(tooltip).not.toContain('警告');
        expect(tooltip).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
        expect(tooltip).not.toMatch(/\b(Shared|Normal|Weapon|Warning|Required|max)\b/);
      } else if (locale === 'zh-TW') {
        expect(tooltip).toContain('共用天賦');
        expect(tooltip).toContain('需求等級 Lv.85');
        expect(tooltip).toContain('武器組 I 尚有 8 點可免費配置');
        expect(tooltip).not.toContain('警告');
        expect(tooltip).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
        expect(tooltip).not.toMatch(/\b(Shared|Normal|Weapon|Warning|Required|max)\b/);
      } else {
        expect(tooltip).toContain('Normal Passives');
        expect(tooltip).toContain('Required Lv.85');
        expect(tooltip).toContain('Weapon Set I has 8 free spare points available');
        expect(tooltip).not.toContain('Warning:');
      }
    },
  );

  it.each<Locale>(['zh-CN', 'zh-TW', 'en'])(
    'includes explicit over-cap warnings for normal, weapon set, and ascendancy (%s)',
    (locale) => {
      const bothWsOverCap: Poe2PassivePointSummary = {
        ...OVER_CAP_SUMMARY,
        weaponSet2Used: 26,
        isWeaponSet2OverCap: true,
      };
      const tooltip = formatPoe2PassivePointsTooltip(bothWsOverCap, locale);
      expect(tooltip).toContain('114/113');
      expect(tooltip).toContain('25/24');
      expect(tooltip).toContain('26/24');
      expect(tooltip).toContain('9/8');

      if (locale === 'zh-CN') {
        expect(tooltip).toContain('警告：通用天赋超出上限 1 点');
        expect(tooltip).toContain('警告：武器组 I 超出上限 1 点');
        expect(tooltip).toContain('警告：武器组 II 超出上限 2 点');
        expect(tooltip).toContain('警告：升华天赋超出上限 1 点');
        expect(tooltip).toContain('升华额外 2');
        expect(tooltip).toContain('含升华额外 +4');
        expect(tooltip).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
        expect(tooltip).not.toMatch(/\b(Shared|Normal|Weapon|Warning|Required|Ascendancy)\b/);
      } else if (locale === 'zh-TW') {
        expect(tooltip).toContain('警告：共用天賦超出上限 1 點');
        expect(tooltip).toContain('警告：武器組 I 超出上限 1 點');
        expect(tooltip).toContain('警告：武器組 II 超出上限 2 點');
        expect(tooltip).toContain('警告：昇華天賦超出上限 1 點');
        expect(tooltip).toContain('昇華額外 2');
        expect(tooltip).toContain('含昇華額外 +4');
        expect(tooltip).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
        expect(tooltip).not.toMatch(/\b(Shared|Normal|Weapon|Warning|Required|Ascendancy)\b/);
      } else {
        expect(tooltip).toContain('Warning: Over normal passive cap by 1 (114/113)');
        expect(tooltip).toContain('Warning: Over Weapon Set I cap by 1 (25/24)');
        expect(tooltip).toContain('Warning: Over Weapon Set II cap by 2 (26/24)');
        expect(tooltip).toContain('Warning: Over Ascendancy cap by 1 (9/8)');
        expect(tooltip).toContain('+ Ascendancy 2');
        expect(tooltip).toContain('(+4 Ascendancy)');
      }
    },
  );

  it('renders desktop variant with exact testids, localized labels, counts, and aria-pressed', () => {
    const htmlZh = renderBar({
      variant: 'desktop',
      locale: 'zh-CN',
      summary: { ...BASE_SUMMARY, normalUsed: 114, totalBudget: 113, isNormalOverCap: true, isAnyOverCap: true },
      paintMode: 'set2',
    });
    expect(htmlZh).toContain('data-testid="poe2-passive-points-bar"');
    expect(htmlZh).toContain('role="group"');
    expect(htmlZh).toContain('data-testid="poe2-points-normal"');
    expect(htmlZh).toContain('data-testid="poe2-points-set1"');
    expect(htmlZh).toContain('data-testid="poe2-points-set2"');
    expect(htmlZh).toContain('通用');
    expect(htmlZh).toContain('114/113');
    expect(htmlZh).toContain('武器1');
    expect(htmlZh).toContain('0/24');
    expect(htmlZh).toContain('武器2');
    expect(htmlZh).toContain('8/24');
    expect(htmlZh).toContain('bg-rose-500/25 text-rose-200 border-rose-500/60');

    // Active aria-pressed on set2, false on shared & set1
    expect(htmlZh).toMatch(/data-testid="poe2-points-normal"[^>]*aria-pressed="false"/);
    expect(htmlZh).toMatch(/data-testid="poe2-points-set1"[^>]*aria-pressed="false"/);
    expect(htmlZh).toMatch(/data-testid="poe2-points-set2"[^>]*aria-pressed="true"/);
    expect(htmlZh).toContain('bg-green-500/25 text-green-200 border-green-400/45');

    const htmlEn = renderBar({ variant: 'desktop', locale: 'en', paintMode: 'shared' });
    expect(htmlEn).toContain('Shared');
    expect(htmlEn).toContain('Set I');
    expect(htmlEn).toContain('Set II');
    expect(htmlEn).toContain('108/113');
    expect(htmlEn).toMatch(/data-testid="poe2-points-normal"[^>]*aria-pressed="true"/);
    expect(htmlEn).toContain('bg-amber-500/25 text-amber-200 border-amber-500/40');

    const htmlTw = renderBar({ variant: 'desktop', locale: 'zh-TW', paintMode: 'set1' });
    expect(htmlTw).toContain('共用');
    expect(htmlTw).toContain('武器1');
    expect(htmlTw).toContain('武器2');
    expect(htmlTw).toMatch(/data-testid="poe2-points-set1"[^>]*aria-pressed="true"/);
    expect(htmlTw).toContain('bg-red-500/25 text-red-200 border-red-400/45');
    expect(htmlTw).not.toContain('border-dashed');
  });

  it('matches each idle weapon set hover color to its active color', () => {
    const html = renderBar({ summary: { ...BASE_SUMMARY, hasThirdWeaponSet: true } });
    expect(html).toMatch(/data-testid="poe2-points-set1"[^>]*hover:text-red-200/);
    expect(html).toMatch(/data-testid="poe2-points-set2"[^>]*hover:text-green-200/);
    expect(html).toMatch(/data-testid="poe2-points-set3"[^>]*hover:text-blue-200/);
  });

  it('renders mobile-strip variant with overflow-safe layout and optional ascendancy badge + over-cap styling', () => {
    const html = renderBar({
      variant: 'mobile-strip',
      locale: 'zh-CN',
      summary: OVER_CAP_SUMMARY,
      paintMode: 'set1',
      showAscendancyBadge: true,
      onFocusAscendancy: () => {},
    });
    expect(html).toContain('data-testid="mobile-poe2-passive-points-bar"');
    expect(html).toContain('max-w-full overflow-x-auto');
    expect(html).toContain('data-testid="mobile-poe2-points-normal"');
    expect(html).toContain('data-testid="mobile-poe2-points-set1"');
    expect(html).toContain('data-testid="mobile-poe2-points-set2"');
    expect(html).toContain('data-testid="mobile-poe2-points-ascendancy"');
    expect(html).toContain('114/113');
    expect(html).toContain('25/24');
    expect(html).toContain('8/24');
    expect(html).toContain('升华');
    expect(html).toContain('9/8');
    expect(html).toContain('bg-rose-500/25 text-rose-200 border-rose-500/60');
    expect(html).toMatch(/data-testid="mobile-poe2-points-set1"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-testid="mobile-poe2-points-set1"[^>]*border-dashed ring-1 ring-amber-300\/70/);
    expect(html).not.toContain('bg-red-500/25');

    // Hide ascendancy badge when ascendancyUsed === 0 and showAscendancyBadge is false
    const noAscHtml = renderBar({
      variant: 'mobile-strip',
      locale: 'en',
      summary: { ...BASE_SUMMARY, ascendancyUsed: 0 },
      showAscendancyBadge: false,
    });
    expect(noAscHtml).not.toContain('data-testid="mobile-poe2-points-ascendancy"');
  });

  it('renders mobile-drawer variant with synced counts, aria-pressed, and rose alert on over-cap', () => {
    const html = renderBar({
      variant: 'mobile-drawer',
      locale: 'en',
      summary: { ...OVER_CAP_SUMMARY, isWeaponSet2OverCap: true, weaponSet2Used: 26 },
      paintMode: 'shared',
    });
    expect(html).toContain('data-testid="mobile-drawer-poe2-passive-points-bar"');
    expect(html).toContain('data-testid="mobile-drawer-poe2-points-normal"');
    expect(html).toContain('data-testid="mobile-drawer-poe2-points-set1"');
    expect(html).toContain('data-testid="mobile-drawer-poe2-points-set2"');
    expect(html).toContain('114/113');
    expect(html).toContain('25/24');
    expect(html).toContain('26/24');
    expect(html).toMatch(/data-testid="mobile-drawer-poe2-points-normal"[^>]*aria-pressed="true"/);
    expect(html).toContain('bg-rose-500/25 text-rose-200 border-rose-500/60');
  });
});

describe('Weapon Set III passive points', () => {
  it('hides Set III for ordinary two-set builds', () => {
    expect(renderBar()).not.toContain('points-set3');
    expect(formatPoe2PassivePointsTooltip(BASE_SUMMARY, 'en')).not.toContain('III');
  });
  it.each(['desktop', 'mobile-strip', 'mobile-drawer'] as const)('renders the locked Set III testid and blue selection in %s', variant => {
    const prefix = variant === 'desktop' ? 'poe2' : variant === 'mobile-strip' ? 'poe2-mobile-strip' : 'poe2-mobile-drawer';
    const html = renderBar({ variant, paintMode: 'set3', summary: { ...BASE_SUMMARY, hasThirdWeaponSet: true, weaponSet3Used: 12 } });
    expect(html).toContain('data-testid="' + prefix + '-points-set3" aria-pressed="true"');
    expect(html).toContain('bg-blue-500/25 text-blue-200 border-blue-400/45');
    expect(html).toContain('12/24');
    expect(renderBar({ variant, summary: { ...BASE_SUMMARY, weaponSet3Used: 1 } })).toContain('points-set3');
    expect(renderBar({ variant, paintMode: 'set3' })).toContain('points-set3');
  });
  it('marks Set III over-cap on both the pill and bar', () => {
    const html = renderBar({ summary: { ...BASE_SUMMARY, weaponSet3Used: 25, isWeaponSet3OverCap: true } });
    expect(html).toMatch(/data-testid="poe2-points-set3"[^>]*bg-rose-500\/25/);
    expect(html).toMatch(/data-testid="poe2-points-set3"[^>]*border-dashed ring-1 ring-amber-300\/70/);
    expect(html).toContain('border-rose-500/50');
  });
  it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('lists all spare sets and Set III usage and warnings in %s', locale => {
    const summary = { ...BASE_SUMMARY, hasThirdWeaponSet: true, weaponSet1Used: 10, weaponSet2Used: 4, weaponSet3Used: 2,
      spareWeaponSets: [{ set: 2 as const, count: 6 }, { set: 3 as const, count: 8 }] };
    const tooltip = formatPoe2PassivePointsTooltip(summary, locale);
    const label = locale === 'en' ? 'Weapon Set' : locale === 'zh-CN' ? '武器组' : '武器組';
    expect(tooltip).toContain(label + ' III 2/24');
    expect(tooltip).toContain(label + ' II ' + (locale === 'en' ? 'has 6 free spare points' : locale === 'zh-CN' ? '尚有 6 点可免费分配' : '尚有 6 點可免費配置'));
    expect(tooltip).toContain(label + ' III ' + (locale === 'en' ? 'has 8 free spare points' : locale === 'zh-CN' ? '尚有 8 点可免费分配' : '尚有 8 點可免費配置'));
    const over = formatPoe2PassivePointsTooltip({ ...summary, weaponSet3Used: 27, isWeaponSet3OverCap: true }, locale);
    expect(over).toContain(locale === 'en' ? 'max(Set I, Set II, Set III) 27' : locale === 'zh-CN' ? '武器组较大值 27' : '武器組較大值 27');
    expect(over).toContain(locale === 'en' ? 'Warning: Over Weapon Set III cap by 3' : label + ' III 超出上限 3');
  });

  it.each<Locale>(['en', 'zh-CN', 'zh-TW'])(
    'shows Martyr of the First Edict +1 passive point in tooltip breakdown when active (%s)',
    (locale) => {
      const withMartyr: Poe2PassivePointSummary = {
        ...BASE_SUMMARY,
        level: 95,
        levelPoints: 94,
        martyrPoints: 1,
        sharedUsed: 95,
        normalUsed: 119,
        totalBudget: 119,
        maxEndgameTotal: 124,
        weaponSet1Used: 24,
        weaponSet2Used: 0,
        requiredLevel: 95,
      };
      const tooltip = formatPoe2PassivePointsTooltip(withMartyr, locale);
      expect(tooltip).toContain('119/119');
      expect(tooltip).toContain('124');
      if (locale === 'en') {
        expect(tooltip).toContain('Quest 24 + Martyr 1');
      } else if (locale === 'zh-CN') {
        expect(tooltip).toContain('剧情任务 24 + 殉道者 1');
        expect(tooltip).not.toMatch(/\b(Shared|Normal|Weapon|Warning|Required|Martyr|max)\b/);
      } else {
        expect(tooltip).toContain('劇情任務 24 + 殉道者 1');
      }
      expect(formatPoe2PassivePointsTooltip(BASE_SUMMARY, locale)).not.toContain('Martyr');
      expect(formatPoe2PassivePointsTooltip(BASE_SUMMARY, locale)).not.toContain('殉道者');
    },
  );
});
