import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, BuildConfig, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { ConfigTab } from '../../components/ConfigTab';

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
  calc: null,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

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
  store.build = createEmptyBuild('poe2');
  store.build.tree.treeVersion = '1.0';
  store.build.config.rawInputs = { enemyDistance: 30, unrelatedFlag: true };
  store.updateConfig.mockReset();
  store.updateConfig.mockImplementation((patch: Partial<BuildConfig>) => {
    store.build = { ...store.build, config: { ...store.build.config, ...patch } };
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
