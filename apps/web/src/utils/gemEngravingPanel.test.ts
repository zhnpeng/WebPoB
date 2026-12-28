import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { Build, CompiledGemMod, GemDefinition, Locale } from '@webpob/core';
import { ModFlag } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { GemEngravingPanel } from '../components/GemEngravingPanel';
import { GemSearchPicker, SkillsTab } from '../components/SkillsTab';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { GEM_ENGRAVING_NEW_GROUP_ID, GEM_ENGRAVING_TEST_IDS as ids, type GemEngravingPanelProps } from './gemEngravingContract';
import { buildGemDetailViewModel, gemDisplayName, groupGemsByOfficialTier, isPublicGem, localizeWeaponRequirement, matchesEngravingSubCategory, resolveEngravingCatalogView, resolveGemPresetTarget, toRomanNumeral } from './gemEngravingModel';

// Follow the existing SkillsTab lifecycle harness: execute component handlers and
// dependency-aware effects in Node without replacing the real search/model code.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as Array<() => void>, dirty: false }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (next: any) => {
      const value = typeof next === 'function' ? next(hooks.slots[index]) : next;
      if (!Object.is(value, hooks.slots[index])) { hooks.slots[index] = value; hooks.dirty = true; }
    }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks.slots[index] = { deps, value: factory() };
    return hooks.slots[index].value;
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      hooks.slots[index] = { deps }; hooks.effects.push(effect);
    }
  },
}));
vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn(async () => ({})), rankSupportGemsInWorker: vi.fn(async () => []) }));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  getGemsForGame: () => props.gemsCatalog,
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
const store = {
  build: createEmptyBuild('poe2'), locale: 'en' as Locale,
  calc: createEmptyCalcOutput(createEmptyBuild('poe2')), treeRevision: 0,
  transformBuild: vi.fn((transform: (build: Build) => Build) => { store.build = transform(store.build); }),
  updateGem: vi.fn((groupId: string, instanceId: string, patch: Partial<Build['skills'][number]['gems'][number]>) => {
    store.build = { ...store.build, skills: store.build.skills.map(group => group.id === groupId
      ? { ...group, gems: group.gems.map(entry => entry.instanceId === instanceId ? { ...entry, ...patch } : entry) } : group) };
  }),
};

const gem = (id: string, extra: Partial<GemDefinition> = {}): GemDefinition => ({
  id, game: 'poe2', name: { en: id, zh: `测试${id.replace(/[a-z]/gi, '')}`, zhTw: `測試${id.replace(/[a-z]/gi, '')}` },
  category: 'active', color: 'blue', tags: ['spell'], stats: [], modFlags: 0, keywordFlags: 0, uncutTier: 1, gemClasses: ['Sorceress'], ...extra,
});
const mod = (name: string, value: number, type: CompiledGemMod['type'] = 'INC'): CompiledGemMod => ({ name, value, type, flags: 0, keywordFlags: 0 });
const ice = gem('Ice Nova', { name: { en: 'Ice Nova', zh: '冰霜新星', zhTw: '冰霜新星' }, uncutTier: 3, baseDamage: { Cold: [10, 20] } });
const bow = gem('Arrow', { name: { en: 'Arrow', zh: '箭矢', zhTw: '箭矢' }, gemClasses: ['Ranger'], color: 'green', weaponRequirements: 'Bow' });
const support = gem('Added Cold Support', { name: { en: 'Added Cold Support', zh: '附加冰霜辅助', zhTw: '附加冰冷輔助' }, category: 'support', gemClasses: ['Ranger'] });
const buff = gem('Spirit Buff', { spiritReservation: 30, isAuraOrBuff: true });
const catalog = [ice, bow, support, buff];
const search = (extra: Partial<Parameters<typeof resolveEngravingCatalogView>[0]> = {}) => resolveEngravingCatalogView({ gems: catalog, game: 'poe2', locale: 'en', query: '', buildClassId: 'Sorceress', pinnedClassFilter: null, pinnedSubCategory: null, ...extra });

describe('official gem tier model', () => {
  it.each([[1, 'I'], [2, 'II'], [3, 'III'], [4, 'IV'], [5, 'V'], [7, 'VII'], [9, 'IX'], [11, 'XI'], [13, 'XIII'], [20, 'XX']] as const)('formats tier %i as %s', (n, expected) => expect(toRomanNumeral(n)).toBe(expected));
  it('rejects invalid Roman tiers without looping', () => {
    for (const n of [0, -1, 1.5, Infinity, NaN, 4000]) expect(toRomanNumeral(n)).toBe('');
  });
  it('groups PoE 2 in official tier order with granted skills last', () => {
    const result = groupGemsByOfficialTier([gem('grant', { uncutTier: undefined }), ...[9, 1, 5, 3].map(tier => gem(String(tier), { uncutTier: tier }))], 'poe2', 'en');
    expect(result.map(group => group.label)).toEqual(['I', 'III', 'V', 'IX', 'SP']);
    expect(result.at(-1)).toMatchObject({ key: 'granted', title: 'Ascendancy / Item Granted Skills' });
    expect(groupGemsByOfficialTier([gem('grant', { uncutTier: 0 })], 'poe2', 'zh-CN')[0]?.label).toBe('赋予');
  });
  it('snaps PoE 1 quest tiers and retains metadata-free fallback buckets', () => {
    const result = groupGemsByOfficialTier([1, 13, 30, 70].map(level => gem(String(level), { game: 'poe1', reqLevels: [level, 90] })), 'poe1', 'en');
    expect(result.map(group => group.label)).toEqual(['Lv.1', 'Lv.12', 'Lv.28', 'Lv.38']);
    expect(groupGemsByOfficialTier([gem('a'), gem('s', { category: 'support' }), gem('w', { color: 'white' })], 'poe1', 'en').map(group => group.key)).toEqual(['ACT', 'SUP', 'SP']);
    expect(groupGemsByOfficialTier([gem('a'), gem('s', { category: 'support' }), gem('w', { color: 'white' })], 'poe1', 'zh-CN').map(group => group.label)).toEqual(['主动', '辅助', '特殊']);
    expect(groupGemsByOfficialTier([gem('a'), gem('s', { category: 'support' }), gem('w', { color: 'white' })], 'poe1', 'zh-TW').map(group => group.label)).toEqual(['主動', '輔助', '特殊']);
    expect(groupGemsByOfficialTier([gem('low', { reqLevels: [0, 0] }), gem('awakened', { reqLevels: [80, 80] })], 'poe1', 'en').map(group => group.label)).toEqual(['Lv.1', 'Lv.72']);
    expect(groupGemsByOfficialTier([gem('attributed', { color: 'white', attrWeights: [100, 0, 0] })], 'poe1', 'en')[0]?.key).toBe('ACT');
  });
  it('sorts localized names naturally only without a query, never mutating inputs', () => {
    const gems = [gem('Gem 10'), gem('Gem 2'), gem('Gem 1')];
    expect(groupGemsByOfficialTier(gems, 'poe2', 'en')[0]?.gems.map(g => g.id)).toEqual(['Gem 1', 'Gem 2', 'Gem 10']);
    expect(groupGemsByOfficialTier(gems, 'poe2', 'en', 'Gem')[0]?.gems).toEqual(gems);
    expect(gems[0]?.id).toBe('Gem 10');
  });
  it('includes buffs in active and isolates reservation/buff skills in spirit', () => {
    expect(matchesEngravingSubCategory(buff, 'active')).toBe(true);
    expect(matchesEngravingSubCategory(buff, 'spirit')).toBe(true);
    expect(matchesEngravingSubCategory(ice, 'spirit')).toBe(false);
    expect(matchesEngravingSubCategory(support, 'spirit')).toBe(false);
    for (const extra of [{ manaReservationPct: 50 }, { manaReservationFlat: 20 }, { isAuraOrBuff: true }]) expect(matchesEngravingSubCategory(gem('buff', extra), 'spirit')).toBe(true);
    expect(matchesEngravingSubCategory(support, 'all')).toBe(true);
  });
});

describe('zero-dead-end search', () => {
  it('defaults empty search to the current valid class and active skills', () => {
    expect(search()).toMatchObject({ effectiveClassFilter: 'Sorceress', effectiveSubCategory: 'active' });
    expect(search().items).toEqual(expect.arrayContaining([ice, buff]));
    expect(search({ buildClassId: 'invalid' }).effectiveClassFilter).toBe('all');
    expect(search({ pinnedClassFilter: 'Ranger', pinnedSubCategory: 'support' }).items).toEqual([support]);
  });
  it('widens an unpinned class for a cross-class skill', () => {
    expect(search({ query: 'Arrow' })).toMatchObject({ effectiveClassFilter: 'all', effectiveSubCategory: 'active', items: [bow] });
  });
  it('widens both unpinned filters for a support gem in another class', () => {
    expect(search({ query: 'Added Cold' })).toMatchObject({ effectiveClassFilter: 'all', effectiveSubCategory: 'all', items: [support] });
    expect(search({ query: 'Added Cold', buildClassId: 'Ranger' }).effectiveSubCategory).toBe('all');
  });
  it('does not override explicit pins and exposes recovery counts', () => {
    expect(search({ query: 'Arrow', pinnedClassFilter: 'Sorceress' })).toMatchObject({ items: [], effectiveClassFilter: 'Sorceress', matchesInAllClasses: 1 });
    expect(search({ query: 'Added Cold', pinnedSubCategory: 'active' })).toMatchObject({ items: [], effectiveSubCategory: 'active', matchesInAllCategories: 1 });
    expect(search({ query: 'Added Cold', pinnedClassFilter: 'Sorceress', pinnedSubCategory: 'active' })).toMatchObject({ items: [], matchesInAllClasses: 1, matchesInAllCategories: 1 });
  });
  it('retains relevant class/category defaults when they already have matches', () => {
    expect(search({ query: 'Ice' })).toMatchObject({ effectiveClassFilter: 'Sorceress', effectiveSubCategory: 'active', items: [ice] });
    expect(search({ query: 'nothing' })).toMatchObject({ items: [], matchesInAllClasses: 0, matchesInAllCategories: 0 });
  });
  it('counts all class matches without truncation and excludes the other game', () => {
    const gems = Array.from({ length: 120 }, (_, i) => gem(`Skill ${i}`));
    const result = search({ gems: [...gems, gem('other', { game: 'poe1' })] });
    expect(result.items).toHaveLength(120);
    expect(result.classCounts.Sorceress).toBe(120);
  });
});

describe('localized official skill detail', () => {
  const rich = gem('Rich', {
    description: { en: 'Deals [ColdDamage|Cold Damage] with [Ice].', zh: '造成[ColdDamage|冰霜伤害]并产生[冰晶]。', zhTw: '造成[ColdDamage|冰冷傷害]並產生[冰晶]。' },
    reqLevels: [1, 70], attrWeights: [0, 50, 50], weaponRequirements: 'Spear, Quarterstaff', castTime: 0.7, attackSpeedMultiplier: 0.85, cooldown: 8, baseCritChance: 7,
    manaCost: 20, attackDamageMultiplierPct: 100, damageEffectivenessPct: 100, baseDamage: { Cold: [10, 20] },
    levelScaling: { 10: { manaCost: 13, attackDamageMultiplierPct: 185, damageEffectivenessPct: 150, baseDamage: { Cold: [131, 196] }, skillData: { cooldown: 6 }, compiledMods: [mod('Damage', 25)] } },
    qualityStats: [{ template: '{v}% increased Damage', perQuality: 0.5 }],
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('uses level-scaled metadata and strips inline markup in %s', locale => {
    const detail = buildGemDetailViewModel(rich, 10, 20, locale);
    expect(detail.costLine).toContain('13');
    expect(detail.timingLines.join(' ')).toContain('0.70');
    expect(detail.timingLines.join(' ')).toContain('85%');
    expect(detail.timingLines.join(' ')).toContain('6.00');
    expect(detail.scalingLines.join(' ')).toContain('185%');
    expect(detail.scalingLines.join(' ')).toContain('150%');
    expect(detail.scalingLines.join(' ')).toContain('7.00%');
    expect(detail.requirementLine).toContain('34');
    expect(detail.statLines.join(' ')).toContain('131');
    expect(detail.statLines.join(' ')).toContain('196');
    expect(detail.qualityLines.join(' ')).toContain('10');
    expect(JSON.stringify(detail)).not.toMatch(/\[[^\]]*\|/);
    if (locale !== 'en') {
      expect(detail.description).toMatch(/[\u4e00-\u9fff]/);
      expect(detail.requirementLine).not.toMatch(/Spear|Quarterstaff/);
      expect(detail.statLines.join(' ')).not.toMatch(/[a-z]/i);
      expect(detail.qualityLines.join(' ')).not.toMatch(/[a-z]/i);
    }
  });
  it('uses instant casts, flat reservations, support multipliers, and endpoint level requirements', () => {
    expect(buildGemDetailViewModel(gem('instant', { castTime: 0 }), 1, 0, 'en').timingLines).toEqual(['Cast Time: Instant']);
    expect(buildGemDetailViewModel(gem('mana', { manaReservationPct: 50 }), 1, 0, 'en').costLine).toBe('50% Mana');
    expect(buildGemDetailViewModel(gem('flat', { manaReservationFlat: 12 }), 1, 0, 'zh-CN').costLine).toBe('12 魔力');
    expect(buildGemDetailViewModel(buff, 1, 0, 'en').costLine).toBe('30 Spirit');
    expect(buildGemDetailViewModel({ ...support, skillData: { supportCostMultiplier: 120 } }, 1, 0, 'en').costLine).toContain('120%');
    expect(buildGemDetailViewModel({ ...support, skillData: { supportCostMultiplier: 1.2 } }, 1, 0, 'en').costLine).toContain('120%');
    expect(buildGemDetailViewModel(rich, 1, 0, 'en').requirementLine).toContain('Level 1');
    expect(buildGemDetailViewModel(rich, 30, 0, 'en').requirementLine).toContain('Level 70');
    expect(buildGemDetailViewModel(gem('unknown'), 20, 0, 'en').requirementLine).toBeNull();
  });
  it('prefers an explicit requirement over the fallback and honors an exact level with no requirement', () => {
    const scaling = gem('exact requirement', { reqLevels: [30, 90], levelScaling: { 1: { reqLevel: 0 }, 17: { reqLevel: 72 } } });
    expect(buildGemDetailViewModel(scaling, 17, 0, 'en').requirementLine).toBe('Requires Level 72');
    expect(buildGemDetailViewModel(scaling, 1, 0, 'en').requirementLine).toBeNull();
  });
  it('uses the PoE 2 requirement curve for a 1–90 range and preserves the level 1 endpoint', () => {
    const standard = gem('standard requirement', { reqLevels: [1, 90] });
    expect(buildGemDetailViewModel(standard, 17, 0, 'en').requirementLine).toBe('Requires Level 72');
    expect(buildGemDetailViewModel(standard, 1, 0, 'en').requirementLine).toBe('Requires Level 1');
  });
  it('prefers localized descriptions, converts traditional/simplified fallback, and hides English-only descriptions', () => {
    const fallback = gem('fallback', { description: { en: '[Key|Damage]', zh: 'English only', zhTw: '[Key|造成傷害]' } });
    expect(buildGemDetailViewModel(fallback, 1, 0, 'zh-CN').description).toBe('造成伤害');
    expect(buildGemDetailViewModel(fallback, 1, 0, 'zh-TW').description).toBe('造成傷害');
    const cnOnly = gem('cn-only', { description: { en: 'Damage', zh: '造成冰霜伤害并触发连击' } });
    expect(buildGemDetailViewModel(cnOnly, 1, 0, 'zh-TW').description).toBe('造成冰冷傷害並觸發連擊');
    expect(buildGemDetailViewModel({ ...fallback, description: { en: 'English only', zh: 'English only' } }, 1, 0, 'zh-CN').description).toBeNull();
  });
  it('excludes untranslated English lines when mixing translated and untranslated stats in Chinese', () => {
    const mixed = gem('mixed', {
      stats: ['5% increased Damage', 'Unrecognized English mechanic line'],
      statsZh: ['伤害提高 5%', 'Unrecognized English mechanic line'],
    });
    const detail = buildGemDetailViewModel(mixed, 20, 0, 'zh-CN');
    expect(detail.statLines).toEqual(['伤害提高 5%']);
  });
  it.each(['zh-CN', 'zh-TW'] as const)('never exposes raw weapon strings in %s', locale => {
    for (const weapon of ['Spear', 'Bow', 'Quarterstaff', 'Crossbow', 'Talisman', 'One Hand Mace, Two Hand Mace', 'Mace', 'Shield', 'Buckler', 'Sceptre', 'Wand', 'Staff', 'Sword', 'Axe', 'Dagger', 'Claw', 'Flail', 'Unarmed', 'Martial Weapon', 'Any non-Talisman Martial Weapon', 'Unknown Weapon']) {
      expect(localizeWeaponRequirement(weapon, locale)).toMatch(/[\u4e00-\u9fff]/);
      expect(localizeWeaponRequirement(weapon, locale)).not.toMatch(/[a-z]/i);
    }
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('synthesizes structured mechanics with correct signs and scope in %s', locale => {
    const names = ['Damage', 'PhysicalDamage', 'FireDamage', 'ColdDamage', 'LightningDamage', 'ChaosDamage', 'Speed', 'CastSpeed', 'AreaOfEffect', 'AreaOfEffectRadius', 'Duration', 'ProjectileCount', 'ChainCountMax', 'PierceCount', 'CritChance', 'CritMultiplier', 'EnemyFreezeBuildup', 'EnemyShockMagnitude', 'EnemyIgniteChance', 'BleedChance', 'PoisonChance', 'MoreDamage'];
    const detail = buildGemDetailViewModel(gem('structured', { compiledMods: [...names.map(name => mod(name, 20)), mod('Damage', -15, 'MORE'), mod('ProjectileCount', 2, 'BASE'), { ...mod('Damage', 7), target: 'minion', tags: [{ type: 'Condition', var: 'FullLife' }] }], minionBase: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5, critChance: 5, critMultiplier: 150, baseLimit: 3 } }), 1, 0, locale);
    expect(detail.statLines.length).toBeGreaterThanOrEqual(names.length + 5);
    expect(detail.statLines.join(' ')).toContain('15%');
    expect(detail.statLines.join(' ')).toContain('+2');
    if (locale !== 'en') expect(detail.statLines.join(' ')).not.toMatch(/[a-z]/i);
    else expect(detail.statLines.join(' ')).toContain('15% less Damage');
  });
  it('honors statsZh and exact-level stats without appending stale level-20 values', () => {
    const localized = gem('local', { stats: ['Unknown English mechanic'], statsZh: ['造成[Key|冰霜伤害]'], statsZhTw: ['造成[Key|冰冷傷害]'] });
    expect(buildGemDetailViewModel(localized, 20, 0, 'zh-CN').statLines).toEqual(['造成冰霜伤害']);
    expect(buildGemDetailViewModel(localized, 20, 0, 'zh-TW').statLines).toEqual(['造成冰冷傷害']);
    const exact = { ...localized, levelScaling: { 1: { stats: ['5% increased Damage'] } } };
    expect(buildGemDetailViewModel(exact, 1, 0, 'en').statLines).toEqual(['5% increased Damage']);
    expect(buildGemDetailViewModel(exact, 1, 0, 'zh-CN').statLines.join(' ')).toContain('5');
  });
  it('uses level compiled mods and refuses untranslated stat/quality lines', () => {
    const compact = gem('compact', { stats: ['Unrecognized English mechanic'], compiledMods: [mod('Damage', 99)], levelScaling: { 1: { compiledMods: [mod('Damage', 12)] } }, qualityStats: [{ template: 'Unrecognized {v} English mechanic', perQuality: 0.5 }] });
    const detail = buildGemDetailViewModel(compact, 1, 20, 'zh-CN');
    expect(detail.statLines.join(' ')).toContain('12');
    expect(detail.statLines.join(' ')).not.toContain('99');
    expect(detail.statLines.join(' ')).not.toMatch(/[a-z]/i);
    expect(detail.qualityLines).toEqual([]);
  });
  it('formats fractional quality below one and omits bonuses at zero quality', () => {
    const quality = gem('quality', { qualityStats: [{ template: '{v}% increased Damage', perQuality: 0.02 }] });
    expect(buildGemDetailViewModel(quality, 1, 20, 'en').qualityLines).toEqual(['0.4% increased Damage']);
    expect(buildGemDetailViewModel(quality, 1, 0, 'en').qualityLines).toEqual([]);
  });
  it('preserves attack-only versus cast-only speed modifier scope', () => {
    const scoped = gem('scoped', { compiledMods: [
      { ...mod('Speed', 10), flags: ModFlag.Attack },
      { ...mod('Speed', 15), flags: ModFlag.Cast },
    ] });
    expect(buildGemDetailViewModel(scoped, 20, 0, 'en').statLines).toEqual(['10% increased Attack Speed', '15% increased Cast Speed']);
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('previews compiled-only quality from both real catalogs in %s', locale => {
    for (const game of ['poe1', 'poe2'] as const) {
      const payload = JSON.parse(readFileSync(new URL(`../../public/data/${game}-gems.json`, import.meta.url), 'utf8')) as CompactGemsPayload;
      const hydrated = registerGemsData(game, payload);
      const names = game === 'poe1' ? ['Spark', 'Arc', 'Cyclone'] : ['Spark', 'Arc', 'Fireball', 'Ice Nova', 'Lightning Arrow'];
      for (const name of names) {
        const entry = hydrated.find(candidate => candidate.name.en === name && candidate.category === 'active')!;
        expect(entry, `${game} ${name}`).toBeDefined();
        expect(entry.qualityStats?.length ?? 0).toBe(0);
        expect(entry.qualityCompiledMods?.length).toBeGreaterThan(0);
        expect(buildGemDetailViewModel(entry, 20, 0, locale).qualityLines).toEqual([]);
        const lines = buildGemDetailViewModel(entry, 20, 20, locale).qualityLines;
        expect(lines.length, `${game} ${name}`).toBeGreaterThan(0);
        expect(lines.join(' ')).not.toMatch(/\||\[|\]/);
        if (locale !== 'en') expect(lines.join(' ')).not.toMatch(/[A-Za-z]{2,}/);
        if (name === 'Spark') expect(lines.join(' ')).toContain(game === 'poe1' ? '+2' : '30%');
        if (name === 'Arc') expect(lines.join(' ')).toContain(game === 'poe1' ? '+1' : '+2');
      }
    }
  });
  it('scales, rounds and deduplicates compiled quality while preferring usable quality text', () => {
    const quality = gem('compiled-quality', { qualityCompiledMods: [
      mod('ProjectileSpeed', 0.99999999999), mod('SkillProjectileCount', 0.1, 'BASE'),
      mod('FlaskChargesGenerated', 0.0017, 'BASE'), mod('ProjectileSpeed', 0.99999999999),
      mod('Damage', 0), mod('Damage', NaN), mod('Damage', Infinity),
      { ...mod('Damage', 1), value: true, type: 'FLAG' },
    ] });
    expect(buildGemDetailViewModel(quality, 20, 20, 'en').qualityLines).toEqual([
      '20% increased Projectile Speed', 'Projectile Count: +2', 'Flask Charges Generated: +0.03',
    ]);
    expect(buildGemDetailViewModel(quality, 20, 0, 'en').qualityLines).toEqual([]);
    const withText = { ...quality, qualityStats: [
      { template: '{v}% increased Damage', perQuality: 0.5 },
      { template: '{v}% increased Damage', perQuality: 0.5 },
    ] };
    expect(buildGemDetailViewModel(withText, 20, 20, 'en').qualityLines).toEqual(['10% increased Damage']);
    const untranslated = { ...quality, qualityStats: [{ template: 'Unknown mechanic {v}', perQuality: 1 }] };
    const fallback = buildGemDetailViewModel(untranslated, 20, 20, 'zh-CN').qualityLines;
    expect(fallback).toHaveLength(3);
    expect(fallback.join(' ')).not.toMatch(/[A-Za-z]|\|/);
  });
  it.each(['zh-CN', 'zh-TW'] as const)('sanitizes malformed description markup and rejects mixed English in %s', locale => {
    for (const [raw, expected] of [
      ['造成[BloodLoss|失血', '造成失血'],
      ['Projectiles|投射物', '投射物'],
      ['造成伤害。].', '造成伤害。'],
      ['造成伤害！ ]].', '造成伤害！'],
      ['造成[BloodLoss|失血。].', '造成失血。'],
      ['<italic>{造成流血伤害。}', '造成流血伤害。'],
      ['造成伤害 and more damage', null],
      ['造成伤害|额外', null],
      ['造成[失血', null],
      ['造成伤害]', null],
      ['造成伤害<', null],
      ['造成伤害>', null],
    ] as const) {
      const fixture = gem('malformed', { description: { en: 'English fallback', zh: raw, zhTw: raw } });
      const detail = buildGemDetailViewModel(fixture, 20, 0, locale);
      expect(detail.description).toBe(expected);
      expect(detail.description ?? '').not.toMatch(/[A-Za-z]{2,}|[|\[\]<>]/);
    }
    const fallback = gem('safe-fallback', { description: { en: 'Deals damage', zh: '伤害 with English', zhTw: '造成傷害' } });
    expect(buildGemDetailViewModel(fallback, 20, 0, locale).description).toBe(locale === 'zh-CN' ? '造成伤害' : '造成傷害');
  });
});

let props: GemEngravingPanelProps;
let rendered: ReactElement;
function render(flushEffects = true) {
  let iterations = 0;
  do {
    if (++iterations > 15) throw new Error('Component failed to settle');
    hooks.cursor = 0; hooks.dirty = false;
    rendered = GemEngravingPanel(props);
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
const byId = (id: string) => elements(rendered).find(node => node.props?.['data-testid'] === id);
const tiles = () => elements(rendered).filter(node => node.props?.['data-testid'] === ids.gemTile);
function click(id: string) { byId(id).props.onClick(); render(); }
function chooseGem(id: string) { tiles().find(node => node.props['data-gem-id'] === id).props.onClick(); render(); }

beforeEach(() => {
  hooks.cursor = 0; hooks.slots = []; hooks.effects = []; hooks.dirty = false;
  vi.clearAllMocks();
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const build = createEmptyBuild('poe2');
  build.classId = 'Sorceress';
  build.skills = [{ id: 'main', label: 'Main skill', enabled: true, gems: [] }, { id: 'second', label: 'Second skill', enabled: true, gems: [] }];
  build.mainSkillGroupId = 'main';
  props = { build, gemsCatalog: catalog, locale: 'en', query: '', onQueryChange: vi.fn(next => { props = { ...props, query: next }; }), onEquipGem: vi.fn(), onClose: vi.fn() };
});

describe('GemEngravingPanel interactions', () => {
  describe('PoE 2 Gemcutting', () => {
    const toggle = 'engraving-equipped-only-btn';
    const badge = 'engraving-equipped-badge';
    const tileIds = () => tiles().map(tile => tile.props['data-gem-id']);
    beforeEach(() => {
      props.build.skills.forEach((group, index) => {
        group.gems = [{ instanceId: group.id, gemId: ice.id, level: index === 0 ? 13 : 8, quality: 0, enabled: true }];
      });
    });

    it.each([
      ['en', 'Gemcutting · Skill Gems', 'Equipped'],
      ['zh-CN', '宝石切割 · 技能宝石', '已装备'],
      ['zh-TW', '寶石切割 · 技能寶石', '已裝備'],
    ] as const)('shows the highest socketed level and filters tiers and details together in %s', (locale, title, label) => {
      props.locale = locale;
      render();
      expect(text(elements(rendered).find(node => node.type === 'h3'))).toBe(title);
      expect(text(byId(toggle))).toBe(`${label} (1)`);
      expect(byId(toggle).props['aria-pressed']).toBe(false);
      expect(tileIds()).toEqual([buff.id, ice.id]);
      expect(text(byId(badge))).toBe(`${label} Lv.13`);
      expect(text(tiles()[0])).not.toContain(label);
      expect(text(tiles()[1])).toContain(`${label} Lv.13`);
      chooseGem(buff.id);
      click(toggle);
      expect(byId(toggle).props['aria-pressed']).toBe(true);
      expect(tileIds()).toEqual([ice.id]);
      expect(elements(rendered).filter(node => node.props?.['data-testid'] === ids.tierRow)).toHaveLength(1);
      expect(byId(ids.detailCard).props['data-gem-id']).toBe(ice.id);
      click(toggle);
      expect(byId(toggle).props['aria-pressed']).toBe(false);
      expect(tileIds()).toEqual([buff.id, ice.id]);
      expect(byId(ids.detailCard).props['data-gem-id']).toBe(buff.id);
    });

    it('keeps the filter for equipped inspections and clears it for an unequipped gem', () => {
      render();
      click(toggle);
      props.inspectTarget = { gemId: ice.id, nonce: 1, level: 14 };
      render();
      expect(byId(toggle).props['aria-pressed']).toBe(true);
      expect(byId(ids.detailLevelInput).props.value).toBe(14);
      expect(text(byId(badge))).toBe('Equipped Lv.13');
      props.inspectTarget = { gemId: support.id, nonce: 2 };
      render();
      expect(byId(toggle).props['aria-pressed']).toBe(false);
      expect(byId(ids.detailCard).props['data-gem-id']).toBe(support.id);
    });

    it('updates levels and hides stale details when the last socket is removed', () => {
      render();
      click(toggle);
      props.build = { ...props.build, skills: props.build.skills.slice(1) };
      render();
      expect(text(byId(badge))).toBe('Equipped Lv.8');
      props.build = { ...props.build, skills: [] };
      render();
      expect(text(byId(toggle))).toBe('Equipped (0)');
      expect(tiles()).toHaveLength(0);
      expect(byId(ids.equipBtn)).toBeUndefined();
      click(toggle);
      expect(tiles()).toHaveLength(2);
    });

    it.each([
      ['en', 'Gem Engraving · Official Skill Catalog'],
      ['zh-CN', '刻宝石台 · 官方技能图鉴'],
      ['zh-TW', '刻寶石台 · 官方技能圖鑑'],
    ] as const)('resets the filter on game switch and preserves the PoE 1 catalog in %s', (locale, title) => {
      props.locale = locale;
      render();
      click(toggle);
      const poe2 = props;
      props = { ...props, build: { ...props.build, game: 'poe1', classId: 'Witch' },
        gemsCatalog: [{ ...ice, game: 'poe1', gemClasses: ['Witch'] }] };
      render();
      expect(text(elements(rendered).find(node => node.type === 'h3'))).toBe(title);
      expect(tileIds()).toEqual([ice.id]);
      expect(byId(toggle)).toBeUndefined();
      expect(byId(badge)).toBeUndefined();
      props = poe2;
      render();
      expect(byId(toggle).props['aria-pressed']).toBe(false);
      expect(tiles()).toHaveLength(2);
    });
  });

  describe.each(['poe1', 'poe2'] as const)('%s Vaal and arbitrary previews', game => {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)('edits, toggles, inspects and equips integer level/quality in %s', locale => {
      const entry = gem('quality-preview', { game });
      props = { ...props, locale, build: { ...props.build, game, classId: game === 'poe1' ? 'Witch' : 'Sorceress' }, gemsCatalog: [entry],
        inspectTarget: { gemId: entry.id, nonce: 1, level: 40, quality: 23 } };
      render();
      expect(byId(ids.detailLevelInput).props).toMatchObject({ min: 1, max: 40, step: 1, value: 40 });
      expect(byId(ids.detailQualityInput).props).toMatchObject({ min: 0, max: 100, step: 1, value: 23 });
      expect(byId(ids.detailQuality23Btn).props['aria-pressed']).toBe(true);
      expect(byId(ids.detailQualityToggle).props['aria-pressed']).toBe(false);
      click(ids.detailQuality23Btn);
      expect(byId(ids.detailQualityInput).props.value).toBe(20);
      expect(byId(ids.detailQualityToggle).props['aria-pressed']).toBe(true);
      click(ids.detailQualityToggle);
      expect(byId(ids.detailQualityInput).props.value).toBe(0);
      click(ids.detailQualityToggle);
      click(ids.detailQuality23Btn);
      expect(byId(ids.detailQualityInput).props.value).toBe(23);
      click(ids.detailLevel21Btn);
      expect(byId(ids.detailLevel21Btn).props['aria-pressed']).toBe(true);
      expect(byId(ids.detailLevelInput).props.value).toBe(21);
      click(ids.detailLevel21Btn);
      expect(byId(ids.detailLevelInput).props.value).toBe(20);
      for (const [input, quality] of [['14', 14], ['23', 23], ['34', 34], ['34.9', 34], ['101', 100], ['-1', 0], ['', 0]] as const) {
        byId(ids.detailQualityInput).props.onChange({ target: { value: input } }); render();
        expect(byId(ids.detailQualityInput).props.value).toBe(quality);
        click(ids.equipBtn);
        expect(props.onEquipGem).toHaveBeenLastCalledWith(expect.objectContaining({ gem: entry, quality }));
      }
      for (let level = 21; level <= 40; level++) {
        byId(ids.detailLevelInput).props.onChange({ target: { value: String(level) } }); render(); click(ids.equipBtn);
        expect(props.onEquipGem).toHaveBeenLastCalledWith(expect.objectContaining({ level }));
      }
      props.inspectTarget = { gemId: entry.id, nonce: 2, level: 99, quality: 101 }; render();
      expect(byId(ids.detailLevelInput).props.value).toBe(40);
      expect(byId(ids.detailQualityInput).props.value).toBe(100);
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)('matches compiled quality breakpoints and level 40 scaling in %s', locale => {
      const entry = gem('conflux', { game, qualityCompiledMods: [mod('FireDamage', 0.5, 'MORE')],
        levelScaling: { 21: { manaCost: 21 }, 40: { manaCost: 40 } } });
      for (const [quality, expected] of [[20, 10], [23, 11], [24, 12]] as const) {
        const lines = buildGemDetailViewModel(entry, 40, quality, locale).qualityLines;
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`${expected}%`);
        expect(lines[0]).not.toContain('.5');
        const negative = { ...entry, qualityCompiledMods: [mod('FireDamage', -0.5, 'MORE')] };
        expect(buildGemDetailViewModel(negative, 40, quality, locale).qualityLines[0]).toContain(`${expected}%`);
      }
      expect(buildGemDetailViewModel(entry, 40, 1, locale).qualityLines).toEqual([]);
      expect(buildGemDetailViewModel(entry, 21, 0, locale).costLine).toContain('21');
      expect(buildGemDetailViewModel(entry, 40, 0, locale).costLine).toContain('40');
      expect(buildGemDetailViewModel(entry, 99, 0, locale).costLine).toContain('40');
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)('applies the 21/23 preset and row bounds in %s', locale => {
      const active = gem('preset-active', { game });
      const regular = gem('preset-support', { game, category: 'support', levelScaling: { 1: {} } });
      const awakened = gem('preset-awakened', { game, category: 'support', tags: ['awakened'] });
      props.gemsCatalog = [active, regular, awakened];
      store.locale = locale;
      store.build = { ...createEmptyBuild(game), skills: [{ id: 'preset', label: 'Preset', enabled: true,
        gems: [active, regular, awakened].map(entry => ({ instanceId: entry.id, gemId: entry.id, level: 1, quality: 0, enabled: true })) }] };
      store.calc = createEmptyCalcOutput(store.build);
      const renderTab = () => {
        do {
          hooks.cursor = 0; hooks.dirty = false; rendered = SkillsTab();
          for (const effect of hooks.effects.splice(0)) effect();
        } while (hooks.dirty);
      };
      renderTab();
      const preset = byId('gem-preset-21-23');
      expect(text(preset)).toContain('21/23');
      expect(preset.props.title).toContain('23');
      preset.props.onClick(); renderTab();
      expect(store.build.skills[0]!.gems.map(({ level, quality }) => [level, quality])).toEqual([
        [21, 23], [game === 'poe2' ? 1 : 20, 23], [game === 'poe2' ? 1 : 5, 23],
      ]);
      const levelInput = elements(rendered).find(node => node.type === 'input' && node.props.max === 40);
      const qualityInput = elements(rendered).find(node => node.type === 'input' && node.props.max === 100);
      expect(levelInput.props.min).toBe(1);
      expect(qualityInput.props.min).toBe(0);
      levelInput.props.onChange({ target: { value: '40.9' } });
      qualityInput.props.onChange({ target: { value: '100.9' } });
      expect(store.build.skills[0]!.gems[0]).toMatchObject({ level: 40, quality: 100 });
    });
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as Locale[])('renders responsive tier grid, current class, category and card in %s', locale => {
    props.locale = locale; render();
    expect(byId(ids.panel).props.className).toContain('max-w-full');
    expect(byId(ids.classBar).props.className).toContain('flex-wrap');
    expect(byId(ids.tierGrid).props.className).toContain('lg:col-span-7');
    expect(byId(ids.detailCard).props.className).toContain('lg:col-span-5');
    expect(byId(`${ids.classPillPrefix}Sorceress`).props['data-current-class']).toBe('true');
    expect(byId(`${ids.classPillPrefix}Sorceress`).props['aria-pressed']).toBe(true);
    expect(byId(`${ids.categoryPillPrefix}active`).props['aria-pressed']).toBe(true);
    expect(tiles()).toHaveLength(2);
  });
  it('updates detail on tile click and equips an active gem with edited level/quality', () => {
    render(); chooseGem(ice.id);
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(ice.id);
    byId(ids.detailLevelInput).props.onChange({ target: { value: '10' } }); render();
    click(ids.detailQualityToggle);
    expect(byId(ids.targetGroupSelect).props.value).toBe(GEM_ENGRAVING_NEW_GROUP_ID);
    click(ids.equipBtn);
    expect(props.onEquipGem).toHaveBeenLastCalledWith({ gem: ice, level: 10, quality: 20, targetGroupId: '__new__' });
    click(ids.detailQualityToggle);
    expect(byId(ids.detailQualityToggle).props['aria-pressed']).toBe(false);
  });
  it('defaults supports to the main group and submits explicit group selection', () => {
    props.query = 'Added Cold'; render();
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(support.id);
    expect(byId(ids.targetGroupSelect).props.value).toBe('main');
    byId(ids.targetGroupSelect).props.onChange({ target: { value: 'second' } }); render(); click(ids.equipBtn);
    expect(props.onEquipGem).toHaveBeenLastCalledWith({ gem: support, level: 20, quality: 0, targetGroupId: 'second' });
  });
  it('recovers pinned class/category dead ends with one click', () => {
    render(); click(`${ids.classPillPrefix}Sorceress`); click(`${ids.categoryPillPrefix}active`);
    props.query = 'Added Cold'; render();
    expect(tiles()).toHaveLength(0);
    expect(byId(ids.resetClassBtn)).toBeDefined();
    expect(byId(ids.resetCategoryBtn)).toBeDefined();
    click(ids.resetCategoryBtn);
    expect(tiles()).toHaveLength(1);
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(support.id);
  });
  it('honors inspect nonce, clears hiding search, and retains requested preview/group', () => {
    props.query = 'Ice'; render();
    props.inspectTarget = { gemId: support.id, nonce: 1, level: 12, quality: 20, targetGroupId: 'second' }; render();
    expect(props.onQueryChange).toHaveBeenCalledWith('');
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(support.id);
    expect(byId(ids.detailLevelInput).props.value).toBe(12);
    expect(byId(ids.targetGroupSelect).props.value).toBe('second');
    click(ids.equipBtn);
    expect(props.onEquipGem).toHaveBeenLastCalledWith({ gem: support, level: 12, quality: 20, targetGroupId: 'second' });
    props.inspectTarget = { gemId: ice.id, nonce: 2, level: 5 }; render();
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(ice.id);
    expect(byId(ids.detailLevelInput).props.value).toBe(5);
  });
  it('waits for inspection hydration and does not reset edits on catalog rerenders', () => {
    props.gemsCatalog = []; props.inspectTarget = { gemId: ice.id, nonce: 1, level: 5 }; render();
    expect(byId(ids.equipBtn)).toBeUndefined();
    props.gemsCatalog = catalog; render();
    expect(byId(ids.detailLevelInput).props.value).toBe(5);
    byId(ids.detailLevelInput).props.onChange({ target: { value: '8' } }); render();
    props.gemsCatalog = [...catalog]; render();
    expect(byId(ids.detailLevelInput).props.value).toBe(8);
  });
  it('does not replay a consumed inspection when a query or catalog changes while mounted', () => {
    props.query = 'Arrow';
    props.inspectTarget = { gemId: ice.id, nonce: 1 };
    render();
    expect(props.onQueryChange).toHaveBeenCalledTimes(1);
    props.query = 'Arrow'; props.gemsCatalog = [...catalog]; render();
    expect(props.query).toBe('Arrow');
    expect(props.onQueryChange).toHaveBeenCalledTimes(1);
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(bow.id);
    props.inspectTarget = { gemId: ice.id, nonce: 2 }; render();
    expect(props.onQueryChange).toHaveBeenCalledTimes(2);
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(ice.id);
  });
  it('scrolls the selected inspection tile into view after the request settles', () => {
    render();
    props.inspectTarget = { gemId: ice.id, nonce: 1 }; render(false);
    for (const effect of hooks.effects.splice(0)) effect();
    render(false);
    const selected = tiles().find(node => node.props['data-gem-id'] === ice.id);
    const scrollIntoView = vi.fn();
    selected.props.ref.current = { scrollIntoView };
    for (const effect of hooks.effects.splice(0)) effect();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });
  it('resets pins and selection synchronously when changing game, even with shared class IDs', () => {
    render(); click(`${ids.classPillPrefix}Ranger`); chooseGem(bow.id);
    const poe1 = gem('PoE 1 skill', { game: 'poe1', gemClasses: ['Witch'], reqLevels: [12, 70] });
    props = { ...props, build: { ...props.build, game: 'poe1', classId: 'Witch' }, gemsCatalog: [...catalog, poe1] };
    render(false);
    expect(byId(`${ids.classPillPrefix}Witch`).props['aria-pressed']).toBe(true);
    expect(byId(ids.detailCard).props['data-gem-id']).toBe(poe1.id);
    render(); click(ids.equipBtn);
    expect(props.onEquipGem).toHaveBeenLastCalledWith(expect.objectContaining({ gem: poe1 }));
  });
  it('clamps numeric previews, recovers deleted targets, and closes', () => {
    props.query = 'Added Cold'; render();
    for (const [input, expected] of [['99', 40], ['-1', 1], ['', 1], ['2.9', 2]] as const) {
      byId(ids.detailLevelInput).props.onChange({ target: { value: input } }); render();
      expect(byId(ids.detailLevelInput).props.value).toBe(expected);
    }
    props.build = { ...props.build, skills: props.build.skills.filter(group => group.id === 'second') }; render();
    expect(byId(ids.targetGroupSelect).props.value).toBe('second');
    props.build = { ...props.build, skills: [] }; render();
    expect(byId(ids.targetGroupSelect).props.value).toBe('__new__');
    click(ids.closeBtn); expect(props.onClose).toHaveBeenCalledOnce();
  });
  it('renders localized description, stats and named quality controls', () => {
    props.locale = 'zh-CN';
    props.gemsCatalog = [gem('described', { description: { en: 'A skill', zh: '[Key|造成伤害]' }, compiledMods: [mod('Damage', 25)] })];
    render();
    expect(text(byId(ids.detailDescription))).toBe('造成伤害');
    expect(text(byId(ids.detailStats))).toContain('25%');
    expect(text(byId(ids.detailStats))).not.toMatch(/[a-z]/i);
    expect(text(byId(ids.detailQualityToggle))).toContain('品质');
  });

  it('respects exceptional, awakened exceptional, low-max-level, and PoE 2 support caps in skill-group presets', () => {
    const rawPoe1 = JSON.parse(
      readFileSync(new URL('../../public/data/poe1-gems.json', import.meta.url), 'utf8'),
    ) as CompactGemsPayload;
    const byEn = (name: string): GemDefinition => {
      const entry = rawPoe1.gems.find((g) => g.en === name);
      expect(entry, `missing PoE 1 gem ${name}`).toBeDefined();
      return gem(entry!.en, {
        id: entry!.id,
        game: 'poe1',
        name: { en: entry!.en, zh: entry!.zh ?? entry!.en },
        category: entry!.cat,
        color: entry!.color,
        tags: entry!.tags,
      });
    };

    for (const name of ['Empower', 'Enhance', 'Enlighten', 'Greater Spell Echo']) {
      const def = byEn(name);
      expect(resolveGemPresetTarget(def, 'poe1', '20/20')).toEqual({ level: 3, quality: 20 });
      expect(resolveGemPresetTarget(def, 'poe1', '21/20')).toEqual({ level: 3, quality: 20 });
      expect(resolveGemPresetTarget(def, 'poe1', '21/23')).toEqual({ level: 3, quality: 23 });
    }
    for (const name of ['Awakened Empower', 'Awakened Enhance', 'Awakened Enlighten']) {
      const def = byEn(name);
      expect(resolveGemPresetTarget(def, 'poe1', '20/20')).toEqual({ level: 4, quality: 20 });
      expect(resolveGemPresetTarget(def, 'poe1', '21/20')).toEqual({ level: 4, quality: 20 });
      expect(resolveGemPresetTarget(def, 'poe1', '21/23')).toEqual({ level: 4, quality: 23 });
    }
    expect(resolveGemPresetTarget(byEn('Awakened Spell Echo'), 'poe1', '21/23')).toEqual({ level: 5, quality: 23 });
    expect(resolveGemPresetTarget(byEn('Disempower'), 'poe1', '21/23')).toEqual({ level: 1, quality: 23 });
    expect(resolveGemPresetTarget(byEn('Blood and Sand'), 'poe1', '20/20')).toEqual({ level: 6, quality: 20 });
    expect(resolveGemPresetTarget(byEn('Blood and Sand'), 'poe1', '21/23')).toEqual({ level: 7, quality: 23 });
    expect(resolveGemPresetTarget(byEn('Portal'), 'poe1', '21/23')).toEqual({ level: 1, quality: 23 });
    expect(resolveGemPresetTarget(byEn('Arc'), 'poe1', '21/23')).toEqual({ level: 21, quality: 23 });
    expect(resolveGemPresetTarget(byEn('Spell Echo'), 'poe1', '21/23')).toEqual({ level: 20, quality: 23 });
    expect(resolveGemPresetTarget(gem('PoE 2 Support', { game: 'poe2', category: 'support' }), 'poe2', '21/23')).toEqual({
      level: 1,
      quality: 23,
    });
    expect(resolveGemPresetTarget(byEn('Empower'), 'poe1', 'q0')).toEqual({ quality: 0 });
  });

  it('canonicalizes aliased and mixed-ID equipped gems for PoE 2 Gemcutting badges and Equipped filter', () => {
    const freezeSup = gem('poe2_chancetofreezesupport', {
      category: 'support',
      color: 'green',
      name: { en: 'Chance to Freeze', zh: '冰冻几率', zhTw: '冰凍機率' },
      altIds: ['SupportChanceToFreezePlayer'],
      gemClasses: ['Sorceress'],
    });
    props.locale = 'zh-CN';
    props.gemsCatalog = [ice, freezeSup];
    // Alias-only equipped gem
    props.build = {
      ...props.build,
      skills: [{
        id: 'g1',
        label: 'Main',
        enabled: true,
        gems: [{ instanceId: 'a1', gemId: 'SupportChanceToFreezePlayer', level: 3, quality: 0, enabled: true }],
      }],
    };
    render();
    click(`${ids.categoryPillPrefix}support`);
    expect(text(byId('engraving-equipped-only-btn'))).toContain('(1)');
    expect(text(byId('engraving-equipped-badge'))).toContain('Lv.3');
    click('engraving-equipped-only-btn');
    expect(tiles().map(tile => tile.props['data-gem-id'])).toEqual([freezeSup.id]);

    // Mixed canonical + alias duplicates deduplicate to 1 equipped gem with highest level
    props.build = {
      ...props.build,
      skills: [{
        id: 'g1',
        label: 'Main',
        enabled: true,
        gems: [
          { instanceId: 'a1', gemId: 'SupportChanceToFreezePlayer', level: 3, quality: 0, enabled: true },
          { instanceId: 'a2', gemId: freezeSup.id, level: 7, quality: 0, enabled: true },
        ],
      }],
    };
    render();
    expect(text(byId('engraving-equipped-only-btn'))).toContain('(1)');
    expect(text(byId('engraving-equipped-badge'))).toContain('Lv.7');
  });

  it.each([
    ['TriggeredCraterFromEnduranceChargePlayer', 'Crater', '陨坑', '隕石坑'],
    ['TriggeredBoneShrapnelOnPinPlayer', 'Bone Shrapnel Explosion', '钙质碎片爆破', '骨片爆炸'],
    ['TriggeredAcceleratedGrowthOnDrenchPlayer', 'Accelerated Growth', '迅猛绽放', '飛速生長'],
    ['TriggeredElementalDischargeOnConsumeIgnitePlayer', 'Elemental Discharge', '元素解放', '元素解放'],
  ] as const)('inspects internal PoE 2 item-granted skill %s in read-only mode without altering catalog count', (skillId, en, zhCn, zhTw) => {
    const publicTileCount = (() => {
      render();
      return tiles().length;
    })();
    props.inspectTarget = { gemId: skillId, nonce: 10, level: 18, quality: 0 };
    for (const [locale, expectedName] of [['en', en], ['zh-CN', zhCn], ['zh-TW', zhTw]] as const) {
      props.locale = locale;
      render();
      expect(byId(ids.detailCard).props['data-gem-id']).toBe(skillId);
      expect(byId(ids.detailLevelInput).props.value).toBe(18);
      expect(text(byId(ids.detailCard))).toContain(expectedName);
      expect(byId('gem-engraving-item-only-note')).toBeDefined();
      expect(byId(ids.equipBtn)).toBeUndefined();
      expect(tiles().some(tile => tile.props['data-gem-id'] === skillId)).toBe(false);
      expect(tiles().length).toBeGreaterThanOrEqual(publicTileCount);
    }
  });
});

describe('PoE 2 1.0 gem data', () => {
  const legacyIds = ['poe2_bleedsupport', 'poe2_bleedsupporttwo', 'poe2_bleedsupportthree', 'poe2_bleedsupportfour'];
  const triggeredIds = [
    'poe2_triggeredimpalingbladeonstun', 'poe2_triggeredbloodnovafromlifeflask',
    'poe2_triggeredtoxicpustuleonpoison', 'poe2_triggeredfleshchunksonkill', 'poe2_triggeredmoonbeamfrompowercharge',
    'poe2_triggeredburiedbladefromfrenzycharge', 'poe2_triggeredskitteringstoneonslam', 'poe2_lightlessstalker',
  ];
  let definitions: Map<string, GemDefinition>;
  const loadGem = (id: string) => {
    if (!definitions) {
      const payload = JSON.parse(readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload;
      const catalog = registerGemsData('poe2', payload);
      definitions = new Map(catalog.map(entry => [entry.id, entry]));
    }
    const entry = definitions.get(id);
    expect(entry, id).toBeDefined();
    return entry!;
  };

  it.each([
    ['en', 'Requires Level 72', 'Attack Damage: 296% of base', 'Damage Effectiveness'],
    ['zh-CN', '需求等级 72', '攻击伤害: 基础的 296%', '伤害效用'],
    ['zh-TW', '需求等級 72', '攻擊傷害: 基礎的 296%', '傷害效用'],
  ] as const)('shows level 17 Impaling Blade requirements and attack damage in %s', (locale, requirement, attack, effectiveness) => {
    const definition = loadGem('poe2_triggeredimpalingbladeonstun');
    const legacyDefinition = { ...definition, levelScaling: { ...definition.levelScaling, 17: { ...definition.levelScaling?.[17], reqLevel: undefined } } };
    const detail = buildGemDetailViewModel(legacyDefinition, 17, 0, locale);
    expect(detail.requirementLine).toContain(requirement);
    expect(detail.requirementLine).not.toContain('76');
    expect(detail.scalingLines).toContain(attack);
    expect(detail.scalingLines.join(' ')).not.toMatch(new RegExp(`${effectiveness}|343%`));
  });

  it('hides Bleed I–IV in engraving, Quick Add and support replacement', () => {
    const retired = legacyIds.map(loadGem);
    for (const entry of retired) {
      expect(entry.legacyRemoved).toBe(true);
      expect(isPublicGem(entry)).toBe(false);
    }
    const available = gem('Bleeding Control', { category: 'support', name: { en: 'Bleeding Control', zh: '流血控制' } });
    const gems = [ice, available, ...retired];
    expect(search({ gems, query: 'Bleed' }).items).toEqual([available]);

    const group = props.build.skills[0]!;
    const socketed = { gemId: retired[0]!.id, instanceId: 'historical', level: 1, quality: 0, enabled: true };
    group.gems = [socketed, { gemId: ice.id, instanceId: 'active', level: 20, quality: 0, enabled: true }];
    const renderPicker = () => {
      let tree: ReactElement;
      do {
        hooks.cursor = 0;
        hooks.dirty = false;
        tree = GemSearchPicker({
          build: props.build, groupId: group.id, gemsCatalog: gems,
          locale: 'en', globalQuery: 'Bleed', hasActiveGem: true,
          socketedSupports: [{ instance: socketed, def: retired[0]! }],
          onAddOrReplaceGem: vi.fn(),
        });
        for (const effect of hooks.effects.splice(0)) effect();
      } while (hooks.dirty);
      return elements(tree);
    };
    const find = (tree: ReturnType<typeof renderPicker>, id: string) =>
      tree.find(node => node.props['data-testid'] === id);
    const optionIds = (tree: ReturnType<typeof renderPicker>) =>
      tree.filter(node => node.props['data-testid'] === 'gem-picker-option').map(node => node.key);
    find(renderPicker(), 'gem-picker-toggle-btn').props.onClick();
    expect(optionIds(renderPicker())).toEqual([available.id]);
    find(renderPicker(), 'gem-picker-sort-dps-toggle').props.onClick();
    find(renderPicker(), 'gem-picker-target-select').props.onChange({ target: { value: socketed.instanceId } });
    const replacementPicker = renderPicker();
    expect(find(replacementPicker, 'gem-picker-target-select').props.value).toBe(socketed.instanceId);
    expect(optionIds(replacementPicker)).toEqual([available.id]);
  });

  it.each([
    ['en', 'Bleed I', 'Removed in PoE 2 1.0. Kept for historical build compatibility and calculations, and omitted from in-game .build exports.'],
    ['zh-CN', '流血 I', '该宝石已在 PoE 2 1.0 中移除，仅保留用于历史构筑兼容与数值计算，导出游戏内 .build 时将自动跳过。'],
    ['zh-TW', '流血 I', '該寶石已在 PoE 2 1.0 中移除，僅保留用於歷史流派相容與數值計算，匯出遊戲內 .build 時將自動略過。'],
  ] as const)('inspects an equipped historical Bleed support in %s', (locale, name, notice) => {
    const legacy = loadGem(legacyIds[0]!);
    const group = props.build.skills[0]!;
    props.build.tree.treeVersion = '0_5';
    group.gems = [{ gemId: legacy.id, instanceId: 'historical', enabled: true, level: 1, quality: 0 }];
    props.locale = locale;
    props.gemsCatalog = [...catalog, legacy];
    props.inspectTarget = { gemId: legacy.id, targetGroupId: group.id, nonce: 1, level: 1 };
    render();

    expect(byId(ids.detailCard).props['data-gem-id']).toBe(legacy.id);
    expect(byId(ids.detailLevelInput).props.value).toBe(1);
    expect(text(byId(ids.detailCard))).toContain(name);
    expect(text(byId('gem-engraving-legacy-removed-note'))).toBe(notice);
    expect(byId(ids.equipBtn)).toBeUndefined();
    expect(byId('gem-engraving-item-only-note')).toBeUndefined();
    expect(tiles().map(tile => tile.props['data-gem-id'])).not.toContain(legacy.id);
    if (locale !== 'en') expect(text(byId(ids.detailCard))).not.toMatch(/Bleed|Add Support|Preview Level/);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes the eight 1.0 granted skill detail models at level 17 in %s', locale => {
    for (const id of triggeredIds) {
      const entry = loadGem(id);
      const detail = buildGemDetailViewModel(entry, 17, 0, locale);
      const expectedName = entry.name[locale === 'en' ? 'en' : locale === 'zh-CN' ? 'zh' : 'zhTw'];
      expect(expectedName, id).toBeTruthy();
      expect(gemDisplayName(entry, locale)).toBe(expectedName);
      expect(detail.name).toBe(expectedName);
      expect(detail.description, id).toBeTruthy();
      expect(detail.tags.length, id).toBeGreaterThan(0);
      const copy = [detail.name, detail.description, ...detail.tags, ...detail.scalingLines, ...detail.statLines, detail.requirementLine].join(' ');
      expect(copy, id).not.toMatch(/[\[\]|]/);
      if (locale !== 'en') expect(copy, id).not.toMatch(/[A-Za-z]{2,}/);
      if (id === triggeredIds[0]) {
        expect(detail.scalingLines.join(' ')).toContain('296%');
        expect(detail.statLines).toContain({ en: 'Impales on Hit', 'zh-CN': '击中时施加穿刺', 'zh-TW': '擊中時施加穿刺' }[locale]);
      }
    }
  });
});
