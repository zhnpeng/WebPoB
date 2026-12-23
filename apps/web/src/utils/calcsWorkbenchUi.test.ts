import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { calculateBuild } from '@webpob/calc';
import { createEmptyBuild } from '@webpob/data';
import { CalcsTab } from '../components/CalcsTab';
import type { Build, CalcOutput, GameId, Locale, StatBreakdownRow, StatBreakdownSectionId } from '@webpob/core';
import {
  CalcsSectionWorkbench,
  classifyStatBreakdownSection,
  measureMaxSectionCardTop,
  partitionCalcsWaterfallColumns,
  SourceItem,
} from '../components/CalcsSectionWorkbench';
import { createEmptyCalcOutput } from './emptyCalcOutput';

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  locale: 'zh-CN' as Locale,
  setMainSkillGroup: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock(import('../components/DefenceMitigationPanel'), async importOriginal => ({
  ...await importOriginal(), DefenceMitigationPanel: () => createElement('div'),
}));

const examples: Record<StatBreakdownSectionId, string[]> = {
  offence_hit: ['Base & Added Damage', 'Enemy Damage Taken', 'Fire Penetration & Enemy Res'],
  offence_speed: ['Attack Speed', 'Projectile Count', 'Cooldown Recovery'],
  offence_crit: ['Critical Strike Chance', 'Accuracy Rating', 'Hit Chance'],
  offence_ailment: ['Ignite', 'Bleed', 'Poison', 'Impale', 'Decay Uptime', 'DoT'],
  offence_cost: ['Mana Cost', 'Life Cost'],
  res_attributes: ['Strength', 'Dexterity', 'Intelligence', 'Omniscience'],
  res_life: ['Maximum Life', 'Life Regeneration'],
  res_mana: ['Mana', 'Mind Over Matter (%)'],
  res_es: ['Maximum Energy Shield', 'ES Recharge Rate', 'ES Leech Rate'],
  res_ward_guard: ['Ward', 'Guard', 'Nightguard', 'Spirit', 'Charm Limit'],
  def_resist: ['Chaos Resistance'],
  def_armour: ['Armour', 'Physical Damage Reduction'],
  def_evasion: ['Evasion Rating', 'Chance to Evade', 'Deflect', 'Dodge', 'Movement Speed (%)'],
  def_block_suppress: ['Attack Block', 'Spell Suppression'],
  def_charges_flasks: ['Endurance Charges', 'Rage', 'Flask Effect'],
  def_ailments_stun: ['Avoid Ignite', 'Stun', 'Threshold', 'Ailment Avoidance'],
  def_damage_taken: ['Effective Hit Pool', 'Max Hit', 'DoT'],
};

const damage: StatBreakdownRow = {
  label: 'Base & Added Damage', labelZh: '基础与附加点伤', labelZhTw: '基礎與附加點傷',
  note: 'Scaled damage', noteZh: '伤害提高',
  category: 'offence', base: 100, incPct: 20, moreMultiplier: 1.5, total: 180,
  sources: [
    { source: 'Weapon Base APS', type: 'BASE', value: 95 },
    { source: 'Flask (Flask 1): 1', type: 'BASE', value: 5 },
    { source: 'Tree: 42', nodeId: 42, type: 'INC', value: 10 },
    { source: 'Support: 1', type: 'MORE', value: 25 },
    { source: 'Support: 2', type: 'MORE', value: 20 },
    { source: 'Aura: 3', type: 'INC', value: 5 },
    { source: 'Config: 4', type: 'INC', value: 5 },
  ],
};

const ids = Object.keys(examples) as StatBreakdownSectionId[];

describe('Calcs section routing', () => {
  it.each(ids)('prefers explicit %s and infers legacy rows', section => {
    expect(classifyStatBreakdownSection({ ...damage, label: 'Mana Cost', section })).toBe(section);
    for (const label of examples[section]) {
      const category = section.startsWith('offence') ? 'offence' : 'defence';
      expect(classifyStatBreakdownSection({ ...damage, label, category }), label).toBe(section);
    }
  });
});

function render(game: GameId, locale: Locale, primary: StatBreakdownRow) {
  const rows: StatBreakdownRow[] = [primary, ...ids.slice(1).map((section, i) => ({
    ...damage, label: examples[section][0]!, labelZh: `数值${i}`, labelZhTw: `數值${i}`,
    category: section.startsWith('offence') ? 'offence' as const : undefined,
    section, sources: [],
  }))];
  return renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
    game, locale, rows, hasCoverage: true, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
  }));
}

describe.each(['poe1', 'poe2'] as const)('Calcs workbench · %s', game => {
  it('offers enabled active groups even when the exported main group only has supports', () => {
    store.locale = 'zh-CN';
    const build = createEmptyBuild(game);
    const active = build.skills[0]!;
    const gem = active.gems[0]!;
    const support = { ...gem, instanceId: 'support', gemId: game === 'poe1' ? 'poe1_sup_spell_echo' : 'poe2_sup_considered_casting' };
    gem.count = 4;
    build.mainSkillGroupId = 'supports';
    build.skills = [
      { ...active, id: 'supports', gems: [support] },
      active,
      { ...active, id: 'disabled', enabled: false },
      { ...active, id: 'inactive', gems: [{ ...gem, enabled: false }] },
    ];
    store.build = build;
    store.calc = calculateBuild(build);
    Object.assign(store.calc.offence, { totalDps: 40, fullDps: 160 });
    const html = renderToStaticMarkup(createElement(CalcsTab));
    expect(html).not.toMatch(/#0b0e14|#111622/i);
    expect(html).toContain('border-[#5a4a31]/80');
    const selector = html.match(/<select data-testid="calcs-skill-select"[^]*?<\/select>/)?.[0];
    expect(selector).toContain(`value="${active.id}">${game === 'poe1' ? '电弧' : '电球'} ×4`);
    expect(selector).not.toMatch(/value="(supports|disabled|inactive)"/);
    expect(selector).toContain('value=""');
    expect(html).toContain('全技能 DPS');
    expect(html).toContain('id="calcs-damage-details" hidden=""');
    expect(html).not.toMatch(/生命池构成|抗性上限与溢出/);
    store.calc.offence.fullDps = 40;
    expect(renderToStaticMarkup(createElement(CalcsTab))).not.toContain('全技能 DPS');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('shows minion metrics and separate hit averages without a summary in %s', locale => {
    store.locale = locale;
    store.build = createEmptyBuild(game);
    store.calc = createEmptyCalcOutput(store.build);
    store.calc.offence = {
      ...store.calc.offence, offenceSummary: undefined, speed: 3.64, averageHit: 39702.24,
      totalDps: 144516, fullDps: 289032, critChance: 5, critMultiplier: 130, hitChance: 100,
      damageByType: { ...store.calc.offence.damageByType, Physical: { min: 39115, max: 39116, average: 39115.5 } },
    };
    store.calc.breakdowns = [
      { ...damage, section: 'offence_speed', label: 'Cooldown Recovery', total: 12, unit: '%' },
      { ...damage, section: 'offence_speed', label: 'Minion Attack Speed', total: 3.64, unit: '/s' },
      { ...damage, section: 'offence_crit', label: 'Minion Hit Chance', total: 100, unit: '%' },
      { ...damage, section: 'offence_crit', label: 'Minion Critical Strike Chance', total: 5, unit: '%' },
    ];
    const html = renderToStaticMarkup(createElement(CalcsTab));
    const ribbon = html.split('data-testid="calcs-main-skill-damage"')[1]!.split('id="calcs-damage-details"')[0]!;
    expect(ribbon).toContain(locale === 'en' ? 'Full DPS' : '全技能 DPS');
    if (locale !== 'en') expect(ribbon).not.toContain('Full');
    const chips = ribbon.split('data-testid="calcs-offence-summary"')[1]!.replace(/<[^>]+>/g, '');
    expect(chips).toContain(locale === 'en' ? 'Attack3.64 /s' : '攻速3.64 /s');
    expect(chips).toContain('5.0%');
    expect(chips).toContain('100%');
    expect(chips).not.toMatch(/Inc \/ More|增伤|增傷/);
    const headers = Array.from(html.matchAll(/<h4>(.*?)<\/h4>/g), m => m[1]!.replace(/<[^>]+>/g, ''));
    expect(headers).toContain({ en: 'Speed &amp; Cadence3.64 /s', 'zh-CN': '攻速与触发3.64 /秒', 'zh-TW': '攻速與觸發3.64 /秒' }[locale]);
    expect(headers).toContain({ en: 'Crit &amp; Accuracy5%', 'zh-CN': '暴击与命中5%', 'zh-TW': '暴擊與命中5%' }[locale]);
    const details = html.split('id="calcs-damage-details"')[1]!.split('<table')[0]!;
    expect(details).toContain({ en: 'Pre-Crit Hit 39,116', 'zh-CN': '暴击前均伤 39,116', 'zh-TW': '暴擊前均傷 39,116' }[locale]);
    expect(details).toContain({ en: 'Avg Hit 39,702', 'zh-CN': '平均击中 39,702', 'zh-TW': '平均擊中 39,702' }[locale]);
    expect(details).toContain({ en: 'Crit Multi 130%', 'zh-CN': '暴伤 130%', 'zh-TW': '暴傷 130%' }[locale]);
  });

  it('summarizes effective resistances in elemental order and keeps formulas in the inspector', () => {
    const rows: StatBreakdownRow[] = [
      ...['Maximum Fire', 'Chaos', 'Cold', 'Fire', 'Lightning'].map((name, index): StatBreakdownRow => ({
        ...damage, label: name + ' Resistance (%)', unit: '%', category: 'defence', section: 'def_resist',
        total: [90, -12, 65, 75, 80][index]!, sources: [],
      })),
      { ...damage, section: 'def_armour', category: 'defence', label: 'Physical Damage Reduction (%)', total: 30 },
      { ...damage, section: 'def_armour', category: 'defence', label: 'Armour', total: 125067 },
    ];
    const html = renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
      game, rows, locale: 'en', hasCoverage: false, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
    }));
    const headers = Array.from(html.matchAll(/<h4>(.*?)<\/h4>/g), m => m[1]!.replace(/<[^>]+>/g, ''));
    expect(headers).toEqual(['Resistances75%/65%/80%/-12%', 'Armour &amp; PDR125,067']);
    const cards = html.split('data-testid="calcs-section-cards"')[1]!.split('<aside')[0]!;
    expect(cards).toContain('xl:grid-cols-2');
    expect(cards).toContain('items-start');
    expect(cards).not.toContain('xl:columns-2');
    expect(cards).toContain('lg:col-span-6');
    expect(cards).toContain('border-dotted');
    expect(cards).toContain('data-[selected=true]:bg-amber-500/12');
    expect(cards).toContain('text-zinc-300">Physical Damage Reduction');
    expect(cards).toContain('text-orange-400');
    expect(cards).toContain('text-sky-400');
    expect(cards).toContain('text-amber-300');
    expect(cards).toContain('text-purple-400');
    expect(cards).not.toMatch(/text-emerald-300|×1\.5|\(0\)/);
    expect(html).toContain('× (1 + 20%) × 1.5');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders localized sections, algebra and provenance in %s', locale => {
    const html = render(game, locale, damage);
    for (const id of [
      'calcs-sticky-nav', 'calcs-workbench-header', 'calcs-section-select', 'calcs-search', 'calcs-toggle-all-sections',
      'calcs-section-nav', 'calcs-section-cards',
      'breakdown-filter-all', 'breakdown-filter-offence', 'breakdown-filter-defence', 'breakdown-row-offence',
      'breakdown-row-defence', 'calcs-source-inspector', 'calcs-open-inspector', 'calcs-formula-box',
      'breakdown-selected-note', 'breakdown-sort-toggle', 'breakdown-source-type-filters', 'source-type-filter-more',
      'breakdown-source-category-filters', 'calcs-source-group-toggle', 'breakdown-source-list',
      'calcs-source-jump-42', 'calcs-source-jump-items', 'calcs-source-jump-skills', 'calcs-source-jump-config',
    ]) expect(html).toContain(`data-testid="${id}"`);
    expect(html).not.toMatch(/#0b0e14|#111622/i);
    const header = html.split('</header>')[0]!;
    expect(header).not.toContain('<nav data-testid="calcs-section-nav"');
    const nav = html.split('<nav data-testid="calcs-section-nav"')[1]!.split('</nav>')[0]!;
    expect(nav.match(/<h3 /g)).toHaveLength(3);
    expect(nav).toContain('aria-pressed:border-amber-400/50');
    expect(html).toMatch(/<nav [^>]*data-testid="calcs-section-nav"[^>]*lg:sticky[^>]*lg:col-span-2/);
    expect(html).toMatch(/<aside [^>]*lg:col-span-4/);
    for (const id of ids) expect(html).toContain(`data-testid="calcs-section-card-${id}"`);
    for (const cat of ['gear', 'skills', 'tree', 'auras', 'config']) expect(html).toContain(`source-cat-filter-${cat}`);
    expect(html.match(/data-testid="breakdown-source-item"/g)).toHaveLength(7);
    expect(html.match(/data-testid="calcs-source-jump-items"/g)).toHaveLength(2);
    expect(html.match(/data-testid="calcs-source-jump-skills"/g)).toHaveLength(3);
    expect(html).toContain('+100');
    expect(html).toContain('×1.5');
    const text = html.replace(/<[^>]+>/g, '');
    const base = { en: 'Base', 'zh-CN': '基础', 'zh-TW': '基礎' }[locale];
    expect(text).toContain(`${base} 100 × (1 + 20%) × 1.5 = 180`);
    if (locale === 'en') {
      expect(html).not.toMatch(/[\u3400-\u9fff]/);
      expect(text).toContain('Speed &amp; Cadence');
    } else {
      const headings = Array.from(html.matchAll(/<h[34][^>]*>(.*?)<\/h[34]>/g), match => match[1]!.replace(/<[^>]+>/g, ''));
      expect(headings.length).toBeGreaterThanOrEqual(17);
      for (const heading of headings) expect(heading).not.toMatch(/[a-zA-Z]/);
      expect(text).toContain(locale === 'zh-CN' ? '攻速与触发' : '攻速與觸發');
      expect(text).toContain(locale === 'zh-CN' ? '伤害提高' : '傷害增加');
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes damage splits and stacking hints inside the inspector in %s', locale => {
    const types = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
    const html = render(game, locale, { ...damage, breakdownTable: {
      caption: '[Key|Max Hit Split]', captionZh: '[Key|最大承伤分流]', captionZhTw: '[Key|最大承傷分流]',
      columns: [
        { key: 'share', label: 'Share', labelZh: '占比', labelZhTw: '佔比' },
        { key: 'taken', label: 'Taken', labelZh: '承伤', labelZhTw: '承傷', align: 'right' },
      ],
      rows: types.map(damageType => ({
        id: damageType, damageType, cells: { share: '20%', taken: '[Key|123] (5% Life)' },
      })),
    } });
    const inspector = html.split('data-testid="calcs-source-inspector"')[1]!.split('</aside>')[0]!;
    const table = inspector.split('data-testid="calcs-formula-box"')[0]!.split('data-testid="calcs-breakdown-table"')[1]!;
    expect(table).toContain('overflow-x-auto');
    expect(table).not.toContain('[Key|');
    const text = table.slice(table.indexOf('<table'), table.indexOf('</table>')).replace(/<[^>]+>/g, '');
    expect(text).toContain({ en: 'Max Hit SplitShareTaken', 'zh-CN': '最大承伤分流占比承伤', 'zh-TW': '最大承傷分流佔比承傷' }[locale]);
    expect(text).toContain(locale === 'en' ? '123 (5% Life)' : '123 (5% 生命)');
    expect(text).not.toMatch(locale === 'en' ? /[\u3400-\u9fff]/ : /[a-z]/i);
    const names = { en: types, 'zh-CN': ['物理', '火焰', '冰霜', '闪电', '混沌'], 'zh-TW': ['物理', '火焰', '冰冷', '閃電', '混沌'] }[locale];
    const tones = ['zinc-200', 'orange-400', 'sky-400', 'amber-300', 'purple-400'];
    names.forEach((name, i) => expect(table).toContain(`text-${tones[i]}">20% → ${name}</td>`));
    const hints = {
      en: ['sums additively', 'one additive pool', 'multiplies independently'],
      'zh-CN': ['同池直接相加', '同一加算池内相加减', '独立乘区逐项相乘'],
      'zh-TW': ['同池直接相加', '同一加算池內相加減', '獨立乘區逐項相乘'],
    }[locale];
    ['base', 'inc', 'more'].forEach((type, i) => {
      const button = inspector.split(`data-testid="source-type-filter-${type}"`)[1]!.split('>')[0]!;
      expect(button.match(/title="([^"]+)"/)?.[1]).toContain(hints[i]);
    });
    expect(render(game, locale, damage)).not.toContain('calcs-breakdown-table');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('preserves explicit step order, operators and formatted values in %s', locale => {
    const html = render(game, locale, { ...damage, formulaSteps: [
      { id: 'added', label: 'Added', labelZh: '附加', value: '120' },
      { id: 'mult', op: '×', label: 'Multiplier', labelZh: '[Key|倍率]', labelZhTw: '[Key|加成]', value: '1.50' },
    ] });
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain({ en: 'Added120×Multiplier1.50= Total180', 'zh-CN': '附加120×倍率1.50= 总计180',
      'zh-TW': '附加120×加成1.50= 總計180' }[locale]);
    expect(text).not.toContain('(1 + 20%)');
    expect(text).not.toContain('[Key|');
    if (locale === 'en') expect(html).not.toMatch(/[\u3400-\u9fff]/);
    else expect(text).not.toContain('Multiplier');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('summarizes modifier counts without scaling a zero base in %s', locale => {
    const html = render(game, locale, { ...damage, unit: 'count', base: 0, incPct: 0, moreMultiplier: 1, total: 5 });
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain({ en: 'Active Modifiers = 5 mods', 'zh-CN': '生效词缀条数 = 5 条', 'zh-TW': '生效詞綴條數 = 5 條' }[locale]);
    expect(text).not.toContain('0 × (1 + 0%)');
  });

  it('routes jewel and keystone sources to the tree and leaves constants as text', () => {
    const sources: StatBreakdownRow['sources'] = [
      { source: 'Radius Jewel (21984): Controlled Metamorphosis', type: 'INC', value: 5 },
      { source: 'Timeless Keystone: Transcendence (Militant Faith)', type: 'BASE', value: 5 },
      { source: 'Base', type: 'BASE', value: 10 },
      { source: 'Campaign Penalty', type: 'BASE', value: -60 },
    ];
    const html = render(game, 'en', { ...damage, sources });
    expect(html).toContain('data-testid="calcs-source-jump-21984"');
    expect(html).toContain('data-testid="calcs-source-jump-tree"');
    expect(html).not.toContain('calcs-source-jump-config');
    expect(html.match(/data-testid="calcs-source-jump-/g)).toHaveLength(2);

    const focusPassiveNode = vi.fn();
    const setActiveTab = vi.fn();
    for (const src of sources) {
      const item = SourceItem({ src, game, locale: 'en', focusPassiveNode, setActiveTab });
      const link = item.props.children[0];
      if (link.type === 'button') link.props.onClick();
    }
    expect(focusPassiveNode.mock.calls).toEqual([[21984]]);
    expect(setActiveTab.mock.calls).toEqual([['tree']]);
  });

  it('keeps the calculated total distinct from an uncapped subtotal', () => {
    const html = render(game, 'en', { ...damage, unit: '%', total: 75 });
    expect(html.replace(/<[^>]+>/g, '')).toContain('= 180 → Final value = 75%');
  });

  it('packs asymmetrical section cards into two independent waterfall columns without row-track gaps', () => {
    const counts: Partial<Record<StatBreakdownSectionId, number>> = {
      def_resist: 8,
      def_armour: 2,
      def_evasion: 3,
      def_block_suppress: 2,
    };
    const order: StatBreakdownSectionId[] = ['def_resist', 'def_armour', 'def_evasion', 'def_block_suppress'];
    const [left, right] = partitionCalcsWaterfallColumns(order, id => counts[id] ?? 0, []);
    // While def_resist spans 8 rows on the left, def_armour (2), def_evasion (3), and def_block_suppress (2)
    // stack consecutively in the right column instead of leaving a 6-row Grid empty space.
    expect(left).toEqual(['def_resist']);
    expect(right).toEqual(['def_armour', 'def_evasion', 'def_block_suppress']);

    // Collapsing def_resist re-balances immediately so collapsed header height is respected.
    const [collapsedLeft, collapsedRight] = partitionCalcsWaterfallColumns(order, id => counts[id] ?? 0, ['def_resist']);
    expect(collapsedLeft).toEqual(['def_resist', 'def_evasion']);
    expect(collapsedRight).toEqual(['def_armour', 'def_block_suppress']);

    const rows: StatBreakdownRow[] = order.flatMap(section =>
      Array.from({ length: counts[section]! }, (_, idx): StatBreakdownRow => ({
        ...damage,
        section,
        category: 'defence',
        label: `${section}_${idx}`,
        sources: [],
      })),
    );
    const html = renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
      game, rows, locale: 'zh-CN', hasCoverage: false, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
    }));
    expect(html).toContain('data-testid="calcs-waterfall-col-0"');
    expect(html).toContain('data-testid="calcs-waterfall-col-1"');
    const col0 = html.split('data-testid="calcs-waterfall-col-0"')[1]!.split('data-testid="calcs-waterfall-col-1"')[0]!;
    const col1 = html.split('data-testid="calcs-waterfall-col-1"')[1]!.split('</aside>')[0]!;
    expect(col0).toContain('data-testid="calcs-section-card-def_resist"');
    expect(col1).toContain('data-testid="calcs-section-card-def_armour"');
    expect(col1).toContain('data-testid="calcs-section-card-def_evasion"');
    expect(col1).toContain('data-testid="calcs-section-card-def_block_suppress"');

    // Desktop sticky runway helper measures section cards inside waterfall column DIVs as well as direct children.
    const fakeCard = (top: number) => ({ getBoundingClientRect: () => ({ top }) }) as unknown as HTMLElement;
    const waterfallParent = {
      querySelectorAll: (sel: string) =>
        sel === '[data-testid^="calcs-section-card-"]' ? [fakeCard(120), fakeCard(640), fakeCard(510)] : [],
    } as unknown as ParentNode;
    expect(measureMaxSectionCardTop(waterfallParent)).toBe(640);
    expect(measureMaxSectionCardTop({ querySelectorAll: () => [] } as unknown as ParentNode)).toBeNull();
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders localized Chaos Inoculation immunity and capped bounds across the full workbench without raw solver ceilings (%s)', locale => {
    const ciBuild = createEmptyBuild(game);
    ciBuild.config.customMods = 'Chaos Inoculation\n+4000 to maximum Energy Shield';
    ciBuild.config.rawInputs = {
      enemyPhysicalDamage: 0,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 1000,
      enemyDamageType: 'Chaos',
    };
    const out = calculateBuild(ciBuild);
    const ehpRow = out.breakdowns.find(r => r.label === 'Effective Hit Pool')!;
    const chaosRow = out.breakdowns.find(r => r.label === 'Chaos Max Hit')!;
    for (const rows of [out.breakdowns, [ehpRow], [chaosRow]]) {
      const html = renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
        game, locale, rows, hasCoverage: false, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
      }));
      expect(html).not.toContain('0.0000');
      expect(html).not.toContain('1,000,000,000,000');
      expect(html).not.toContain('833,333,333,333');
      expect(html).toContain(locale === 'en' ? 'Immune' : '免疫');
    }

    if (game === 'poe2') {
      const ngBuild = createEmptyBuild('poe2');
      ngBuild.config.customMods = [
        'Base Maximum Nightguard is 100',
        '10000000000000% more Maximum Nightguard',
        'If you would lose Energy Shield or Life from taking Damage, Reserve that much Nightguard instead',
      ].join('\n');
      ngBuild.config.rawInputs = {
        enemyPhysicalDamage: 1000,
        enemyFireDamage: 0,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
      };
      const ngOut = calculateBuild(ngBuild);
      const ngRows = ngOut.breakdowns.filter(r => r.label !== 'Nightguard');
      const ngEhp = ngOut.breakdowns.find(r => r.label === 'Effective Hit Pool')!;
      const ngPhys = ngOut.breakdowns.find(r => r.label === 'Physical Max Hit')!;
      const expectedBound = { en: '≥ 1T', 'zh-CN': '≥ 1万亿', 'zh-TW': '≥ 1兆' }[locale];
      for (const rows of [ngRows, [ngPhys]]) {
        const ngHtml = renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
          game: 'poe2', locale, rows, hasCoverage: false, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
        }));
        expect(ngHtml).not.toContain('1,000,000,000,000');
        expect(ngHtml).toContain(expectedBound);
      }
      const ngEhpHtml = renderToStaticMarkup(createElement(CalcsSectionWorkbench, {
        game: 'poe2', locale, rows: [ngEhp], hasCoverage: false, inspect: vi.fn(), setActiveTab: vi.fn(), focusPassiveNode: vi.fn(),
      }));
      expect(ngEhpHtml).not.toContain('1,000,000,000,000');
    }
  });

  it('renders a sticky top toolbar and a three-pane left-center-right workbench layout', () => {
    store.build = createEmptyBuild(game);
    store.calc = calculateBuild(store.build);
    const html = renderToStaticMarkup(createElement(CalcsTab));
    expect(html).toContain('data-calcs-scroll-root=""');
    expect(html).toContain('data-testid="calcs-sticky-nav"');
    expect(html).toMatch(/data-testid="calcs-sticky-nav"[^>]*class="[^"]*\bsticky\b/);
    expect(html).toMatch(/data-testid="calcs-section-select"[^>]*class="[^"]*\blg:hidden\b/);
    expect(html).toMatch(/data-testid="calcs-section-nav"[^>]*class="[^"]*\blg:sticky\b[^"]*\blg:col-span-2\b/);
    expect(html).toMatch(/data-testid="calcs-section-cards"[^>]*class="[^"]*\blg:col-span-6\b/);
    expect(html).toMatch(/data-testid="calcs-source-inspector"[^>]*class="[^"]*lg:top-\[var\(--calcs-sticky-top,4\.25rem\)\][^"]*lg:col-span-4[^"]*lg:max-h-\[var\(--calcs-inspector-max-h,calc\(100dvh-10rem\)\)\]/);
  });
});
