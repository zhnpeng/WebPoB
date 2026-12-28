import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GemDefinition, Locale } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { GemIcon } from '../../components/GemIcon';
import { GemSearchPicker, SkillsTab } from '../../components/SkillsTab';
import { poe2SocketName } from '../../components/poe2/Poe2SkillsPanel';
import { Poe2GemTooltipPortal } from '../../components/poe2/Poe2GemTooltip';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { formatSkillGroupLabel } from '../buildDisplayLabels';
import { resolveGemIcon, type GemIconCatalog } from '../gemIcons';
import { partitionPoe2SkillGroupGems, POE2_SKILLS_VIEW_STORAGE_KEY } from './poe2SkillsUiModel';

// Exercise the shallow tree used by the other SkillsTab action tests. Retain
// hook state across clicks, without starting the background calculation worker.
const hooks = { cursor: 0, values: [] as unknown[], effects: [] as Array<() => void> };
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.values)) hooks.values[i] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[i], (value: unknown) => {
      hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value;
    }];
  },
  useRef(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.values)) hooks.values[i] = { current: initial };
    return hooks.values[i];
  },
  useMemo: (factory: () => unknown) => factory(),
  useEffect(effect: () => void, deps?: unknown[]) {
    const i = hooks.cursor++;
    const prev = hooks.values[i] as { deps?: unknown[] } | undefined;
    if (!prev || !deps || deps.some((v, idx) => !Object.is(v, prev.deps?.[idx]))) {
      hooks.values[i] = { deps };
      hooks.effects.push(effect);
    }
  },
}));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBatchInWorker: vi.fn(async () => ({})),
  rankSupportGemsInWorker: vi.fn(async () => []),
}));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  getGemsForGame: () => gemsForGame,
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
const supportTwo: GemDefinition = {
  ...support, id: 'support_two', color: 'green',
  name: { en: 'Second Support', zh: '次选辅助', zhTw: '次選輔助' },
};
const bonestorm: GemDefinition = {
  ...active, id: 'poe2_bonestorm', isAuraOrBuff: false, spiritReservation: undefined,
  name: { en: 'Bonestorm', zh: '骨风暴', zhTw: '骨風暴' },
};
const fireball: GemDefinition = {
  ...active, id: 'poe2_fireball', isAuraOrBuff: false, spiritReservation: undefined,
  name: { en: 'Fireball', zh: '火球', zhTw: '火球' },
};
const spark: GemDefinition = {
  ...active, id: 'poe2_spark', isAuraOrBuff: false, spiritReservation: undefined,
  name: { en: 'Spark', zh: '电球', zhTw: '電球' },
};
const castOnCrit: GemDefinition = {
  ...active, id: 'poe2_castoncriticalstrike', isAuraOrBuff: true, spiritReservation: 100,
  tags: ['buff', 'meta', 'persistent', 'trigger'],
  name: { en: 'Cast on Critical', zh: '暴击时施放', zhTw: '暴擊時施放' },
};
const catalog = [active, support, supportTwo, bonestorm, fireball, spark, castOnCrit];
let gemsForGame = catalog;
const store = {
  build: createEmptyBuild('poe2'), calc: createEmptyCalcOutput(createEmptyBuild('poe2')),
  locale: 'zh-CN' as Locale, updateGem: vi.fn(), toggleSkillGroup: vi.fn(),
};
const storage = new Map<string, string>();
beforeEach(() => {
  vi.clearAllMocks();
  storage.clear();
  vi.stubGlobal('window', { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } });
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  hooks.values = [];
  hooks.effects = [];
  gemsForGame = catalog;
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
  value?: number | string;
  addRequest?: { category: 'active' | 'support'; nonce: number } | null;
  onConsumeAddRequest?: (nonce: number) => void;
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

  it('opens the picker in explicit add mode when clicking an empty socket and resets prior replace target', () => {
    const initial = render();
    initial.get('poe2-empty-support-socket').props.onClick!();
    const afterClick = render();
    const pickerEl = afterClick.all.find(el => el.type === GemSearchPicker)!;
    expect(pickerEl.props.addRequest).toMatchObject({ category: 'support', nonce: 1 });

    // Exercise GemSearchPicker directly: set a replace target, then trigger addRequest from empty socket
    const onAddOrReplaceGem = vi.fn();
    hooks.values = [];
    hooks.effects = [];
    const renderPicker = (addRequest: { category: 'active' | 'support'; nonce: number } | null) => {
      hooks.cursor = 0;
      const tree = GemSearchPicker({
        build: store.build,
        groupId: 'main',
        gemsCatalog: catalog,
        locale: 'zh-CN',
        globalQuery: '',
        hasActiveGem: true,
        socketedSupports: [{ instance: store.build.skills[0]!.gems[0]!, def: support }],
        addRequest,
        onAddOrReplaceGem,
      });
      for (const eff of hooks.effects.splice(0)) eff();
      const all = elements(tree);
      return { all, find: (id: string) => all.filter(el => el.props['data-testid'] === id) };
    };
    let p = renderPicker(null);
    p.find('gem-picker-toggle-btn')[0]!.props.onClick!();
    p = renderPicker(null);
    p.find('gem-picker-sort-dps-toggle')[0]!.props.onClick!();
    p = renderPicker(null);
    const replaceSelect = p.find('gem-picker-target-select')[0]!;
    replaceSelect.props.onChange!({ target: { value: 's' } });
    p = renderPicker(null);
    expect(p.find('gem-picker-target-select')[0]!.props.value).toBe('s');

    // Empty socket addRequest must clear replaceInstanceId, open in support add mode, and consume the nonce
    const onConsumeAddRequest = vi.fn();
    hooks.values = [];
    hooks.effects = [];
    const renderPickerWithConsume = (addRequest: { category: 'active' | 'support'; nonce: number } | null) => {
      hooks.cursor = 0;
      const tree = GemSearchPicker({
        build: store.build,
        groupId: 'main',
        gemsCatalog: catalog,
        locale: 'zh-CN',
        globalQuery: '',
        hasActiveGem: true,
        socketedSupports: [{ instance: store.build.skills[0]!.gems[0]!, def: support }],
        addRequest,
        onConsumeAddRequest,
        onAddOrReplaceGem,
      });
      for (const eff of hooks.effects.splice(0)) eff();
      const all = elements(tree);
      return { all, find: (id: string) => all.filter(el => el.props['data-testid'] === id) };
    };
    let pc = renderPickerWithConsume(null);
    pc.find('gem-picker-toggle-btn')[0]!.props.onClick!();
    pc = renderPickerWithConsume(null);
    pc.find('gem-picker-sort-dps-toggle')[0]!.props.onClick!();
    pc = renderPickerWithConsume(null);
    pc.find('gem-picker-target-select')[0]!.props.onChange!({ target: { value: 's' } });
    pc = renderPickerWithConsume(null);
    expect(pc.find('gem-picker-target-select')[0]!.props.value).toBe('s');

    pc = renderPickerWithConsume({ category: 'support', nonce: 1 });
    expect(onConsumeAddRequest).toHaveBeenCalledWith(1);
    pc = renderPickerWithConsume(null);
    expect(pc.find('gem-picker-target-select')[0]!.props.value).toBe('');
    const option = pc.find('gem-picker-option').find(el => text(el).includes('次选辅助'))!;
    option.props.onClick!();
    expect(onAddOrReplaceGem).toHaveBeenCalledWith(supportTwo, undefined);

    // Repeated empty-socket click on the same mounted picker instance (nonce 2) must reopen cleanly
    pc = renderPickerWithConsume(null);
    expect(pc.find('gem-picker-dropdown')).toHaveLength(0);
    pc = renderPickerWithConsume({ category: 'support', nonce: 2 });
    expect(onConsumeAddRequest).toHaveBeenCalledWith(2);
    pc = renderPickerWithConsume(null);
    expect(pc.find('gem-picker-dropdown')).toHaveLength(1);

    // Consuming in SkillsTab clears addRequest and advances nonce monotonically on repeated clicks
    hooks.values = [];
    hooks.effects = [];
    render().get('poe2-empty-support-socket').props.onClick!();
    const withReq = render();
    const skillsPicker = withReq.all.find(el => el.type === GemSearchPicker)!;
    expect(skillsPicker.props.addRequest).toMatchObject({ category: 'support', nonce: 1 });
    skillsPicker.props.onConsumeAddRequest!(1);
    const afterConsume = render();
    expect(afterConsume.all.find(el => el.type === GemSearchPicker)!.props.addRequest).toBeNull();
    // Clicking the empty socket again in the same group must issue nonce 2 (never repeat 1)
    afterConsume.get('poe2-empty-support-socket').props.onClick!();
    const secondReq = render();
    expect(secondReq.all.find(el => el.type === GemSearchPicker)!.props.addRequest).toMatchObject({ category: 'support', nonce: 2 });
    secondReq.all.find(el => el.type === GemSearchPicker)!.props.onConsumeAddRequest!(2);
    const afterSecondConsume = render();
    expect(afterSecondConsume.all.find(el => el.type === GemSearchPicker)!.props.addRequest).toBeNull();
    // Switching to classic and back keeps addRequest null
    afterSecondConsume.get('poe2-skills-view-classic').props.onClick!();
    const classicView = render();
    expect(classicView.all.find(el => el.type === GemSearchPicker)!.props.addRequest).toBeNull();
    classicView.get('poe2-skills-view-game').props.onClick!();
    expect(render().all.find(el => el.type === GemSearchPicker)!.props.addRequest).toBeNull();
  });

  it('aligns header edits to the active selector when earlier actives are disabled or meta skills', () => {
    // Case A: disabled Bonestorm + Fireball + Spark, selector on #2 Spark
    store.build.skills = [{
      id: 'multi', label: '', enabled: true, mainActiveSkillIndex: 2, gems: [
        { gemId: bonestorm.id, instanceId: 'bs', level: 10, quality: 0, enabled: false },
        { gemId: fireball.id, instanceId: 'fb', level: 15, quality: 0, enabled: true },
        { gemId: spark.id, instanceId: 'sp', level: 12, quality: 0, enabled: true },
      ],
    }];
    const caseA = render();
    const headerLevelA = caseA.all.find(el => el.props.max === 40)!;
    expect(headerLevelA.props.value).toBe(12);
    headerLevelA.props.onChange!({ target: { value: '27' } });
    expect(store.updateGem).toHaveBeenCalledWith('multi', 'sp', { level: 27 });

    // Case B: Cast on Critical (meta/buff) first + Fireball second, selector #1 Fireball
    store.updateGem.mockClear();
    store.build.skills = [{
      id: 'meta', label: '', enabled: true, mainActiveSkillIndex: 1, gems: [
        { gemId: castOnCrit.id, instanceId: 'coc', level: 18, quality: 0, enabled: true },
        { gemId: fireball.id, instanceId: 'fb2', level: 14, quality: 0, enabled: true },
      ],
    }];
    const caseB = render();
    const headerLevelB = caseB.all.find(el => el.props.max === 40)!;
    expect(headerLevelB.props.value).toBe(14);
    headerLevelB.props.onChange!({ target: { value: '20' } });
    expect(store.updateGem).toHaveBeenCalledWith('meta', 'fb2', { level: 20 });
    expect(caseB.find('socketed-gem-row')).toHaveLength(2);
  });

  it.each([
    ['TriggeredCraterFromEnduranceChargePlayer', 'Crater', '陨坑', '隕石坑'],
    ['TriggeredBoneShrapnelOnPinPlayer', 'Bone Shrapnel Explosion', '钙质碎片爆破', '骨片爆炸'],
    ['TriggeredAcceleratedGrowthOnDrenchPlayer', 'Accelerated Growth', '迅猛绽放', '飛速生長'],
    ['TriggeredElementalDischargeOnConsumeIgnitePlayer', 'Elemental Discharge', '元素解放', '元素解放'],
  ] as const)('renders item-only triggered skill %s, equipped gear grant, and auto group label localized in both PoE 2 views', (skillId, en, zhCn, zhTw) => {
    store.build.activeWeaponSet = 2;
    store.build.items = {
      swapHammer: {
        id: 'swapHammer',
        name: 'Fortified Hammer',
        baseName: 'Fortified Hammer',
        rarity: 'NORMAL',
        quality: 0,
        slotType: 'Weapon 1',
        implicits: [`Grants Skill: Level 18 ${en}`],
        explicits: [],
        grantedSkills: [{ skillId, level: 18, name: en }],
      },
    };
    store.build.equipped = { 'Weapon 1 Swap': 'swapHammer' };
    store.build.skills = [{
      id: 'item-grant',
      label: `Weapon 1 Swap (${en})`,
      enabled: true,
      slot: 'Weapon 1 Swap',
      weaponSets: [2],
      source: 'Item:Weapon 1 Swap:Fortified Hammer',
      gems: [
        { gemId: skillId, skillIdAttr: skillId, nameSpec: en, fromItem: true, instanceId: 'g1', level: 18, quality: 0, enabled: true },
        { gemId: support.id, instanceId: 's1', level: 1, quality: 0, enabled: true },
      ],
    }];
    for (const [locale, expectedName] of [['en', en], ['zh-CN', zhCn], ['zh-TW', zhTw]] as const) {
      store.locale = locale;
      storage.set(POE2_SKILLS_VIEW_STORAGE_KEY, 'game');
      const gameView = render();
      const gameText = text(gameView.all[0]);
      const grantPanelText = text(gameView.get('granted-skills-panel'));
      expect(gameText).toContain(expectedName);
      expect(gameText).not.toContain(skillId);
      expect(grantPanelText).toContain(expectedName);
      const gameInput = gameView.all.find(el => el.type === 'input' && typeof el.props.value === 'string' && el.props.value.includes(expectedName));
      expect(gameInput).toBeDefined();
      if (locale !== 'en') {
        expect(grantPanelText).not.toContain(en);
        expect(String(gameInput?.props.value)).not.toContain('Weapon 1 Swap');
        expect(String(gameInput?.props.value)).not.toContain(en);
      }

      storage.set(POE2_SKILLS_VIEW_STORAGE_KEY, 'classic');
      const classicView = render();
      const classicText = text(classicView.all[0]);
      expect(classicView.find('socketed-gem-row')).toHaveLength(2);
      expect(classicText).toContain(expectedName);
      expect(classicText).not.toContain(skillId);
      const classicInput = classicView.all.find(el => el.type === 'input' && typeof el.props.value === 'string' && el.props.value.includes(expectedName));
      expect(classicInput).toBeDefined();
      if (locale !== 'en') {
        expect(String(classicInput?.props.value)).not.toContain('Weapon 1 Swap');
        expect(String(classicInput?.props.value)).not.toContain(en);
      }
    }
  });

  it.each(['Spark', 'Weapon 1 Swap (Spark)'] as const)('preserves custom group label %s matching another gem across blur, re-edit and XML round-trip', async (customLabel) => {
    const { buildToPobXml, xmlToBuild } = await import('@webpob/codec');
    const updateSkillGroup = vi.fn((groupId: string, patch: { label?: string }) => {
      store.build = {
        ...store.build,
        skills: store.build.skills.map(g => (g.id === groupId ? { ...g, ...patch } : g)),
      };
    });
    Object.assign(store, { updateSkillGroup });

    for (const viewMode of ['game', 'classic'] as const) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        hooks.values = [];
        hooks.effects = [];
        store.locale = locale;
        storage.set(POE2_SKILLS_VIEW_STORAGE_KEY, viewMode);
        store.build = createEmptyBuild('poe2');
        store.build.activeWeaponSet = 2;
        store.build.skills = [{
          id: 'item-grant',
          label: 'Weapon 1 Swap (Crater)',
          enabled: true,
          slot: 'Weapon 1 Swap',
          weaponSets: [2],
          source: 'Item:Weapon 1 Swap:Fortified Hammer',
          gems: [
            {
              gemId: 'TriggeredCraterFromEnduranceChargePlayer',
              skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer',
              nameSpec: 'Crater',
              fromItem: true,
              instanceId: 'g1',
              level: 18,
              quality: 0,
              enabled: true,
            },
          ],
        }];

        const findNameInput = () =>
          render().all.find(el => el.type === 'input' && typeof el.props.onBlur === 'function')!;

        // 1. Focus, rename to `Spark` (or `Weapon 1 Swap (Spark)`), and blur
        findNameInput().props.onFocus?.({ currentTarget: { getBoundingClientRect: () => ({}) } });
        findNameInput().props.onChange!({ target: { value: customLabel } });
        findNameInput().props.onBlur!();

        // 2. Blurred display value in Chinese must remain verbatim `customLabel` (not `电球` / `電球`)
        const afterBlurInput = findNameInput();
        expect(afterBlurInput.props.value).toBe(customLabel);

        // 3. Focus again, append ` + 2`, blur, and verify stored value + XML round-trip
        afterBlurInput.props.onFocus?.({ currentTarget: { getBoundingClientRect: () => ({}) } });
        const focusedAgain = findNameInput();
        expect(focusedAgain.props.value).toBe(customLabel);
        focusedAgain.props.onChange!({ target: { value: `${focusedAgain.props.value} + 2` } });
        findNameInput().props.onBlur!();

        expect(store.build.skills[0]!.label).toBe(`${customLabel} + 2`);
        const restored = xmlToBuild(buildToPobXml(store.build));
        expect(restored.skills[0]!.label).toBe(`${customLabel} + 2`);
      }
    }
  });
});

describe('PoE 2 item-granted skill groups', () => {
  it.each([
    ['en', 'Impaling Blade'],
    ['zh-CN', '穿刺之刃'],
    ['zh-TW', '穿刺利刃'],
  ] as const)('renders the imported level-17 Impaling Blade group in %s', (locale, title) => {
    const activeId = 'poe2_triggeredimpalingbladeonstun';
    const supportIds = ['poe2_heftsupport', 'poe2_heavyswingsupport', 'poe2_magnifiedareasupporttwo', 'poe2_brutalitysupporttwo'];
    const ids = [activeId, ...supportIds];
    const catalogIds = [activeId, supportIds[0], 'poe2_meleephysicaldamagesupport', ...supportIds.slice(2)];
    const payload = JSON.parse(readFileSync(new URL('../../../public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload;
    gemsForGame = registerGemsData('poe2', payload).filter(entry => catalogIds.includes(entry.id));
    store.build.tree.treeVersion = '1_0';
    store.locale = locale;
    const group = {
      id: 'fourth', label: 'Impaling Blade', enabled: true,
      gems: ids.map((gemId, index) => ({ gemId, instanceId: String(index), level: index === 0 ? 17 : 1, quality: 0, enabled: true })),
    };
    store.build.skills = [group];
    const { primary, supports } = partitionPoe2SkillGroupGems(group, gemsForGame);
    expect(primary?.instance).toMatchObject({ gemId: activeId, level: 17 });
    expect(supports.map(entry => entry.instance.gemId)).toEqual(supportIds);
    expect(supports[1]?.def.name.en).toBe('Heavy Swing');
    expect(formatSkillGroupLabel(group.label, 4, locale, { game: 'poe2', group })).toBe(title);
    expect(poe2SocketName(primary!.def, locale)).toBe(title);

    const view = render();
    const card = elements(view.get('skill-group-card'));
    expect(card.find(el => el.type === 'input' && el.props.onBlur)?.props.value).toBe(title);
    expect(view.find('poe2-empty-primary-socket')).toHaveLength(0);
    const socketIcon = elements(view.get('poe2-socket-track')).find(el => el.type === GemIcon);
    expect(socketIcon?.props.gemId).toBe(activeId);
    const icons = JSON.parse(readFileSync(new URL('../../../public/data/gem-icons/poe2.json', import.meta.url), 'utf8')) as GemIconCatalog;
    expect(resolveGemIcon(icons, 'poe2', socketIcon!.props.gemId!)).toBe('/data/gem-icons/art/8e5e87832693465f5004a039.png');
  });
});
