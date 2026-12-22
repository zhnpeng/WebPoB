import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GemDefinition, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { GemIcon } from '../../components/GemIcon';
import { SkillsTab } from '../../components/SkillsTab';
import { Poe2GemTooltipPortal } from '../../components/poe2/Poe2GemTooltip';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { POE2_SKILLS_VIEW_STORAGE_KEY } from './poe2SkillsUiModel';

// Exercise the shallow tree used by the other SkillsTab action tests. Retain
// hook state across clicks, without starting the background calculation worker.
const hooks = { cursor: 0, values: [] as unknown[] };
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.values)) hooks.values[i] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[i], (value: unknown) => {
      hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value;
    }];
  },
  useMemo: (factory: () => unknown) => factory(),
  useEffect: vi.fn(),
}));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  getGemsForGame: () => catalog,
}));

const active: GemDefinition = {
  id: 'skill', game: 'poe2', name: { en: 'Frost Shield', zh: '冰霜护盾', zhTw: '冰霜護盾' },
  category: 'active', color: 'blue', tags: ['spell'], stats: [], modFlags: 0, keywordFlags: 0,
  spiritReservation: 30, isAuraOrBuff: true,
};
const support: GemDefinition = {
  ...active, id: 'support', category: 'support', color: 'red', tags: ['support'],
  name: { en: 'Test Support', zh: '测试辅助', zhTw: '測試輔助' },
  spiritReservation: undefined, isAuraOrBuff: false, stats: ['Untranslated stat'], statsZh: ['伤害提高 10%'],
};
const catalog = [active, support];
const store = {
  build: createEmptyBuild('poe2'), calc: createEmptyCalcOutput(createEmptyBuild('poe2')),
  locale: 'zh-CN' as Locale, updateGem: vi.fn(), toggleSkillGroup: vi.fn(),
};
const storage = new Map<string, string>();
beforeEach(() => {
  vi.clearAllMocks();
  storage.clear();
  vi.stubGlobal('window', { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } });
  hooks.values = [];
  store.locale = 'zh-CN';
  store.build = createEmptyBuild('poe2');
  store.build.skills = [{
    id: 'main', label: '', enabled: true, gems: [
      { gemId: support.id, instanceId: 's', level: 1, quality: 0, enabled: true },
      { gemId: active.id, instanceId: 'a', level: 15, quality: 10, enabled: true },
    ],
  }];
  store.calc = createEmptyCalcOutput(store.build);
  Object.assign(store.calc.defence, { str: 4, dex: 15, int: 32, spiritReserved: 30, spiritUnreserved: 70 });
  store.calc.offence.activeGemQualityBonusByInstanceId = { a: 5 };
});
afterEach(() => vi.unstubAllGlobals());

interface Props {
  children?: ReactNode;
  'data-testid'?: string;
  'aria-pressed'?: boolean;
  className?: string;
  shape?: string;
  gemId?: string;
  max?: number;
  value?: number;
  onClick?: () => void;
  onFocus?: (event: { currentTarget: { getBoundingClientRect: () => object } }) => void;
  onBlur?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
}
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return isValidElement<Props>(node) ? [node, ...elements(node.props.children)] : [];
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (isValidElement<Props>(node)) return text(node.props.children);
  return typeof node === 'number' || typeof node === 'string' ? String(node) : '';
}
function render() {
  hooks.cursor = 0;
  const tree = SkillsTab();
  const all = elements(tree);
  const find = (id: string) => all.filter(el => el.props['data-testid'] === id);
  return { all, find, get: (id: string) => find(id)[0]! };
}

describe('PoE 2 Skills game view', () => {
  it('counts supports, flags over-cap attributes and keeps Spirit and primary quality visible', () => {
    const { get, find } = render();
    const bar = get('poe2-support-capacity-bar');
    for (const label of ['力量 (1/0)', '敏捷 (0/3)', '智慧 (0/6)', '精魂: 已保留 30 / 100 · 剩余 70']) {
      expect(text(bar)).toContain(label);
    }
    expect(elements(bar).filter(el => el.props.className?.includes('bg-rose-500/20')).map(text)).toEqual(['力量 (1/0)']);
    expect(get('poe2-skills-view-game').props['aria-pressed']).toBe(true);
    const rail = elements(get('poe2-socket-track'));
    expect(rail.filter(el => el.type === GemIcon && el.props.shape === 'circle').map(el => el.props.gemId)).toEqual(['skill', 'support']);
    expect(find('socketed-gem-row')).toHaveLength(2);
    expect(find('poe2-empty-support-socket')).toHaveLength(4);
    expect(text(get('effective-gem-quality-badge'))).toBe('+5% → 15%');
    get('poe2-spirit-toggle-btn').props.onClick!();
    expect(store.toggleSkillGroup).toHaveBeenCalledWith('main');
  });

  it('edits the selected primary and every support in the drawer in imported order', () => {
    const initial = render();
    expect(initial.find('poe2-skill-details-drawer')).toHaveLength(0);
    const primary = elements(initial.get('socketed-gem-row'));
    expect(primary.find(el => el.props.max === 40)?.props.value).toBe(15);
    expect(primary.find(el => el.props.max === 100)?.props.value).toBe(10);
    expect(initial.all.some(el => el.type === 'button' && text(el) === '设为主技能')).toBe(true);
    initial.get('skill-group-dps-badge').props.onClick!();
    const open = render();
    const drawer = open.get('poe2-skill-details-drawer');
    const levels = elements(drawer).filter(el => el.props.max === 40);
    expect(levels.map(el => el.props.value)).toEqual([1, 15]);
    levels[0]!.props.onChange!({ target: { value: '8' } });
    expect(store.updateGem).toHaveBeenCalledWith('main', 's', { level: 8 });
    open.get('skill-group-dps-badge').props.onClick!();
    expect(render().find('poe2-skill-details-drawer')).toHaveLength(0);
  });

  it('opens one tooltip from keyboard focus and clears it on blur', () => {
    const button = elements(render().get('poe2-socket-track')).find(el => el.props.onFocus)!;
    button.props.onFocus!({ currentTarget: { getBoundingClientRect: () => ({ left: 12 }) } });
    expect(render().all.filter(el => el.type === Poe2GemTooltipPortal)).toHaveLength(1);
    button.props.onBlur!();
    expect(render().all.some(el => el.type === Poe2GemTooltipPortal)).toBe(false);
  });

  it('persists the classic list on remount, then switches back', () => {
    render().get('poe2-skills-view-classic').props.onClick!();
    expect(storage.get(POE2_SKILLS_VIEW_STORAGE_KEY)).toBe('classic');
    hooks.values = [];
    const classic = render();
    expect(classic.find('poe2-support-capacity-bar')).toHaveLength(0);
    expect(classic.find('poe2-socket-track')).toHaveLength(0);
    expect(classic.find('socketed-gem-row')).toHaveLength(2);
    expect(classic.all.filter(el => el.props.max === 40)).toHaveLength(2);
    classic.get('poe2-skills-view-game').props.onClick!();
    expect(render().find('poe2-socket-track')).toHaveLength(1);
    expect(storage.get(POE2_SKILLS_VIEW_STORAGE_KEY)).toBe('game');
  });

  it('leaves PoE 1 on its existing list with no view controls', () => {
    store.build = { ...createEmptyBuild('poe1'), skills: store.build.skills };
    store.calc = createEmptyCalcOutput(store.build);
    const { find } = render();
    expect(find('poe2-skills-view-toggle')).toHaveLength(0);
    expect(find('poe2-support-capacity-bar')).toHaveLength(0);
    expect(find('poe2-socket-track')).toHaveLength(0);
    expect(find('socketed-gem-row')).toHaveLength(2);
  });

  it.each([
    ['en', 'Support Gem Capacity', 'Game View', 'Classic List', 'Frost Shield', 'Test Support'],
    ['zh-CN', '辅助宝石上限', '游戏视图', '经典列表', '冰霜护盾', '测试辅助'],
    ['zh-TW', '輔助寶石上限', '遊戲視圖', '經典列表', '冰霜護盾', '測試輔助'],
  ] as const)('localizes the panel and drawer in %s', (locale, capacity, game, classic, name, sup) => {
    store.locale = locale;
    render().get('skill-group-dps-badge').props.onClick!();
    const { get } = render();
    const copy = ['poe2-skills-view-toggle', 'poe2-support-capacity-bar', 'skill-group-card'].map(id => text(get(id))).join(' ');
    for (const label of [capacity, game, classic, name, sup]) expect(copy).toContain(label);
    if (locale !== 'en') expect(copy).not.toMatch(/Frost Shield|Test Support|Untranslated stat|Game View|Classic List|Support Gem Capacity|\[\w+\|/);
  });
});
