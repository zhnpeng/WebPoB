import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { Build, GemDefinition, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { uiText } from '@webpob/i18n';
import { GemSearchPicker, SkillsTab } from '../components/SkillsTab';
import { GemEngravingPanel } from '../components/GemEngravingPanel';
import { GEM_ENGRAVING_NEW_GROUP_ID, GEM_ENGRAVING_TEST_IDS, type GemEngravingPanelProps } from './gemEngravingContract';
import { searchGemsCatalog } from './gemSearch';
import { createEmptyCalcOutput } from './emptyCalcOutput';

// Exercise real component handlers and post-render effects in Node, including
// the render before a game-change effect can clear the previous selection.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as Array<() => void>, dirty: false }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    const slots = hooks.slots;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], (next: any) => {
      const value = typeof next === 'function' ? next(slots[index]) : next;
      if (!Object.is(value, slots[index])) { slots[index] = value; hooks.dirty = true; }
    }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks.slots[index] = { deps, value: factory() };
    return hooks.slots[index].value;
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const index = hooks.cursor++;
    const slots = hooks.slots;
    const previous = slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      slots[index] = { deps, cleanup: previous?.cleanup };
      hooks.effects.push(() => { previous?.cleanup?.(); slots[index].cleanup = effect(); });
    }
  },
}));
vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn(async () => ({})), rankSupportGemsInWorker: vi.fn(async () => []) }));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  getGemsForGame: () => props.gemsCatalog,
}));
const store = {
  build: createEmptyBuild('poe2'), locale: 'en' as Locale,
  calc: createEmptyCalcOutput(createEmptyBuild('poe2')), treeRevision: 0,
  transformBuild: vi.fn((transform: (build: Build) => Build) => { store.build = transform(store.build); }),
};
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

// Contract fixtures isolate UI behavior from the parallel search-engine track.
vi.mock('./gemSearch', async original => ({
  ...await original<typeof import('./gemSearch')>(),
  getGemClassFilterOptions: (game: string, locale: Locale) => [
    { id: 'all', label: uiText(locale, '全部流派', 'All Classes', '全部流派'), colors: [] },
    { id: game === 'poe2' ? 'Sorceress' : 'Marauder', label: uiText(locale, '元素流派', 'Elemental', '元素流派'), colors: ['blue'] },
    { id: 'Ranger', label: uiText(locale, '游侠', 'Ranger', '遊俠'), colors: ['green'] },
  ],
  resolveGemArchetypeBadge: (gem: GemDefinition, locale: Locale) => gem.game === 'poe2' && gem.uncutTier
    ? `T${gem.uncutTier} · ${uiText(locale, '长矛', 'Spear', '長矛')}` : null,
  searchGemsCatalog: vi.fn((gems: GemDefinition[], query: string, options: { classFilter: string; category: string }) => {
    const matching = query === 'missing' ? [] : gems.filter(gem => options.category === 'all' || gem.category === options.category);
    const items = options.classFilter === 'Ranger' ? [] : matching;
    return { items, totalMatched: items.length, totalActive: items.length, totalSupport: 0,
      classCounts: { all: matching.length, Sorceress: matching.length, Marauder: matching.length, Ranger: 0 }, totalAcrossClasses: matching.length };
  }),
}));

type Props = Parameters<typeof GemSearchPicker>[0];
let props: Props;
let rendered: ReactElement;
function render(flushEffects = true) {
  do {
    hooks.cursor = 0; hooks.dirty = false;
    rendered = GemSearchPicker(props);
    if (!flushEffects) break;
    for (const effect of hooks.effects.splice(0)) effect();
  } while (hooks.dirty);
}
function elements(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}
function text(node: any): string {
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (node && typeof node === 'object') return text(node.props?.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
const byId = (id: string) => elements(rendered).find(node => node.props['data-testid'] === id);
function click(id: string) { byId(id).props.onClick(); render(); }
function open() { render(); byId('gem-picker-input').props.onFocus(); render(); }
function renderSkillsTab() {
  do {
    hooks.cursor = 0; hooks.dirty = false;
    rendered = SkillsTab();
    for (const effect of hooks.effects.splice(0)) effect();
  } while (hooks.dirty);
}
const engravingPanel = () => elements(rendered).find(node => node.type === GemEngravingPanel);
const engravingProps = (): GemEngravingPanelProps => engravingPanel().props;
function openEngraving() {
  renderSkillsTab();
  byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.onFocus();
  renderSkillsTab();
}

// Mount the real child with its own hook lifetime. Closing discards its refs and
// state, while child callbacks still update the surviving SkillsTab instance.
let panelSlots: any[] | null = null;
let renderedPanel: ReactElement | undefined;
function renderSkillsIntegration() {
  let iterations = 0;
  do {
    if (++iterations > 20) throw new Error('SkillsTab integration failed to settle');
    renderSkillsTab();
    if (!engravingPanel()) {
      for (const slot of panelSlots ?? []) slot?.cleanup?.();
      panelSlots = null; renderedPanel = undefined;
      return;
    }
    const parentSlots = hooks.slots;
    hooks.slots = panelSlots ??= [];
    hooks.cursor = 0;
    try {
      renderedPanel = GemEngravingPanel(engravingProps());
      for (const effect of hooks.effects.splice(0)) effect();
    } finally {
      hooks.slots = parentSlots;
    }
  } while (hooks.dirty);
}
const panelById = (id: string) => elements(renderedPanel).find(node => node.props?.['data-testid'] === id);

beforeEach(() => {
  for (const slot of hooks.slots) slot?.cleanup?.();
  for (const slot of panelSlots ?? []) slot?.cleanup?.();
  panelSlots = null; renderedPanel = undefined;
  hooks.cursor = 0; hooks.slots = []; hooks.effects = []; hooks.dirty = false;
  vi.clearAllMocks();
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const build = createEmptyBuild('poe2');
  build.classId = 'Sorceress';
  const gem = { id: 'synthetic', game: 'poe2', name: { en: 'Test skill', zh: '测试技能', zhTw: '測試技能' },
    category: 'active', color: 'blue', tags: [], stats: [], uncutTier: 3 } as unknown as GemDefinition;
  props = { build, groupId: '1', gemsCatalog: [gem], locale: 'en', globalQuery: '', hasActiveGem: false, socketedSupports: [], onAddOrReplaceGem: vi.fn() };
  store.build = { ...build, skills: [], mainSkillGroupId: '' };
  store.locale = 'en';
  store.calc = createEmptyCalcOutput(store.build);
});

describe('SkillsTab class filter UI', () => {
  it('defers search and compatibility checks until open, including global query changes', () => {
    const evaluateCandidate = vi.fn(() => ({
      kind: 'compatible' as const, ok: true, typeCompatible: true, activeSkillNames: ['Test skill'],
    }));
    props.hasActiveGem = true;
    props.supportAnalysis = {
      hasActiveSkills: true, activeSkillDefs: [props.gemsCatalog[0]!], socketedStatusByInstanceId: new Map(), evaluateCandidate,
    };
    props.gemsCatalog.push({ ...props.gemsCatalog[0]!, id: 'support', category: 'support' });
    render();
    props.globalQuery = 'test';
    render();
    expect(searchGemsCatalog).not.toHaveBeenCalled();
    expect(evaluateCandidate).not.toHaveBeenCalled();
    click('gem-picker-toggle-btn');
    expect(searchGemsCatalog).toHaveBeenCalledWith(props.gemsCatalog, 'test', expect.objectContaining({ category: 'support' }));
    expect(evaluateCandidate).toHaveBeenCalledOnce();
    click('gem-picker-toggle-btn');
    props.globalQuery = '';
    render();
    expect(searchGemsCatalog).toHaveBeenCalledOnce();
    expect(evaluateCandidate).toHaveBeenCalledOnce();
  });

  it.each([1, 2])('starts at the first option and advances on ArrowDown (%i presses)', presses => {
    props.gemsCatalog.push({ ...props.gemsCatalog[0]!, id: 'second' });
    render();
    for (let i = 0; i < presses; i++) {
      byId('gem-picker-input').props.onKeyDown({ key: 'ArrowDown', preventDefault: vi.fn() });
      render();
    }
    byId('gem-picker-input').props.onKeyDown({ key: 'Enter', preventDefault: vi.fn() });
    expect(props.onAddOrReplaceGem).toHaveBeenCalledWith(props.gemsCatalog[presses - 1], undefined);
  });

  it('defaults to all, renders counts/current class and toggles a selected pill off without blurring', () => {
    open();
    expect(byId('gem-picker-class-bar').props.className).toContain('flex-wrap');
    expect(byId('gem-picker-class-bar').props.className).toContain('max-w-full');
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
    const current = byId('gem-picker-class-Sorceress');
    expect(current.props['data-current-class']).toBe('true');
    expect(current.props.title).toContain('Current build class');
    expect(text(current)).toContain('★');
    expect(text(current)).toContain('1');
    expect(byId('gem-picker-class-Ranger').props['data-current-class']).toBeUndefined();
    const preventDefault = vi.fn(); current.props.onMouseDown({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    click('gem-picker-class-Sorceress');
    expect(byId('gem-picker-class-Sorceress').props['aria-pressed']).toBe(true);
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, '', expect.objectContaining({ classFilter: 'Sorceress', game: 'poe2', category: 'active' }));
    click('gem-picker-class-Sorceress');
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
  });

  it('falls back synchronously on cross-game options and clears selection after the game change', () => {
    open(); click('gem-picker-class-Sorceress');
    props = { ...props, build: { ...props.build, game: 'poe1', classId: 'Marauder' } };
    render(false);
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
    expect(byId('gem-picker-class-Marauder').props['data-current-class']).toBe('true');
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, '', expect.objectContaining({ classFilter: 'all', game: 'poe1' }));
    render();
    props = { ...props, build: { ...props.build, game: 'poe2' } }; render(false);
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
  });

  it('resets a shared class ID when the game changes', () => {
    open(); click('gem-picker-class-Ranger');
    props = { ...props, build: { ...props.build, game: 'poe1' } }; render(false);
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
    render();
    expect(byId('gem-picker-class-all').props['aria-pressed']).toBe(true);
  });

  it('resets keyboard highlighting after class changes', () => {
    props.gemsCatalog.push({ ...props.gemsCatalog[0]!, id: 'second' });
    open();
    byId('gem-picker-input').props.onKeyDown({ key: 'ArrowDown', preventDefault: vi.fn() }); render();
    click('gem-picker-class-Sorceress');
    byId('gem-picker-input').props.onKeyDown({ key: 'Enter', preventDefault: vi.fn() });
    expect(props.onAddOrReplaceGem).toHaveBeenCalledWith(props.gemsCatalog[0], undefined);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders localized %s placeholders, badges and empty recovery', locale => {
    props.locale = locale; open();
    expect(byId('gem-picker-input').props.placeholder).toBe(uiText(locale,
      '+ 选择主动技能（名称 / 职业 / 标签）...', '+ Select active skill gem (name / class / tag)...', '+ 選擇主動技能（名稱 / 職業 / 標籤）...'));
    expect(byId('gem-picker-class-Sorceress').props.title).toContain(uiText(locale, '当前构筑职业', 'Current build class', '目前流派職業'));
    expect(text(byId('gem-picker-archetype-badge'))).toBe(`T3 · ${uiText(locale, '长矛', 'Spear', '長矛')}`);
    expect(byId('gem-picker-archetype-badge').props.className).toContain('max-w-full');
    click('gem-picker-class-Ranger');
    expect(text(rendered)).toContain(uiText(locale,
      '未找到匹配的技能宝石，可尝试技能名称、职业流派或标签关键词', 'No matching gems found. Try skill name, class/archetype, or tag keywords.', '未找到匹配的技能寶石，可嘗試技能名稱、職業流派或標籤關鍵字'));
    expect(text(byId('gem-picker-reset-class-btn'))).toBe(uiText(locale, '在「全部流派」中查看 1 个结果', 'Show 1 matches in All Classes', '在「全部流派」中查看 1 個結果'));
    expect(text(rendered)).not.toMatch(/\[[^\]]+\|[^\]]+\]|skills\.[a-zA-Z]+/);
    click('gem-picker-reset-class-btn');
    expect(byId('gem-picker-option')).toBeDefined();
    expect(byId('gem-picker-reset-class-btn')).toBeUndefined();
    click('gem-picker-class-Ranger');
    props.globalQuery = 'missing'; render();
    expect(byId('gem-picker-reset-class-btn')).toBeUndefined();
  });

  it('omits the badge when the resolver returns null', () => {
    props.gemsCatalog = [{ ...props.gemsCatalog[0]!, game: 'poe1', uncutTier: undefined }];
    open(); expect(byId('gem-picker-option')).toBeDefined();
    expect(byId('gem-picker-archetype-badge')).toBeUndefined();
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('defaults to supports with an active gem and renders the %s support placeholder', locale => {
    props = { ...props, locale, hasActiveGem: true };
    open();
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, '', expect.objectContaining({ category: 'support' }));
    expect(byId('gem-picker-input').props.placeholder).toBe(uiText(locale,
      '+ 搜索并添加辅助宝石（名称 / 流派 / 标签）...', '+ Search & add support gems (name / class / tag)...', '+ 搜尋並新增輔助寶石（名稱 / 流派 / 標籤）...'));
  });

  it('switches categories when active gems are added or removed while retaining manual tabs otherwise', () => {
    open();
    props.hasActiveGem = true; render();
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, '', expect.objectContaining({ category: 'support' }));
    const allTab = byId('gem-picker-category-all');
    expect(allTab).toBeDefined();
    allTab.props.onClick(); render();
    props.globalQuery = 'test'; render();
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, 'test', expect.objectContaining({ category: 'all' }));
    props.hasActiveGem = false; render();
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, 'test', expect.objectContaining({ category: 'active' }));
  });

  it('switches to supports after picking an active gem and searches only on reopen', () => {
    open();
    vi.mocked(searchGemsCatalog).mockClear();
    click('gem-picker-option');
    expect(props.onAddOrReplaceGem).toHaveBeenCalledWith(props.gemsCatalog[0], undefined);
    expect(byId('gem-picker-input').props['aria-expanded']).toBe(false);
    expect(searchGemsCatalog).not.toHaveBeenCalled();
    open();
    expect(searchGemsCatalog).toHaveBeenLastCalledWith(props.gemsCatalog, '', expect.objectContaining({ category: 'support' }));
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders the catalog search placeholder in %s', locale => {
    store.locale = locale;
    renderSkillsTab();
    expect(byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.placeholder).toBe(uiText(locale,
      '搜索或按职业浏览技能宝石（名称 / 职业 / 标签）...', 'Search or browse skill gems by class (name / class / tag)...', '搜尋或按職業瀏覽技能寶石（名稱 / 職業 / 標籤）...'));
    expect(text(byId(GEM_ENGRAVING_TEST_IDS.toggleBtn))).toContain(uiText(locale, '技能图鉴', 'Skill Catalog', '技能圖鑑'));
  });

  it('opens on focus or typing, synchronizes the controlled query, and closes on Escape or panel close', () => {
    renderSkillsTab();
    expect(engravingPanel()).toBeUndefined();
    openEngraving();
    expect(engravingPanel()).toBeDefined();
    expect(byId(GEM_ENGRAVING_TEST_IDS.toggleBtn).props['aria-expanded']).toBe(true);
    engravingProps().onClose(); renderSkillsTab();
    expect(engravingPanel()).toBeUndefined();
    byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.onChange({ target: { value: 'Arc' } }); renderSkillsTab();
    expect(engravingProps().query).toBe('Arc');
    engravingProps().onQueryChange('Spark'); renderSkillsTab();
    expect(byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.value).toBe('Spark');
    const blur = vi.fn();
    byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.onKeyDown({ key: 'Escape', currentTarget: { blur } }); renderSkillsTab();
    expect(blur).toHaveBeenCalledOnce();
    expect(engravingPanel()).toBeUndefined();
  });

  it('toggles the panel from the catalog button', () => {
    renderSkillsTab();
    byId(GEM_ENGRAVING_TEST_IDS.toggleBtn).props.onClick(); renderSkillsTab();
    expect(engravingPanel()).toBeDefined();
    byId(GEM_ENGRAVING_TEST_IDS.toggleBtn).props.onClick(); renderSkillsTab();
    expect(engravingPanel()).toBeUndefined();
    expect(byId(GEM_ENGRAVING_TEST_IDS.toggleBtn).props['aria-expanded']).toBe(false);
  });

  it.each(['poe1', 'poe2'] as const)('inspects a socketed %s gem with its level, quality and group', game => {
    props.gemsCatalog[0] = { ...props.gemsCatalog[0]!, game };
    store.build = { ...store.build, game, skills: [{ id: 'existing', label: 'Main', enabled: true,
      gems: [{ instanceId: 'socketed', gemId: 'synthetic', level: 17, quality: 12, enabled: true }] }] };
    renderSkillsTab();
    const button = byId(GEM_ENGRAVING_TEST_IDS.inspectSocketedBtn);
    expect(button.props['data-gem-id']).toBe('synthetic');
    button.props.onClick(); renderSkillsTab();
    expect(engravingProps().inspectTarget).toEqual({ gemId: 'synthetic', level: 17, quality: 12, targetGroupId: 'existing', nonce: expect.any(Number) });
  });

  it.each(['poe1', 'poe2'] as const)('preserves a new top search after inspect, close and real panel remount in %s', async game => {
    const actualSearch = await vi.importActual<typeof import('./gemSearch')>('./gemSearch');
    const searchMock = vi.mocked(searchGemsCatalog);
    const previousSearch = searchMock.getMockImplementation()!;
    searchMock.mockImplementation(actualSearch.searchGemsCatalog);
    try {
      const oldGem = { ...props.gemsCatalog[0]!, game };
      const arc = { ...oldGem, id: 'arc', name: { en: 'Arc', zh: '电弧', zhTw: '電弧' } };
      props.gemsCatalog = [oldGem, arc];
      store.build = { ...store.build, game, classId: game === 'poe1' ? 'Marauder' : 'Sorceress',
        skills: [{ id: 'existing', label: 'Main', enabled: true,
          gems: [{ instanceId: 'socketed', gemId: oldGem.id, level: 17, quality: 12, enabled: true }] }] };

      // Each route must expire the request before a fresh browse/search session.
      for (const closeVia of ['panel', 'toggle', 'escape', 'typing'] as const) {
        renderSkillsIntegration();
        byId(GEM_ENGRAVING_TEST_IDS.inspectSocketedBtn).props.onClick(); renderSkillsIntegration();
        expect(panelById(GEM_ENGRAVING_TEST_IDS.detailCard).props['data-gem-id']).toBe(oldGem.id);
        expect(panelById(GEM_ENGRAVING_TEST_IDS.detailLevelInput).props.value).toBe(17);
        expect(engravingProps().inspectTarget?.gemId).toBe(oldGem.id);
        const previousPanelSlots = panelSlots;
        if (closeVia === 'panel') panelById(GEM_ENGRAVING_TEST_IDS.closeBtn).props.onClick();
        if (closeVia === 'toggle') byId(GEM_ENGRAVING_TEST_IDS.toggleBtn).props.onClick();
        if (closeVia === 'escape') byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.onKeyDown({ key: 'Escape', currentTarget: { blur: vi.fn() } });
        if (closeVia !== 'typing') {
          renderSkillsIntegration();
          expect(engravingPanel()).toBeUndefined();
          expect(panelSlots).toBeNull();
        }
        byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.onChange({ target: { value: 'Arc' } });
        renderSkillsIntegration();
        expect(engravingProps().inspectTarget).toBeNull();
        expect(engravingProps().query).toBe('Arc');
        expect(byId(GEM_ENGRAVING_TEST_IDS.topSearchInput).props.value).toBe('Arc');
        expect(panelById(GEM_ENGRAVING_TEST_IDS.detailCard).props['data-gem-id']).toBe(arc.id);
        if (closeVia !== 'typing') expect(panelSlots).not.toBe(previousPanelSlots);
        renderSkillsIntegration();
        expect(engravingProps().query).toBe('Arc');
        panelById(GEM_ENGRAVING_TEST_IDS.closeBtn).props.onClick(); renderSkillsIntegration();
      }
    } finally {
      searchMock.mockImplementation(previousSearch);
    }
  });

  it.each(['poe1', 'poe2'] as const)('equips a new %s group, appends to an existing group, and preserves the main skill', game => {
    store.build = { ...store.build, game };
    store.locale = 'zh-CN';
    openEngraving();
    const gem = { ...props.gemsCatalog[0]!, game };
    engravingProps().onEquipGem({ gem, level: 18, quality: 20, targetGroupId: GEM_ENGRAVING_NEW_GROUP_ID }); renderSkillsTab();
    const group = store.build.skills[0]!;
    expect(group).toMatchObject({ label: '测试技能', enabled: true, includeInFullDps: false,
      gems: [{ gemId: gem.id, level: 18, quality: 20, enabled: true }] });
    expect(store.build.mainSkillGroupId).toBe(group.id);
    engravingProps().onEquipGem({ gem, level: 7, quality: 5, targetGroupId: group.id }); renderSkillsTab();
    expect(store.build.skills).toHaveLength(1);
    expect(store.build.skills[0]!.gems[1]).toMatchObject({ gemId: gem.id, level: 7, quality: 5, enabled: true });
    expect(store.build.skills[0]!.gems[1]!.instanceId).not.toBe(group.gems[0]!.instanceId);
    expect(group.gems).toHaveLength(1);
    engravingProps().onEquipGem({ gem, level: 1, quality: 0, targetGroupId: GEM_ENGRAVING_NEW_GROUP_ID }); renderSkillsTab();
    expect(store.build.skills).toHaveLength(2);
    expect(store.build.mainSkillGroupId).toBe(group.id);
  });

  it('uses the latest build when the target group disappeared before equip', () => {
    store.build.skills = [{ id: 'removed', label: 'Old', enabled: true, gems: [] }];
    openEngraving();
    const equip = engravingProps().onEquipGem;
    store.build = { ...store.build, skills: [], mainSkillGroupId: 'removed' };
    equip({ gem: props.gemsCatalog[0]!, level: 1, quality: 0, targetGroupId: 'removed' });
    expect(store.build.skills).toHaveLength(1);
    expect(store.build.mainSkillGroupId).toBe(store.build.skills[0]!.id);
    expect(store.build.mainSkillGroupId).not.toBe('removed');
  });

  it.each([
    { label: 'Empty group', empty: true, category: 'active', expected: '测试技能' },
    { label: '', empty: false, category: 'active', expected: '测试技能' },
    { label: 'Custom label', empty: false, category: 'active', expected: 'Custom label' },
    { label: 'Support group', empty: true, category: 'support', expected: 'Support group' },
  ] as const)('sets an appropriate existing group label: $label / $category', ({ label, empty, category, expected }) => {
    store.locale = 'zh-CN';
    store.build.skills = [{ id: 'existing', label, enabled: true, gems: empty ? [] : [
      { instanceId: 'old', gemId: 'synthetic', enabled: true, level: 1, quality: 0 },
    ] }];
    openEngraving();
    engravingProps().onEquipGem({ gem: { ...props.gemsCatalog[0]!, category }, level: 1, quality: 0, targetGroupId: 'existing' });
    expect(store.build.skills[0]!.label).toBe(expected);
  });
});
