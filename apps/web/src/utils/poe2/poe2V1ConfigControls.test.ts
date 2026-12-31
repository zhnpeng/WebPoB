import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateBuild } from '@webpob/calc';
import type { Build, BuildConfig, CalcOutput, Locale, StatBreakdownRow } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { classifyStatBreakdownSection } from '../../components/CalcsSectionWorkbench';
import { ConfigTab } from '../../components/ConfigTab';
import { DefenceMitigationPanel } from '../../components/DefenceMitigationPanel';
import { SidebarStats } from '../../components/SidebarStats';
import { diffBuildConfigs } from '../compareConfigDiff';
import { analyzeConfigRelevance } from '../configRelevance';
import { getDisabledPoe2Flasks, resolvePoe2FlaskSlot } from './poe2FlaskSlots';

const controls = [
  ['conditionOpeningBlow', '先手一击', 'Opening Blow', '先手一擊'],
  ['conditionReadied', '已处于备战状态', 'Readied', '已處於備戰狀態'],
  ['conditionStealthBrokenRecently', '近期解除潜行', 'Stealth Broken Recently', '近期解除潛行'],
  ['conditionUsedSkillFromReadyStanceRecently', '近期从备战姿态使用技能', 'Used Skill from Ready Stance Recently', '近期從備戰姿態使用技能'],
  ['conditionUsingLifeFlask', '生命药剂生效 / 近期使用', 'Life Flask Active / Used Recently', '生命藥劑生效／近期使用'],
  ['conditionUsingManaFlask', '魔力药剂生效 / 近期使用', 'Mana Flask Active / Used Recently', '魔力藥劑生效／近期使用'],
  ['multiplierBuriedBladesInPresence', '存在范围内埋藏之刃数量', 'Buried Blades in Presence', '存在範圍內埋藏之刃數量'],
] as const;

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  locale: 'en' as Locale,
  calc: null as CalcOutput | null,
  calcReady: true,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

// Retain only ConfigTab's local state across SSR renders, so tests can invoke
// its actual search and input callbacks without a browser dependency.
const hooks = vi.hoisted(() => ({ active: false, cursor: 0, values: [] as unknown[] }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hooks.active) return actual.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = initial;
      return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
    },
  };
});

type Element = ReactElement<Record<string, unknown>>;
let rendered: ReactNode;
function Probe() {
  hooks.cursor = 0;
  hooks.active = true;
  try {
    rendered = ConfigTab();
    return rendered;
  } finally {
    hooks.active = false;
  }
}
function render() {
  return renderToStaticMarkup(createElement(Probe));
}
function elements(node: ReactNode = rendered): Element[] {
  if (Array.isArray(node)) return node.flatMap(child => elements(child));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode ?? null)];
}
function byId(id: string): Element {
  const node = elements().find(element => element.props['data-testid'] === id);
  expect(node, id).toBeDefined();
  return node!;
}
function change(id: string, target: { checked?: boolean; value?: string }) {
  (byId(id).props.onChange as (event: { target: typeof target }) => void)({ target });
  return render();
}

beforeEach(() => {
  hooks.values = [];
  store.locale = 'en';
  store.calc = null;
  store.build = createEmptyBuild('poe2');
  store.build.tree.treeVersion = '1.0';
  store.build.config.rawInputs = { enemyDistance: 30, unrelatedFlag: true };
  store.updateConfig.mockReset();
  store.updateConfig.mockImplementation((patch: Partial<BuildConfig>) => {
    store.build = { ...store.build, config: { ...store.build.config, ...patch } };
  });
  store.transformBuild.mockReset();
  store.transformBuild.mockImplementation((transform: (build: Build) => Build) => {
    store.build = transform(store.build);
  });
});

describe('Hybrid minion and defence stats', () => {
  it.each([
    ['en', 'Minion DPS (×2)', 'Runic Ward', 'Mana before Life', 'Life Recoup', 'Mana Recoup', 'ES Recoup'],
    ['zh-CN', '召唤生物每秒伤害 (×2)', '符文结界', '魔力优先承伤', '生命吸纳', '魔力吸纳', '护盾吸纳'],
    ['zh-TW', '召喚物每秒傷害 (×2)', '符文結界', '魔力優先承傷', '生命吸納', '魔力吸納', '護盾吸納'],
  ] as const)('shows nonzero hybrid DPS, Runic Ward, Mana before Life, and Recoup in %s', (locale, minion, ward, mom, ...recoup) => {
    store.locale = locale;
    store.calc = calculateBuild(store.build);
    const { offence, defence } = store.calc;
    offence.minionOffence = { activeCount: 2, maxCount: 2, perMinionDps: 350, totalDps: 700, averageHit: 175, speed: 2, critChance: 10 };
    Object.assign(defence, {
      life: 850, mana: 320, manaUnreserved: 200, manaRegen: 11, netManaRegen: -4,
      ward: 400, netWardRegen: 16, momPct: 40, lifeRecoupPct: 20, manaRecoupPct: 10,
      esRecoupPct: 15, recoupDurationSec: 4,
      lifeRecoupDurationSec: 3, manaRecoupDurationSec: undefined, esRecoupDurationSec: undefined,
    });
    const sidebar = renderToStaticMarkup(createElement(SidebarStats));
    for (const text of [minion, ward, mom, ...recoup, '350', '700', '+16/s', '-4/s']) expect(sidebar).toContain(text);
    expect(sidebar).toContain(locale === 'en' ? '/3s' : '/3秒');
    expect(sidebar).toContain(locale === 'en' ? '/4s' : '/4秒');

    const calcs = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
      ...store, defence, pending: false,
    }));
    for (const label of [ward, mom, ...recoup, locale === 'en' ? 'Mana 200' : '魔力 200']) expect(calcs).toContain(label);
    expect(calcs).toContain(locale === 'en' ? 'over 3s' : '3秒');
    expect(calcs).toContain(locale === 'en' ? 'over 4s' : '4秒');
    expect(calcs.indexOf('data-testid="calcs-recovery-summary"')).toBeLessThan(calcs.indexOf('data-testid="calcs-max-hit-grid"'));
  });

  it.each([
    ['Damage Taken from Mana before Life (%)', 'res_mana'],
    ['Maximum Runic Ward', 'res_ward_guard'],
  ] as const)('routes %s to damage taken and EHP', (label, section) => {
    const row: StatBreakdownRow = { label, labelZh: '', section, base: 30, incPct: 0, moreMultiplier: 1, total: 30, sources: [] };
    expect(classifyStatBreakdownSection(row)).toBe('def_damage_taken');
  });
});

describe('PoE 2 rotation controls', () => {
  it.each([
    ['en', 'Enemy is Parried (50% more Attack Damage taken, cannot Evade)', 'Hit with a Melee Attack Recently'],
    ['zh-CN', '敌人处于被招架状态（受到的攻击伤害总增 50%，无法闪避攻击）', '近期使用近战攻击击中过敌人'],
    ['zh-TW', '敵人處於被招架狀態（受到的攻擊傷害更多 50%，無法閃避攻擊）', '近期使用近戰攻擊擊中過敵人'],
  ] as const)('renders localized rotation labels and persists the exact raw keys in %s', (locale, parry, melee) => {
    store.locale = locale;
    store.build.config.customMods = 'Greentusk\nRetreat III';
    const original = Object.freeze({ ...store.build.config.rawInputs });
    store.build.config.rawInputs = original;
    render();
    for (const [key, expected] of [['parryActive', parry], ['conditionHitMeleeRecently', melee]] as const) {
      const control = byId(`config-${key}`);
      const label = elements().find(element => element.type === 'label' && elements(element).includes(control))!;
      const labelText = renderToStaticMarkup(label).replace(/<[^>]*>/g, '');
      expect(labelText).toBe(expected);
      if (locale !== 'en') expect(labelText).not.toMatch(/[A-Za-z]|\[[^\]]+\|/);
      change(`config-${key}`, { checked: true });
      expect(store.build.config.rawInputs).toEqual({ ...original, [key]: true });
      expect(byId(`config-${key}`).props.checked).toBe(true);
      change(`config-${key}`, { checked: false });
      expect(store.build.config.rawInputs).toEqual(original);
      expect(store.build.config.rawInputs).not.toHaveProperty(key);
    }
  });

  it.each([
    ['en', 'Select 300 for maximum Resonance.'],
    ['zh-CN', '选择 300 可设为满共鸣。'],
    ['zh-TW', '選擇 300 可設為滿共鳴。'],
  ] as const)('sets Trinity presets and shows its zero-value hint in %s', (locale, hint) => {
    store.locale = locale;
    store.build.skills = [{ id: 'trinity', label: '', enabled: true, gems: [
      { instanceId: 'trinity', gemId: 'poe2_trinity', level: 1, quality: 0, enabled: true },
    ] }];
    expect(render()).toContain(hint);
    for (const value of [250, 300, 0]) {
      (byId(`config-resonance-preset-${value}`).props.onClick as () => void)();
      const html = render();
      expect(store.build.config.rawInputs).toMatchObject({ configResonanceCount: value, unrelatedFlag: true });
      expect(byId('config-configResonanceCount').props.value).toBe(value);
      expect(byId(`config-resonance-preset-${value}`).props['aria-pressed']).toBe(true);
      expect(html.includes(hint)).toBe(value === 0);
    }
  });
});

describe('PoE 2 count inputs', () => {
  it.each([
    ['en', 'Sanguine Rite', "8% increased Skill Effect Duration per Enemy you've Frozen in the past 8 seconds, up to 40%",
      'Satiated Stacks', '# of Enemies Frozen in past 8s'],
    ['zh-CN', '饱足达到上限时，你获得猛攻', '过去 8 秒内每冰冻一名敌人，技能效果持续时间延长 8%，最多延长 40%',
      '饱足层数', '过去 8 秒内冰冻敌人数'],
    ['zh-TW', '飽足達到上限時，你獲得猛攻', '月之賜福', '飽足層數', '過去 8 秒內冰凍敵人數'],
  ] as const)('shows relevant Satiated and frozen-enemy controls in %s', (locale, satiated, frozen, satiatedLabel, frozenLabel) => {
    store.locale = locale;
    expect(render()).not.toMatch(/config-multiplier(?:Satiated|EnemyFrozenPast8s)/);
    store.build.config.customMods = `${satiated}\n${frozen}`;
    render();
    for (const [key, text] of [
      ['multiplierSatiated', satiatedLabel],
      ['multiplierEnemyFrozenPast8s', frozenLabel],
    ] as const) {
      const id = `config-${key}`;
      const control = byId(id);
      const label = elements().find(element => element.type === 'label' && elements(element).includes(control))!;
      expect(renderToStaticMarkup(label).replace(/<[^>]*>/g, '')).toBe(text);
      expect(control.props).toMatchObject({ min: 0, placeholder: '0' });
      expect(control.props.max).toBeUndefined();
      change(id, { value: '70' });
      expect(store.build.config.rawInputs).toMatchObject({ [key]: 70, unrelatedFlag: true });
      change(id, { value: '0' });
      expect(store.build.config.rawInputs?.[key]).toBe(0);
      expect(byId(id).props.value).toBe(0);
      change(id, { value: '' });
      expect(store.build.config.rawInputs).not.toHaveProperty(key);
    }
    const text = render();
    expect(text).toContain(satiatedLabel);
    expect(text).toContain(frozenLabel);
    store.build.config.rawInputs = { multiplierSatiated: 2, multiplierEnemyFrozenPast8s: 1 };
    store.build.game = 'poe1';
    expect(render()).not.toMatch(/config-multiplier(?:Satiated|EnemyFrozenPast8s)/);
  });

  it('preserves zero for Demon Form and Sacrificial Flames and restores placeholders on clearing', () => {
    store.build.skills = [{ id: 'demon', label: '', enabled: true, gems: [
      { instanceId: 'demon', gemId: 'poe2_demonform', level: 1, quality: 0, enabled: true },
    ] }];
    store.build.config.customMods = 'Sacrificial Flame';
    render();
    for (const [key, fallback, invalid] of [
      ['demonFormStacks', '10', []],
      ['multiplierSacrificialFlame', '3', ['-1', 'invalid']],
    ] as const) {
      const id = `config-${key}`;
      expect(byId(id).props).toMatchObject({ min: 0, value: '', placeholder: fallback });
      store.build.config.rawInputs = { ...store.build.config.rawInputs, [key]: '0' };
      render();
      expect(byId(id).props.value).toBe(0);
      for (const clear of ['', ...invalid]) {
        change(id, { value: '0' });
        expect(store.build.config.rawInputs).toMatchObject({ [key]: 0, unrelatedFlag: true });
        expect(byId(id).props.value).toBe(0);
        change(id, { value: clear });
        expect(store.build.config.rawInputs).not.toHaveProperty(key);
        expect(byId(id).props).toMatchObject({ value: '', placeholder: fallback });
      }
    }
  });

  it('compares effective defaults, numeric strings, and localized counts', () => {
    const reference = store.build.config;
    store.build.config = { ...reference, rawInputs: {
      ...reference.rawInputs, demonFormStacks: 0, multiplierSacrificialFlame: '0',
      multiplierSatiated: 2, multiplierEnemyFrozenPast8s: 1,
      '__pobPlaceholder:demonFormStacks': 10,
    } };
    const rows = diffBuildConfigs(store.build.config, reference, 'poe2', 'zh-TW').filter(row => row.id.startsWith('rawInputs.'));
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'rawInputs.demonFormStacks', currentText: '0', referenceText: '10', changed: true }),
      expect.objectContaining({ id: 'rawInputs.multiplierSacrificialFlame', currentText: '0', referenceText: '3', changed: true }),
      expect.objectContaining({ label: '飽足層數', currentText: '2', referenceText: '0', changed: true }),
      expect.objectContaining({ label: '過去 8 秒內冰凍敵人數', currentText: '1', referenceText: '0', changed: true }),
    ]));
    expect(rows).toHaveLength(4);
    const defaults = { ...reference, rawInputs: { ...reference.rawInputs, demonFormStacks: '10', multiplierSacrificialFlame: 3 } };
    const zeroString = { ...store.build.config, rawInputs: { ...store.build.config.rawInputs, demonFormStacks: '0', multiplierSacrificialFlame: 0 } };
    expect(diffBuildConfigs(defaults, reference, 'poe2', 'en').some(row => row.changed)).toBe(false);
    expect(diffBuildConfigs(store.build.config, zeroString, 'poe2', 'en').some(row => row.changed)).toBe(false);
  });

  it.each([
    ['poe1', 'Covered in Ash (+20% Fire Dmg Taken)'],
    ['poe2', 'Covered in Ash (+100% chance to be Ignited)'],
  ] as const)('describes Covered in Ash for %s', (game, label) => {
    store.build.game = game;
    store.build.config.rawInputs = { conditionEnemyCoveredInAsh: true };
    expect(render()).toContain(label);
    expect(analyzeConfigRelevance(store.build, null).byId.enemyCoveredInAsh?.labelEn).toBe(label);
  });
});

describe('Waistgate flask slots', () => {
  it.each([
    '生命和魔力药剂可装备于任意药剂栏位内',
    '生命和魔力药剂可以装备在任一药剂栏位',
    '生命和魔力藥劑可以裝備在任一藥劑欄位',
    'Life and Mana Flasks can be equipped in either slot',
  ])('enables a second Life Flask with %s', line => {
    const build = createEmptyBuild('poe2');
    build.items.belt = {
      id: 'belt', name: '腰际之门', baseName: 'Belt', slotType: 'Belt',
      rarity: 'UNIQUE', quality: 0, implicits: [], explicits: [line],
    };
    build.items.flask1 = {
      id: 'flask1', name: 'Life Flask', baseName: 'Life Flask', slotType: 'Flask 1',
      rarity: 'NORMAL', quality: 0, implicits: [], explicits: [],
    };
    build.items.flask2 = { ...build.items.flask1, id: 'flask2' };
    build.equipped = { 'Flask 1': 'flask1', 'Flask 2': 'flask2' };
    expect(getDisabledPoe2Flasks(build, 'zh-CN')).toHaveProperty('Flask 2');
    build.equipped.Belt = 'belt';
    expect(getDisabledPoe2Flasks(build, 'zh-CN')).toEqual({});
    expect(resolvePoe2FlaskSlot(build, 'Flask 1', 'Flask 2')).toBe('Flask 2');
  });
});

describe('PoE 2 1.0 combat state controls', () => {
  it.each(['zh-CN', 'zh-TW', 'en'] as const)('renders all seven controls with localized labels in %s', locale => {
    store.locale = locale;
    const html = render();
    const section = byId('config-poe2-stances-resources');
    const sectionNodes = elements(section);
    for (const [key, zh, en, zhTw] of controls) {
      expect(html).toContain(`data-testid="config-${key}"`);
      expect(sectionNodes).toContain(byId(`config-${key}`));
      const label = sectionNodes.find(element => element.type === 'label' && elements(element).includes(byId(`config-${key}`)))!;
      const labelText = renderToStaticMarkup(label).replace(/<[^>]*>/g, '');
      expect(labelText).toBe(locale === 'en' ? en : locale === 'zh-CN' ? zh : zhTw);
      if (locale !== 'en') expect(labelText).not.toMatch(/[A-Za-z]|\[[^\]]+\|/);
    }
    for (const key of ['stance', 'conditionSurrounded', 'conditionInStealth', 'valour', 'glory', 'darkness']) {
      expect(sectionNodes).toContain(byId(`config-${key}`));
    }
  });

  it.each(['zh-CN', 'zh-TW', 'en'] as const)('never renders PoE 2 controls for PoE 1 in %s, even with imported raw inputs', locale => {
    store.locale = locale;
    store.build.game = 'poe1';
    store.build.config.rawInputs = Object.fromEntries(controls.map(([key]) => [key, true]));
    const html = render();
    for (const [key] of controls) expect(html).not.toContain(`data-testid="config-${key}"`);
    expect(html).not.toContain('data-testid="config-poe2-stances-resources"');
  });

  it('supports raw combat states on historical PoE 2 imports without enabling version-specific resources', () => {
    store.build.tree.treeVersion = '0.4';
    const html = render();
    for (const [key] of controls) expect(html).toContain(`data-testid="config-${key}"`);
    expect(html).not.toContain('data-testid="config-stance"');
  });

  it.each(controls.slice(0, 6))('toggles %s using its exact raw key without mutating siblings', key => {
    const original = Object.freeze({ ...store.build.config.rawInputs });
    store.build.config.rawInputs = original;
    render();
    expect(byId(`config-${key}`).props.checked).toBe(false);
    for (const checked of [true, false]) {
      change(`config-${key}`, { checked });
      expect(store.updateConfig).toHaveBeenLastCalledWith({ rawInputs: { ...original, [key]: checked } });
      expect(store.build.config.rawInputs).toEqual({ ...original, [key]: checked });
      expect(store.build.config.rawInputs).not.toBe(original);
      expect(byId(`config-${key}`).props.checked).toBe(checked);
    }
    expect(original).toEqual({ enemyDistance: 30, unrelatedFlag: true });
  });

  it.each([
    ['12', 12], ['4.9', 4], ['0', 0], ['-2', 0], ['-0.5', 0],
    ['', 0], ['NaN', 0], ['Infinity', 0], ['-Infinity', 0], ['invalid', 0],
  ])('clamps buried blades input %s to %s while preserving raw siblings', (input, expected) => {
    const original = Object.freeze({ ...store.build.config.rawInputs, conditionReadied: true });
    store.build.config.rawInputs = original;
    render();
    change('config-multiplierBuriedBladesInPresence', { value: input });
    expect(store.updateConfig).toHaveBeenLastCalledWith({ rawInputs: { ...original, multiplierBuriedBladesInPresence: expected } });
    expect(store.build.config.rawInputs).toEqual({ ...original, multiplierBuriedBladesInPresence: expected });
    expect(original).not.toHaveProperty('multiplierBuriedBladesInPresence');
    expect(byId('config-multiplierBuriedBladesInPresence').props.value).toBe(expected);
  });

  it('reads imported booleans and clamps non-finite, negative and fractional counts for display', () => {
    for (const [key] of controls.slice(0, 6)) store.build.config.rawInputs![key] = true;
    for (const [value, expected] of [[8, 8], [4.9, 4], [-1, 0], [NaN, 0], [Infinity, 0]]) {
      store.build.config.rawInputs!.multiplierBuriedBladesInPresence = value!;
      render();
      expect(byId('config-multiplierBuriedBladesInPresence').props.value).toBe(expected);
      for (const [key] of controls.slice(0, 6)) expect(byId(`config-${key}`).props.checked).toBe(true);
    }
  });

  it('creates missing raw inputs and retains earlier edits across different controls', () => {
    store.build.config.rawInputs = undefined;
    render();
    for (const [key] of controls.slice(0, 6)) change(`config-${key}`, { checked: true });
    change('config-multiplierBuriedBladesInPresence', { value: '7' });
    expect(store.build.config.rawInputs).toEqual(Object.fromEntries(controls.map(([key], i) => [key, i < 6 ? true : 7])));
  });

  it.each(controls)('matches %s in all three languages and suppresses false empty results', (key, zh, en, zhTw) => {
    render();
    for (const query of [zh, en.toLowerCase(), zhTw]) {
      const html = change('config-search-input', { value: query });
      expect(html).toContain(`data-testid="config-${key}"`);
      expect(html).toContain('data-testid="config-poe2-stances-resources"');
      expect(html).not.toContain('data-testid="config-empty-state"');
      expect(html).not.toContain('Showing 0 /');
      expect(byId('config-relevant-count').props['data-visible-count']).toBeGreaterThan(0);
      for (const [other] of controls) {
        if (other !== key) expect(html).not.toContain(`data-testid="config-${other}"`);
      }
    }
  });

  it('keeps matching controls visible when switching between Relevant Only and Show All', () => {
    render();
    change('config-search-input', { value: 'Opening Blow' });
    for (const id of ['config-show-all-toggle', 'config-relevant-toggle']) {
      (byId(id).props.onClick as () => void)();
      const html = render();
      expect(html).toContain('data-testid="config-conditionOpeningBlow"');
      expect(html).not.toContain('data-testid="config-conditionReadied"');
      expect(byId('config-relevant-count').props['data-visible-count']).toBe(1);
    }
  });

  it('hides the combat resource section for unrelated searches and restores it when cleared', () => {
    render();
    const html = change('config-search-input', { value: 'no-such-control-xyz' });
    expect(html).not.toContain('data-testid="config-poe2-stances-resources"');
    expect(html).toContain('data-testid="config-empty-state"');
    const restored = change('config-search-input', { value: '' });
    for (const [key] of controls) expect(restored).toContain(`data-testid="config-${key}"`);
  });
});
