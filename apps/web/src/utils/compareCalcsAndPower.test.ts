import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveActiveTreeReachability } from '@webpob/calc';
import { getWeaponSlotsForSet } from '@webpob/core';
import type {
  Build, CalcOutput, EquipmentSlotId, GameId, GemInstance, Item, PassiveNode, SkillGroup, StatBreakdownRow,
} from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerBaseItems, registerTreeData } from '@webpob/data';
import { CompareCalcsView } from '../components/CompareCalcsView';
import { ComparePowerReport } from '../components/ComparePowerReport';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';
import { reconcilePoe2Unlocks } from './poe2/poe2UnlockTransition';
import * as power from './compareCalcsAndPower';
import {
  buildComparePowerCandidates, diffBreakdownRowSources, diffCalcBreakdowns, evaluateComparePowerReport,
  sortComparePowerRows, type ComparePowerCandidate,
} from './compareCalcsAndPower';

vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});

function metric(label: string, props: Partial<StatBreakdownRow> = {}): StatBreakdownRow {
  return { label, labelZh: label, base: 1, incPct: 0, moreMultiplier: 1, total: 1, sources: [], ...props };
}
function calc(build: Build, ...breakdowns: StatBreakdownRow[]): CalcOutput {
  return {
    ...createEmptyCalcOutput(build),
    breakdowns: breakdowns.length ? breakdowns : [metric('Total DPS', { labelZh: '总 DPS' })],
    context: {
      requestedGame: build.game, resolvedGame: build.game, status: 'ready',
      requestedTreeVersion: build.tree.treeVersion, resolvedTreeVersion: build.tree.treeVersion,
      reasons: [], dataRevision: JSON.stringify(['manifest-v1', 1, [['tree', 'synthetic']]]),
      assets: [{ file: 'tree', hash: 'synthetic', required: true, status: 'ready' }],
    },
  };
}
function equip(build: Build, slot: EquipmentSlotId, baseName: string, fields: Partial<Item> = {}) {
  const item: Item = { id: slot, name: baseName, baseName, slotType: slot, rarity: 'RARE', quality: 0,
    implicits: [], explicits: [], ...fields };
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
  return item;
}
const gem = (gemId: string, level = 1, quality = 0): GemInstance =>
  ({ gemId, instanceId: gemId, enabled: true, level, quality });
const group = (id: string, ...gems: GemInstance[]): SkillGroup => ({ id, label: id, enabled: true, gems });

describe('Calcs comparison', () => {
  const build = createEmptyBuild('poe1');
  it('pairs canonical labels within sections, preserves order and hides equal rows by default', () => {
    const current = calc(build, metric('Maximum Life'), metric('Armour'), metric('Flat', { section: 'res_life' }),
      metric('Flat', { section: 'offence_hit' }));
    const reference = calc(build, metric('Flat', { section: 'offence_hit', moreMultiplier: 1.2 }),
      metric('  MAXIMUM LIFE ', { base: 1.00001 }), metric('Life Regen'), metric('Armour', { incPct: 0.001 }));
    const rows = diffCalcBreakdowns(current, reference, build, build, 'en');
    expect(rows.map(r => [r.label, r.group, r.changed])).toEqual([
      ['Maximum Life', 'resources', false], ['Flat', 'resources', true], ['Life Regen', 'resources', true],
      ['Armour', 'defence', true], ['Flat', 'offence', true],
    ]);
    expect(rows[1]?.reference).toBeUndefined();
    expect(rows[2]?.current).toBeUndefined();
    const markup = renderToStaticMarkup(createElement(CompareCalcsView, {
      currentBuild: build, referenceBuild: build, pair: { current, reference }, locale: 'en',
    }));
    expect(markup).toContain('Show only differences');
    expect(markup).toContain('Life Regen');
    expect(markup).not.toContain('Maximum Life');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes both sides and matches renamed equipment in %s', locale => {
    const props = { labelZh: '[ES|能量护盾]', labelZhTw: '[ES|能量護盾]', section: 'res_es' } as const;
    const current = metric('[ES|Energy Shield]', { ...props, sources: [
      { type: 'BASE', source: 'Level 2', value: 10 },
      { type: 'BASE', source: 'Item (Body Armour): [Item|Rare A]', value: '+85' },
      { type: 'INC', source: 'Support: [Skill|Spell Echo Support]', value: '3 (2% ES)' },
    ] });
    const reference = metric(current.label, { ...props, sources: [
      { type: 'BASE', source: 'Item (Body Armour): [Item|Rare B]', value: '+120' },
      { type: 'BASE', source: ' Level 2 ', value: '10' },
      { type: 'MORE', source: 'Tree: [Node|Shield]', value: '[Val|2]' },
    ] });
    const diff = diffCalcBreakdowns(calc(build, current), calc(build, reference), build, build, locale)[0]!;
    expect(diff).toMatchObject({ hasNumericDiff: false, hasSourceDiff: true, changed: true });
    const { common, currentOnly, referenceOnly } = diff.sources;
    expect(common).toMatchObject([{ valueChanged: true, curVal: '+85', refVal: '+120' }, { valueChanged: false }]);
    expect(currentOnly).toHaveLength(1);
    expect(referenceOnly).toMatchObject([{ refVal: '2' }]);
    const display = JSON.stringify([diff.label, diff.sources]);
    expect(display).not.toMatch(/\[[A-Za-z]+\|/);
    if (locale !== 'en') expect(display).not.toMatch(/Item \(|Level |Tree:|Support:|BASE|MORE/);
    if (locale === 'zh-TW') {
      expect(display).toContain('能量護盾');
      expect(display).toContain('裝備');
      expect(display).not.toMatch(/[护装备赋级础辅]/);
    } else expect(display).toContain(locale === 'en' ? 'Energy Shield' : '能量护盾');
  });

  it('preserves repeated contributions and never guesses ambiguous slots or pairs across types', () => {
    const item = (name: string, value: number) => ({ source: `Item (Helmet): ${name}`, value, type: 'BASE' as const });
    const a = metric('Life', { sources: [item('A', 1), item('A', 2), item('B', 3)] });
    const b = metric('Life', { sources: [item('A', 2), item('C', 9), item('A', 1), { ...item('B', 3), type: 'INC' }] });
    const diff = diffBreakdownRowSources(a, b, {}, {}, 'poe1', 'en');
    expect(diff.common.map(s => s.valueChanged)).toEqual([false, false]);
    expect(diff.currentOnly).toHaveLength(1);
    expect(diff.referenceOnly).toHaveLength(2);
  });

  it('withholds numeric controls without verified calculations', () => {
    const markup = renderToStaticMarkup(createElement(CompareCalcsView, {
      currentBuild: build, referenceBuild: build, pair: null, locale: 'zh-TW',
    }));
    expect(markup).toContain('已驗證');
    expect(markup).not.toContain('compare-calcs-search');
    const power = renderToStaticMarkup(createElement(ComparePowerReport, {
      current: build, effectiveReference: build, pair: null, locale: 'zh-CN', epoch: 1, onTransformBuild: vi.fn(),
    }));
    expect(power).toMatch(/compare-power-run[^>]*disabled/);
  });
});

describe('reference upgrades', () => {
  it('uses active slots, enforces unlocks, rejects invalid gear and clones a fresh item on every apply', () => {
    const cur = createEmptyBuild('poe2');
    equip(cur, 'Weapon 1', 'Test Bow');
    equip(cur, 'Belt', 'Test Belt');
    equip(cur, 'Body Armour', 'Test Armour', { id: 'compare-item-Body-Armour' });
    const ref = structuredClone(cur);
    equip(ref, 'Body Armour', 'Test Armour', { explicits: ['+90 to maximum Life'] });
    equip(ref, 'Helmet', 'Test Boots', { slotType: 'Boots' });
    equip(ref, 'Weapon 2', 'Test Shield');
    equip(ref, 'Weapon 1 Swap', 'Test Bow');
    equip(ref, 'Ring 3', 'Test Ring');
    equip(ref, "Prospero's Coin 1", 'Test Coin');
    equip(ref, 'Squire Boots', 'Test Boots');
    equip(ref, 'Flask 1', 'Test Life Flask');
    equip(ref, 'Charm 1', 'Test Charm');
    equip(ref, 'Charm 6', 'Test Charm');
    const before = structuredClone([cur, ref]);
    const candidates = buildComparePowerCandidates(cur, ref, 'en');
    expect(candidates.map(c => c.detail)).toEqual(['Body Armour', 'Flask 1', 'Charm 1']);
    const next = candidates[0]!.apply(cur);
    const id = next.equipped['Body Armour']!;
    expect(cur.items[id]).toBeUndefined();
    expect(ref.items[id]).toBeUndefined();
    expect(next.items[id]?.explicits).toEqual(['+90 to maximum Life']);
    next.items[id]!.explicits.push('changed');
    expect(candidates[0]!.apply(cur).items[id]!.explicits).toHaveLength(1);
    expect(candidates[1]!.apply(cur).activeFlaskSlots?.['Flask 1']).toBe(true);
    expect([cur, ref]).toEqual(before);
    cur.tree.allocatedNodeIds.push(34785);
    expect(buildComparePowerCandidates(cur, ref, 'en').some(c => c.detail === 'Ring 3')).toBe(true);
    expect(buildComparePowerCandidates(cur, createEmptyBuild('poe1'), 'en')).toEqual([]);
  });

  it('requires usable PoE 2 charm capacity and the belt exception for swapped flasks', () => {
    const cur = createEmptyBuild('poe2');
    const ref = structuredClone(cur);
    equip(ref, 'Flask 1', 'Ultimate Mana Flask');
    equip(ref, 'Flask 2', 'Ultimate Life Flask');
    equip(ref, 'Charm 1', 'Amethyst Charm');
    equip(ref, 'Charm 3', 'Amethyst Charm');
    equip(ref, 'Charm 4', 'Amethyst Charm');
    const ids = () => buildComparePowerCandidates(cur, ref, 'en').map(c => c.id);
    expect(ids()).toEqual([]);
    const belt = equip(cur, 'Belt', 'Test Belt', { charmSlots: 3 });
    expect(ids()).toEqual(['item-Charm-1', 'item-Charm-3']);
    delete belt.charmSlots;
    belt.rawText = 'Charm Slots: 3';
    expect(ids()).toEqual(['item-Charm-1', 'item-Charm-3']);
    belt.explicits = ['Life and Mana Flasks can be equipped in either slot', 'Has 1 Charm Slot', '+1 Charm Slot'];
    expect(ids()).toEqual(['item-Flask-1', 'item-Flask-2', 'item-Charm-1']);
    cur.config.customMods = '+1 Charm Slot';
    cur.config.rawInputs = { __questCharmSlots: 1 };
    expect(ids()).toContain('item-Charm-4');
    cur.tree.allocatedNodeIds.push(22820);
    expect(ids()).not.toContain('item-Charm-4');
    expect(ids()).toContain('item-Charm-3');
    // Legacy 0_5 trees cap CharmLimit at 3 even with quest + belt grants = 4
    cur.tree.allocatedNodeIds = cur.tree.allocatedNodeIds.filter(id => id !== 22820);
    cur.tree.treeVersion = '0_5';
    expect(ids()).not.toContain('item-Charm-4');
    expect(ids()).toContain('item-Charm-3');
    // Oasis / CannotUseCharms suppresses charm upgrades unless Wildwood Empowerment consumes equipped charms
    cur.tree.treeVersion = '1_0';
    cur.config.customMods = '+1 Charm Slot\nCannot use Charms';
    expect(ids().some(id => id.startsWith('item-Charm-'))).toBe(false);
    cur.config.customMods = '+1 Charm Slot\nCannot use Charms\nGrants Wildwood Empowerment bonuses based on your Charms';
    expect(ids()).toContain('item-Charm-4');
  });

  it('uses only the active set and selected passive effect for charm grants', () => {
    const { current, ref } = graph('poe2');
    const tree = structuredClone(getTreeForGame('poe2', '99_88'));
    tree.nodes[7]!.stats = ['+1 Charm Slot'];
    tree.nodes[7]!.variantEffects = [{ id: 99, name: { en: 'Choice', zh: '选项' }, stats: ['+3 Charm Slots'] }];
    registerTreeData(tree);
    equip(ref, 'Charm 3', 'Amethyst Charm');
    const offered = () => buildComparePowerCandidates(current, ref, 'en').some(c => c.id === 'item-Charm-3');
    expect(offered()).toBe(false);
    current.tree.masteryEffects[7] = '99';
    expect(offered()).toBe(true);
    current.activeWeaponSet = 2;
    expect(offered()).toBe(false);
  });

  it('respects equipment disablers and ignores identity-only differences', () => {
    const cur = createEmptyBuild('poe1');
    equip(cur, 'Helmet', 'Test Helm', { explicits: ["Can't use Chest armour"] });
    equip(cur, 'Boots', 'Test Boots');
    const ref = structuredClone(cur);
    equip(ref, 'Boots', 'Test Boots', { id: 'different' });
    equip(ref, 'Body Armour', 'Test Armour');
    expect(buildComparePowerCandidates(cur, ref, 'en')).toEqual([]);
  });

  it.each([
    ['poe1', 'poe1_arc', 'poe1_sup_spell_echo', 'poe1_wrath'],
    ['poe2', 'poe2_spark', 'poe2_rapidcastingsupport', 'poe2_herald_of_ice'],
  ] as const)('matches the active skill, upgrades gems and sanitizes new groups for %s', (game, active, support, aura) => {
    const cur = createEmptyBuild(game);
    cur.skills = [group('main', gem(active, 10))];
    cur.mainSkillGroupId = 'main';
    const ref = structuredClone(cur);
    ref.skills = [group('main', gem(aura)), group('other', gem(active, 15, 20), gem(support))];
    Object.assign(ref.skills[0]!, { slot: 'Helmet', weaponSets: [1, 3], includeInFullDps: true });
    const before = structuredClone([cur, ref]);
    const rows = buildComparePowerCandidates(cur, ref, 'en');
    expect(rows.map(c => c.category)).toEqual(['skill', 'skill', 'skill']);
    expect(rows[0]!.apply(cur).skills[0]?.gems[0]).toMatchObject({ level: 15, quality: 20, instanceId: active });
    const added = rows[1]!.apply(cur).skills[0]?.gems[1];
    expect(added?.gemId).toBe(support);
    expect(added?.instanceId).not.toBe(support);
    const buff = rows[2]!.apply(cur).skills[1]!;
    expect(buff.id).not.toBe('main');
    expect(buff.gems[0]!.instanceId).not.toBe(aura);
    expect(buff.slot ?? buff.includeInFullDps).toBeUndefined();
    expect(buff.weaponSets).toEqual(game === 'poe2' ? [1] : undefined);
    expect([cur, ref]).toEqual(before);
    if (game === 'poe2') {
      ref.skills[0]!.weaponSets = [3];
      expect(buildComparePowerCandidates(cur, ref, 'en').map(c => c.id)).not.toContain('buff-1');
    }
    cur.skills[0]!.gems.push(...Array.from({ length: 5 }, (_, i) => gem(`unknown-${i}`)));
    ref.skills[0]!.sourceItemId = 'granted';
    expect(buildComparePowerCandidates(cur, ref, 'en')).toHaveLength(1);
  });

  it('bounds buffs, skips existing or item-granted actives, and upgrades shared support quality', () => {
    const cur = createEmptyBuild('poe1');
    cur.skills = [group(cur.mainSkillGroupId, gem('poe1_arc'), gem('poe1_sup_spell_echo')), group('a', gem('poe1_wrath'))];
    const ref = structuredClone(cur);
    ref.skills[0]!.gems[1]!.quality = 20;
    for (const name of ['determination', 'grace', 'discipline', 'hatred', 'anger', 'zealotry', 'haste',
      'conductivity', 'flammability', 'frostbite', 'despair', 'vulnerability']) {
      ref.skills.push(group(name, gem(`poe1_${name}`)));
    }
    ref.skills[2]!.source = 'Item';
    ref.skills[3]!.gems[0]!.fromItem = true;
    ref.skills[4]!.enabled = false;
    const rows = buildComparePowerCandidates(cur, ref, 'en');
    expect(rows).toHaveLength(9);
    expect(rows[0]!.apply(cur).skills[0]!.gems[1]!.quality).toBe(20);
    expect(rows.map(c => c.label)).not.toEqual(expect.arrayContaining(['Wrath']));
    expect(rows[1]!.label).toBe('Hatred');
  });
});

describe.each([1, 2] as const)('PoE 1 weapon set %i', set => {
  beforeAll(() => {
    registerBaseItems(JSON.parse(readFileSync(new URL('../../public/data/poe1-bases.json', import.meta.url), 'utf8')));
  });
  const { main, off } = getWeaponSlotsForSet(set);

  it.each([
    ['Vaal Axe', 'Archon Kite Shield', false],
    ['Iron Sword', 'Artillery Quiver', false],
    ['Short Bow', 'Archon Kite Shield', false],
    ['Short Bow', 'Rusted Sword', false],
    ['Rusted Sword', 'Vaal Axe', false],
    ['Driftwood Wand', 'Rusted Sword', false],
    ['Rusted Sword', 'Driftwood Wand', false],
    ['Short Bow', 'Artillery Quiver', true],
    ['Driftwood Wand', 'Archon Kite Shield', true],
    ['Driftwood Wand', 'Driftwood Wand', true],
    ['Rusted Sword', 'Rusted Sword', true],
  ] as const)('checks both directions of %s and %s', (mainName, offName, compatible) => {
    const cur = createEmptyBuild('poe1');
    cur.activeWeaponSet = set;
    const ref = structuredClone(cur);
    // Iron Sword is an imported base without a catalogue record.
    const weapon = equip(cur, main, mainName, mainName === 'Iron Sword' ? { weaponStats: {
      weaponType: 'Sword', twoHanded: false, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5,
    } } : {});
    const other = equip(ref, off, offName);
    const incomingOff = buildComparePowerCandidates(cur, ref, 'en');
    expect(incomingOff).toHaveLength(compatible ? 1 : 0);
    if (compatible) expect(incomingOff[0]!.apply(cur).equipped[main]).toBe(weapon.id);

    const inactive = getWeaponSlotsForSet(set === 1 ? 2 : 1);
    equip(ref, inactive.off, 'Archon Kite Shield');
    const [incomingMain] = buildComparePowerCandidates(ref, cur, 'en');
    const next = incomingMain!.apply(ref);
    expect(next.items[next.equipped[main]!]!.baseName).toBe(mainName);
    expect(next.equipped[off]).toBe(compatible ? other.id : undefined);
    expect(next.items[other.id]).toEqual(other);
    expect(next.equipped[inactive.off]).toBe(inactive.off);
    expect(ref.equipped[off]).toBe(other.id);
  });
});

function graph(game: GameId) {
  const version = '99_88';
  const nodes: Record<number, PassiveNode> = {};
  function add(id: number, kind: PassiveNode['kind'], adjacent: number[], extra: Partial<PassiveNode> = {}) {
    nodes[id] = { id, name: { en: `Node ${id}`, zh: `天赋 ${id}`, zhTw: `天賦 ${id}` },
      x: id, y: 0, stats: [], kind, adjacent, ...extra };
  }
  add(1, 'start', [2, 4, 5, 6, 7, 8, 9, 10, 11, 65536]);
  add(2, 'small', [1, 3]);
  add(3, 'keystone', [2]);
  add(4, 'notable', [1]);
  add(5, 'notable', [1], { ascendancyId: 'Foreign' });
  add(6, 'notable', [1], { classStartId: 'Foreign' });
  add(7, 'notable', [1]);
  add(8, 'jewel', [1]);
  add(9, 'jewel', [1]);
  add(10, 'notable', [1]);
  add(11, 'notable', [1]);
  add(12, 'keystone', []);
  add(17788, 'jewel', []);
  add(65536, 'notable', [1]);
  for (let i = 20; i <= 32; i++) add(i, i === 32 ? 'notable' : 'small', [i + 1]);
  nodes[1]!.adjacent.push(20);
  registerTreeData({ ...getTreeForGame(game), version, isOfficialFull: true, nodes });
  const current = createEmptyBuild(game);
  current.tree = { ...current.tree, treeVersion: version, allocatedNodeIds: [1, 8, 17788],
    weaponSet1NodeIds: [7], weaponSet3NodeIds: [10], clusterNodeIds: [11] };
  const ref = structuredClone(current);
  ref.tree.treeVersion = '99.88';
  ref.tree.allocatedNodeIds = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 32, 17788, 65536];
  ref.tree.weaponSet2NodeIds = [4];
  return { current, ref };
}

describe('passive paths and jewels', () => {
  it.each(['poe1', 'poe2'] as const)('requires a shared official %s tree, valid sockets and reachable nodes', game => {
    const { current, ref } = graph(game);
    const jewel: Item = { id: 'j', name: 'Example', baseName: game === 'poe1' ? 'Cobalt Jewel' : 'Ruby',
      slotType: 'Any', quality: 0, rarity: 'UNIQUE', implicits: [], explicits: [] };
    ref.items.j = jewel;
    ref.tree.socketedJewels = { 8: 'j', 9: 'j' };
    if (game === 'poe2') ref.tree.socketedJewels[17788] = 'j';
    const before = structuredClone([current, ref]);
    const rows = buildComparePowerCandidates(current, ref, 'zh-TW');
    expect(rows.map(r => r.id)).toEqual(['jewel-8', 'tree-4', 'tree-3']);
    expect(rows.map(r => r.pointsCost)).toEqual([undefined, 1, 2]);
    const next = rows[0]!.apply(current);
    const id = next.tree.socketedJewels?.[8]!;
    expect(id).not.toBe('j');
    expect(next.items[id]).toMatchObject({ name: 'Example' });
    expect(rows[1]?.label).toBe('天賦 4');
    expect(rows.slice(1).map(r => r.detail)).toEqual(['核心天賦', '關鍵天賦']);
    expect(buildComparePowerCandidates(current, ref, 'zh-CN').slice(1).map(r => r.detail))
      .toEqual(['核心天赋', '基石天赋']);
    for (const [locale, subtitle] of [['zh-CN', '2 个核心/基石天赋'], ['zh-TW', '2 個核心/關鍵天賦']] as const) {
      expect(renderToStaticMarkup(createElement(ComparePowerReport, {
        current, effectiveReference: ref, pair: null, locale, epoch: 1, onTransformBuild: vi.fn(),
      }))).toContain(subtitle);
    }
    expect(rows[2]!.apply(current).tree.allocatedNodeIds).toEqual([1, 8, 17788, 2, 3]);
    expect([current, ref]).toEqual(before);
    ref.tree.treeVersion = 'other';
    expect(buildComparePowerCandidates(current, ref, 'en')).toEqual([]);
    current.tree.treeVersion = 'other';
    expect(buildComparePowerCandidates(current, ref, 'en')).toEqual([]);
  });

  it('resolves shadow IDs, requires shared prerequisites and rejects conflicting sibling choices', () => {
    const { current, ref } = graph('poe2');
    const tree = structuredClone(getTreeForGame('poe2', '99_88'));
    tree.nodes[41] = { ...tree.nodes[4]!, id: 41, shadowOfNodeId: 4 };
    tree.nodes[42] = { ...tree.nodes[2]!, id: 42, shadowOfNodeId: 2 };
    tree.nodes[1]!.isMultipleChoice = true;
    tree.nodes[4]!.isMultipleChoiceOption = tree.nodes[7]!.isMultipleChoiceOption = true;
    tree.nodes[2]!.unlockConstraint = { nodes: [7] };
    registerTreeData(tree);
    current.tree.weaponSet2NodeIds = [42];
    ref.tree.allocatedNodeIds = [1, 3, 41];
    ref.tree.weaponSet1NodeIds = [];
    ref.tree.weaponSet2NodeIds = [];
    const rows = () => buildComparePowerCandidates(current, ref, 'en');
    expect(rows()).toEqual([]);
    current.tree.weaponSet1NodeIds = [];
    expect(rows().map(c => c.id)).toEqual(['tree-4']);
    current.tree.allocatedNodeIds.push(7);
    expect(rows().map(c => c.id)).toEqual(['tree-3']);
    const next = rows()[0]!.apply(current);
    expect(next.tree.allocatedNodeIds.slice(-2)).toEqual([2, 3]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    current.tree.allocatedNodeIds.push(41);
    current.tree.allocatedNodeIds = current.tree.allocatedNodeIds.filter(id => id !== 7);
    expect(rows()).toEqual([]);
  });

  it('uses a shared Intuitive Leap socket to skip travel to Potency of Will', () => {
    const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')));
    registerTreeData(tree);
    const current = createEmptyBuild('poe1');
    current.tree.treeVersion = tree.version;
    current.tree.allocatedNodeIds = [54447, 57264, 37569, 36542, 4397, 31875, 60398, 7388, 47251, 10490, 33479, 63976, 6204, 48423, 6230];
    const ref = structuredClone(current);
    ref.tree.allocatedNodeIds.push(1006);
    current.items.jump = { id: 'jump', name: 'Intuitive Leap', baseName: 'Viridian Jewel', slotType: 'Any',
      quality: 0, rarity: 'UNIQUE', implicits: [], explicits: [], rawText: 'Radius: Small' };
    current.tree.socketedJewels = { 6230: 'jump' };
    const [candidate] = buildComparePowerCandidates(current, ref, 'en');
    expect(candidate).toMatchObject({ id: 'tree-1006', pointsCost: 1 });
    expect(candidate!.apply(current).tree.allocatedNodeIds).toEqual(ref.tree.allocatedNodeIds);
    current.tree.socketedJewels = {};
    expect(buildComparePowerCandidates(current, ref, 'en')[0]?.pointsCost).not.toBe(1);
  });

  it.each([
    [[52241], [], [], 1],
    [[], [52241], [], 1],
    [[], [], [52241], 1],
    [[4739], [52241], [], 2],
  ] as [number[], number[], number[], number][])('promotes travel from sets %j / %j / %j for %i normal points',
    (ws1, ws2, ws3, pointsCost) => {
      const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
      registerTreeData(tree);
      const current = createEmptyBuild('poe2');
      current.tree.treeVersion = tree.version;
      current.tree.allocatedNodeIds = [54447, 44871, 56216, 9485, 60685, 1826, 39037, 11672, 58115];
      const ref = structuredClone(current);
      ref.tree.allocatedNodeIds.push(52241, 94);
      current.tree.weaponSet1NodeIds = ws1;
      current.tree.weaponSet2NodeIds = ws2;
      current.tree.weaponSet3NodeIds = ws3;
      const before = structuredClone(current);
      const [candidate] = buildComparePowerCandidates(current, ref, 'en');
      expect(candidate).toMatchObject({ id: 'tree-94', label: 'Efficient Killing', pointsCost });
      const after = reconcilePoe2Unlocks(current, candidate!.apply(current), tree);
      expect(after.tree.allocatedNodeIds).toEqual(ref.tree.allocatedNodeIds);
      expect(after.tree.weaponSet1NodeIds).toEqual(ws1.filter(id => id !== 52241));
      expect(after.tree.weaponSet2NodeIds).toEqual([]);
      expect(after.tree.weaponSet3NodeIds).toEqual([]);
      expect(resolveActiveTreeReachability(after, tree, { mode: 0 }).reachable.has(94)).toBe(true);
      const beforePoints = computePoe2PassivePoints(current, tree);
      const afterPoints = computePoe2PassivePoints(after, tree);
      expect(afterPoints.sharedUsed - beforePoints.sharedUsed).toBe(2);
      expect(afterPoints.normalUsed - beforePoints.normalUsed).toBe(pointsCost);
      expect(current).toEqual(before);
    });

  it('keeps only the nearest 24 nodes, with stable ties', () => {
    const { current, ref } = graph('poe1');
    const tree = structuredClone(getTreeForGame('poe1', '99_88'));
    for (let id = 90; id >= 60; id--) {
      tree.nodes[id] = { ...tree.nodes[4]!, id };
      tree.nodes[1]!.adjacent.push(id);
      ref.tree.allocatedNodeIds.push(id);
    }
    registerTreeData(tree);
    const rows = buildComparePowerCandidates(current, ref, 'en');
    expect(rows).toHaveLength(24);
    expect(rows.at(-1)?.id).toBe('tree-82');
    expect(rows.every(r => r.pointsCost === 1)).toBe(true);
  });

  it('excludes foreign Bloodline notables unless current build selects the matching Bloodline', () => {
    const { current, ref } = graph('poe1');
    const tree = structuredClone(getTreeForGame('poe1', '99_88'));
    tree.nodes[55] = { ...tree.nodes[4]!, id: 55, ascendancyId: 'bloodline_oshabi' };
    tree.nodes[1]!.adjacent.push(55);
    ref.tree.allocatedNodeIds.push(55);
    registerTreeData(tree);
    expect(buildComparePowerCandidates(current, ref, 'en').some(r => r.id === 'tree-55')).toBe(false);
    current.secondaryAscendancyId = 'bloodline_aul';
    expect(buildComparePowerCandidates(current, ref, 'en').some(r => r.id === 'tree-55')).toBe(false);
    current.secondaryAscendancyId = 'bloodline_oshabi';
    expect(buildComparePowerCandidates(current, ref, 'en').some(r => r.id === 'tree-55')).toBe(true);
  });
});

describe('power report evaluation', () => {
  const current = createEmptyBuild('poe1');
  const baselineCalc = calc(current);
  Object.assign(baselineCalc.offence, { totalDps: 50, fullDps: 100 });
  Object.assign(baselineCalc.defence, { effectiveHitPool: 200, life: 90, energyShield: 30 });
  const candidates = [1, 2, 3, 4, 5].map<ComparePowerCandidate>(n => ({
    id: `c${n}`, category: 'tree', label: String(n), detail: '', pointsCost: n,
    apply: cur => ({ ...cur, level: cur.level + n }),
  }));
  const options = { current, candidates, baselineCalc, locale: 'en' as const, chunkSize: 2 };
  const batch = async (entries: { key: string; build: Build }[]) =>
    Object.fromEntries(entries.map(({ key, build }) => {
      const out = calc(build);
      const n = build.level - current.level;
      out.offence.totalDps = 50;
      out.offence.fullDps = 110 + n * 10;
      Object.assign(out.defence, { effectiveHitPool: 260 - n * 10, life: n === 3 ? 120 : 100, energyShield: 20 });
      return [key, out];
    }));

  it.each([['en', 'Apply'], ['zh-CN', '应用'], ['zh-TW', '套用']] as const)(
    'names each %s Apply control by visible rank and candidate', async (locale, action) => {
      const rows = await evaluateComparePowerReport({ ...options, batch });
      // Render a completed report with the same candidate identity as its published rows.
      const generated = vi.spyOn(power, 'buildComparePowerCandidates').mockReturnValue(candidates);
      const state = vi.mocked(useState)
        .mockReturnValueOnce(['all', vi.fn()])
        .mockReturnValueOnce(['dps', vi.fn()])
        .mockReturnValueOnce([{ candidates, rows, completed: rows.length }, vi.fn()]);
      try {
        const markup = renderToStaticMarkup(createElement(ComparePowerReport, {
          current, effectiveReference: current, pair: { current: baselineCalc, reference: baselineCalc },
          locale, epoch: 1, onTransformBuild: vi.fn(),
        }));
        expect(markup).toContain(`aria-label="${action}: #1 5"`);
        expect(markup).toContain(`aria-label="${action}: #2 4"`);
      } finally {
        state.mockReset();
        generated.mockRestore();
      }
    });

  it('batches independent deltas, uses Full DPS and sorts without mutating results', async () => {
    const run = vi.fn(batch);
    const progress = vi.fn();
    const rows = await evaluateComparePowerReport({ ...options, batch: run, onProgress: progress });
    expect(run.mock.calls.map(([entries]) => entries.length)).toEqual([2, 2, 1]);
    expect(progress.mock.calls).toEqual([[2, 5], [4, 5], [5, 5]]);
    expect(rows[1]).toMatchObject({ dpsDelta: 30, dpsPct: 30, ehpDelta: 40, ehpPct: 20,
      lifeDelta: 10, esDelta: -10, dpsPerPoint: 15, ehpPerPoint: 20 });
    expect(sortComparePowerRows(rows, 'dps')[0]?.id).toBe('c5');
    expect(sortComparePowerRows(rows, 'ehp')[0]?.id).toBe('c1');
    expect(sortComparePowerRows(rows, 'life')[0]?.id).toBe('c3');
    expect(sortComparePowerRows(rows, 'perPoint')[0]?.id).toBe('c1');
    expect(rows.map(r => r.id)).toEqual(candidates.map(c => c.id));
  });

  it('skips missing, unverified and wrong-revision outputs, even when other rows are valid', async () => {
    const verify = vi.fn((out: CalcOutput, build: Build) => build.level !== current.level + 1 && !!out.context);
    const rows = await evaluateComparePowerReport({ ...options, verify, batch: async entries => {
      const out = await batch(entries);
      delete out.c2;
      if (out.c3) out.c3.context!.dataRevision = 'other';
      if (out.c4) out.c4.offence.fullDps = undefined;
      return out;
    } });
    expect(verify).toHaveBeenCalledTimes(5);
    expect(verify.mock.calls[0]).toEqual([baselineCalc, current]);
    expect(rows.map(r => r.id)).toEqual(['c4', 'c5']);
    expect(rows[0]!.dpsDelta).toBe(-50);
    const unrevisioned = structuredClone(baselineCalc);
    delete unrevisioned.context;
    expect(await evaluateComparePowerReport({ ...options, baselineCalc: unrevisioned, batch })).toEqual([]);
  });

  it('does not start batches when the baseline verifier rejects the build', async () => {
    const run = vi.fn(batch);
    expect(await evaluateComparePowerReport({ ...options, batch: run, verify: () => false })).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['partial context', (out: CalcOutput) => { out.context!.status = 'partial'; }],
    ['wrong game', (out: CalcOutput) => { out.game = 'poe2'; }],
    ['empty breakdowns', (out: CalcOutput) => { out.breakdowns = []; }],
    ['invalid Full DPS', (out: CalcOutput) => { out.offence.fullDps = NaN; }],
    ['invalid total DPS', (out: CalcOutput) => { out.offence.totalDps = Infinity; }],
    ['invalid mana', (out: CalcOutput) => { out.defence.mana = NaN; }],
    ['failure warning', (out: CalcOutput) => {
      out.warnings.push({ code: 'CALC_FAILED', message: { en: 'Failed', zh: '失败' } });
    }],
  ] as const)('rejects %s on either side while preserving independent valid rows', async (_, invalidate) => {
    const invalidBase = structuredClone(baselineCalc);
    invalidate(invalidBase);
    const run = vi.fn(batch);
    expect(await evaluateComparePowerReport({ ...options, batch: run, baselineCalc: invalidBase })).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    const rows = await evaluateComparePowerReport({ ...options, batch: async entries => {
      const outputs = await batch(entries);
      if (outputs.c2) invalidate(outputs.c2);
      return outputs;
    } });
    expect(rows.map(r => r.id)).toEqual(['c1', 'c3', 'c4', 'c5']);
  });

  it.each(['abort', 'invalidate'])('discards partial results on mid-batch %s', async mode => {
    const controller = new AbortController();
    let valid = true;
    const onProgress = vi.fn();
    const run = vi.fn(async (entries: Parameters<typeof batch>[0]) => {
      const out = await batch(entries);
      if (out.c3) {
        if (mode === 'abort') controller.abort();
        else valid = false;
      }
      return out;
    });
    expect(await evaluateComparePowerReport({ ...options, batch: run, signal: controller.signal,
      isValid: () => valid, onProgress })).toEqual([]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(onProgress.mock.calls).toEqual([[2, 5]]);
    expect(await evaluateComparePowerReport({ ...options, batch: run, isValid: () => false })).toEqual([]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
