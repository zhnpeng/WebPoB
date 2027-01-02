import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Item, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { computeSlotStatWeights, type StatWeight, type TradeSlot } from '../utils/tradeWeightedSum';
import { resetTradeWeightedModalSessionCache, TradeWeightedSumModal } from './TradeWeightedSumModal';

type Effect = () => void | (() => void);
const hooks = vi.hoisted(() => ({
  cursor: 0,
  changed: false,
  state: [] as unknown[],
  effects: [] as Array<{ index: number; run: Effect; deps: readonly unknown[] }>,
  committed: new Map<number, { deps: readonly unknown[]; cleanup: ReturnType<Effect> }>(),
}));

// Run the modal's handlers and mount lifecycle in the repository's Node test environment.
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: <T,>(current: T) => ({ current }),
  useState<T>(initial: T | (() => T)) {
    const index = hooks.cursor++;
    if (!(index in hooks.state)) hooks.state[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
    return [
      hooks.state[index],
      (update: T | ((previous: T) => T)) => {
        const previous = hooks.state[index] as T;
        const next = typeof update === 'function' ? (update as (previous: T) => T)(previous) : update;
        hooks.changed ||= !Object.is(previous, next);
        hooks.state[index] = next;
      },
    ];
  },
  useEffect(run: Effect, deps: readonly unknown[]) {
    hooks.effects.push({ index: hooks.cursor++, run, deps });
  },
}));
vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ build, calc, locale }),
}));
vi.mock('../utils/tradeWeightedSum', async original => ({
  ...await original<typeof import('../utils/tradeWeightedSum')>(),
  computeSlotStatWeights: vi.fn(),
}));

let build: Build;
let calc: CalcOutput;
let locale: Locale;
let selectedSlot: TradeSlot;
const onClose = vi.fn();
const compute = vi.mocked(computeSlotStatWeights);
const weights: StatWeight[] = [
  { statId: 'explicit.stat_1', en: 'Maximum Life', zh: '最大生命', weight: 10, enabled: true, dpsPct: 0, ehpPct: 1 },
  { statId: 'explicit.stat_2', en: 'Energy Shield', zh: '能量护盾', weight: 8, enabled: true, dpsPct: 0, ehpPct: 1 },
];

type Element = ReactElement<Record<string, unknown>>;
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const element = value as Element;
  return [element, ...elements(element.props.children)];
}

function render() {
  let node: ReactElement;
  do {
    hooks.cursor = 0;
    hooks.changed = false;
    hooks.effects = [];
    node = TradeWeightedSumModal({ selectedSlot, onClose });
  } while (hooks.changed);
  for (const { index, run, deps } of hooks.effects) {
    const previous = hooks.committed.get(index);
    if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) continue;
    previous?.cleanup?.();
    hooks.committed.set(index, { deps, cleanup: run() });
  }
  const fields = elements(node);
  return {
    html: () => renderToStaticMarkup(node),
    byId: (id: string) => fields.find(el => el.props['data-testid'] === `trade-weighted-${id}`)!,
    select: (...values: string[]) => fields.find(el =>
      el.type === 'select' && values.every(value => elements(el.props.children)
        .some(option => option.props.value === value)))!,
    input: (type?: string) => fields.find(el => el.type === 'input' && el.props.type === type)!,
    checkbox: (label: string) => fields.find(el => el.props.type === 'checkbox' && el.props['aria-label'] === label)!,
  };
}

function unmount() {
  for (const effect of hooks.committed.values()) effect.cleanup?.();
  hooks.committed.clear();
  hooks.state = [];
}

async function settled() {
  render();
  await new Promise<void>(resolve => setImmediate(resolve));
  return render();
}

function change(field: Element, value: string | boolean) {
  (field.props.onChange as (event: { target: { value: string | boolean; checked: string | boolean } }) => void)(
    { target: { value, checked: value } },
  );
}

function press(field: Element) {
  (field.props.onClick as () => void)();
}

function equipOffhand(id: string, baseName: string) {
  const item: Item = { id, name: baseName, baseName, rarity: 'RARE', quality: 0, implicits: [], explicits: [], slotType: 'Weapon 2' };
  build = { ...build, items: { ...build.items, [id]: item }, equipped: { ...build.equipped, 'Weapon 2': id } };
}

function setOptions(view: ReturnType<typeof render>) {
  press(view.byId('mode-balanced'));
  change(view.select('intl', 'tencent'), 'tencent');
  change(view.input(), 'Standard');
  change(view.input('number'), '12.5');
  change(view.byId('offhand-category'), 'armour.quiver');
  change(view.checkbox('Maximum Life'), false);
}

function expectDefaults(view: ReturnType<typeof render>, category?: string) {
  expect(view.byId('mode-dps').props['aria-pressed']).toBe(true);
  expect(view.select('intl', 'tencent').props.value).toBe(locale === 'zh-CN' ? 'tencent' : 'intl');
  expect(view.input().props.value).toBe('');
  expect(view.input('number').props.value).toBe(0);
  expect(view.byId('offhand-category')?.props.value).toBe(category);
  expect(view.checkbox(locale === 'en' ? 'Maximum Life' : '最大生命').props.checked).toBe(true);
}

beforeEach(() => {
  resetTradeWeightedModalSessionCache();
  build = createEmptyBuild('poe2');
  equipOffhand('shield', 'Synthetic Shield');
  calc = createEmptyCalcOutput(build);
  locale = 'en';
  selectedSlot = 'Weapon 2';
  compute.mockReset().mockResolvedValue(weights);
  vi.stubGlobal('document', {
    activeElement: null, body: { style: { overflow: '' } },
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

describe('TradeWeightedSumModal session', () => {
  it('restores the last active slot and options when opening from the same equipped slot', async () => {
    selectedSlot = 'Weapon 1';
    change((await settled()).select('Weapon 1', 'Weapon 2'), 'Weapon 2');
    setOptions(await settled());
    await settled();
    unmount();

    let finish!: (result: StatWeight[]) => void;
    compute.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let reopened = render();
    expect(reopened.select('Weapon 1', 'Weapon 2').props.value).toBe('Weapon 2');
    expect(reopened.byId('mode-balanced').props['aria-pressed']).toBe(true);
    expect(reopened.select('intl', 'tencent').props.value).toBe('tencent');
    expect(reopened.input().props.value).toBe('Standard');
    expect(reopened.input('number').props.value).toBe(12.5);
    expect(reopened.byId('offhand-category').props.value).toBe('armour.quiver');
    expect(reopened.byId('open-btn').props.href).toBeUndefined();
    expect(compute).toHaveBeenLastCalledWith(build, 'Weapon 2', calc, 'balanced', undefined, 'armour.quiver');

    finish([...weights].reverse());
    reopened = await settled();
    expect(reopened.checkbox('Maximum Life').props.checked).toBe(false);
    expect(reopened.checkbox('Energy Shield').props.checked).toBe(true);
    const url = new URL(String(reopened.byId('open-btn').props.href));
    expect(url.hostname).toBe('poe.game.qq.com');
    expect(decodeURIComponent(url.pathname)).toBe('/trade2/search/poe2/永久');
    expect(JSON.parse(url.searchParams.get('q')!).query.stats).toEqual([
      { type: 'weight', value: { min: 12.5 }, filters: [{ id: weights[1]!.statId, value: { weight: 8 } }] },
    ]);
  });

  it('resets options when switching slots and again when returning to the original slot', async () => {
    setOptions(await settled());
    change((await settled()).select('Weapon 1', 'Weapon 2'), 'Boots');
    const boots = await settled();
    expectDefaults(boots);
    change(boots.select('Weapon 1', 'Weapon 2'), 'Weapon 2');
    expectDefaults(await settled(), 'armour.shield');
  });

  it.each(['equipped item', 'launch slot', 'build', 'game'] as const)('resets when the %s changes between openings', async identity => {
    setOptions(await settled());
    await settled();
    unmount();
    if (identity === 'equipped item') equipOffhand('new-shield', 'Synthetic Focus');
    if (identity === 'launch slot') selectedSlot = 'Boots';
    if (identity === 'build') build = { ...build, id: 'different-build' };
    if (identity === 'game') build = { ...build, game: 'poe1' };
    expectDefaults(await settled(), identity === 'launch slot' ? undefined : identity === 'equipped item' ? 'armour.focus' : 'armour.shield');
  });

  it('resets for an offhand replacement while open with the current locale default', async () => {
    setOptions(await settled());
    const edited = await settled();
    change(edited.select('intl', 'tencent'), 'intl');
    render();
    locale = 'zh-CN';
    equipOffhand('focus', 'Synthetic Focus');
    expectDefaults(await settled(), 'armour.focus');
  });

  it.each([
    ['en', 'Trade (Weighted)', 'Trade2 Global', 'Maximum Life'],
    ['zh-CN', '智能淘装 (加权)', '国际服（市集 2）', '最大生命'],
    ['zh-TW', '智慧淘裝 (加權)', '國際服（市集 2）', '最大生命'],
  ] as const)('renders trade controls and weights in %s', async (language, title, realm, stat) => {
    locale = language;
    const view = await settled();
    const html = view.html();
    expect(html).toContain(title);
    expect(html).toContain(realm);
    expect(view.checkbox(stat)).toBeDefined();
    expectDefaults(view, 'armour.shield');
  });
});
