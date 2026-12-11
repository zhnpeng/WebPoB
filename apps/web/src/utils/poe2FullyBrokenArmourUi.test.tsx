import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { ConfigTab } from '../components/ConfigTab';
import { analyzeConfigRelevance, clampPoe2ArmourBreakAmount, isPoe2EnemyArmourBrokenChecked } from './configRelevance';

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  locale: 'en' as Locale,
  calc: null,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

// Preserve ConfigTab's search/filter state across SSR renders while invoking
// the real input handlers and immutable build transforms.
const hooks = vi.hoisted(() => ({ active: false, cursor: 0, values: [] as unknown[] }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!hooks.active) return actual.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = initial;
      return [hooks.values[index], (value: unknown) => {
        hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value;
      }];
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
const checkboxId = 'config-poe2-enemy-armour-broken';
const amountId = 'config-poe2-armour-break-amount';
const labels = [
  ['en', 'Enemy Armour is Fully Broken (0 Armour, +25% Phys Hit Damage Taken)', 'Broken Armour: 0=Fully Broken, >0=Partial', '0=Full'],
  ['zh-CN', '敌人护甲完全破损（护甲归零，物理击中承伤 +25%）', '破甲值：0=完全破损，>0=部分破甲', '0=完全破损'],
  ['zh-TW', '敵人護甲完全破損（護甲歸零，物理擊中承受傷害 +25%）', '破甲值：0=完全破損，>0=部分破甲', '0=完全破損'],
] as const;

beforeEach(() => {
  hooks.values = [];
  store.locale = 'en';
  store.build = createEmptyBuild('poe2');
  store.build.config.customMods = 'Fully Broken Armour';
  store.build.config.rawInputs = { enemyDistance: 30, conditionEnemyCriticalWeakness: true, enemyCriticalWeaknessStacks: 4 };
  store.transformBuild.mockReset();
  store.transformBuild.mockImplementation((transform: (build: Build) => Build) => {
    store.build = transform(store.build);
  });
});

describe('Fully Broken Armour input helpers', () => {
  it.each([
    [undefined, 0], [null, 0], ['', 0], [' ', 0], ['invalid', 0], [NaN, 0],
    [Infinity, 0], [-Infinity, 0], ['Infinity', 0], [true, 0], [{}, 0],
    [-5, 0], ['-1', 0], [0, 0], [500.9, 500], ['1250.7', 1250], [2_000_000, 2_000_000],
  ])('normalizes %j to %s without a small stack cap', (input, expected) => {
    expect(clampPoe2ArmourBreakAmount(input)).toBe(expected);
  });

  it.each([
    [undefined, false], [{}, false], [{ conditionEnemyArmourBroken: true }, true],
    [{ enemyIsArmourBroken: true }, true], [{ conditionEnemyArmourFullyBroken: true }, true],
    [{ conditionEnemyArmourBroken: false, enemyIsArmourBroken: true, conditionEnemyArmourFullyBroken: true }, false],
  ])('reads canonical and legacy checkbox state with explicit false precedence: %j', (raw, expected) => {
    expect(isPoe2EnemyArmourBrokenChecked(raw)).toBe(expected);
  });
});

describe('Fully Broken Armour ConfigTab controls', () => {
  it.each(labels)('renders exact %s copy and toggles without mutating siblings', (locale, label, amountLabel, placeholder) => {
    store.locale = locale;
    const original = store.build;
    const siblings = Object.freeze({ ...original.config.rawInputs });
    original.config.rawInputs = siblings;
    const html = render();
    expect(html).toContain(label);
    expect(html).not.toContain(`data-testid="${amountId}"`);
    expect(byId(checkboxId).props).toMatchObject({ type: 'checkbox', checked: false });
    change(checkboxId, { checked: true });
    expect(store.build).not.toBe(original);
    expect(store.build.config).not.toBe(original.config);
    expect(store.build.config.rawInputs).toEqual({ ...siblings, conditionEnemyArmourBroken: true });
    expect(siblings).not.toHaveProperty('conditionEnemyArmourBroken');
    expect(byId(checkboxId).props.checked).toBe(true);
    expect(byId(amountId).props).toMatchObject({ type: 'number', min: 0, step: 1, value: '', placeholder });
    const amountWrapper = elements().find(element => element.type === 'label' && elements(element).includes(byId(amountId)))!;
    expect(renderToStaticMarkup(amountWrapper)).toContain(amountLabel.replace('>', '&gt;'));
    const disabled = change(checkboxId, { checked: false });
    expect(store.build.config.rawInputs).toEqual({ ...siblings, conditionEnemyArmourBroken: false });
    expect(disabled).not.toContain(`data-testid="${amountId}"`);
  });

  it.each(labels)('hides both PoE 2 controls for PoE 1 in %s even with imported values', locale => {
    store.locale = locale;
    store.build = createEmptyBuild('poe1');
    store.build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 200 };
    const html = render();
    expect(html).not.toContain(`data-testid="${checkboxId}"`);
    expect(html).not.toContain(`data-testid="${amountId}"`);
  });

  it.each(['enemyIsArmourBroken', 'conditionEnemyArmourFullyBroken'])('renders legacy %s under default relevant-only filtering without customMods, then respects canonical false', key => {
    store.build.config.customMods = '';
    store.build.config.rawInputs = { [key]: true };
    render();
    expect(byId(checkboxId).props.checked).toBe(true);
    expect(byId(amountId).props.value).toBe('');
    change(checkboxId, { checked: false });
    expect(store.build.config.rawInputs).toEqual({ [key]: true, conditionEnemyArmourBroken: false });
    // After unchecking on an unrelated build, relevantOnly hides it until revealed or relevant.
    expect(elements().some(element => element.props?.['data-testid'] === checkboxId)).toBe(false);
    store.build.config.customMods = 'Fully Broken Armour';
    render();
    expect(byId(checkboxId).props.checked).toBe(false);
  });

  it('respects explicit false in enemyIsArmourBroken over conditionEnemyArmourFullyBroken', () => {
    store.build.config.rawInputs = { enemyIsArmourBroken: false, conditionEnemyArmourFullyBroken: true };
    render();
    expect(byId(checkboxId).props.checked).toBe(false);
    expect(elements().some(element => element.props?.['data-testid'] === amountId)).toBe(false);
  });

  it('enters, truncates, and clears partial amounts while preserving the checked state and latest sibling inputs', () => {
    render();
    change(checkboxId, { checked: true });
    const original = Object.freeze({ ...store.build.config.rawInputs });
    store.build.config.rawInputs = original;
    // The handler must merge against the current build even after an unrelated update.
    store.build = { ...store.build, config: { ...store.build.config, rawInputs: { ...original, unrelatedFlag: true } } };
    for (const [value, expected] of [['1250.9', 1250], ['2000000', 2_000_000], ['', 0], ['-100', 0], ['0', 0], ['invalid', 0]] as const) {
      change(amountId, { value });
      expect(store.build.config.rawInputs).toEqual({ ...original, unrelatedFlag: true, multiplierArmourBreak: expected });
      expect(byId(amountId).props.value).toBe(expected || '');
      expect(byId(checkboxId).props.checked).toBe(true);
    }
    expect(original).not.toHaveProperty('multiplierArmourBreak');
  });

  it.each(labels)('filters trilingual searches with accurate visible and section counts in %s', locale => {
    store.locale = locale;
    render();
    const initialTotal = byId('config-relevant-count').props['data-total-count'];
    for (const query of ['护甲完全破损', '護甲完全破損', 'Fully Broken']) {
      change('config-search-input', { value: query });
      expect(byId(checkboxId).props.checked).toBe(false);
      expect(byId('config-relevant-count').props).toMatchObject({ 'data-visible-count': 1, 'data-total-count': initialTotal });
      const result = analyzeConfigRelevance(store.build, null, { searchQuery: query });
      expect(result.visibleCount).toBe(1);
      expect(result.sections.buffsAndAilments).toMatchObject({ visible: true, visibleCount: 1 });
      expect(Object.values(result.sections).filter(section => section.visible)).toHaveLength(1);
      expect(elements().filter(element => element.type === 'input' && element.props.type === 'checkbox')).toHaveLength(1);
      change(checkboxId, { checked: true });
      // The optional amount belongs to the same control, so it must not inflate the count.
      expect(byId(amountId).props.value).toBe('');
      expect(byId('config-relevant-count').props['data-visible-count']).toBe(1);
      change(checkboxId, { checked: false });
    }
    const noMatch = change('config-search-input', { value: 'unmatched configuration query' });
    expect(byId('config-relevant-count').props['data-visible-count']).toBe(0);
    expect(noMatch).not.toContain(`data-testid="${checkboxId}"`);
  });
});
