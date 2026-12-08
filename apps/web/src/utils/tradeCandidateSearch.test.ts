import { createEmptyCalcOutput } from './emptyCalcOutput';
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyBuild } from '@webpob/data';
import { type Locale } from '@webpob/core';
import { buildGearTradeQuery, GearSummaryDrawer } from '../components/GearSummaryDrawer';
import { candidateTradeUrl, isValidTradeMinimum } from './tradeCandidateSearch';

const build = createEmptyBuild('poe1');
const state = { build, locale: 'en' as Locale, calc: createEmptyCalcOutput(build), calcReady: true, dataLoading: false, treeRevision: 0, ensureSecondaryDataLoaded: vi.fn() };
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));

describe('upgrade search realm and league contracts', () => {
  it.each(['poe1', 'poe2'] as const)('supports both realms, current/standard/custom leagues and exactly one encoding pass for %s', game => {
    for (const realm of ['intl', 'tencent'] as const) {
      const payload = { query: { status: { option: realm === 'tencent' ? 'securable' : 'any' } } };
      const root = `${realm === 'intl' ? 'https://www.pathofexile.com' : 'https://poe.game.qq.com'}/${game === 'poe1' ? 'trade/search' : 'trade2/search/poe2'}`;
      for (const league of ['current', 'standard', 'custom'] as const) {
        const url = new URL(candidateTradeUrl(game, realm, payload, league, '赛季 / #?% + café'));
        expect(url.origin + (league === 'current' ? url.pathname : url.pathname.slice(0, url.pathname.lastIndexOf('/')))).toBe(root);
        if (league !== 'current') expect(decodeURIComponent(url.pathname.split('/').at(-1)!)).toBe(league === 'standard' ? realm === 'intl' ? 'Standard' : '永久' : '赛季 / #?% + café');
        expect(JSON.parse(url.searchParams.get('q')!)).toEqual(payload);
      }
    }
  });

  it.each([NaN, Infinity, -Infinity, 0, -1])('rejects invalid minimum %s instead of serializing null', value => {
    expect(isValidTradeMinimum(value)).toBe(false);
    const query = buildGearTradeQuery('poe2', 'Weapon 1', { dps: { enabled: true, value }, life: { enabled: true, value } } as Parameters<typeof buildGearTradeQuery>[2]);
    expect(query.query.stats[0]!.filters).toEqual([]);
    expect(query.query.filters.equipment_filters).toBeUndefined();
    expect(JSON.stringify(query)).not.toContain('null');
  });

  it('keeps criteria intact while switching slots and routes actual focus properties without weapon filters', () => {
    const filters = { movementSpeed: { enabled: true, value: 30 }, eleRes: { enabled: true, value: 80 }, dps: { enabled: true, value: 500 }, armour: { enabled: true, value: 100 } } as Parameters<typeof buildGearTradeQuery>[2];
    const saved = structuredClone(filters);
    const boots = buildGearTradeQuery('poe1', 'Boots', filters);
    const ring = buildGearTradeQuery('poe1', 'Ring 1', filters);
    expect(boots.query.stats[0]!.filters.length).toBeGreaterThan(ring.query.stats[0]!.filters.length);
    expect(buildGearTradeQuery('poe1', 'Boots', filters)).toEqual(boots);
    expect(filters).toEqual(saved);
    const focus = buildGearTradeQuery('poe2', 'Weapon 2', filters, 'securable', 'armour.focus');
    expect(focus.query.status.option).toBe('securable');
    expect(focus.query.filters).toMatchObject({ type_filters: { filters: { category: { option: 'armour.focus' } } }, equipment_filters: { filters: { ar: { min: 100 } } } });
    expect(JSON.stringify(focus)).not.toContain('"dps"');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('exposes deliberate league/realm and paste navigation with accessible %s labels', locale => {
    state.locale = locale;
    const markup = renderToStaticMarkup(createElement(GearSummaryDrawer, { open: true, selectedSlot: 'Helmet', onClose: vi.fn(), onSelectSlot: vi.fn() }));
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('value="current"');
    expect(markup).toContain('value="standard"');
    expect(markup).toContain('value="custom"');
    expect(markup).toContain('value="tencent"');
    expect(markup).toContain(locale === 'en' ? 'Paste a candidate and compare this slot' : locale === 'zh-CN' ? '粘贴候选装备' : '貼上候選裝備');
    expect(markup).not.toContain('[Key|Display]');
  });
});
