import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GemDefinition, SkillGroup } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { GemIcon } from '../../components/GemIcon';
import { Poe2GemTooltipCard, Poe2GemTooltipPortal } from '../../components/poe2/Poe2GemTooltip';
import {
  computePoe2SupportGemCapacity, formatPoe2SkillDamageReadout, formatPoe2SupportCapacityLabels,
  partitionPoe2SkillGroupGems, POE2_SKILLS_VIEW_STORAGE_KEY, readPoe2SkillsViewMode,
  resolvePoe2SkillSourceKind, writePoe2SkillsViewMode,
} from './poe2SkillsUiModel';

function gem(id: string, color: GemDefinition['color'], extra: Partial<GemDefinition> = {}): GemDefinition {
  return {
    id, game: 'poe2', category: 'support', name: { en: id, zh: '测试', zhTw: '測試' },
    color, tags: [], stats: [], modFlags: 0, keywordFlags: 0, ...extra,
  };
}

function group(...ids: string[]): SkillGroup {
  return {
    id: 'group', label: '', enabled: true,
    gems: ids.map((gemId, i) => ({ instanceId: String(i), gemId, enabled: true, level: 1, quality: 0 })),
  };
}

const spell = gem('spell', 'blue', { category: 'active', altIds: ['spellAlias'] });
const attack = gem('attack', 'green', { category: 'active' });
const catalog = [
  spell, attack, gem('red', 'red'), gem('green', 'green', { attrWeights: [0, 0, 0] }),
  gem('blue', 'blue'), gem('dual', 'red', { attrWeights: [0, 60, 40], altIds: ['alias', 'secondAlias'] }),
  gem('white', 'white'),
];

describe('PoE 2 support capacity', () => {
  it('counts a dual support once overall and once per required attribute', () => {
    const skills = [group('red', 'green', 'blue', 'secondAlias', 'white', 'spell', 'unknown'), group('red')];
    const result = computePoe2SupportGemCapacity({ ...createEmptyBuild('poe2'), skills }, catalog, { str: 135, dex: 95, int: 40 });
    expect(result).toEqual({
      str: { used: 2, cap: 27, exceeded: false },
      dex: { used: 2, cap: 19, exceeded: false },
      int: { used: 2, cap: 8, exceeded: false },
      totalUsed: 6,
    });
  });

  it('skips disabled instances and groups, floors caps and only warns above the limit', () => {
    const enabled = group('red', 'green', 'green', 'blue');
    enabled.gems[3]!.enabled = false;
    const skills = [enabled, { ...group('red', 'dual'), enabled: false }];
    expect(computePoe2SupportGemCapacity({ ...createEmptyBuild('poe2'), skills }, catalog, { str: 5, dex: 9, int: 4 })).toEqual({
      str: { used: 1, cap: 1, exceeded: false },
      dex: { used: 2, cap: 1, exceeded: true },
      int: { used: 0, cap: 0, exceeded: false },
      totalUsed: 3,
    });
  });

  it('normalizes invalid attributes to zero', () => {
    const build = { ...createEmptyBuild('poe2'), skills: [group('red', 'dual')] };
    const result = computePoe2SupportGemCapacity(build, catalog, { str: -10, dex: NaN, int: Infinity });
    for (const slot of [result.str, result.dex, result.int]) expect(slot).toEqual({ used: 1, cap: 0, exceeded: true });
  });
});

describe('PoE 2 socket rows', () => {
  it('indexes actives separately and retains original indices, order and disabled sockets', () => {
    const row = group('alias', 'spellAlias', 'unknown', 'red', 'attack', 'spell');
    row.mainActiveSkillIndex = 2;
    row.gems[0]!.enabled = false;
    const result = partitionPoe2SkillGroupGems(row, catalog);
    expect(result.primary).toEqual({ instance: row.gems[4], def: attack, index: 4 });
    expect(result.extraActives.map(x => x.index)).toEqual([1, 5]);
    expect(result.extraActives[0]?.def).toBe(spell);
    expect(result.supports.map(x => [x.def.id, x.index])).toEqual([['dual', 0], ['red', 3]]);
    expect(result.emptySupportSlots).toBe(3);
  });

  it.each([[undefined, spell], [-1, spell], [9, attack]] as const)('clamps main active %s', (mainActiveSkillIndex, expected) => {
    expect(partitionPoe2SkillGroupGems({ ...group('spell', 'attack'), mainActiveSkillIndex }, catalog).primary?.def).toBe(expected);
  });

  it.each([0, 5, 6])('preserves all %i supports without an active', count => {
    const result = partitionPoe2SkillGroupGems(group(...Array(count).fill('red')), catalog);
    expect(result.primary).toBeNull();
    expect(result.supports).toHaveLength(count);
    expect(result.emptySupportSlots).toBe(count === 0 ? 5 : 0);
  });

  it('prioritizes tree sources and distinguishes granted skills from cut gems', () => {
    const granted = gem('granted', 'white', { category: 'active' });
    const row = { ...group(), slot: 'Weapon 1' as const };
    expect(resolvePoe2SkillSourceKind(row, spell)).toBe('gem');
    expect(resolvePoe2SkillSourceKind(row, { ...granted, uncutTier: 1 })).toBe('gem');
    expect(resolvePoe2SkillSourceKind(group(), granted)).toBe('gem');
    expect(resolvePoe2SkillSourceKind(row, granted)).toBe('weapon');
    expect(resolvePoe2SkillSourceKind({ ...row, slot: 'Helmet' }, granted)).toBe('item');
    expect(resolvePoe2SkillSourceKind({ ...group(), source: 'Item:2' })).toBe('item');
    for (const slot of ['Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Set 3'] as const) {
      expect(resolvePoe2SkillSourceKind({ ...row, slot, source: 'Item:1' })).toBe('weapon');
    }
    for (const source of ['Tree:1', 'Ascendancy:2']) {
      expect(resolvePoe2SkillSourceKind({ ...row, source }, granted)).toBe('ascendancy');
    }
  });
});

describe('PoE 2 skills display', () => {
  it.each([
    ['en', 'Support Gem Capacity', 'Strength', 'Dexterity', 'Intelligence', 'Damage', 'DPS'],
    ['zh-CN', '辅助宝石上限', '力量', '敏捷', '智慧', '伤害', '每秒伤害'],
    ['zh-TW', '輔助寶石上限', '力量', '敏捷', '智慧', '傷害', '每秒傷害'],
  ] as const)('formats capacity and damage in %s', (locale, title, str, dex, int, damage, dps) => {
    expect(formatPoe2SupportCapacityLabels(locale)).toEqual({ title, str, dex, int });
    expect(formatPoe2SkillDamageReadout(12345.6, true, locale)).toEqual({ label: damage, value: '12,346', hasValue: true });
    expect(formatPoe2SkillDamageReadout(1000, undefined, locale)).toEqual({ label: dps, value: '1,000', hasValue: true });
    for (const value of [undefined, NaN, Infinity, 0, -5]) {
      expect(formatPoe2SkillDamageReadout(value, false, locale)).toEqual({ label: '', value: '—', hasValue: false });
    }
  });
});

describe('PoE 2 skills view preference', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('works in SSR and when storage access throws', () => {
    for (const value of [undefined, { get localStorage() { throw new Error('blocked'); } }]) {
      vi.stubGlobal('window', value);
      writePoe2SkillsViewMode('classic');
      expect(readPoe2SkillsViewMode()).toBe('game');
    }
  });

  it('persists either mode and ignores unknown preferences', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) } });
    expect(readPoe2SkillsViewMode()).toBe('game');
    storage.set(POE2_SKILLS_VIEW_STORAGE_KEY, 'unknown');
    expect(readPoe2SkillsViewMode()).toBe('game');
    writePoe2SkillsViewMode('classic');
    expect(storage.get('webpob_poe2_skills_view_v1')).toBe('classic');
    expect(readPoe2SkillsViewMode()).toBe('classic');
    writePoe2SkillsViewMode('game');
    expect(readPoe2SkillsViewMode()).toBe('game');
  });
});

describe('PoE 2 gem tooltip SSR', () => {
  const card = gem('fire', 'blue', {
    category: 'active', gemType: 'Spell', tags: ['Spell', 'Fire'],
    name: { en: 'Fireball', zh: '[Fireball|火球]', zhTw: '[Fireball|火球]' },
    description: { en: 'Launch a [Fireball|fireball]', zh: '发射[Fireball|火球]', zhTw: '發射[Fireball|火球]' },
    stats: ['Increased Damage'], statsZh: ['伤害提高'], statsZhTw: ['增加傷害'],
    spiritReservation: 30, castTime: 1, baseCritChance: 5, reqLevels: [1, 70],
    qualityStats: [{ template: '#% increased Damage', perQuality: 1 }],
  });

  it.each([
    ['en', 'Spell', 'Launch a fireball', 'Increased Damage', '30 Spirit', 'Incompatible', 'Quality'],
    ['zh-CN', '法术', '发射火球', '伤害提高', '30 精魂', '无法辅助', '品质'],
    ['zh-TW', '法術', '發射火球', '增加傷害', '30 精魂', '無法輔助', '品質'],
  ] as const)('localizes %s and suppresses duplicate Spirit text', (locale, role, description, stat, spiritText, notice, quality) => {
    const html = renderToStaticMarkup(createElement(Poe2GemTooltipCard, {
      gem: card, level: 20, quality: 10, locale, spiritText, effectiveQualityBadge: '+5%',
      statusNotice: { kind: 'incompatible', text: notice },
    }));
    const text = html.replace(/<[^>]*>/g, '');
    for (const field of [role, description, stat, notice, quality, '+10%', '+5%', '1.00', '5.00%', '70']) expect(text).toContain(field);
    expect(text.split(spiritText)).toHaveLength(2);
    expect(text).not.toMatch(/[\[\]|]/);
    if (locale !== 'en') expect(text).not.toMatch(/[A-Za-z]/);
    expect(html).toContain('text-rose-300');
    expect(html).toContain('width:36px');
  });

  it('localizes support conflicts even if an imported gem lacks translated fields', () => {
    const html = renderToStaticMarkup(createElement(Poe2GemTooltipCard, {
      gem: gem('unknown', 'white', { name: { en: 'EnglishName', zh: '' } }),
      level: 1, quality: 0, locale: 'zh-TW', spiritText: '[Spirit|額外精魂]',
      statusNotice: { kind: 'conflict', text: 'GemConflictKey' },
    }));
    expect(html).toContain('text-amber-300');
    const text = html.replace(/<[^>]*>/g, '');
    expect(text).not.toMatch(/[A-Za-z\[\]|]/);
    for (const field of ['未命名寶石', '輔助', '額外精魂', '寶石衝突']) expect(text).toContain(field);
  });

  it('leaves the portal out of SSR even with an anchor', () => {
    expect(renderToStaticMarkup(createElement(Poe2GemTooltipPortal, {
      gem: card, level: 1, quality: 0, locale: 'en',
      anchorRect: { left: 0, top: 0, bottom: 10, right: 10, height: 10, width: 10 },
    }))).toBe('');
  });

  it('keeps square defaults and exposes circular socket styling without changing icon identifiers', () => {
    const props = { game: 'poe2' as const, name: 'Fireball', gemId: 'fire' };
    const square = renderToStaticMarkup(createElement(GemIcon, props));
    expect(square).toContain('width:32px;height:32px');
    expect(square).not.toContain('rounded-full');
    const circle = renderToStaticMarkup(createElement(GemIcon, { ...props, shape: 'circle', size: 48, className: 'ring-1' }));
    for (const token of ['rounded-full', 'ring-1', 'width:48px;height:48px', 'data-testid="gem-icon"', 'data-game="poe2"', 'data-gem-id="fire"', 'data-icon-state="fallback"']) {
      expect(circle).toContain(token);
    }
  });
});
