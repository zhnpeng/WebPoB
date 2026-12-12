import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item, PassiveNode } from '@webpob/core';
import { createSamplePoe1Build, createSamplePoe2Build } from '@webpob/data';
import { runCalcSetup } from './calcSetup.js';
import { calculateBuild } from './engine.js';
import * as coverageModule from './calcCoverage.js';
import * as matcher from './statMatcher.js';

afterEach(() => vi.restoreAllMocks());
const scan = (build: Build) => coverageModule.collectBuildModCoverage(build, runCalcSetup(build));
const item = (id: string, lines: string[]): Item => ({ id, name: 'Identical name', baseName: 'Gold Ring', slotType: 'Ring 1', rarity: 'RARE', quality: 0, implicits: [], explicits: lines });
const node = (id: number, stats: string[], kind: PassiveNode['kind'] = 'small'): PassiveNode => ({ id, name: { en: 'Same node', zh: '相同天赋' }, stats, kind, adjacent: [], x: 0, y: 0 });

describe('conservative worker coverage evidence', () => {
  it.each([createSamplePoe1Build, createSamplePoe2Build])('retains known, unknown, quoted and conditional EN/CN/TW text (%#)', create => {
    const build = create();
    const quoted = ['"A story about an exile"', '“流亡者的故事”', '"流亡者傳說"'];
    const conditional = ['20% increased Damage while on Low Life', '满血时攻击速度加快 20%', '滿血時增加 20% 攻擊速度'];
    build.config.customMods = ['+30 to Strength', '+30 力量', '+30 智慧', 'Mystery English effect', '未知效果甲', '無法識別的效果', ...quoted, ...conditional].join('\n');
    const entries = scan(build).details!.entries.filter(e => e.category === 'custom');
    expect(entries.find(e => e.original === '+30 to Strength')).toMatchObject({ status: 'recognized', parserStatus: 'matched', occurrences: 1 });
    for (const original of ['Mystery English effect', '未知效果甲', '無法識別的效果']) expect(entries.find(e => e.original === original)).toMatchObject({ status: 'unknown', reason: 'parser-unsupported-not-exclusion-proof' });
    for (const original of quoted) expect(entries.find(e => e.original === original)).toMatchObject({ status: 'ignored', reason: 'parser-ignored' });
    for (const original of conditional) expect(entries.find(e => e.original === original)).toMatchObject({ status: 'context-limited', parserStatus: 'matched' });
    expect(entries.filter(e => e.original.startsWith('+30'))).toHaveLength(3);
    expect(entries.find(e => e.original === '+30 力量')?.canonical).toContain('Strength');
    expect(entries.find(e => e.original === '+30 智慧')?.parserStatus).toBe('matched');
  });

  it('deduplicates occurrences within an identity and never conflates equal source names', () => {
    const build = createSamplePoe1Build();
    build.items.a = item('a', ['Unrecognized identical text', 'Unrecognized identical text']);
    build.items.b = item('b', ['Unrecognized identical text']);
    build.equipped['Ring 1'] = 'a';
    build.equipped['Ring 2'] = 'b';
    const entries = scan(build).details!.entries.filter(e => e.original === 'Unrecognized identical text');
    expect(entries).toHaveLength(2);
    expect(entries.map(e => e.occurrences).sort()).toEqual([1, 2]);
    expect(new Set(entries.map(e => e.sourceId)).size).toBe(2);
  });

  it('retains every actionable unknown and reports the exact known-record cap', () => {
    const build = createSamplePoe1Build();
    build.tree.allocatedNodeIds = [];
    build.equipped = {};
    build.config.customMods = [...Array.from({ length: 430 }, (_, i) => `+${i + 1} to Strength`), ...Array.from({ length: 450 }, (_, i) => `Unknown audit effect ${i}`)].join('\n');
    const coverage = scan(build);
    expect(coverage.details!.entries.filter(e => e.status === 'unknown')).toHaveLength(450);
    expect(coverage.details!.entries.filter(e => e.status !== 'unknown')).toHaveLength(400);
    expect(coverage.details!.omittedKnownEntries).toBe(30);
    expect(coverage.unparsedMods).toHaveLength(450);
  });

  it('distinguishes local resolution, inactive Bonded, and unselected equipment context', () => {
    const build = createSamplePoe2Build();
    build.items.auditArmour = { ...item('auditArmour', ['80% increased Armour', 'Bonded: +20 to maximum Life']), slotType: 'Body Armour', armourStats: { armour: 100 }, localStatsPrecomputed: false };
    build.items.auditSwap = { ...item('auditSwap', ['Unknown swap effect']), slotType: 'Weapon 1 Swap' };
    build.equipped['Body Armour'] = 'auditArmour';
    build.equipped['Weapon 1 Swap'] = 'auditSwap';
    build.activeWeaponSet = 1;
    const entries = scan(build).details!.entries;
    expect(entries.find(e => e.original === '80% increased Armour' && e.sourceId.includes('auditArmour'))).toMatchObject({ status: 'local', reason: 'local-resolution-not-line-proof' });
    expect(entries.find(e => e.original.startsWith('Bonded:') && e.sourceId.includes('auditArmour'))).toMatchObject({ status: 'inactive', reason: 'bonded-locked' });
    expect(entries.find(e => e.sourceId.includes('auditSwap'))).toMatchObject({ status: 'context-limited', reason: 'outside-selected-equipment' });
  });

  it('retains original and expanded item text without guessing a transformation', () => {
    const build = createSamplePoe1Build();
    build.items.audit = item('audit', ['Has +1 to maximum Life per player level']);
    build.equipped['Ring 1'] = 'audit';
    const entry = scan(build).details!.entries.find(e => e.sourceId.includes(':audit') && e.original.includes('per player level'));
    expect(entry?.original).toBe('Has +1 to maximum Life per player level');
    expect(entry?.effective).toBe(`+${build.level} to maximum Life`);
  });

  it.each(['poe1', 'poe2'] as const)('separates %s Timeless suppressed bases and actual generated text; labels structured/special routes', game => {
    const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
    const setup = runCalcSetup(build);
    const nodes = [node(900001, ['Unknown base suppressed']), node(900002, ['Unknown structured description']), node(900003, ['Unknown keystone description'], 'keystone'), node(900004, ['+5 to any Attribute'])];
    setup.tree = { ...setup.tree, nodes: Object.fromEntries(nodes.map(n => [n.id, n])) };
    setup.activeTreeNodes = new Set(nodes.map(n => n.id));
    setup.allAllocatedNodeDefs = nodes.slice(1);
    setup.nodeOverrides = {};
    build.tree.attributeOverrides = { 900004: 'dex' };
    setup.timelessEval = { ...setup.timelessEval, suppressedNodeIds: new Set([900001]), addedStatLines: [{ source: 'Timeless generated 900001', lines: ['+7 to Strength', 'Unknown generated effect'] }] };
    vi.spyOn(matcher, 'getStructuredPassiveMods').mockImplementation((_game, id) => id === 900002 ? { statCount: 1, mods: [{ name: 'Life', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Structured' }] } : null);
    const entries = coverageModule.collectBuildModCoverage(build, setup).details!.entries;
    expect(entries.find(e => e.sourceId === 'tree:900001')).toMatchObject({ status: 'inactive', reason: 'timeless-suppressed-base' });
    expect(entries.find(e => e.sourceId === 'tree:900002')).toMatchObject({ status: 'structured', parserStatus: 'unsupported' });
    expect(entries.find(e => e.sourceId === 'tree:900003')).toMatchObject({ status: 'special-route', parserStatus: 'unsupported' });
    expect(entries.find(e => e.sourceId === 'tree:900004')).toMatchObject({ original: '+5 to any Attribute', effective: '+5 to Dexterity' });
    expect(entries.filter(e => e.reason === 'timeless-generated-text')).toHaveLength(2);
    expect(entries.filter(e => e.reason === 'timeless-generated-text').every(e => e.textOrigin === 'generated')).toBe(true);
    expect(entries.find(e => e.original === 'Unknown generated effect')).toMatchObject({ status: 'context-limited', parserStatus: 'unsupported' });
  });

  it('keeps tattoo override/base identity separate and does not conflate equal node names', () => {
    const build = createSamplePoe1Build();
    const setup = runCalcSetup(build);
    const nodes = [node(900005, ['+10 to Strength']), node(900006, ['Unknown tattoo effect'])];
    setup.tree = { ...setup.tree, nodes: Object.fromEntries(nodes.map(n => [n.id, n])) };
    setup.activeTreeNodes = new Set(nodes.map(n => n.id));
    setup.allAllocatedNodeDefs = nodes;
    setup.nodeOverrides = { 900005: { stats: ['Unknown tattoo effect'] } };
    const entries = coverageModule.collectBuildModCoverage(build, setup).details!.entries;
    expect(entries.find(e => e.reason === 'overridden-base')).toMatchObject({ original: '+10 to Strength', status: 'inactive' });
    expect(entries.filter(e => e.original === 'Unknown tattoo effect')).toHaveLength(2);
    expect(new Set(entries.filter(e => e.original === 'Unknown tattoo effect').map(e => e.sourceId)).size).toBe(2);
  });

  it('records disabled flasks without adding them to active scan counts', () => {
    const build = createSamplePoe1Build();
    build.items.auditFlask = { ...item('auditFlask', ['Unknown flask effect']), slotType: 'Flask 1' };
    build.equipped['Flask 1'] = 'auditFlask';
    build.activeFlaskSlots = { ...build.activeFlaskSlots, 'Flask 1': false };
    const result = scan(build);
    expect(result.details!.entries.find(e => e.sourceId.includes('auditFlask'))).toMatchObject({ status: 'inactive', reason: 'flask-off' });
    expect(result.unparsedMods.some(e => e.text === 'Unknown flask effect')).toBe(false);
  });

  it('retains unlocked local Bonded originals without double-counting them as global lines', () => {
    const build = createSamplePoe2Build();
    const setup = runCalcSetup(build);
    setup.allAllocatedNodeDefs = [{ ...node(900008, []), name: { en: 'Wisdom of the Maji', zh: '马吉的智慧' } }];
    setup.equippedItems = [{ slot: 'Body Armour', item: { ...item('auditBonded', ['Bonded: 80% increased Armour']), slotType: 'Body Armour', localStatsPrecomputed: false, armourStats: { armour: 100 } } }];
    const result = coverageModule.collectBuildModCoverage(build, setup);
    expect(result.details!.entries.find(e => e.original === 'Bonded: 80% increased Armour')).toMatchObject({ status: 'context-limited', parserStatus: 'matched', reason: 'local-resolution-not-line-proof' });
    expect(result.unparsedMods.some(e => e.text.includes('Bonded: 80%'))).toBe(false);
  });

  it('uses actual class-option text and retains rune refresh originals; direct Timeless Mods are not invented as text', () => {
    const build = createSamplePoe2Build();
    const setup = runCalcSetup(build);
    const base = node(900007, ['Unknown base class text']);
    base.classOptions = { [build.classId]: { name: 'Effective class', stats: ['+12 to Strength'] } };
    setup.tree = { ...setup.tree, nodes: { 900007: base } };
    setup.activeTreeNodes = new Set([900007]);
    setup.allAllocatedNodeDefs = [base];
    setup.nodeOverrides = {};
    setup.equippedItems = [{ slot: 'Ring 1', item: item('auditRune', ['Old rune text']) }];
    setup.expandPoe2LocalRunes = (_slot, raw) => ({ ...raw, explicits: ['+10 to maximum Life'] });
    setup.timelessEval = { ...setup.timelessEval, addedStatLines: [], addedMods: [{ name: 'Life', type: 'BASE', value: 99, flags: 0, keywordFlags: 0, source: 'Direct Timeless Mod' }] };
    const result = coverageModule.collectBuildModCoverage(build, setup);
    expect(result.details!.entries.find(e => e.sourceId === 'tree:900007' && e.status !== 'inactive')).toMatchObject({ source: 'Effective class', original: '+12 to Strength' });
    expect(result.details!.entries.find(e => e.original === 'Unknown base class text')).toMatchObject({ status: 'inactive', reason: 'overridden-base' });
    expect(result.details!.entries.find(e => e.original === 'Old rune text')).toMatchObject({ status: 'context-limited', reason: 'rune-refresh-original' });
    expect(result.details!.entries.find(e => e.original === '+10 to maximum Life' && e.sourceId.includes('auditRune'))).toMatchObject({ textOrigin: 'effective' });
    expect(result.details!.entries.some(e => e.source === 'Direct Timeless Mod')).toBe(false);
    expect(result.details!.limitations).toContain('timeless-tattoo-radius-partial');
  });

  it.each([createSamplePoe1Build, createSamplePoe2Build])('leaves all combat and breakdown output identical with detail metadata removed (%#)', create => {
    const build = create();
    const baseline = calculateBuild(build);
    const collect = coverageModule.collectBuildModCoverage;
    vi.spyOn(coverageModule, 'collectBuildModCoverage').mockImplementation((...args) => { const result = collect(...args); delete result.details; return result; });
    const without = calculateBuild(build);
    const { coverage: _a, ...numericBaseline } = baseline;
    const { coverage: _b, ...numericWithout } = without;
    expect(numericBaseline).toEqual(numericWithout);
    expect(baseline.coverage?.details).toBeDefined();
    expect(without.coverage?.details).toBeUndefined();
  });
});
