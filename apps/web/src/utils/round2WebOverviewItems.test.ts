import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Item, Locale } from '@webpob/core';
import { getSampleBuild, registerGemsData, registerLocaleOverlay, registerUniques } from '@webpob/data';
import { POE1_TATTOO_PASSIVE_STATS } from '../../../../packages/calc/src/poe1/tattooPassivesData';
import { BuildOverview, overviewMinionLabels } from '../components/BuildOverview';
import { CalcsTab, localizeTreeOverride } from '../components/CalcsTab';
import { GearSummaryDrawer } from '../components/GearSummaryDrawer';
import { affixRollLabel } from '../components/RareWorkbenchPanel';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { buildItemTradeSearchUrl, localizedVariantCaption, resolveLocalizedItemDisplay } from './itemDisplayName';

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  calcReady: true,
  dataLoading: false,
  treeRevision: 1,
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));

function reset(game: Build['game'], locale: Locale) {
  state.locale = locale;
  state.build = structuredClone(getSampleBuild(game));
  state.calc = createEmptyCalcOutput(state.build);
  return state.build;
}

const locales = ['en', 'zh-CN', 'zh-TW'] as const;
const gear = [
  ['FourUniqueBodyStrInt1_', 'Pilgrim Vestments', 'Enfolding Dawn', '遍洒晨辉', '晨曦之擁'],
  ['FourUniqueBootsInt3', 'Lattice Sandals', 'Bones of Ullr', '灵骸之履', '烏勒爾之骨'],
  ['FourUniqueOneHandMace4', 'Spiked Club', 'Trenchtimbre', '战壕砥柱', '壕溝之音'],
] as const;

beforeAll(() => {
  vi.stubGlobal('__APP_VERSION__', 'test');
  const data = (file: string) => JSON.parse(readFileSync(resolve(__dirname, '../../public/data', file), 'utf8'));
  registerUniques(data('poe2-uniques.json'));
  registerLocaleOverlay('poe2', 'zh-TW', data('poe2-i18n-zh-TW.json'));
  registerGemsData('poe1', data('poe1-gems.json'));
});
afterAll(() => vi.unstubAllGlobals());

describe('imported gear and minion labels', () => {
  it.each(locales)('uses catalog names in overview and preserves export IDs in %s', locale => {
    const build = reset('poe2', locale);
    const slots = ['Body Armour', 'Boots', 'Weapon 1'] as const;
    gear.forEach(([name, baseName, ...names], index) => {
      const slotType = slots[index]!;
      const item: Item = { id: name, name, baseName, rarity: 'UNIQUE', slotType, quality: 0, implicits: [], explicits: [] };
      build.items[name] = item;
      build.equipped[slotType] = name;
      const display = resolveLocalizedItemDisplay(item, locale, 'poe2');
      expect(display.listTitle).toBe(names[locales.indexOf(locale)]);
      expect(display.displayName).toBe(display.listTitle);
      expect(JSON.stringify(display)).not.toContain('FourUnique');
      expect(decodeURIComponent(buildItemTradeSearchUrl(item, 'poe2'))).toContain(names[0]);
      expect(item.name).toBe(name);
    });
    const html = renderToStaticMarkup(createElement(BuildOverview));
    for (const row of gear) expect(html).toContain(row[2 + locales.indexOf(locale)]);
    expect(html).not.toContain('FourUnique');
    if (locale === 'zh-TW') expect(html).toContain('流派總覽');
  });

  it.each(locales)('prioritizes exact IDs and rejects ambiguous guesses in %s', locale => {
    const item = { name: 'FourUniqueUnknown', baseName: 'Gold Ring', rarity: 'UNIQUE' } as const;
    const fallback = resolveLocalizedItemDisplay(item, locale, 'poe2');
    expect(fallback.listTitle).toBe(fallback.displayBase);
    expect(fallback.listSecondary).toBe('');
    if (locale !== 'en') expect(fallback.listTitle).toMatch(/[\u3400-\u9fff]/);
    const byBase = resolveLocalizedItemDisplay({ ...item, baseName: 'Spiked Club' }, locale, 'poe2');
    const byId = resolveLocalizedItemDisplay({ ...item, name: 'FourUniqueOneHandMace4' }, locale, 'poe2');
    expect(byBase.listTitle).toBe(gear[2][2 + locales.indexOf(locale)]);
    expect(byId.listTitle).toBe(byBase.listTitle);
    expect(JSON.stringify(resolveLocalizedItemDisplay({ ...item, baseName: item.name }, locale, 'poe2'))).not.toContain('FourUnique');
  });

  it.each([
    ['en', 'Minion: Chaos Golem', 'Minion skill: Melee Attack'],
    ['zh-CN', '召唤物: 召唤混沌魔像', '召唤物技能: 近战攻击'],
    ['zh-TW', '召喚物: 召喚混沌魔像', '召喚物技能: 近戰攻擊'],
  ] as const)('resolves the selected golem attack in %s', (locale, name, skill) => {
    const build = reset('poe1', locale);
    const gem = { instanceId: 'golem', gemId: 'poe1_summonchaosgolem', enabled: true, level: 20, quality: 0,
      skillMinion: 'SummonedChaosGolem', skillMinionSkill: 1 };
    build.skills = [{ id: 'main', label: '', enabled: true, gems: [gem] }];
    build.mainSkillGroupId = 'main';
    const html = renderToStaticMarkup(createElement(BuildOverview));
    expect(html).toContain(name + ' · ' + skill);
    expect(html).not.toContain('SummonedChaosGolem');
    expect(overviewMinionLabels({ ...gem, skillMinionSkill: 999 }, 'poe1', locale)).toEqual([name]);
  });

  it('reads both variant caption formats and prefers explicit TW', () => {
    const variant = { en: 'Variant', zh: '简体', zhTw: '繁體' };
    expect(locales.map(locale => localizedVariantCaption(variant, locale))).toEqual(['Variant', '简体', '繁體']);
    expect(locales.map(locale => localizedVariantCaption({ en: 'Variant', vz: '简体', vtw: '繁體' }, locale)))
      .toEqual(['Variant', '简体', '繁體']);
  });
});

describe('Calcs and equipment localization', () => {
  it.each(locales)('renders Stability, its effect and its limit in %s', locale => {
    reset('poe1', locale);
    const source = 'Runegraft of Stability';
    const lines = POE1_TATTOO_PASSIVE_STATS[source]!;
    state.calc.coverage = { totalLines: 2, parsedLines: 0, unparsedMods: lines.map(text => ({ category: 'tree', source, text })) };
    const html = renderToStaticMarkup(createElement(CalcsTab));
    if (locale === 'en') {
      for (const line of lines) expect(html).toContain(line);
    } else {
      expect(html).toContain(locale === 'zh-TW' ? '限定 1 個穩定符文嫁接' : '限用 1 个稳定符文嫁接');
      expect(html).toContain(locale === 'zh-TW' ? '幸運或不幸效果改為平淡無奇' : '幸运或不幸效果改为平淡无奇');
      expect(html).not.toMatch(/Runegraft|Unexciting/);
    }
    if (locale === 'zh-TW') expect(html).toContain('冰冷');
    expect(state.calc.coverage.unparsedMods[0]!.text).toBe('Your Lucky or Unlucky effects are instead Unexciting');
  });

  it.each(['zh-CN', 'zh-TW'] as const)('covers the full Runegraft catalog in %s without shadowing passives', locale => {
    for (const [name, stats] of Object.entries(POE1_TATTOO_PASSIVE_STATS)) {
      if (!name.startsWith('Runegraft of ')) continue;
      for (const line of [undefined, ...stats]) {
        expect(localizeTreeOverride('poe1', name, locale, line), line ?? name).toMatch(/[\u3400-\u9fff]/);
        expect(localizeTreeOverride('poe2', name, locale, line)).toBeUndefined();
      }
    }
    expect(localizeTreeOverride('poe1', 'Acrobatics', locale)).toBeUndefined();
    expect(localizeTreeOverride('poe1', 'Runegraft of Stability', locale, 'Unknown')).toBeUndefined();
  });

  it.each([
    ['en', 'Min Total Ele Res', 'Prefix 1 roll', 'Suffix 2 roll'],
    ['zh-CN', '最低总元素抗', '前缀 1 数值', '后缀 2 数值'],
    ['zh-TW', '最低總元素抗', '前綴 1 數值', '後綴 2 數值'],
  ] as const)('renders wrapping trade filters and names affix sliders in %s', (locale, label, prefix, suffix) => {
    reset('poe1', locale);
    const html = renderToStaticMarkup(createElement(GearSummaryDrawer, {
      open: true, onClose: vi.fn(), selectedSlot: 'Helmet', onSelectSlot: vi.fn(),
    }));
    expect(html).toContain('grid-cols-1 sm:grid-cols-2');
    expect(html).toContain('break-words text-zinc-300">' + label + '</span>');
    if (locale === 'zh-TW') {
      expect(html).toContain('閃避值');
      expect(html).toContain('冰冷抗性');
    }
    expect(affixRollLabel('prefix', 0, locale)).toBe(prefix);
    expect(affixRollLabel('suffix', 1, locale)).toBe(suffix);
  });

  it('uses 閃避值 for numeric evasion labels in rare workbench, paperdoll hover and sidebar hit tooltip', async () => {
    const { formatBaseItemSummary } = await import('./rareWorkbench');
    const summary = formatBaseItemSummary(
      { en: 'Synthetic Helmet', zh: '合成头盔', armour: { evasion: 355 } } as never,
      'zh-TW',
      'poe1',
    );
    expect(summary.stats).toContain('閃避值 355');
    expect(summary.stats).not.toMatch(/閃避 355/);
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const paperdollSrc = readFileSync(path.resolve(import.meta.dirname, '../components/EquipmentPaperdoll.tsx'), 'utf8');
    const sidebarSrc = readFileSync(path.resolve(import.meta.dirname, '../components/SidebarStats.tsx'), 'utf8');
    expect(paperdollSrc).toContain("uiText(locale, '闪避', 'Evasion', '閃避值')");
    expect(sidebarSrc).toContain('敵人閃避值 ${fmtNum(offence.enemyEvasion)}');
  });
});
