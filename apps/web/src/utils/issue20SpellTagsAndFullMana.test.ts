import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, BuildConfig, CompiledGemMod, GameId, GemDefinition, Locale } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { ConfigTab } from '../components/ConfigTab';
import { SkillsTab, displayGemTags, gemRequiresFullManaCondition } from '../components/SkillsTab';
import { analyzeConfigRelevance } from './configRelevance';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { localizeGemTag } from './skillsDpsAndSpectre';

// Execute the actual rendered controls and their handlers in Node. Background
// effects are irrelevant to these synchronous config updates and stay dormant.
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: <T,>(initial: T | (() => T)) => [
    typeof initial === 'function' ? (initial as () => T)() : initial,
    vi.fn(),
  ],
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('@webpob/data', async (original) => ({
  ...await original<typeof import('@webpob/data')>(),
  getGemsForGame: (game: GameId) => catalogs[game],
}));

const catalogs: Record<GameId, GemDefinition[]> = { poe1: [], poe2: [] };
const store = {
  build: createEmptyBuild('poe2'),
  locale: 'en' as Locale,
  calc: createEmptyCalcOutput(createEmptyBuild('poe2')),
  treeRevision: 0,
  updateConfig: vi.fn((patch: Partial<BuildConfig>) => {
    store.build = { ...store.build, config: { ...store.build.config, ...patch } };
  }),
};

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const payload = JSON.parse(readFileSync(
      new URL(`../../public/data/${game}-gems.json`, import.meta.url), 'utf8',
    )) as CompactGemsPayload;
    catalogs[game] = registerGemsData(game, payload);
  }
});

beforeEach(() => {
  store.build = createEmptyBuild('poe2');
  store.calc = createEmptyCalcOutput(store.build);
  store.locale = 'en';
  vi.clearAllMocks();
});

function gem(id: string): GemDefinition {
  const found = [...catalogs.poe1, ...catalogs.poe2].find((entry) => entry.id === id);
  if (!found) throw new Error(`Missing real gem: ${id}`);
  return found;
}

function socket(build: Build, gemId: string): void {
  build.skills = [{
    id: 'main', label: 'Main', enabled: true,
    gems: [{ instanceId: 'support', gemId, level: 1, quality: 0, enabled: true }],
  }];
  build.mainSkillGroupId = 'main';
}

type ElementProps = {
  children?: ReactNode;
  'data-testid'?: string;
  checked?: boolean;
  type?: string;
  onClick?: () => void;
  onChange?: (event: { target: { checked: boolean } }) => void;
};
function elements(node: ReactNode): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (isValidElement<ElementProps>(node)) return text(node.props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function byId(node: ReactNode, id: string) {
  return elements(node).find((entry) => entry.props['data-testid'] === id);
}

const fullManaMod: CompiledGemMod = {
  name: 'Damage', type: 'MORE', value: 30, flags: 0, keywordFlags: 0,
  tags: [{ type: 'Condition', var: 'FullMana' }],
};
function synthetic(extra: Partial<GemDefinition> = {}): GemDefinition {
  return {
    id: 'test_support', game: 'poe2', name: { en: 'Test Support', zh: '测试辅助' },
    category: 'support', color: 'blue', tags: ['support'], stats: [], modFlags: 0,
    keywordFlags: 0, ...extra,
  };
}

describe('Issue #20 semantic gem tags', () => {
  it.each(['poe1', 'poe2'] as const)('retains Spell on every real %s active spell gem', (game) => {
    const spells = catalogs[game].filter((entry) => entry.category === 'active' && entry.tags.includes('spell'));
    expect(spells.length).toBeGreaterThan(0);
    for (const entry of spells) {
      expect(displayGemTags(entry.tags), entry.id).toContain('spell');
      expect(displayGemTags(entry.tags).length, entry.id).toBeLessThanOrEqual(5);
    }
  });

  it.each(['poe2_essencedrain', 'poe2_contagion'])('leads %s with localized Spell in all locales', (id) => {
    const tags = displayGemTags(gem(id).tags);
    expect(tags[0]).toBe('spell');
    expect(localizeGemTag(tags[0]!, 'zh-CN')).toBe('法术');
    expect(localizeGemTag(tags[0]!, 'zh-TW')).toBe('法術');
    socket(store.build, id);
    for (const [locale, label] of [['en', 'Spell'], ['zh-CN', '法术'], ['zh-TW', '法術']] as const) {
      store.locale = locale;
      expect(elements(SkillsTab()).some((entry) => entry.type === 'span' && text(entry) === label)).toBe(true);
    }
  });

  it('deduplicates without mutating input and preserves order within semantic tiers', () => {
    const tags = ['repeatable', 'Duration', 'custom', 'Attack', 'SPELL', 'spell', 'chaos', 'STRENGTH', 'support'];
    const original = [...tags];
    expect(displayGemTags(tags)).toEqual(['Attack', 'SPELL', 'Duration', 'chaos', 'custom']);
    expect(tags).toEqual(original);
    expect(displayGemTags(['Strength', 'DEXTERITY', 'intelligence', 'grants_active_skill', 'support'])).toEqual([]);
    expect(displayGemTags(['persistent', 'orb', 'custom', 'sustained'])).toEqual(['custom', 'persistent', 'orb', 'sustained']);
  });
});

describe('Issue #20 structured Full Mana conditions', () => {
  it.each(['poe2_zenithsupport', 'poe2_zenithsupporttwo'])('recognizes real %s', (id) => {
    expect(gemRequiresFullManaCondition(gem(id), 1)).toBe(true);
  });
  it('does not flag Swift Affliction', () => {
    expect(gemRequiresFullManaCondition(gem('poe2_swiftafflictionsupport'), 1)).toBe(false);
  });
  it('checks base, selected level, and part modifiers without activating other levels', () => {
    expect(gemRequiresFullManaCondition(synthetic({ compiledMods: [fullManaMod] }))).toBe(true);
    const scaled = synthetic({ levelScaling: { 2: { compiledMods: [fullManaMod] } } });
    expect(gemRequiresFullManaCondition(scaled, 2)).toBe(true);
    expect(gemRequiresFullManaCondition(scaled, 1)).toBe(false);
    expect(gemRequiresFullManaCondition(scaled)).toBe(false);
    expect(gemRequiresFullManaCondition(synthetic({ parts: [{ index: 1, name: 'Part', compiledMods: [fullManaMod] }] }))).toBe(true);
    const partScaled = synthetic({ parts: [{ index: 1, name: 'Part', levels: { 2: { compiledMods: [fullManaMod] } } }] });
    expect(gemRequiresFullManaCondition(partScaled, 2)).toBe(true);
    expect(gemRequiresFullManaCondition(partScaled, 1)).toBe(false);
  });
  it('ignores negated conditions, other conditions and other tag types', () => {
    for (const tags of [
      [{ type: 'Condition', var: 'FullMana', neg: true }],
      [{ type: 'Condition', var: 'FullLife' }],
      [{ type: 'ActorCondition', var: 'FullMana' }],
      undefined,
    ] as Array<CompiledGemMod['tags']>) {
      expect(gemRequiresFullManaCondition(synthetic({ compiledMods: [{ ...fullManaMod, tags }] }))).toBe(false);
    }
    expect(gemRequiresFullManaCondition(synthetic())).toBe(false);
  });
});

describe('Issue #20 Config relevance and search', () => {
  it.each(['Zenith', 'Full Mana', '天顶', '满魔力', '極盛', '滿魔力'])('finds enabled Zenith through %s', (searchQuery) => {
    socket(store.build, 'poe2_zenithsupport');
    expect(analyzeConfigRelevance(store.build, null, { searchQuery }).byId.conditionFullMana).toMatchObject({
      relevant: true, isCustomized: false, matchesSearch: true, visible: true,
    });
  });

  it.each(['gem', 'group'] as const)('ignores a disabled %s', (disabled) => {
    socket(store.build, 'poe2_zenithsupport');
    if (disabled === 'gem') store.build.skills[0]!.gems[0]!.enabled = false;
    else store.build.skills[0]!.enabled = false;
    expect(analyzeConfigRelevance(store.build, null).byId.conditionFullMana).toMatchObject({ relevant: false, visible: false });
  });

  it.each(['Full Mana', 'above 90% of maximum mana', 'Zenith', '满魔力', '滿魔力', '天顶', '極盛'])('detects %s in the build corpus', (customMods) => {
    store.build.config.customMods = customMods;
    expect(analyzeConfigRelevance(store.build, null).byId.conditionFullMana?.relevant).toBe(true);
  });

  it.each([
    { compiledMods: [fullManaMod] },
    { levelScaling: { 2: { compiledMods: [fullManaMod] } } },
    { parts: [{ index: 1, name: 'Part', compiledMods: [fullManaMod] }] },
    { parts: [{ index: 1, name: 'Part', levels: { 2: { compiledMods: [fullManaMod] } } }] },
  ] satisfies Partial<GemDefinition>[])('detects structured conditions without a name or text match: %j', (extra) => {
    const definition = synthetic(extra);
    catalogs.poe2.push(definition);
    try {
      socket(store.build, definition.id);
      expect(analyzeConfigRelevance(store.build, null).byId.conditionFullMana).toMatchObject({ relevant: true, isCustomized: false });
      for (const mod of [
        ...(definition.compiledMods ?? []),
        ...Object.values(definition.levelScaling ?? {}).flatMap((level) => level.compiledMods ?? []),
        ...(definition.parts ?? []).flatMap((part) => [
          ...(part.compiledMods ?? []),
          ...Object.values(part.levels ?? {}).flatMap((level) => level.compiledMods ?? []),
        ]),
      ]) {
        // Replace, rather than mutate, the shared test tag array.
        const previous = mod.tags;
        mod.tags = [{ type: 'Condition', var: 'FullMana', neg: true }];
        try {
          expect(analyzeConfigRelevance(store.build, null).byId.conditionFullMana?.relevant).toBe(false);
        } finally { mod.tags = previous; }
      }
    } finally { catalogs.poe2.pop(); }
  });

  it.each(['poe1', 'poe2'] as const)('keeps customized %s Full Mana visible immediately after Full Life', (game) => {
    store.build = createEmptyBuild(game);
    store.build.config.rawInputs = { conditionFullMana: true };
    const result = analyzeConfigRelevance(store.build, null);
    expect(result.byId.conditionFullMana).toMatchObject({ relevant: true, visible: true, isCustomized: true });
    const fullLifeIndex = result.controls.findIndex((control) => control.id === 'conditionFullLife');
    expect(result.controls[fullLifeIndex + 1]?.id).toBe('conditionFullMana');
  });
});

describe.each(['en', 'zh-CN', 'zh-TW'] as const)('Issue #20 rendered controls in %s', (locale) => {
  it.each(['poe1', 'poe2'] as const)('toggles the %s Config checkbox without losing sibling inputs', (game) => {
    store.locale = locale;
    store.build = createEmptyBuild(game);
    store.build.config.customMods = 'Full Mana';
    const siblings = { conditionEnemyCriticalWeakness: true, enemyCriticalWeaknessStacks: 4 };
    store.build.config.rawInputs = siblings;
    const tree = ConfigTab();
    const checkbox = byId(tree, 'config-conditionFullMana');
    expect(checkbox?.type).toBe('input');
    expect(checkbox?.props).toMatchObject({ type: 'checkbox', checked: false });
    const labels = {
      en: 'Are you on Full Mana? (>90% Mana, e.g. Zenith)',
      'zh-CN': '处于满魔力状态 (>90% 魔力 · 触发天顶等)',
      'zh-TW': '處於滿魔力狀態 (>90% 魔力・觸發極盛等)',
    };
    expect(text(tree)).toContain(labels[locale]);
    checkbox!.props.onChange!({ target: { checked: true } });
    expect(store.updateConfig).toHaveBeenLastCalledWith({ rawInputs: { ...siblings, conditionFullMana: true } });
    expect(store.build.config.rawInputs).toEqual({ ...siblings, conditionFullMana: true });
    expect(siblings).not.toHaveProperty('conditionFullMana');
    const checked = byId(ConfigTab(), 'config-conditionFullMana');
    expect(checked?.props.checked).toBe(true);
    checked!.props.onChange!({ target: { checked: false } });
    expect(store.build.config.rawInputs).toEqual({ ...siblings, conditionFullMana: false });
  });

  it.each(['poe2_zenithsupport', 'poe2_zenithsupporttwo'])('enables %s through the hint then shows the active badge', (id) => {
    store.locale = locale;
    socket(store.build, id);
    const siblings = { conditionEnemyCriticalWeakness: true, enemyCriticalWeaknessStacks: 4 };
    store.build.config.rawInputs = siblings;
    const tree = SkillsTab();
    const hint = byId(tree, 'enable-full-mana-hint');
    expect(hint?.type).toBe('button');
    expect(hint?.props.type).toBe('button');
    const labels = {
      en: ['Requires Full Mana (>90%) · Enable', 'Full Mana Active'],
      'zh-CN': ['需满魔力 (>90%) · 点击开启', '满魔力已生效'],
      'zh-TW': ['需滿魔力 (>90%)・點擊開啟', '滿魔力已生效'],
    };
    expect(text(hint)).toBe(labels[locale][0]);
    expect(byId(tree, 'full-mana-active-badge')).toBeUndefined();
    hint!.props.onClick!();
    expect(store.updateConfig).toHaveBeenLastCalledWith({ rawInputs: { ...siblings, conditionFullMana: true } });
    expect(store.build.config.rawInputs).toEqual({ ...siblings, conditionFullMana: true });
    expect(siblings).not.toHaveProperty('conditionFullMana');
    const enabled = SkillsTab();
    expect(byId(enabled, 'enable-full-mana-hint')).toBeUndefined();
    expect(text(byId(enabled, 'full-mana-active-badge'))).toBe(labels[locale][1]);
  });

  it.each(['gem', 'group', 'unrelated'] as const)('hides hints and badges for %s inactive support', (kind) => {
    store.locale = locale;
    socket(store.build, kind === 'unrelated' ? 'poe2_swiftafflictionsupport' : 'poe2_zenithsupport');
    if (kind === 'gem') store.build.skills[0]!.gems[0]!.enabled = false;
    if (kind === 'group') store.build.skills[0]!.enabled = false;
    for (const conditionFullMana of [false, true]) {
      store.build.config.rawInputs = { conditionFullMana };
      const tree = SkillsTab();
      expect(byId(tree, 'enable-full-mana-hint')).toBeUndefined();
      expect(byId(tree, 'full-mana-active-badge')).toBeUndefined();
    }
  });
});
