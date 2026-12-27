import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { resolveGroupActiveCandidates } from '@webpob/calc';
import type { Build, CalcOutput, EquipmentSlotId, Item, SkillGroup } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { getSlotLabel } from '@webpob/i18n';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { CompareItemsView } from '../components/CompareItemsView';
import { CompareSkillsView } from '../components/CompareSkillsView';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { deriveEffectiveReferenceBuild } from './referenceComparison';
import {
  buildComparedItemSlots, canCopyReferenceSkillGroup, canEquipReferenceItemInTarget,
  copyReferenceItemToBuild, copyReferenceSkillGroupToBuild, diffItemModLines, equipReferenceItemInBuild,
  pairSkillGroupsForCompare, previewEquipReferenceItems,
} from './compareItemsAndSkills';

function item(slotType: Item['slotType'], baseName: string, ...explicits: string[]): Item {
  return { id: 'ref', name: baseName, baseName, rarity: 'RARE', quality: 0, slotType, implicits: [], explicits };
}
const slot = (slot: EquipmentSlotId) => ({ kind: 'slot' as const, slot });
const helmet = item('Helmet', 'Hubris Circlet', '+78 to maximum Life');
const flask = item('Flask 1', 'Life Flask');
const jewel = item('Any', 'Ruby');
const socket = { kind: 'jewel' as const, nodeId: 62152, refTreeVersion: 'v9.99' };

vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>() }));

function readyCalc(build: Build, value = 100, hash = 'synthetic') {
  const output = createEmptyCalcOutput(build);
  output.context = {
    requestedGame: build.game, resolvedGame: build.game, status: 'ready',
    requestedTreeVersion: build.tree.treeVersion, resolvedTreeVersion: build.tree.treeVersion,
    reasons: [], dataRevision: JSON.stringify(['manifest-v1', 1, [['tree', hash]]]),
    assets: [{ file: 'tree', hash, required: true, status: 'ready' }],
  };
  output.breakdowns.push({ label: 'Life', labelZh: '生命', base: 1, incPct: 0, moreMultiplier: 1, total: 1, sources: [] });
  output.offence.totalDps = value;
  output.defence.life = value * 2;
  output.defence.energyShield = value * 3;
  output.defence.effectiveHitPool = value * 5;
  return output;
}

function treeBuild() {
  const build = createEmptyBuild('poe2');
  const tree = getTreeForGame(build.game);
  const start = tree.nodes[build.tree.allocatedNodeIds[0]!]!;
  const node = { ...start, id: socket.nodeId, kind: 'jewel' as const,
    name: { en: 'Jewel Socket', zh: '珠宝插槽', zhTw: '珠寶插槽' } };
  build.tree.treeVersion = '9_99';
  registerTreeData({ ...tree, isOfficialFull: false, version: '9_99', nodes: { ...tree.nodes, [node.id]: node } });
  return build;
}

describe('slot and modifier comparison', () => {
  it('pairs active occurrences in order, preserving signs, ranges, repeated rolls and text-only matches', () => {
    const a = item('Ring 1', 'Gold Ring', '{variant:1}+999 to maximum Life', '{variant:2}{crafted}+78 to maximum Life',
      'Adds 10 to 20 Fire Damage', 'Cannot be Frozen', '+50 to maximum Life', 'Gain Onslaught', '-2.5% to Fire Resistance');
    a.variant = 2;
    const b = item('Ring 1', 'Gold Ring', '+80 to  maximum life', 'Adds 15 to 30 Fire Damage',
      'Cannot be Frozen', '+1 to maximum Life', '+4 to Strength', '-3% to Fire Resistance');
    const { current, reference } = diffItemModLines(a, b, 'poe1', 'poe2', 'en');
    expect(current[0]).toMatchObject({ template: '+# to maximum life', text: '+78 to maximum Life', magnitude: 78 });
    expect(current[1]).toMatchObject({ template: 'adds # to # fire damage', magnitude: 15 });
    expect(reference[1]?.magnitude).toBe(22.5);
    expect(current.map(line => line.status)).toEqual(['lower', 'lower', 'equal', 'higher', 'exclusive', 'higher']);
    expect(reference.map(line => line.status)).toEqual(['higher', 'higher', 'equal', 'lower', 'exclusive', 'lower']);
    expect(diffItemModLines(undefined, a, 'poe1', 'poe1', 'en').reference.every(x => x.status === 'exclusive')).toBe(true);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes stat text in %s after stripping client links', locale => {
    const a = item('Helmet', 'Hubris Circlet', '+78 to maximum [Life|Life]', 'Adds 10 to 20 Fire Damage',
      '+40 to maximum [EnergyShield|Energy Shield]', 'Custom unknown modifier 42');
    const { reference } = diffItemModLines(helmet, a, 'poe1', 'poe2', locale);
    expect(reference[0]?.status).toBe('equal');
    const text = reference.map(line => line.text).join(' ');
    expect(text).not.toMatch(/\[|\]|\|/);
    expect(text).toContain(locale === 'en' ? 'Life' : '生命');
    expect(text).toContain(locale === 'en' ? 'Energy Shield' : locale === 'zh-CN' ? '护盾' : '護盾');
    if (locale !== 'en') expect(text).not.toMatch(/[a-z]/i);
    if (locale === 'zh-TW') expect(text).not.toMatch(/[伤护缀译]/);
  });

  it('orders conditional gear, comparing flask state and item properties independently of IDs', () => {
    const a = createEmptyBuild('poe2'), b = createEmptyBuild('poe2');
    a.items = { a: { ...flask, id: 'a' }, h: helmet };
    a.equipped = { 'Flask 1': 'a', Helmet: 'h' };
    b.tree.allocatedNodeIds.push(34785, 50042, 52006, 1053);
    b.items = { b: { ...flask, id: 'b' }, h: { ...helmet, corrupted: true }, belt: { ...item('Belt', 'Belt'), charmSlots: 5 } };
    b.equipped = { 'Flask 1': 'b', Helmet: 'h', Belt: 'belt' };
    b.activeFlaskSlots = { 'Flask 1': true };
    const rows = buildComparedItemSlots(a, b, 'en');
    const keys = rows.map(row => row.key);
    expect(keys.slice(0, 7)).toEqual(['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap',
      'Weapon 1 Set 3', 'Weapon 2 Set 3', 'Helmet']);
    expect(keys).toEqual(expect.arrayContaining(['Ring 3', "Prospero's Coin 2", 'Squire Weapon 2', 'Charm 5']));
    expect(keys).not.toContain('Charm 6');
    expect(keys).not.toContain('Flask 3');
    expect(rows.find(row => row.key === 'Helmet')?.different).toBe(true);
    expect(rows.find(row => row.key === 'Flask 1')).toMatchObject({
      currentFlaskActive: false, referenceFlaskActive: true, different: true,
    });
    a.activeFlaskSlots = { 'Flask 1': true };
    expect(buildComparedItemSlots(a, b, 'en').find(row => row.key === 'Flask 1')?.different).toBe(false);
    expect(buildComparedItemSlots(a, createEmptyBuild('poe1'), 'en').some(row => row.key === 'Flask 5')).toBe(true);
  });

  it('matches allocated jewels only across identical normalized versions and games', () => {
    const a = treeBuild(), b = treeBuild();
    a.tree.weaponSet3NodeIds = [socket.nodeId];
    b.tree.clusterNodeIds = [socket.nodeId];
    a.tree.socketedJewels = b.tree.socketedJewels = { [socket.nodeId]: jewel.id, 12345: jewel.id };
    a.items = b.items = { ref: jewel };
    b.tree.treeVersion = 'v9.99';
    const jewels = () => buildComparedItemSlots(a, b, 'zh-TW').filter(row => row.target.kind === 'jewel');
    expect(jewels()).toMatchObject([{ key: 'jewel:62152', label: '珠寶插槽 #62152', different: false }]);
    b.tree.treeVersion = '9_98';
    expect(jewels().map(row => row.key)).toEqual(['jewel:current:62152', 'jewel:reference:62152']);
    b.game = 'poe1';
    b.tree.treeVersion = a.tree.treeVersion;
    expect(jewels()).toHaveLength(2);
  });
});

describe('equipment transitions', () => {
  it.each([
    ['Weapon 1', 'Weapon 2', 'Weapon 2 Swap'],
    ['Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 2'],
  ] as const)('checks PoE 1 pairs in both directions for %s without changing other sets', (main, off, other) => {
    registerBaseItems(JSON.parse(readFileSync('apps/web/public/data/poe1-bases.json', 'utf8')));
    const a = createEmptyBuild('poe1');
    const shield = 'Archon Kite Shield', quiver = 'Artillery Quiver', bow = 'Spine Bow', wand = 'Prophecy Wand';
    a.config.customMods = 'You can wield Two-Handed Axes, Maces and Swords in one hand';
    const equip = (build: Build, target: EquipmentSlotId, name: string) =>
      equipReferenceItemInBuild(build, 'poe1', slot(target), item(target, name), 'en');
    expect(equip(a, off, quiver).ok).toBe(true);
    expect(equip(a, off, 'Vaal Axe').ok).toBe(false);
    for (const [weapon, secondary, legal] of [
      ['Vaal Axe', shield, false], ['Vaal Axe', quiver, false], ['Vaal Axe', 'Ancient Sword', false],
      ['Iron Sword', quiver, false], [bow, shield, false], [bow, wand, false], [bow, quiver, true],
      [wand, 'Ancient Sword', false], ['Ancient Sword', wand, false], [wand, wand, true],
      [wand, 'Iron Sword', false], ['Iron Sword', wand, false], ['Iron Sword', shield, true],
      [wand, shield, true], ['Ancient Sword', shield, true], ['Iron Sword', 'Vaal Axe', false],
    ] as const) {
      const pair = weapon + ' + ' + secondary;
      a.items = { main: item(main, weapon), off: item(off, secondary), other: item(other, shield) };
      a.equipped = { [main]: 'main', [other]: 'other' };
      expect(equip(a, off, secondary).ok, pair).toBe(legal);
      a.equipped = { [off]: 'off', [other]: 'other' };
      const result = equip(a, main, weapon);
      if (!result.ok) throw Error(pair + ' ' + result.reason);
      expect(result.nextBuild.equipped[off], pair).toBe(legal ? 'off' : undefined);
      expect(result.nextBuild.equipped[other]).toBe('other');
      expect(result.nextBuild.items.off).toBe(a.items.off);
      expect(a.equipped[off]).toBe('off');
    }
  });

  it('validates and reconciles PoE 2 Set III against its own paired slot', () => {
    const a = createEmptyBuild('poe2');
    a.tree.allocatedNodeIds.push(50042);
    a.items = { bow: item('Weapon 1 Set 3', 'Spine Bow'), wand: item('Weapon 2 Set 3', 'Prophecy Wand') };
    a.equipped = { 'Weapon 1 Set 3': 'bow', 'Weapon 2': 'wand' };
    expect(equipReferenceItemInBuild(a, a.game, slot('Weapon 2 Set 3'), a.items.wand!, 'en').ok).toBe(false);
    a.equipped['Weapon 2 Set 3'] = 'wand';
    const result = equipReferenceItemInBuild(a, a.game, slot('Weapon 1 Set 3'), a.items.bow!, 'en');
    if (!result.ok) throw Error(result.reason);
    expect(result.nextBuild.equipped['Weapon 2 Set 3']).toBeUndefined();
    expect(result.nextBuild.equipped['Weapon 2']).toBe('wand');
    expect(result.nextBuild.items.wand).toBe(a.items.wand);
  });

  it('requires Waistgate for cross-slot PoE 2 flasks and enforces actual charm capacity', () => {
    const a = createEmptyBuild('poe2');
    const equip = (target: EquipmentSlotId, name: string) =>
      equipReferenceItemInBuild(a, a.game, slot(target), item(target, name), 'en');
    const mana = 'Ultimate Mana Flask', life = 'Ultimate Life Flask';
    expect(equip('Flask 1', mana)).toMatchObject({ ok: false, reason: expect.stringContaining('Waistgate') });
    expect(equip('Flask 2', life).ok).toBe(false);
    expect(equip('Flask 2', mana).ok).toBe(true);
    expect(a.activeFlaskSlots?.['Flask 1']).toBeFalsy();
    const charms = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;
    const unlocked = () => charms.filter(target => equip(target, 'Amethyst Charm').ok);
    expect(unlocked()).toEqual([]);
    a.equipped.Belt = 'belt';
    a.items.belt = { ...item('Belt', 'Belt', 'Life and Mana Flasks can be equipped in either slot'), charmSlots: 1 };
    expect(equip('Flask 1', mana)).toMatchObject({ ok: true, nextBuild: { activeFlaskSlots: { 'Flask 1': true } } });
    expect(equip('Flask 2', life).ok).toBe(true);
    expect(unlocked()).toEqual(['Charm 1']);
    a.config.customMods = '+2 Charm Slots';
    expect(unlocked()).toEqual(['Charm 1', 'Charm 2', 'Charm 3']);
  });

  it('shows and validates all PoE 1 Wickerman organs only on active or equipped builds', () => {
    const a = createEmptyBuild('poe1'), b = createEmptyBuild('poe1');
    const organs = ['Head', 'Body', 'Arm', 'Leg'] as const;
    const rows = () => buildComparedItemSlots(a, b, 'en').filter(row => organs.some(key => key === row.key));
    a.tree.treeVersion = b.tree.treeVersion = '3_29';
    expect(rows()).toEqual([]);
    b.tree.treeVersion = '3_30';
    expect(rows().map(row => row.key)).toEqual(organs);
    for (const organ of organs) {
      b.equipped[organ] = organ;
      b.items[organ] = item(organ, 'Wickerman ' + organ);
    }
    expect(rows().every(row => !row.equip.ok)).toBe(true);
    a.tree.treeVersion = '3_30';
    expect(rows().every(row => row.equip.ok)).toBe(true);
    for (const organ of organs) {
      expect(equipReferenceItemInBuild(a, a.game, slot(organ), b.items[organ]!, 'en').ok).toBe(true);
      expect(equipReferenceItemInBuild(a, a.game, slot(organ), helmet, 'en').ok).toBe(false);
    }
    a.tree.treeVersion = b.tree.treeVersion = '3_29';
    expect(rows().map(row => row.key)).toEqual(organs);
  });

  it('rejects cross-game changes, wrong bases and disabled slots', () => {
    const a = createEmptyBuild('poe2');
    expect(copyReferenceItemToBuild(a, 'poe1', helmet).ok).toBe(false);
    expect(equipReferenceItemInBuild(a, 'poe1', slot('Helmet'), helmet, 'en').ok).toBe(false);
    const can = (target: EquipmentSlotId, ref: Item) => canEquipReferenceItemInTarget(a, a.game, slot(target), ref, 'en').ok;
    expect(can('Boots', { ...helmet, slotType: 'Boots' })).toBe(false);
    expect(can('Flask 3', { ...flask, slotType: 'Flask 3' })).toBe(false);
    const checks = [
      ['Ring 3', 'Gold Ring'], ["Prospero's Coin 1", 'Coin'], ['Weapon 1 Set 3', 'Prophecy Wand'],
      ['Squire Weapon 1', 'Iron Sword'],
    ] as const;
    for (const [target, base] of checks) expect(can(target, item(target, base))).toBe(false);
    a.tree.allocatedNodeIds.push(34785, 50042, 52006, 1053);
    for (const [target, base] of checks) expect(can(target, item(target, base)), target).toBe(true);
    expect(can('Squire Weapon 1', helmet)).toBe(false);
    a.items.ring = item('Ring 1', 'Gold Ring', "Can't use Helmets", "Can't use Body Armour");
    a.equipped['Ring 1'] = 'ring';
    expect(can('Helmet', helmet)).toBe(false);
    expect(can('Body Armour', item('Body Armour', 'Vaal Regalia'))).toBe(false);
  });

  it('checks paired hands and respects the martial two-handed exception', () => {
    const a = createEmptyBuild('poe2');
    const can = (ref: Item) => canEquipReferenceItemInTarget(a, a.game, slot('Weapon 2 Swap'), ref, 'en').ok;
    const axe = item('Weapon 2 Swap', 'Vaal Axe');
    const wand = item('Weapon 2 Swap', 'Prophecy Wand');
    expect(can(axe)).toBe(false);
    a.config.customMods = 'You can wield Two-Handed Axes, Maces and Swords in one hand';
    expect(can(axe)).toBe(true);
    a.items.bow = item('Weapon 1 Swap', 'Spine Bow');
    a.equipped['Weapon 1 Swap'] = 'bow';
    expect(can(wand)).toBe(false);
    a.config.customMods = 'You can equip a Wand while wielding a Bow';
    expect(can(wand)).toBe(true);
    expect(canEquipReferenceItemInTarget(createEmptyBuild('poe1'), 'poe1', slot('Weapon 2'), axe, 'en').ok).toBe(false);
  });

  it('adds independent clones without overwriting an existing ID, and activates equipped flasks', () => {
    const a = createEmptyBuild('poe1');
    a.items.ref = helmet;
    const copy = copyReferenceItemToBuild(a, 'poe1', flask);
    const equip = equipReferenceItemInBuild(a, 'poe1', slot('Flask 1'), flask, 'en');
    if (!copy.ok || !equip.ok) throw Error('Expected both transitions to succeed');
    expect(copy.nextBuild.equipped).toEqual({});
    const id = equip.nextBuild.equipped['Flask 1']!;
    expect(id).toMatch(/^cmp_item_\d+_\d+$/);
    expect(equip.nextBuild.activeFlaskSlots?.['Flask 1']).toBe(true);
    expect(equip.nextBuild.items.ref).toBe(helmet);
    expect(equip.nextBuild.items[id]?.explicits).not.toBe(flask.explicits);
    expect(copy.nextBuild.items[id]).toBeUndefined();
    expect(Object.keys(copy.nextBuild.items)).toHaveLength(2);
    expect(Object.keys(a.items)).toEqual(['ref']);
  });

  it.each([['poe1', '3_30', '3_29'], ['poe2', '1_0', '0_5']] as const)(
    'rejects %s socket 2491 collisions before preview and equip while preserving stash copy', async (game, version, older) => {
      const current = createEmptyBuild(game), effectiveReference = createEmptyBuild(game);
      const refItem = game === 'poe1' ? item('Any', 'Crimson Jewel') : jewel;
      const tree = getTreeForGame(game);
      const node = { ...tree.nodes[current.tree.allocatedNodeIds[0]!]!, id: 2491, kind: 'jewel' as const };
      for (const build of [current, effectiveReference]) {
        build.tree.treeVersion = build === current ? version : older;
        registerTreeData({ ...tree, version: build.tree.treeVersion, nodes: { ...tree.nodes, 2491: node } });
        build.tree.allocatedNodeIds.push(2491);
      }
      current.items.old = { ...refItem, id: 'old', quality: 10 };
      current.tree.socketedJewels = { 2491: 'old' };
      effectiveReference.items.ref = refItem;
      effectiveReference.tree.socketedJewels = { 2491: 'ref' };
      const key = 'jewel:reference:2491';
      const row = buildComparedItemSlots(current, effectiveReference, 'en').find(row => row.key === key)!;
      expect(row.equip).toMatchObject({ ok: false, reason: expect.stringContaining('versions differ') });
      expect(row.target).toEqual({ kind: 'jewel', nodeId: 2491, refTreeVersion: older });
      expect(equipReferenceItemInBuild(current, game, row.target, refItem, 'en').ok).toBe(false);
      const target = { kind: 'jewel' as const, nodeId: 2491 };
      expect(canEquipReferenceItemInTarget(current, game, target, refItem, 'en').ok).toBe(false);
      expect(canEquipReferenceItemInTarget(current, game, { ...target, refTreeVersion: version }, refItem, 'en').ok).toBe(true);
      const batch = vi.fn(), baseline = readyCalc(current);
      expect(await previewEquipReferenceItems(current, baseline, game, [row], 'en', { batch })).toEqual({});
      expect(batch).not.toHaveBeenCalled();
      const html = renderToStaticMarkup(createElement(CompareItemsView, { current, effectiveReference, locale: 'en',
        onTransformBuild: vi.fn(), epoch: 1, pair: { current: baseline, reference: readyCalc(effectiveReference) } }));
      for (const action of ['equip', 'preview', 'copy']) {
        const button = html.match(new RegExp('data-testid="compare-item-' + action + '-' + key + '"[^>]*'))?.[0];
        expect(button).toBeDefined();
        expect(button?.includes('disabled')).toBe(action !== 'copy');
      }
      const copy = copyReferenceItemToBuild(current, game, refItem);
      if (!copy.ok) throw Error(copy.reason);
      expect(copy.nextBuild.tree.socketedJewels).toEqual({ 2491: 'old' });
      expect(Object.keys(current.items)).toEqual(['old']);
      expect(Object.keys(copy.nextBuild.items)).toHaveLength(2);
      // Even a captured handler must return the same build (no history entry) when the editor changes trees.
      const source = { ...effectiveReference, tree: { ...effectiveReference.tree, treeVersion: version } };
      const changed = { ...current, tree: { ...current.tree, treeVersion: older } };
      const onTransformBuild = vi.fn((update: (cur: Build) => Build) => update(changed));
      const view = itemViewHarness().render({ current, effectiveReference: source, locale: 'en', epoch: 1,
        pair: null, onTransformBuild });
      buttonClick(view, 'compare-item-equip-jewel:2491')!();
      expect(onTransformBuild.mock.results[0]?.value).toBe(changed);
      current.tree.treeVersion = '';
      expect(canEquipReferenceItemInTarget(current, game, { ...target, refTreeVersion: '' }, refItem, 'en').ok).toBe(false);
    });

  it('requires a real allocated socket, disallows unique sinister jewels and sockets a cloned basic jewel', () => {
    const a = treeBuild();
    const can = (nodeId: number) => canEquipReferenceItemInTarget(a, a.game, { ...socket, nodeId }, jewel, 'en');
    expect(can(-1).ok).toBe(false);
    expect(can(a.tree.allocatedNodeIds[0]!).ok).toBe(false);
    expect(can(socket.nodeId)).toMatchObject({ ok: false, reason: expect.stringContaining('Copy to Stash') });
    a.tree.weaponSet2NodeIds = [socket.nodeId];
    expect(can(socket.nodeId).ok).toBe(true);
    expect(canEquipReferenceItemInTarget(a, a.game, socket, { ...jewel, rarity: 'UNIQUE' }, 'en').ok).toBe(false);
    // The store removes orphan Sinister sockets without an allocated Voices jewel.
    expect(equipReferenceItemInBuild(a, a.game, socket, jewel, 'en').ok).toBe(false);
    a.tree.allocatedNodeIds.push(900);
    a.items.voices = { ...item('Any', 'Diamond', 'Allocates 2 Sinister Jewel sockets'), id: 'voices', name: 'Voices', rarity: 'UNIQUE' };
    a.tree.socketedJewels = { 900: 'voices' };
    const result = equipReferenceItemInBuild(a, a.game, socket, jewel, 'en');
    if (!result.ok) throw Error(result.reason);
    const id = result.nextBuild.tree.socketedJewels?.[socket.nodeId]!;
    expect(id).toMatch(/^cmp_item_/);
    expect(result.nextBuild.items[id]?.name).toBe('Ruby');
    expect(a.tree.socketedJewels).toEqual({ 900: 'voices' });
  });
});

describe('verified worker previews', () => {
  const build = createEmptyBuild('poe1');
  const targets = Array.from({ length: 23 }, (_, i) => ({ key: String(i), target: slot('Helmet'), referenceItem: helmet }));
  const calc = (value: number, revision = 'v1') => readyCalc(build, value, revision);

  it('rejects unusable baselines before dispatch and omits only the invalid candidates', async () => {
    const invalid: Array<(out: CalcOutput) => void> = [
      out => { out.context!.status = 'partial'; },
      out => { out.game = 'poe2'; },
      out => { out.breakdowns = []; },
      out => { out.offence.fullDps = Infinity; },
      out => { out.offence.fullDps = 100; out.offence.totalDps = NaN; },
      out => { out.defence.mana = NaN; },
      out => { out.defence.life = Infinity; },
      out => { out.defence.energyShield = NaN; },
      out => { out.defence.effectiveHitPool = Infinity; },
      ...['MISSING', 'unavailable', 'FAILED', 'FALLBACK', 'INCOMPLETE'].map(code =>
        (out: CalcOutput) => { out.warnings.push({ code: 'CALC_' + code, message: { en: '', zh: '' } }); }),
    ];
    for (const invalidate of invalid) {
      const bad = calc(105);
      invalidate(bad);
      const batch = vi.fn(async () => ({ 0: bad, 1: calc(120) }));
      const preview = (base: CalcOutput) => previewEquipReferenceItems(build, base, build.game, targets.slice(0, 2), 'en', { batch });
      expect(await preview(bad)).toEqual({});
      expect(batch).not.toHaveBeenCalled();
      const result = await preview(calc(100));
      expect(Object.keys(result)).toEqual(['1']);
      expect(result[1]?.lifeDelta).toBe(40);
    }
  });

  it('batches independent candidates, checks the exact build, and omits missing, unverified and stale results', async () => {
    const batch = vi.fn(async (requests: { key: string; build: Build }[]) => {
      for (const candidate of requests) expect(Object.keys(candidate.build.items)).toHaveLength(1);
      return Object.fromEntries(requests.filter(r => r.key !== '3').map(({ key }) =>
        [key, calc(key === '1' ? 50 : 110, key === '2' ? 'v2' : 'v1')]));
    });
    const verify = vi.fn((out: ReturnType<typeof calc>, candidate: Build) =>
      candidate === build || (Boolean(candidate.equipped.Helmet) && out.defence.life > 100));
    const results = await previewEquipReferenceItems(build, calc(100), build.game, targets, 'en', { batch, verify });
    expect(batch.mock.calls.map(([rows]) => rows.length)).toEqual([10, 10, 3]);
    expect(results[0]).toEqual({ dpsDelta: 10, dpsPct: 10, ehpDelta: 50, ehpPct: 10, lifeDelta: 20, esDelta: 30 });
    for (const key of [1, 2, 3]) expect(results[key]).toBeUndefined();
    expect(Object.keys(results)).toHaveLength(20);
    expect(build.items).toEqual({});
  });

  it('cancels between chunks without returning partial numbers or measuring a rejected baseline', async () => {
    const controller = new AbortController();
    const batch = vi.fn(async () => {
      controller.abort();
      return { 0: calc(120) };
    });
    const run = (verify: () => boolean) => previewEquipReferenceItems(build, calc(100), build.game, targets, 'en',
      { batch, verify, signal: controller.signal });
    expect(await run(() => false)).toEqual({});
    expect(batch).not.toHaveBeenCalled();
    expect(await run(() => true)).toEqual({});
    expect(batch).toHaveBeenCalledTimes(1);
    expect(await run(() => true)).toEqual({});
    expect(batch).toHaveBeenCalledTimes(1);
  });
});

// Render the parent with persistent hook slots. Flush effects separately so we can inspect
// the first frame after a prop change, then render the children with React's real hooks.
function componentHarness<P>(Component: (props: P) => React.ReactNode) {
  const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  const effects: Array<() => void> = [];
  let index = 0;
  const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
    const previous = slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps?.[i]))) {
      slots[index] = { value: factory(), deps };
    }
    return slots[index++]!.value as T;
  };
  const render = (props: P) => {
    index = 0;
    const stateHook = vi.spyOn(React, 'useState').mockImplementation(((initial: unknown) => {
      const entry = slots[index++] ??= { value: typeof initial === 'function' ? (initial as () => unknown)() : initial };
      return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
    }) as typeof React.useState);
    const memoHook = vi.spyOn(React, 'useMemo').mockImplementation(memo);
    const callbackHook = vi.spyOn(React, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
      memo(() => fn, deps)) as typeof React.useCallback);
    const refHook = vi.spyOn(React, 'useRef').mockImplementation(value => memo(() => ({ current: value }), []));
    const effectHook = vi.spyOn(React, 'useEffect').mockImplementation((effect, deps) => {
      const previous = slots[index];
      memo(() => effects.push(() => {
        previous?.cleanup?.();
        const cleanup = effect();
        if (cleanup) entry.cleanup = cleanup;
      }), deps ?? []);
      const entry = slots[index - 1]!;
    });
    try {
      return Component(props);
    } finally {
      for (const hook of [stateHook, memoHook, callbackHook, refHook, effectHook]) hook.mockRestore();
    }
  };
  return { render, flush: () => effects.splice(0).forEach(effect => effect()) };
}

function itemViewHarness() {
  return componentHarness(CompareItemsView);
}

function buttonClick(tree: React.ReactNode, id: string): (() => void) | undefined {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const click = buttonClick(child, id);
      if (click) return click;
    }
  }
  if (!React.isValidElement<{ 'data-testid'?: string; onClick?: () => void; children?: React.ReactNode }>(tree)) return;
  return tree.props['data-testid'] === id ? tree.props.onClick : buttonClick(tree.props.children, id);
}

it('drops stale badges on retry, failure and the first render for new rows or baseline', async () => {
  const { render, flush } = itemViewHarness();
  const current = createEmptyBuild('poe1'), effectiveReference = createEmptyBuild('poe1');
  effectiveReference.items = { helmet, boots: item('Boots', 'Sorcerer Boots') };
  effectiveReference.equipped = { Helmet: 'helmet', Boots: 'boots' };
  const props = { current, effectiveReference, locale: 'en' as const, epoch: 1, onTransformBuild: vi.fn(),
    pair: { current: readyCalc(current), reference: readyCalc(effectiveReference) } };
  const batch = vi.mocked(calculateBatchInWorker);
  const frame = () => renderToStaticMarkup(render(props));
  const click = (id = 'compare-item-preview-Helmet') => buttonClick(render(props), id)!();
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const good = { Helmet: readyCalc(current, 120), Boots: readyCalc(current, 115) };
  frame();
  flush();
  batch.mockResolvedValueOnce(good);
  click('compare-items-preview-all');
  await settle();
  expect(batch).toHaveBeenCalledTimes(1);
  expect(frame()).toContain('+40 Life');
  expect(frame()).toContain('+30 Life');
  batch.mockResolvedValueOnce({ Helmet: readyCalc(current, 120, 'wrong') });
  click();
  expect(frame()).not.toContain('+40 Life');
  await settle();
  expect(frame()).not.toContain('+40 Life');
  expect(frame()).toContain('+30 Life');
  expect(frame()).toContain('could not be verified');
  batch.mockResolvedValueOnce({ Helmet: good.Helmet });
  click();
  await settle();
  expect(frame()).toContain('+40 Life');
  batch.mockRejectedValueOnce(new Error('worker failed'));
  click();
  await settle();
  expect(frame()).not.toContain('+40 Life');
  expect(frame()).toContain('could not be verified');
  props.pair.current = readyCalc(current, 95);
  expect(frame()).not.toMatch(/\+30 Life|could not be verified/);
  flush();
  batch.mockResolvedValueOnce({ Helmet: readyCalc(current, 115) });
  click();
  await settle();
  expect(frame()).toContain('+40 Life');
  props.effectiveReference = { ...effectiveReference, items: { helmet: { ...helmet, quality: 12 } } };
  props.epoch++;
  expect(frame()).not.toContain('+40 Life');
  flush();
});

function group(id: string, ...ids: string[]): SkillGroup {
  return { id, label: '', enabled: true, gems: ids.map((gemId, index) =>
    ({ gemId, instanceId: id + '-' + index, level: 20, quality: 0, enabled: true })) };
}
function setup(...skills: SkillGroup[]): Build {
  return { ...createEmptyBuild('poe1'), skills, mainSkillGroupId: skills[0]?.id ?? '' };
}
const supports = ['poe1_sup_spell_echo', 'poe1_sup_lightning_pen', 'poe1_sup_controlled_destruction', 'poe1_sup_inspiration'];

describe('weighted skill comparison', () => {
  it('rejects orphaned PoE 2 supports but preserves deliberate support-only groups and surviving active selections', () => {
    const a = createEmptyBuild('poe2'), b = createEmptyBuild('poe2');
    const support = 'poe2_rapidcastingsupport';
    const g = group('mixed', 'poe2_spark', support);
    g.gems[0]!.fromItem = true;
    expect(canCopyReferenceSkillGroup(a, b, g, 'en')).toMatchObject({ ok: false, reason: expect.stringContaining('Granted') });
    expect(copyReferenceSkillGroupToBuild(a, b, g).ok).toBe(false);
    expect(copyReferenceSkillGroupToBuild(a, b, group('empty')).ok).toBe(false);
    expect(copyReferenceSkillGroupToBuild(a, b, group('supports', support)).ok).toBe(true);
    g.gems.push(...group('kept', 'poe2_spark', 'poe2_comet').gems);
    Object.assign(g.gems[2]!, { noReservation: true, spiritReservationOverride: 15 });
    for (const [index, expected] of [[undefined, undefined], [1, 1], [2, 1], [3, 2], [9, 2]] as const) {
      const result = copyReferenceSkillGroupToBuild(a, b, { ...g, mainActiveSkillIndex: index });
      if (!result.ok) throw Error(result.reason);
      const copied = result.nextBuild.skills.at(-1)!;
      expect(copied.mainActiveSkillIndex).toBe(expected);
      expect(copied.gems.map(gem => gem.gemId)).toEqual([support, 'poe2_spark', 'poe2_comet']);
      expect(copied.gems[1]).toMatchObject({ noReservation: true, spiritReservationOverride: 15 });
    }

    // Before full catalog registration (`poe2_fireball` still unresolved in bundled gems),
    // removing a disabled item grant must preserve `mainActiveSkillIndex` verbatim (including for later Fireball).
    for (const [rows, pick, expectedIndex] of [
      [['poe2_comet', 'poe2_spark', 'poe2_fireball'], 2, 2],
      [['poe2_comet', 'poe2_fireball'], 2, 2],
      [['poe2_comet', 'poe2_spark', 'poe2_fireball'], 3, 3],
    ] as const) {
      const cold = group('cold-disabled', 'poe2_triggeredtoxicpustuleonpoisonplayer', ...rows);
      cold.mainActiveSkillIndex = pick;
      cold.gems[0]!.fromItem = true;
      cold.gems[0]!.enabled = false;
      cold.gems[0]!.nameSpec = 'Poison Pustule';
      cold.gems[0]!.skillIdAttr = 'TriggeredToxicPustuleOnPoisonPlayer';
      const coldCopy = copyReferenceSkillGroupToBuild(a, b, cold);
      if (!coldCopy.ok) throw Error(coldCopy.reason);
      expect(coldCopy.nextBuild.skills.at(-1)?.mainActiveSkillIndex).toBe(expectedIndex);
    }
    // Enabled grant removal with an unresolved non-bundled gem (`poe2_fireball`) is ambiguous at index > 1
    // until the official catalog is registered, while index 1 / undefined remain deterministic.
    for (const pick of [undefined, 1] as const) {
      const coldFirst = group('cold-first', 'poe2_triggeredtoxicpustuleonpoisonplayer', 'poe2_comet', 'poe2_fireball');
      coldFirst.mainActiveSkillIndex = pick;
      coldFirst.gems[0]!.fromItem = true;
      coldFirst.gems[0]!.nameSpec = 'Poison Pustule';
      coldFirst.gems[0]!.skillIdAttr = 'TriggeredToxicPustuleOnPoisonPlayer';
      const res = copyReferenceSkillGroupToBuild(a, b, coldFirst);
      if (!res.ok) throw Error(res.reason);
      expect(res.nextBuild.skills.at(-1)?.mainActiveSkillIndex).toBe(pick);
    }
    for (const pick of [2, 3, 4] as const) {
      const coldAmbiguous = group('cold-ambiguous', 'poe2_triggeredtoxicpustuleonpoisonplayer', 'poe2_comet', 'poe2_spark', 'poe2_fireball');
      coldAmbiguous.mainActiveSkillIndex = pick;
      coldAmbiguous.gems[0]!.fromItem = true;
      coldAmbiguous.gems[0]!.nameSpec = 'Poison Pustule';
      coldAmbiguous.gems[0]!.skillIdAttr = 'TriggeredToxicPustuleOnPoisonPlayer';
      expect(canCopyReferenceSkillGroup(a, b, coldAmbiguous, 'en')).toMatchObject({
        ok: false, reason: expect.stringContaining('Full gem catalog'),
      });
      expect(copyReferenceSkillGroupToBuild(a, b, coldAmbiguous).ok).toBe(false);
    }
  });

  it('preserves the resolved primary active candidate when removing disabled or PoE 2 buff fromItem gems', () => {
    const cases = [
      { game: 'poe1' as const, gems: ['poe1_ice_nova', 'poe1_fireball', 'poe1_arc'], disableFirst: true, expected: 'poe1_arc' },
      { game: 'poe2' as const, gems: ['poe2_ice_strike', 'poe2_comet', 'poe2_spark'], disableFirst: true, expected: 'poe2_spark' },
      { game: 'poe2' as const, gems: ['poe2_herald_of_ice', 'poe2_comet', 'poe2_spark'], disableFirst: false, expected: 'poe2_spark' },
    ];
    for (const { game, gems, disableFirst, expected } of cases) {
      const a = createEmptyBuild(game), b = createEmptyBuild(game);
      const g = group('sel', ...gems);
      g.mainActiveSkillIndex = 2;
      g.gems[0]!.fromItem = true;
      if (disableFirst) g.gems[0]!.enabled = false;
      const beforeId = resolveGroupActiveCandidates(b, g).primary?.def.id;
      expect(beforeId).toBe(expected);
      const result = copyReferenceSkillGroupToBuild(a, b, g);
      if (!result.ok) throw Error(result.reason);
      const copied = result.nextBuild.skills.at(-1)!;
      expect(copied.mainActiveSkillIndex).toBe(2);
      expect(resolveGroupActiveCandidates(result.nextBuild, copied).primary?.def.id).toBe(expected);
    }

    // Official PoE 2 catalog + XML round-trip with non-catalog item-granted Poison Pustule
    const officialPoe2Gems = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8'),
    );
    registerGemsData('poe2', officialPoe2Gems);
    for (const disabled of [true, false]) {
      const cur = createEmptyBuild('poe2'), ref = createEmptyBuild('poe2');
      const gr = group(
        'pustule',
        'poe2_triggeredtoxicpustuleonpoisonplayer',
        ...(disabled ? ['poe2_comet', 'poe2_spark'] : ['poe2_despair', 'poe2_impendingdoomsupport']),
      );
      gr.mainActiveSkillIndex = disabled ? 2 : 3;
      gr.gems[0]!.fromItem = true;
      gr.gems[0]!.enabled = !disabled;
      gr.gems[0]!.skillIdAttr = 'TriggeredToxicPustuleOnPoisonPlayer';
      gr.gems[0]!.nameSpec = 'Poison Pustule';
      ref.skills = [gr];
      ref.mainSkillGroupId = gr.id;
      const imported = deriveEffectiveReferenceBuild(xmlToBuild(buildToPobXml(ref)), cur);
      const source = imported.skills[0]!;
      const beforeId = resolveGroupActiveCandidates(imported, source).primary?.def.id;
      expect(beforeId).toBe(disabled ? 'poe2_spark' : 'poe2_doomblastplayer');
      const copiedRes = copyReferenceSkillGroupToBuild(cur, imported, source);
      if (!copiedRes.ok) throw Error(copiedRes.reason);
      const copied = copiedRes.nextBuild.skills.at(-1)!;
      expect(resolveGroupActiveCandidates(copiedRes.nextBuild, copied).primary?.def.id).toBe(beforeId);
    }
  });

  it('blocks PoE 2 charms under Oasis and legacy 0_5 3-slot cap unless Wildwood Empowerment consumes equipped charms', () => {
    const cur = createEmptyBuild('poe2'), ref = createEmptyBuild('poe2');
    cur.tree.treeVersion = ref.tree.treeVersion = '1_0';
    cur.items.belt = { ...item('Belt', 'Rawhide Belt', 'Has 3 Charm Slots'), id: 'belt' };
    cur.equipped.Belt = 'belt';
    ref.items.ruby = { ...item('Charm 3', 'Ruby Charm'), id: 'ruby' };
    ref.equipped['Charm 3'] = 'ruby';
    expect(canEquipReferenceItemInTarget(cur, 'poe2', slot('Charm 3'), ref.items.ruby!, 'en').ok).toBe(true);
    cur.config.customMods = 'Cannot use Charms';
    expect(canEquipReferenceItemInTarget(cur, 'poe2', slot('Charm 3'), ref.items.ruby!, 'en')).toMatchObject({
      ok: false, reason: expect.stringContaining('Copy to Stash'),
    });
    expect(copyReferenceItemToBuild(cur, 'poe2', ref.items.ruby!, 'en').ok).toBe(true);
    cur.config.customMods = 'Cannot use Charms\nGrants Wildwood Empowerment bonuses based on your Charms';
    expect(canEquipReferenceItemInTarget(cur, 'poe2', slot('Charm 3'), ref.items.ruby!, 'en').ok).toBe(true);
    cur.config.customMods = '';
    cur.config.rawInputs = { __questCharmSlots: 1 };
    const ruby4 = { ...item('Charm 4', 'Ruby Charm'), id: 'ruby4' };
    ref.items.ruby4 = ruby4;
    ref.equipped['Charm 4'] = 'ruby4';
    expect(canEquipReferenceItemInTarget(cur, 'poe2', slot('Charm 4'), ruby4, 'en').ok).toBe(true);
    cur.tree.treeVersion = '0_5';
    expect(canEquipReferenceItemInTarget(cur, 'poe2', slot('Charm 4'), ruby4, 'en').ok).toBe(false);
  });

  it('never turns a Set III exclusive group into an unrestricted group', () => {
    const a = createEmptyBuild('poe2'), b = createEmptyBuild('poe2');
    const g = group('third', 'poe2_spark');
    g.weaponSets = [3];
    for (const [locale, reason] of [['en', 'Weapon Set III'], ['zh-CN', '武器组 III'], ['zh-TW', '武器組 III']] as const) {
      expect(canCopyReferenceSkillGroup(a, b, g, locale)).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
    }
    expect(copyReferenceSkillGroupToBuild(a, b, g).ok).toBe(false);
    a.tree.allocatedNodeIds.push(50042);
    const result = copyReferenceSkillGroupToBuild(a, b, g);
    if (!result.ok) throw Error(result.reason);
    expect(result.nextBuild.skills.at(-1)?.weaponSets).toEqual([3]);
  });

  it('greedily pairs reordered setups by canonical active skill even when unrelated 6-links share four supports', () => {
    const a = setup(group('A', 'poe1_arc', ...supports, 'poe1_sup_faster_casting'), group('B', 'poe1_fireball'));
    const b = setup(group('C', 'poe1_fireball', ...supports, 'poe1_sup_elemental_focus'), group('D', 'legacy'));
    b.skills[1]!.gems[0]!.nameSpec = 'Arc';
    const rows = pairSkillGroupsForCompare(a, b, 'en');
    expect(rows.map(r => [r.curGroup?.id, r.refGroup?.id])).toEqual([['A', 'D'], ['B', 'C']]);
    expect(rows[0]?.similarity).toBeCloseTo(3 / 8);
    expect(rows[0]?.diffs).toContain('Main → Non-main');
    const mismatched = pairSkillGroupsForCompare(setup(a.skills[0]!), setup(b.skills[0]!), 'en');
    expect(mismatched.map(r => r.status)).toEqual(['current_only', 'reference_only']);
  });

  it('breaks ties by main group then source order and allows support-only overlap', () => {
    const a = setup(group('A', ...supports));
    const b = setup(group('B', ...supports), group('C', ...supports), group('D', ...supports));
    b.mainSkillGroupId = 'C';
    expect(pairSkillGroupsForCompare(a, b, 'en')[0]?.refGroup?.id).toBe('C');
    b.mainSkillGroupId = '';
    expect(pairSkillGroupsForCompare(a, b, 'en')[0]?.refGroup?.id).toBe('B');
  });

  it('aligns gems by identity and reports exact gem, slot, Full DPS and set changes', () => {
    const a = setup(group('A', 'poe1_arc', supports[0]!, supports[1]!));
    const b = setup(group('B', supports[1]!, 'poe1_arc', supports[2]!));
    Object.assign(b.skills[0]!, { slot: 'Helmet', enabled: false, includeInFullDps: true, weaponSets: [2] });
    Object.assign(b.skills[0]!.gems[1]!, { level: 21, quality: 20, enabled: false, count: 5, skillPart: 2, statSetIndex: 3 });
    const row = pairSkillGroupsForCompare(a, b, 'en')[0]!;
    expect(row.gems.map(g => g.status)).toEqual(['changed', 'current_only', 'same', 'reference_only']);
    expect(row.gems[0]?.diffs).toEqual(['Lv.20 → Lv.21', 'Q0% → Q20%', 'Enabled → Disabled',
      'Count 1 → 5', 'Part 1 → Part 2', 'Stat set 1 → Stat set 3']);
    expect(row.diffs).toEqual(expect.arrayContaining(['Enabled → Disabled', 'Full DPS Disabled → Full DPS Enabled',
      'No slot → Helmet', 'Weapon sets All → Weapon sets 2']));
    expect(pairSkillGroupsForCompare(a, a, 'en')[0]?.different).toBe(false);
  });

  it('blocks cross-game and intrinsic groups, strips unsafe references and clones retained gems', () => {
    const a = createEmptyBuild('poe2'), b = createEmptyBuild('poe2');
    const g = group('sg_1', 'poe2_spark', 'poe2_spark', 'poe2_spark');
    expect(copyReferenceSkillGroupToBuild(setup(), b, g).ok).toBe(false);
    for (const grant of [{ source: 'Item:1' }, { sourceItemId: '1' }, { gems: [{ ...g.gems[0]!, fromItem: true }] }]) {
      expect(canCopyReferenceSkillGroup(a, b, { ...g, ...grant }, 'zh-TW')).toMatchObject({
        ok: false, reason: expect.stringContaining('裝備自帶技能'),
      });
    }
    g.gems[0]!.fromItem = true;
    g.gems[1]!.skillMinionItemSet = '4';
    Object.assign(g, { slot: 'Flask 5', weaponSets: [1, 3], source: '', sourceItemId: '' });
    const result = copyReferenceSkillGroupToBuild(a, b, g);
    if (!result.ok) throw Error(result.reason);
    const copy = result.nextBuild.skills[1]!;
    expect(copy.id).not.toBe(g.id);
    expect(copy).toMatchObject({ source: undefined, sourceItemId: undefined, slot: undefined, weaponSets: [1] });
    expect(copy.gems).toHaveLength(2);
    expect(new Set(copy.gems.map(gem => gem.instanceId)).size).toBe(2);
    expect(copy.gems[0]?.instanceId).not.toBe(g.gems[1]?.instanceId);
    expect(copy.gems[0]?.skillMinionItemSet).toBeUndefined();
    expect(g.gems[1]?.skillMinionItemSet).toBe('4');
    expect(a.skills).toHaveLength(1);
    a.tree.allocatedNodeIds.push(50042);
    g.slot = 'Helmet';
    expect(copyReferenceSkillGroupToBuild(a, b, g)).toMatchObject({
      ok: true, nextBuild: { skills: [a.skills[0], expect.objectContaining({ weaponSets: [1, 3], slot: 'Helmet' })] },
    });
  });
});

it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders both views, default filters, actions and blocked reasons in %s', locale => {
  const current = setup(group('A', 'poe1_arc'));
  const effectiveReference = setup(group('B', 'poe1_arc'), group('C', 'poe1_fireball'));
  effectiveReference.skills[0]!.includeInFullDps = true;
  effectiveReference.skills[1]!.source = 'Item:1';
  effectiveReference.items.ref = { ...helmet, explicits: ['+78 to maximum [Life|Life]'] };
  effectiveReference.equipped.Helmet = 'ref';
  const props = { current, effectiveReference, locale, onTransformBuild: vi.fn() };
  const items = renderToStaticMarkup(createElement(CompareItemsView, { ...props, epoch: 1, pair: null }));
  const skills = renderToStaticMarkup(createElement(CompareSkillsView, props));
  expect(items).toMatch(/compare-items-diff-only[^>]+checked/);
  expect(items).toContain('compare-item-equip-Helmet');
  expect(items).toContain('compare-item-copy-Helmet');
  const actions = {
    en: ['Copy', 'Preview', 'Equip', 'Copy Skill Group: Skill Group 1', 'Full DPS'],
    'zh-CN': ['复制进装备库', '测算换装收益', '试穿并装备', '复制此技能组: 技能组 1', '计入总 DPS'],
    'zh-TW': ['複製進裝備庫', '測算換裝收益', '試穿並裝備', '複製此技能組: 技能組 1', '計入總 DPS'],
  }[locale];
  for (const action of actions.slice(0, 3)) expect(items).toContain('aria-label="' + action + ': ' + getSlotLabel(locale, 'Helmet') + '"');
  expect(skills).toContain('aria-label="' + actions[3] + '"');
  expect(skills.split(actions[4]!).length - 1).toBe(3);
  if (locale !== 'en') expect(skills).not.toContain('Full DPS');
  expect(items).toMatch(/compare-items-preview-all[^>]+disabled/);
  expect(items).not.toContain('[Life|');
  expect(skills).not.toMatch(/compare-skills-diff-only[^>]+checked/);
  expect(skills).toContain('compare-skill-copy-B');
  expect(skills).toMatch(/compare-skill-copy-C[^>]+disabled/);
  if (locale === 'zh-TW') expect(skills + items).not.toMatch(/[复组参备缀仅测]/);
});

describe('cold-catalog skill copy gating, catalog retry and multi-effect remapping', () => {
  const poe1TreePayload = JSON.parse(
    readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8'),
  );
  const poe2TreePayload = JSON.parse(
    readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
  );
  const poe1GemsPayload = JSON.parse(
    readFileSync(new URL('../../public/data/poe1-gems.json', import.meta.url), 'utf8'),
  );
  const poe2GemsPayload = JSON.parse(
    readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8'),
  );

  it('keeps disabled-grant fast path on cold data, gates ambiguous enabled-grant remaps until catalog registration, and handles fetch failure + localized retry across both games', async () => {
    const pustule = 'triggeredtoxicpustuleonpoisonplayer';
    const scenarios = [
      // PoE 1 in-range secondary (Vaal Arc -> 2: Arc) + later selected effect (4 -> 3: Fireball of Radiation) + support-granted Shockwave (3 -> 2)
      {
        game: 'poe1' as const,
        version: '3_30',
        treePayload: poe1TreePayload,
        gemsPayload: poe1GemsPayload,
        disabledRows: ['!-icenova', 'vaalarc', 'fireballaltx'] as const,
        disabledPick: 3,
        disabledExpected: 'poe1_fireballaltx',
        enabledCases: [
          { id: 'inrange', rows: ['vaalarc', '!repeatingshockwave', 'fireball'], pick: 2, expected: 'poe1_arc', expectedIndex: 2 },
          { id: 'later', rows: ['!repeatingshockwave', 'vaalarc', 'fireballaltx'], pick: 4, expected: 'poe1_fireballaltx', expectedIndex: 3 },
          { id: 'supgrant', rows: ['!icenova', 'fireball', 'supportshockwave', 'arc'], pick: 3, expected: 'poe1_supportbluntweaponshockwave', expectedIndex: 2 },
        ],
      },
      // PoE 2 in-range secondary (Plague Bearer -> 2: Nova) + later selected effect (4 -> 3: Spark) + support-granted Doom Blast (3 -> 2)
      {
        game: 'poe2' as const,
        version: '1_0',
        treePayload: poe2TreePayload,
        gemsPayload: poe2GemsPayload,
        disabledRows: ['plaguebearer', '!-' + pustule, 'spark'] as const,
        disabledPick: 2,
        disabledExpected: 'poe2_plaguebearernovaplayer',
        enabledCases: [
          { id: 'inrange', rows: ['plaguebearer', '!' + pustule, 'spark'], pick: 2, expected: 'poe2_plaguebearernovaplayer', expectedIndex: 2 },
          { id: 'later', rows: ['!' + pustule, 'plaguebearer', 'spark'], pick: 4, expected: 'poe2_spark', expectedIndex: 3 },
          { id: 'supgrant', rows: ['!' + pustule, 'despair', 'impendingdoomsupport'], pick: 3, expected: 'poe2_doomblastplayer', expectedIndex: 2 },
        ],
      },
    ];

    const originalFetch = globalThis.fetch;
    try {
      for (const sc of scenarios) {
        // Warm encode/decode round-trip to produce realistic saved XML reference JSON
        vi.resetModules();
        const warmData = await import('@webpob/data');
        const warmCodec = await import('@webpob/codec');
        const hydratedTree = warmData.hydrateCompactTree(sc.treePayload);
        warmData.registerTreeData(hydratedTree);
        warmData.registerGemsData(sc.game, sc.gemsPayload);

        const makeGroup = (id: string, rows: readonly string[], pick: number): SkillGroup => ({
          id,
          label: id,
          enabled: true,
          mainActiveSkillIndex: pick,
          gems: rows.map((row, idx) => {
            const raw = row.replace(/^[!-]+/, '');
            return {
              instanceId: `${id}_g${idx}`,
              gemId: `${sc.game}_${raw}`,
              level: 20,
              quality: 0,
              enabled: !row.includes('-'),
              fromItem: row.includes('!'),
              ...(raw === pustule
                ? { nameSpec: 'Poison Pustule', skillIdAttr: 'TriggeredToxicPustuleOnPoisonPlayer' }
                : {}),
            };
          }),
        });

        const warmRef = warmData.createEmptyBuild(sc.game);
        warmRef.level = 90;
        warmRef.classId = 'Ranger';
        warmRef.ascendancyId = '';
        warmRef.tree.treeVersion = sc.version;
        if (sc.game === 'poe2') warmRef.tree.allocatedNodeIds = [50459];
        warmRef.skills = [
          makeGroup('disabled_fast', sc.disabledRows, sc.disabledPick),
          ...sc.enabledCases.map(c => makeGroup(c.id, c.rows, c.pick)),
        ];
        warmRef.mainSkillGroupId = 'inrange';
        const savedJson = JSON.stringify(warmCodec.xmlToBuild(warmCodec.buildToPobXml(warmRef)));

        // Reset modules to simulate a cold saved-reference session with only bundled sample gems
        vi.resetModules();
        const freshReact = await import('react');
        const freshData = await import('@webpob/data');
        const freshCalc = await import('@webpob/calc');
        const { deriveEffectiveReferenceBuild: freshDerive } = await import('./referenceComparison');
        const {
          canCopyReferenceSkillGroup: freshCan,
          copyReferenceSkillGroupToBuild: freshCopy,
          isSkillCopyRemapAmbiguous: freshAmbiguous,
        } = await import('./compareItemsAndSkills');
        const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');

        freshData.registerTreeData(hydratedTree);
        expect(freshData.hasOfficialGemsLoaded(sc.game)).toBe(false);

        const cur = freshData.createEmptyBuild(sc.game);
        cur.level = 90;
        cur.tree.treeVersion = sc.version;
        const ref = freshDerive(JSON.parse(savedJson), cur);

        const disabledSrc = ref.skills.find(g => g.label === 'disabled_fast')!;
        expect(freshAmbiguous(ref, disabledSrc)).toBe(false);
        expect(freshCan(cur, ref, disabledSrc, 'en').ok).toBe(true);
        // Copy disabled-grant group BEFORE catalog registration
        const coldDisabledRes = freshCopy(cur, ref, disabledSrc, 'en');
        if (!coldDisabledRes.ok) throw Error(coldDisabledRes.reason);
        const alreadyCopiedDisabled = coldDisabledRes.nextBuild.skills.at(-1)!;

        // Every enabled-grant ambiguous case must be blocked before catalog registration
        for (const c of sc.enabledCases) {
          const src = ref.skills.find(g => g.label === c.id)!;
          expect(freshAmbiguous(ref, src)).toBe(true);
          expect(freshCan(cur, ref, src, 'en').ok).toBe(false);
          expect(freshCopy(cur, ref, src, 'en').ok).toBe(false);
        }

        // Mount CompareSkillsView while fetch fails (loadOfficialGems resolves with bundled data, hasOfficialGemsLoaded stays false)
        let shouldFailFetch = true;
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          if (shouldFailFetch) {
            return new Response('unavailable', { status: 503 });
          }
          if (url.endsWith('/manifest.json')) {
            return new Response('not-found', { status: 404 });
          }
          if (url.includes(`${sc.game}-gems.json`)) {
            return new Response(JSON.stringify(sc.gemsPayload), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response('not-found', { status: 404 });
        }) as typeof fetch;

        const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
        const effects: Array<() => void> = [];
        const renderFresh = (locale: 'en' | 'zh-CN' | 'zh-TW', onTransformBuild: (fn: (b: Build) => Build) => void) => {
          let idx = 0;
          const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
            const prev = slots[idx];
            if (!prev || deps.some((v, i) => !Object.is(v, prev.deps?.[i]))) {
              slots[idx] = { value: factory(), deps };
            }
            return slots[idx++]!.value as T;
          };
          const s1 = vi.spyOn(freshReact, 'useState').mockImplementation(((init: unknown) => {
            const entry = slots[idx++] ??= { value: typeof init === 'function' ? (init as () => unknown)() : init };
            return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
          }) as typeof freshReact.useState);
          const s2 = vi.spyOn(freshReact, 'useMemo').mockImplementation(memo);
          const s3 = vi.spyOn(freshReact, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
            memo(() => fn, deps)) as typeof freshReact.useCallback);
          const s4 = vi.spyOn(freshReact, 'useRef').mockImplementation(val => memo(() => ({ current: val }), []));
          const s5 = vi.spyOn(freshReact, 'useEffect').mockImplementation((effect, deps) => {
            const prev = slots[idx];
            memo(() => effects.push(() => {
              prev?.cleanup?.();
              const cleanup = effect();
              if (cleanup) entry.cleanup = cleanup;
            }), deps ?? []);
            const entry = slots[idx - 1]!;
          });
          try {
            return FreshSkillsView({ current: cur, effectiveReference: ref, locale, onTransformBuild });
          } finally {
            for (const h of [s1, s2, s3, s4, s5]) h.mockRestore();
          }
        };
        const findButton = (node: React.ReactNode, testId: string): (() => void) | undefined => {
          if (Array.isArray(node)) {
            for (const ch of node) {
              const found = findButton(ch, testId);
              if (found) return found;
            }
          }
          if (!freshReact.isValidElement<{ 'data-testid'?: string; onClick?: () => void; children?: React.ReactNode }>(node)) {
            return undefined;
          }
          if (typeof node.type === 'function') {
            return findButton((node.type as (props: unknown) => React.ReactNode)(node.props), testId);
          }
          return node.props['data-testid'] === testId ? node.props.onClick : findButton(node.props.children, testId);
        };
        const settleAsync = async () => {
          for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
        };

        let working = cur;
        const applyTransform = (updater: (b: Build) => Build) => { working = updater(working); };
        const inrangeSrc = ref.skills.find(g => g.label === 'inrange')!;

        // Cold initial render: disabled_fast copy button is enabled, ambiguous copy buttons are disabled
        const initialHtml = renderToStaticMarkup(renderFresh('en', applyTransform) as React.ReactElement);
        expect(initialHtml.match(new RegExp(`<button[^>]*data-testid="compare-skill-copy-${disabledSrc.id}"[^>]*>`))?.[0]).not.toContain('disabled=');
        for (const c of sc.enabledCases) {
          const src = ref.skills.find(g => g.label === c.id)!;
          expect(initialHtml.match(new RegExp(`<button[^>]*data-testid="compare-skill-copy-${src.id}"[^>]*>`))?.[0]).toContain('disabled=');
        }

        // Flush mount effect -> fetch returns 503 -> loadOfficialGems falls back to bundled data -> retry button appears!
        effects.splice(0).forEach(fn => fn());
        await settleAsync();
        expect(freshData.hasOfficialGemsLoaded(sc.game)).toBe(false);

        for (const [locale, expectedRetry] of [
          ['en', 'Retry loading gem catalog'],
          ['zh-CN', '重试加载宝石目录'],
          ['zh-TW', '重試載入寶石目錄'],
        ] as const) {
          const failedHtml = renderToStaticMarkup(renderFresh(locale, applyTransform) as React.ReactElement);
          expect(failedHtml).toContain(expectedRetry);
          expect(failedHtml).toContain(`compare-skill-retry-catalog-${inrangeSrc.id}`);
          if (locale === 'zh-TW') expect(failedHtml).not.toMatch(/[复组参备缀仅测载宝录试择败]/);
        }

        // Recover network and click retry button -> catalog loads & verifies -> copy buttons enable and preserve every selection!
        shouldFailFetch = false;
        const retryTree = renderFresh('en', applyTransform);
        const retryClick = findButton(retryTree, `compare-skill-retry-catalog-${inrangeSrc.id}`);
        expect(retryClick).toBeDefined();
        retryClick!();
        await settleAsync();
        expect(freshData.hasOfficialGemsLoaded(sc.game)).toBe(true);

        const readyTree = renderFresh('en', applyTransform);
        const readyHtml = renderToStaticMarkup(readyTree as React.ReactElement);
        expect(readyHtml).not.toContain('compare-skill-retry-catalog-');

        // Recheck the already-copied disabled-grant group AFTER catalog registration!
        expect(
          freshCalc.resolveGroupActiveCandidates(coldDisabledRes.nextBuild, alreadyCopiedDisabled).primary?.def.id,
        ).toBe(sc.disabledExpected);

        // Now copy all 3 enabled-grant groups (in-range secondary, later selected effect, support-granted effect) and verify!
        for (const c of sc.enabledCases) {
          const refSrc = ref.skills.find(g => g.label === c.id)!;
          const btnTag = readyHtml.match(new RegExp(`<button[^>]*data-testid="compare-skill-copy-${refSrc.id}"[^>]*>`))?.[0];
          expect(btnTag).toBeDefined();
          expect(btnTag).not.toContain('disabled=');
          findButton(readyTree, `compare-skill-copy-${refSrc.id}`)!();
          const copied = working.skills.at(-1)!;
          expect(copied.mainActiveSkillIndex).toBe(c.expectedIndex);
          expect(freshCalc.resolveGroupActiveCandidates(ref, refSrc).primary?.def.id).toBe(c.expected);
          expect(freshCalc.resolveGroupActiveCandidates(working, copied).primary?.def.id).toBe(c.expected);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('maintains 100% category and PoE 2 meta-wrapper parity with official poe1-gems.json and poe2-gems.json canonical and metadata aliases and returns unknown for unlisted IDs', async () => {
    vi.resetModules();
    const freshData = await import('@webpob/data');
    const freshCalc = await import('@webpob/calc');
    const {
      isKnownActiveGrantingSupportId, isKnownPoe2MetaWrapperId, lookupKnownGemCategoryById,
    } = await import('./knownGemCategories');
    for (const [game, payload] of [
      ['poe1', poe1GemsPayload],
      ['poe2', poe2GemsPayload],
    ] as const) {
      for (const entry of [...payload.gems, ...(payload.pre1Gems ?? [])]) {
        expect(lookupKnownGemCategoryById(game, entry.id), entry.id).toBe(entry.cat);
        if (entry.gid && /^metadata\/items\/gems?\//i.test(entry.gid)) {
          expect(lookupKnownGemCategoryById(game, entry.gid), entry.gid).toBe(entry.cat);
        }
        for (const alt of entry.altIds ?? []) {
          if (/^metadata\/items\/gems?\//i.test(alt)) {
            expect(lookupKnownGemCategoryById(game, alt), alt).toBe(entry.cat);
          } else if (/^(skillgem|supportgem)/i.test(alt)) {
            expect(lookupKnownGemCategoryById(game, `Metadata/Items/Gems/${alt}`), alt).toBe(entry.cat);
          }
        }
      }
      expect(lookupKnownGemCategoryById(game, `${game}_unlisted_future_gem`)).toBe('unknown');
      expect(lookupKnownGemCategoryById(game, 'Metadata/Items/Gems/SupportGemFuture')).toBe('unknown');
      expect(lookupKnownGemCategoryById(game, 'Metadata/Items/Gems/SkillGemFuture')).toBe('unknown');
    }
    expect(lookupKnownGemCategoryById('poe1', 'Metadata/Items/Gems/SkillGemSupportAddedColdDamage')).toBe('support');
    expect(lookupKnownGemCategoryById('poe2', 'Metadata/Items/Gems/SkillGemControlledDestructionSupport')).toBe('support');
    expect(lookupKnownGemCategoryById('poe2', 'Metadata/Items/Gems/SupportOlrothsConviction')).toBe('support');

    freshData.registerTreeData(freshData.hydrateCompactTree(poe2TreePayload));
    freshData.registerGemsData('poe2', poe2GemsPayload);
    const probeBuild = freshData.createEmptyBuild('poe2');
    probeBuild.tree.treeVersion = '1_0';
    for (const entry of [...poe2GemsPayload.gems, ...(poe2GemsPayload.pre1Gems ?? [])]) {
      const isMeta = Boolean(
        freshCalc.resolveGroupActiveCandidates(probeBuild, {
          id: 'probe',
          label: 'probe',
          enabled: true,
          gems: [{ instanceId: 'g0', gemId: entry.id, level: 20, quality: 0, enabled: true }],
        }).poe2MetaResolution?.isMetaGroup,
      );
      expect(isKnownPoe2MetaWrapperId(entry.id), entry.id).toBe(isMeta);
      if (entry.id.toLowerCase().startsWith('poe2_')) {
        expect(isKnownPoe2MetaWrapperId(entry.id.slice(5)), `${entry.id}:stripped`).toBe(isMeta);
      }
      if (entry.gid && /^metadata\/items\/gems?\//i.test(entry.gid)) {
        expect(isKnownPoe2MetaWrapperId(entry.gid), entry.gid).toBe(isMeta);
        expect(isKnownPoe2MetaWrapperId(entry.gid.split('/').pop()!), `${entry.gid}:tail`).toBe(isMeta);
      }
      for (const alt of entry.altIds ?? []) {
        expect(isKnownPoe2MetaWrapperId(alt), `${entry.id}:${alt}`).toBe(isMeta);
        if (/^(skillgem|supportgem)/i.test(alt)) {
          expect(isKnownPoe2MetaWrapperId(`Metadata/Items/Gems/${alt}`), `${entry.id}:path:${alt}`).toBe(isMeta);
        }
      }
    }
    for (const legacyMeta of ['spell totem', 'cast on ignite', 'cast on freeze', 'cast on shock']) {
      expect(isKnownPoe2MetaWrapperId(legacyMeta), legacyMeta).toBe(true);
    }
    expect(isKnownPoe2MetaWrapperId('poe2_future_unlisted_support')).toBe(false);
    expect(isKnownPoe2MetaWrapperId('Metadata/Items/Gems/SkillGemFuture')).toBe(false);
    expect(isKnownPoe2MetaWrapperId('OtherCraterPlayer')).toBe(false);

    // Every support in poe1-gems.json and poe2-gems.json that resolves a support-granted active candidate
    // across standard attack/spell contexts (including untagged additionalGrantedEffectIds like Barbs I-III)
    // must be recognized by isKnownActiveGrantingSupportId across canonical, gid, and altId spellings.
    freshData.registerTreeData(freshData.hydrateCompactTree(poe1TreePayload));
    freshData.registerGemsData('poe1', poe1GemsPayload);
    for (const [game, payload, contexts] of [
      ['poe1', poe1GemsPayload, ['poe1_arc', 'poe1_cyclone']],
      ['poe2', poe2GemsPayload, ['poe2_spark', 'poe2_ice_strike', 'poe2_lightning_arrow', 'poe2_comet', 'poe2_explosiveshot']],
    ] as const) {
      const b = freshData.createEmptyBuild(game);
      b.tree.treeVersion = game === 'poe1' ? '3_30' : '1_0';
      for (const entry of [...payload.gems, ...(payload.pre1Gems ?? [])]) {
        if (entry.cat !== 'support') continue;
        const grantsActive = contexts.some(actId =>
          freshCalc.resolveGroupActiveCandidates(b, {
            id: 'probe',
            label: 'probe',
            enabled: true,
            gems: [
              { instanceId: 'g0', gemId: actId, level: 20, quality: 0, enabled: true },
              { instanceId: 'g1', gemId: entry.id, level: 20, quality: 0, enabled: true },
            ],
          }).effectiveActiveCandidates.some(c => c.supportInstanceId === 'g1'),
        );
        if (grantsActive) {
          expect(isKnownActiveGrantingSupportId(game, entry.id), entry.id).toBe(true);
          if (entry.gid) expect(isKnownActiveGrantingSupportId(game, entry.gid), entry.gid).toBe(true);
          for (const alt of entry.altIds ?? []) {
            expect(isKnownActiveGrantingSupportId(game, alt), `${entry.id}:${alt}`).toBe(true);
          }
        }
      }
    }
    for (const barbsId of ['poe2_barbssupport', 'poe2_barbssupporttwo', 'poe2_barbssupportthree', 'Metadata/Items/Gem/SupportGemBarbs']) {
      expect(isKnownActiveGrantingSupportId('poe2', barbsId), barbsId).toBe(true);
    }
  });

  it('rejects unloaded orphan-support groups on cold and registered builds, keeps deliberate support-only and retained-active groups immediate, and gates unknown survivors on catalog retry', async () => {
    const cases = [
      { game: 'poe2' as const, rows: ['!spark', 'controlleddestructionsupport'], expected: 'reject' as const },
      { game: 'poe2' as const, rows: ['!spark', 'swiftafflictionsupporttwo'], expected: 'reject' as const },
      { game: 'poe2' as const, rows: ['!spark', 'corrosion'], expected: 'reject' as const },
      { game: 'poe1' as const, rows: ['!fireball', 'supportaddedcolddamage'], expected: 'reject' as const },
      { game: 'poe2' as const, rows: ['controlleddestructionsupport'], expected: 'ok' as const },
      { game: 'poe2' as const, rows: ['swiftafflictionsupporttwo'], expected: 'ok' as const },
      { game: 'poe1' as const, rows: ['supportaddedcolddamage'], expected: 'ok' as const },
      { game: 'poe2' as const, rows: ['!spark', 'controlleddestructionsupport', 'fireball'], expected: 'ok' as const },
      { game: 'poe1' as const, rows: ['!fireball', 'supportaddedcolddamage', 'arc'], expected: 'ok' as const },
      { game: 'poe2' as const, rows: ['!spark', 'unleashsupport'], expected: 'ok' as const },
      { game: 'poe1' as const, rows: ['!fireball', 'brandsupport'], expected: 'ok' as const },
    ];

    const hydratedTrees = {
      poe1: getTreeForGame('poe1'),
      poe2: getTreeForGame('poe2'),
    };
    const savedByGame = {} as Record<'poe1' | 'poe2', Array<{ expected: 'ok' | 'reject'; saved: string }>>;
    {
      vi.resetModules();
      const warmData = await import('@webpob/data');
      const warmCodec = await import('@webpob/codec');
      hydratedTrees.poe1 = warmData.hydrateCompactTree(poe1TreePayload);
      hydratedTrees.poe2 = warmData.hydrateCompactTree(poe2TreePayload);
      warmData.registerTreeData(hydratedTrees.poe1);
      warmData.registerTreeData(hydratedTrees.poe2);
      warmData.registerGemsData('poe1', poe1GemsPayload);
      warmData.registerGemsData('poe2', poe2GemsPayload);
      for (const game of ['poe1', 'poe2'] as const) {
        const version = game === 'poe1' ? '3_30' : '1_0';
        savedByGame[game] = cases.filter(c => c.game === game).map(({ rows, expected }) => {
          const srcBuild = warmData.createEmptyBuild(game);
          srcBuild.level = 90;
          srcBuild.classId = 'Ranger';
          srcBuild.ascendancyId = '';
          srcBuild.tree.treeVersion = version;
          if (game === 'poe2') srcBuild.tree.allocatedNodeIds = [50459];
          srcBuild.skills = [{
            id: 'sg',
            label: 'orphan_check',
            enabled: true,
            mainActiveSkillIndex: 1,
            gems: rows.map((row, idx) => ({
              instanceId: `g${idx}`,
              gemId: `${game}_${row.replace(/^!/, '')}`,
              level: 20,
              quality: 0,
              enabled: true,
              fromItem: row.startsWith('!'),
            })),
          }];
          srcBuild.mainSkillGroupId = 'sg';
          return { expected, saved: JSON.stringify(warmCodec.xmlToBuild(warmCodec.buildToPobXml(srcBuild))) };
        });
      }
    }

    vi.resetModules();
    const freshData = await import('@webpob/data');
    const { deriveEffectiveReferenceBuild: freshDerive } = await import('./referenceComparison');
    const {
      canCopyReferenceSkillGroup: freshCan,
      copyReferenceSkillGroupToBuild: freshCopy,
      isSkillCopyRemapAmbiguous: freshRemapAmbiguous,
    } = await import('./compareItemsAndSkills');
    const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');
    freshData.registerTreeData(hydratedTrees.poe1);
    freshData.registerTreeData(hydratedTrees.poe2);

    for (const game of ['poe1', 'poe2'] as const) {
      const version = game === 'poe1' ? '3_30' : '1_0';
      const gemsPayload = game === 'poe1' ? poe1GemsPayload : poe2GemsPayload;
      expect(freshData.hasOfficialGemsLoaded(game)).toBe(false);
      const cur = freshData.createEmptyBuild(game);
      cur.level = 90;
      cur.tree.treeVersion = version;
      const derived = savedByGame[game].map(({ expected, saved }) => ({
        expected,
        ref: freshDerive(JSON.parse(saved), cur),
      }));

      for (const { expected, ref } of derived) {
        const group = ref.skills[0]!;
        const html = renderToStaticMarkup(createElement(FreshSkillsView, {
          current: cur, effectiveReference: ref, locale: 'en', onTransformBuild: () => {},
        }));
        const tag = html.match(new RegExp(`<button[^>]*data-testid="compare-skill-copy-${group.id}"[^>]*>`))?.[0];
        expect(tag).toBeDefined();
        expect(freshRemapAmbiguous(ref, group)).toBe(false);
        const coldCheck = freshCan(cur, ref, group, 'en');
        const coldCopy = freshCopy(cur, ref, group, 'en');
        expect([coldCheck.ok, !tag!.includes('disabled='), coldCopy.ok]).toEqual(
          expected === 'ok' ? [true, true, true] : [false, false, false],
        );
        if (expected === 'reject') {
          expect(coldCheck.ok === false && coldCheck.reason).toContain('Granted by item');
        }
      }

      freshData.registerGemsData(game, gemsPayload);
      for (const { expected, ref } of derived) {
        const group = ref.skills[0]!;
        const html = renderToStaticMarkup(createElement(FreshSkillsView, {
          current: cur, effectiveReference: ref, locale: 'en', onTransformBuild: () => {},
        }));
        const tag = html.match(new RegExp(`<button[^>]*data-testid="compare-skill-copy-${group.id}"[^>]*>`))?.[0];
        expect(tag).toBeDefined();
        const warmCheck = freshCan(cur, ref, group, 'en');
        const warmCopy = freshCopy(cur, ref, group, 'en');
        expect([warmCheck.ok, !tag!.includes('disabled='), warmCopy.ok]).toEqual(
          expected === 'ok' ? [true, true, true] : [false, false, false],
        );
        if (expected === 'reject') {
          expect(warmCheck.ok === false && warmCheck.reason).toContain('Granted by item');
        }
      }
    }

    // Unlisted unknown-category survivor gates on catalog load + localized retry, then resolves accurately once registered
    const originalFetch = globalThis.fetch;
    try {
      vi.resetModules();
      const freshReact = await import('react');
      const freshData = await import('@webpob/data');
      const {
        canCopyReferenceSkillGroup: freshCan,
        copyReferenceSkillGroupToBuild: freshCopy,
        isSkillCopyEligibilityAmbiguous: freshEligAmbiguous,
      } = await import('./compareItemsAndSkills');
      const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');

      const cur = freshData.createEmptyBuild('poe2');
      const ref = freshData.createEmptyBuild('poe2');
      cur.tree.treeVersion = ref.tree.treeVersion = '1_0';
      ref.skills = [
        {
          id: 'unk_sup',
          label: 'unk_sup',
          enabled: true,
          gems: [
            { instanceId: 'u1', gemId: 'poe2_spark', nameSpec: 'Spark', level: 20, quality: 0, enabled: true, fromItem: true },
            { instanceId: 'u2', gemId: 'poe2_unlisted_future_sup', nameSpec: 'Unlisted Future Sup', level: 20, quality: 0, enabled: true },
          ],
        },
        {
          id: 'unk_act',
          label: 'unk_act',
          enabled: true,
          gems: [
            { instanceId: 'u3', gemId: 'poe2_spark', nameSpec: 'Spark', level: 20, quality: 0, enabled: true, fromItem: true },
            { instanceId: 'u4', gemId: 'poe2_unlisted_future_act', nameSpec: 'Unlisted Future Act', level: 20, quality: 0, enabled: true },
          ],
        },
      ];

      for (const grp of ref.skills) {
        expect(freshEligAmbiguous(ref, grp)).toBe(true);
        expect(freshCan(cur, ref, grp, 'en')).toMatchObject({ ok: false, reason: expect.stringContaining('Full gem catalog') });
        expect(freshCopy(cur, ref, grp, 'en').ok).toBe(false);
      }

      let failFetch = true;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (failFetch) return new Response('unavailable', { status: 503 });
        if (String(input).includes('poe2-gems.json')) {
          return new Response(JSON.stringify({
            gems: [
              ...poe2GemsPayload.gems,
              { id: 'poe2_unlisted_future_sup', en: 'Unlisted Future Sup', cat: 'support', color: 'blue', tags: ['Support'] },
              { id: 'poe2_unlisted_future_act', en: 'Unlisted Future Act', cat: 'active', color: 'blue', tags: ['Spell'] },
            ],
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response('not-found', { status: 404 });
      }) as typeof fetch;

      const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
      const effects: Array<() => void> = [];
      const renderFresh = (onTransformBuild: (fn: (b: Build) => Build) => void) => {
        let idx = 0;
        const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
          const prev = slots[idx];
          if (!prev || deps.some((v, i) => !Object.is(v, prev.deps?.[i]))) slots[idx] = { value: factory(), deps };
          return slots[idx++]!.value as T;
        };
        const s1 = vi.spyOn(freshReact, 'useState').mockImplementation(((init: unknown) => {
          const entry = slots[idx++] ??= { value: typeof init === 'function' ? (init as () => unknown)() : init };
          return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
        }) as typeof freshReact.useState);
        const s2 = vi.spyOn(freshReact, 'useMemo').mockImplementation(memo);
        const s3 = vi.spyOn(freshReact, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
          memo(() => fn, deps)) as typeof freshReact.useCallback);
        const s4 = vi.spyOn(freshReact, 'useRef').mockImplementation(val => memo(() => ({ current: val }), []));
        const s5 = vi.spyOn(freshReact, 'useEffect').mockImplementation((effect, deps) => {
          const prev = slots[idx];
          memo(() => effects.push(() => {
            prev?.cleanup?.();
            const cleanup = effect();
            if (cleanup) entry.cleanup = cleanup;
          }), deps ?? []);
          const entry = slots[idx - 1]!;
        });
        try {
          return FreshSkillsView({ current: cur, effectiveReference: ref, locale: 'en', onTransformBuild });
        } finally {
          for (const h of [s1, s2, s3, s4, s5]) h.mockRestore();
        }
      };
      const findButton = (node: React.ReactNode, testId: string): (() => void) | undefined => {
        if (Array.isArray(node)) {
          for (const ch of node) {
            const found = findButton(ch, testId);
            if (found) return found;
          }
        }
        if (!freshReact.isValidElement<{ 'data-testid'?: string; onClick?: () => void; children?: React.ReactNode }>(node)) {
          return undefined;
        }
        if (typeof node.type === 'function') {
          return findButton((node.type as (props: unknown) => React.ReactNode)(node.props), testId);
        }
        return node.props['data-testid'] === testId ? node.props.onClick : findButton(node.props.children, testId);
      };
      const settle = async () => {
        for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
      };

      let working = cur;
      const applyTransform = (fn: (b: Build) => Build) => { working = fn(working); };
      renderFresh(applyTransform);
      effects.splice(0).forEach(fn => fn());
      await settle();

      const failedHtml = renderToStaticMarkup(renderFresh(applyTransform) as React.ReactElement);
      expect(failedHtml).toContain('compare-skill-retry-catalog-unk_sup');
      expect(failedHtml).toContain('compare-skill-retry-catalog-unk_act');

      failFetch = false;
      findButton(renderFresh(applyTransform), 'compare-skill-retry-catalog-unk_sup')!();
      await settle();
      expect(freshData.hasOfficialGemsLoaded('poe2')).toBe(true);

      const readyTree = renderFresh(applyTransform);
      const readyHtml = renderToStaticMarkup(readyTree as React.ReactElement);
      expect(readyHtml).not.toContain('compare-skill-retry-catalog-');
      expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-unk_sup"[^>]*>/)?.[0]).toContain('disabled=');
      expect(freshCan(cur, ref, ref.skills[0]!, 'en')).toMatchObject({
        ok: false, reason: expect.stringContaining('Granted by item'),
      });
      expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-unk_act"[^>]*>/)?.[0]).not.toContain('disabled=');
      findButton(readyTree, 'compare-skill-copy-unk_act')!();
      expect(working.skills.at(-1)?.gems.map(g => g.gemId)).toEqual(['poe2_unlisted_future_act']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('blocks SkillGem* support paths, post-registration unlisted survivors, and same-name support collisions on item grants across eligibility, transform and UI', async () => {
    const originalFetch = globalThis.fetch;
    try {
      for (const game of ['poe1', 'poe2'] as const) {
        const one = game === 'poe1';
        const version = one ? '3_30' : '1_0';
        const treePayload = one ? poe1TreePayload : poe2TreePayload;
        const gemsPayload = one ? poe1GemsPayload : poe2GemsPayload;
        const grant = one ? 'poe1_fireball' : 'poe2_spark';
        const rawPath = `Metadata/Items/Gems/${one ? 'SkillGemSupportAddedColdDamage' : 'SkillGemControlledDestructionSupport'}`;
        const skillIdAttr = one ? 'SupportAddedColdDamage' : 'SupportControlledDestructionPlayer';
        const nameSpec = one ? 'Added Cold Damage' : 'Controlled Destruction';
        const stale = `${game}_future_unlisted_support`;
        const valid = one ? 'poe1_arc' : 'poe2_fireball';
        const support = one ? 'poe1_supportaddedcolddamage' : 'poe2_controlleddestructionsupport';

        vi.resetModules();
        const freshReact = await import('react');
        const freshData = await import('@webpob/data');
        const {
          canCopyReferenceSkillGroup: freshCan,
          copyReferenceSkillGroupToBuild: freshCopy,
          needsSkillCopyCatalogLoad: freshNeeds,
        } = await import('./compareItemsAndSkills');
        const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');

        freshData.registerTreeData(freshData.hydrateCompactTree(treePayload));
        const cur = freshData.createEmptyBuild(game);
        const ref = freshData.createEmptyBuild(game);
        cur.skills = [];
        cur.tree.treeVersion = ref.tree.treeVersion = version;

        ref.skills = [
          {
            id: 'raw_path',
            label: 'raw_path',
            enabled: true,
            gems: [
              { instanceId: 'rp0', gemId: grant, level: 20, quality: 0, enabled: true, fromItem: true },
              { instanceId: 'rp1', gemId: rawPath, nameSpec, skillIdAttr, level: 20, quality: 0, enabled: true },
            ],
          },
          {
            id: 'stale_only',
            label: 'stale_only',
            enabled: true,
            gems: [
              { instanceId: 'so0', gemId: grant, level: 20, quality: 0, enabled: true, fromItem: true },
              { instanceId: 'so1', gemId: stale, nameSpec: 'Unlisted Future Support', level: 20, quality: 0, enabled: true },
            ],
          },
          {
            id: 'stale_plus_active',
            label: 'stale_plus_active',
            enabled: true,
            gems: [
              { instanceId: 'sa0', gemId: grant, level: 20, quality: 0, enabled: true, fromItem: true },
              { instanceId: 'sa1', gemId: stale, nameSpec: 'Unlisted Future Support', level: 20, quality: 0, enabled: true },
              { instanceId: 'sa2', gemId: valid, level: 20, quality: 0, enabled: true },
            ],
          },
          ...(!one ? [
            {
              id: 'crater_collision',
              label: 'crater_collision',
              enabled: true,
              gems: [
                { instanceId: 'cc0', gemId: 'OtherCraterPlayer', nameSpec: 'Crater', skillIdAttr: 'OtherCraterPlayer', level: 20, quality: 0, enabled: true, fromItem: true },
                { instanceId: 'cc1', gemId: support, level: 20, quality: 0, enabled: true },
              ],
            },
            {
              id: 'real_crater',
              label: 'real_crater',
              enabled: true,
              gems: [
                { instanceId: 'rc0', gemId: 'TriggeredCraterFromEnduranceChargePlayer', nameSpec: 'Crater', skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer', level: 20, quality: 0, enabled: true, fromItem: true },
                { instanceId: 'rc1', gemId: support, level: 20, quality: 0, enabled: true },
              ],
            },
          ] : []),
        ];

        // Cold checks before catalog registration
        expect(freshNeeds(cur, ref, ref.skills[0]!)).toBe(false);
        expect(freshCan(cur, ref, ref.skills[0]!, 'en')).toMatchObject({ ok: false, reason: expect.stringContaining('Granted by item') });
        expect(freshCopy(cur, ref, ref.skills[0]!, 'en').ok).toBe(false);

        expect(freshNeeds(cur, ref, ref.skills[1]!)).toBe(true);
        expect(freshCan(cur, ref, ref.skills[1]!, 'en').ok).toBe(false);
        expect(freshCopy(cur, ref, ref.skills[1]!, 'en').ok).toBe(false);

        expect(freshNeeds(cur, ref, ref.skills[2]!)).toBe(false);
        expect(freshCan(cur, ref, ref.skills[2]!, 'en').ok).toBe(true);
        expect(freshCopy(cur, ref, ref.skills[2]!, 'en').ok).toBe(true);

        if (!one) {
          expect(freshNeeds(cur, ref, ref.skills[3]!)).toBe(true);
          expect(freshCan(cur, ref, ref.skills[3]!, 'en').ok).toBe(false);
          expect(freshCopy(cur, ref, ref.skills[3]!, 'en').ok).toBe(false);

          expect(freshNeeds(cur, ref, ref.skills[4]!)).toBe(false);
          expect(freshCan(cur, ref, ref.skills[4]!, 'en')).toMatchObject({ ok: false, reason: expect.stringContaining('Granted by item') });
          expect(freshCopy(cur, ref, ref.skills[4]!, 'en').ok).toBe(false);
        }

        // Mounted UI lifecycle: 503 failure -> retry against shipped catalog (stale_only & crater_collision remain unresolvable)
        let failFetch = true;
        let fetchCount = 0;
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          fetchCount++;
          if (failFetch) return new Response('unavailable', { status: 503 });
          if (String(input).includes(`${game}-gems.json`)) {
            return new Response(JSON.stringify(gemsPayload), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response('not-found', { status: 404 });
        }) as typeof fetch;

        const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
        const effects: Array<() => void> = [];
        const renderFresh = (locale: 'en' | 'zh-CN' | 'zh-TW', onTransformBuild: (fn: (b: Build) => Build) => void) => {
          let idx = 0;
          const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
            const prev = slots[idx];
            if (!prev || deps.some((v, i) => !Object.is(v, prev.deps?.[i]))) slots[idx] = { value: factory(), deps };
            return slots[idx++]!.value as T;
          };
          const s1 = vi.spyOn(freshReact, 'useState').mockImplementation(((init: unknown) => {
            const entry = slots[idx++] ??= { value: typeof init === 'function' ? (init as () => unknown)() : init };
            return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
          }) as typeof freshReact.useState);
          const s2 = vi.spyOn(freshReact, 'useMemo').mockImplementation(memo);
          const s3 = vi.spyOn(freshReact, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
            memo(() => fn, deps)) as typeof freshReact.useCallback);
          const s4 = vi.spyOn(freshReact, 'useRef').mockImplementation(val => memo(() => ({ current: val }), []));
          const s5 = vi.spyOn(freshReact, 'useEffect').mockImplementation((effect, deps) => {
            const prev = slots[idx];
            memo(() => effects.push(() => {
              prev?.cleanup?.();
              const cleanup = effect();
              if (cleanup) entry.cleanup = cleanup;
            }), deps ?? []);
            const entry = slots[idx - 1]!;
          });
          try {
            return FreshSkillsView({ current: cur, effectiveReference: ref, locale, onTransformBuild });
          } finally {
            for (const h of [s1, s2, s3, s4, s5]) h.mockRestore();
          }
        };
        const findButton = (node: React.ReactNode, testId: string): (() => void) | undefined => {
          if (Array.isArray(node)) {
            for (const ch of node) {
              const found = findButton(ch, testId);
              if (found) return found;
            }
          }
          if (!freshReact.isValidElement<{ 'data-testid'?: string; onClick?: () => void; children?: React.ReactNode }>(node)) {
            return undefined;
          }
          if (typeof node.type === 'function') {
            return findButton((node.type as (props: unknown) => React.ReactNode)(node.props), testId);
          }
          return node.props['data-testid'] === testId ? node.props.onClick : findButton(node.props.children, testId);
        };
        const settle = async () => {
          for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
        };

        let working = cur;
        const applyTransform = (fn: (b: Build) => Build) => { working = fn(working); };
        renderFresh('en', applyTransform);
        effects.splice(0).forEach(fn => fn());
        await settle();

        const failedHtml = renderToStaticMarkup(renderFresh('en', applyTransform) as React.ReactElement);
        expect(failedHtml).not.toContain('compare-skill-retry-catalog-raw_path');
        expect(failedHtml).toContain('compare-skill-retry-catalog-stale_only');

        failFetch = false;
        findButton(renderFresh('en', applyTransform), 'compare-skill-retry-catalog-stale_only')!();
        await settle();
        expect(freshData.hasOfficialGemsLoaded(game)).toBe(true);
        const fetchesAfterRegistration = fetchCount;

        // Flush any newly scheduled effects to confirm zero repeated downloads after registration
        for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
          const readyHtml = renderToStaticMarkup(renderFresh(locale, applyTransform) as React.ReactElement);
          effects.splice(0).forEach(fn => fn());
          await settle();
          expect(fetchCount).toBe(fetchesAfterRegistration);
          expect(readyHtml).not.toContain('compare-skill-retry-catalog-');
          expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-raw_path"[^>]*>/)?.[0]).toContain('disabled=');
          expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-stale_only"[^>]*>/)?.[0]).toContain('disabled=');
          expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-stale_plus_active"[^>]*>/)?.[0]).not.toContain('disabled=');
          if (!one) {
            expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-crater_collision"[^>]*>/)?.[0]).toContain('disabled=');
            expect(readyHtml.match(/<button[^>]*data-testid="compare-skill-copy-real_crater"[^>]*>/)?.[0]).toContain('disabled=');
          }
          if (locale === 'zh-TW') expect(readyHtml).not.toMatch(/[复组参备缀仅测载宝录试择败验]/);
        }

        expect(freshCan(cur, ref, ref.skills[1]!, 'en')).toMatchObject({
          ok: false, reason: expect.stringContaining('no verified active skill'),
        });
        expect(freshCopy(cur, ref, ref.skills[1]!, 'en').ok).toBe(false);
        if (!one) {
          expect(freshCan(cur, ref, ref.skills[3]!, 'en')).toMatchObject({
            ok: false, reason: expect.stringContaining('no verified active skill'),
          });
          expect(freshCopy(cur, ref, ref.skills[3]!, 'en').ok).toBe(false);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('aligns cold remap gating and survivor eligibility strictly with calculator gemId identity even when secondary skillIdAttr or nameSpec matches', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const one = game === 'poe1';
      const version = one ? '3_30' : '1_0';
      const treePayload = one ? poe1TreePayload : poe2TreePayload;
      const gemsPayload = one ? poe1GemsPayload : poe2GemsPayload;

      vi.resetModules();
      const freshData = await import('@webpob/data');
      const freshCalc = await import('@webpob/calc');
      const {
        canCopyReferenceSkillGroup: freshCan,
        copyReferenceSkillGroupToBuild: freshCopy,
        needsSkillCopyCatalogLoad: freshNeeds,
      } = await import('./compareItemsAndSkills');

      freshData.registerTreeData(freshData.hydrateCompactTree(treePayload));
      const cur = freshData.createEmptyBuild(game);
      const ref = freshData.createEmptyBuild(game);
      cur.skills = [];
      cur.tree.treeVersion = ref.tree.treeVersion = version;

      const grantId = one ? 'poe1_fireball' : 'poe2_spark';
      const extraId = one ? 'poe1_cyclone' : 'poe2_ice_strike';
      const rawMeta = one
        ? { gemId: 'Metadata/Items/Gems/SkillGemArc', skillIdAttr: 'Arc', nameSpec: 'Arc' }
        : { gemId: 'Metadata/Items/Gems/SkillGemComet', skillIdAttr: 'Comet', nameSpec: 'Comet' };
      const secondarySkillId = one ? 'FireballAltX' : 'FireballPlayer';

      const rawSurvivor: SkillGroup = {
        id: 'raw_survivor',
        label: 'raw_survivor',
        enabled: true,
        mainActiveSkillIndex: 3,
        gems: [
          { instanceId: 'rs0', gemId: grantId, level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'rs1', ...rawMeta, level: 20, quality: 0, enabled: true },
          { instanceId: 'rs2', gemId: extraId, level: 20, quality: 0, enabled: true },
        ],
      };
      const rawGranted: SkillGroup = {
        id: 'raw_granted',
        label: 'raw_granted',
        enabled: true,
        mainActiveSkillIndex: 2,
        gems: [
          { instanceId: 'rg0', ...rawMeta, level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'rg1', gemId: grantId, level: 20, quality: 0, enabled: true },
          { instanceId: 'rg2', gemId: extraId, level: 20, quality: 0, enabled: true },
        ],
      };
      const staleWithSkillId: SkillGroup = {
        id: 'stale_with_skill',
        label: 'stale_with_skill',
        enabled: true,
        mainActiveSkillIndex: 1,
        gems: [
          { instanceId: 'sw0', gemId: grantId, level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'sw1', gemId: `${game}_retired_fireball`, skillIdAttr: secondarySkillId, nameSpec: 'Fireball', level: 20, quality: 0, enabled: true },
        ],
      };
      const nameOnlySurvivor: SkillGroup = {
        id: 'name_only',
        label: 'name_only',
        enabled: true,
        mainActiveSkillIndex: 1,
        gems: [
          { instanceId: 'no0', gemId: grantId, level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'no1', gemId: 'RetiredSpellId', nameSpec: one ? 'Arc' : 'Comet', level: 20, quality: 0, enabled: true },
        ],
      };

      // Before registration: non-default raw paths with secondary skillIdAttr must gate instead of remapping against an incomplete list
      for (const grp of [rawSurvivor, rawGranted, staleWithSkillId, nameOnlySurvivor]) {
        expect(freshNeeds(cur, ref, grp), grp.id).toBe(true);
        expect(freshCan(cur, ref, grp, 'en').ok, grp.id).toBe(false);
        expect(freshCopy(cur, ref, grp, 'en').ok, grp.id).toBe(false);
      }

      // After registration: raw metadata paths resolve and preserve exact selected active, while stale primary IDs remain rejected
      freshData.registerGemsData(game, gemsPayload);
      for (const [grp, expectedPrimaryId, expectedIndex] of [
        [rawSurvivor, extraId, 2],
        [rawGranted, grantId, 1],
      ] as const) {
        expect(freshNeeds(cur, ref, grp)).toBe(false);
        expect(freshCan(cur, ref, grp, 'en').ok).toBe(true);
        const res = freshCopy(cur, ref, grp, 'en');
        if (!res.ok) throw Error(res.reason);
        const copied = res.nextBuild.skills.at(-1)!;
        expect(copied.mainActiveSkillIndex).toBe(expectedIndex);
        expect(freshCalc.resolveGroupActiveCandidates(res.nextBuild, copied).primary?.def.id).toBe(expectedPrimaryId);
      }

      for (const grp of [staleWithSkillId, nameOnlySurvivor]) {
        expect(freshNeeds(cur, ref, grp)).toBe(false);
        expect(freshCan(cur, ref, grp, 'en')).toMatchObject({
          ok: false, reason: expect.stringContaining('no verified active skill'),
        });
        expect(freshCopy(cur, ref, grp, 'en').ok).toBe(false);
      }
    }
  });

  it('preserves both Fire and Load destination primaries across raw and prefixed PoE 2 *AmmoPlayer aliases without mutating the reference', async () => {
    vi.resetModules();
    const freshData = await import('@webpob/data');
    const freshCalc = await import('@webpob/calc');
    const {
      canCopyReferenceSkillGroup: freshCan,
      copyReferenceSkillGroupToBuild: freshCopy,
      needsSkillCopyCatalogLoad: freshNeeds,
    } = await import('./compareItemsAndSkills');

    freshData.registerTreeData(freshData.hydrateCompactTree(poe2TreePayload));
    const cur = freshData.createEmptyBuild('poe2');
    const ref = freshData.createEmptyBuild('poe2');
    cur.skills = [];
    cur.tree.treeVersion = ref.tree.treeVersion = '1_0';

    const makeAmmoGroup = (
      id: string,
      ammoGemId: string,
      pick: number,
      mode: 'enabledGrant' | 'disabledGrant' | 'earlierSurvivor' | 'noGrant',
    ): SkillGroup => {
      const gems = [
        ...(mode !== 'noGrant'
          ? [{ instanceId: `${id}_g0`, gemId: 'poe2_spark', level: 20, quality: 0, enabled: mode !== 'disabledGrant', fromItem: true }]
          : []),
        ...(mode === 'earlierSurvivor'
          ? [{ instanceId: `${id}_early`, gemId: 'poe2_comet', level: 20, quality: 0, enabled: true, fromItem: false }]
          : []),
        { instanceId: `${id}_ammo`, gemId: ammoGemId, level: 20, quality: 0, enabled: true, fromItem: false },
      ];
      return { id, label: id, enabled: true, mainActiveSkillIndex: pick, gems };
    };

    const scenarios = [
      // Fire #2 -> moves to position 1; must canonicalize copied instance so Fire does not flip to Load
      { grp: makeAmmoGroup('raw_fire', 'ExplosiveShotAmmoPlayer', 2, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshot', expectedIndex: 1, expectedGemId: 'poe2_explosiveshot' },
      { grp: makeAmmoGroup('prefixed_fire', 'poe2_explosiveshotammoplayer', 2, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshot', expectedIndex: 1, expectedGemId: 'poe2_explosiveshot' },
      { grp: makeAmmoGroup('canon_fire', 'poe2_explosiveshot', 2, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshot', expectedIndex: 1, expectedGemId: 'poe2_explosiveshot' },
      // Deliberate Load #3 -> moves to position 2; must preserve Load and keep direct/canonical ID untouched
      { grp: makeAmmoGroup('raw_load', 'ExplosiveShotAmmoPlayer', 3, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 2, expectedGemId: 'ExplosiveShotAmmoPlayer' },
      { grp: makeAmmoGroup('prefixed_load', 'poe2_explosiveshotammoplayer', 3, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 2, expectedGemId: 'poe2_explosiveshotammoplayer' },
      { grp: makeAmmoGroup('canon_load', 'poe2_explosiveshot', 3, 'enabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 2, expectedGemId: 'poe2_explosiveshot' },
      // Earlier survivor before direct alias -> stays at position 2 (Fire) without rewriting alias
      { grp: makeAmmoGroup('earlier_fire', 'ExplosiveShotAmmoPlayer', 3, 'earlierSurvivor'), coldGate: true, expectedPrimary: 'poe2_explosiveshot', expectedIndex: 2, expectedGemId: 'ExplosiveShotAmmoPlayer' },
      // Disabled grant & no-grant paths -> keep direct/prefixed alias Load behavior and canonical Fire fast path at position 1
      { grp: makeAmmoGroup('disabled_load', 'ExplosiveShotAmmoPlayer', 1, 'disabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 1, expectedGemId: 'ExplosiveShotAmmoPlayer' },
      { grp: makeAmmoGroup('disabled_prefixed_load', 'poe2_explosiveshotammoplayer', 1, 'disabledGrant'), coldGate: true, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 1, expectedGemId: 'poe2_explosiveshotammoplayer' },
      { grp: makeAmmoGroup('disabled_canon_fire', 'poe2_explosiveshot', 1, 'disabledGrant'), coldGate: false, expectedPrimary: 'poe2_explosiveshot', expectedIndex: 1, expectedGemId: 'poe2_explosiveshot' },
      { grp: makeAmmoGroup('nogrant_load', 'ExplosiveShotAmmoPlayer', 1, 'noGrant'), coldGate: false, expectedPrimary: 'poe2_explosiveshotammoplayer', expectedIndex: 1, expectedGemId: 'ExplosiveShotAmmoPlayer' },
    ];

    for (const sc of scenarios) {
      expect(freshNeeds(cur, ref, sc.grp), sc.grp.id).toBe(sc.coldGate);
      if (sc.coldGate) {
        expect(freshCan(cur, ref, sc.grp, 'en').ok, sc.grp.id).toBe(false);
        expect(freshCopy(cur, ref, sc.grp, 'en').ok, sc.grp.id).toBe(false);
      }
    }

    freshData.registerGemsData('poe2', poe2GemsPayload);
    const frozenSnapshot = structuredClone(scenarios.map(s => s.grp));

    for (const [idx, sc] of scenarios.entries()) {
      expect(freshCan(cur, ref, sc.grp, 'en').ok, sc.grp.id).toBe(true);
      const refPrimary = freshCalc.resolveGroupActiveCandidates(ref, sc.grp).primary?.def.id;
      expect(refPrimary, sc.grp.id).toBe(sc.expectedPrimary);
      const res = freshCopy(cur, ref, sc.grp, 'en');
      if (!res.ok) throw Error(res.reason);
      const copied = res.nextBuild.skills.at(-1)!;
      expect(copied.mainActiveSkillIndex, sc.grp.id).toBe(sc.expectedIndex);
      expect(copied.gems.at(-1)?.gemId, sc.grp.id).toBe(sc.expectedGemId);
      const destPrimary = freshCalc.resolveGroupActiveCandidates(res.nextBuild, copied).primary?.def.id;
      expect(destPrimary, sc.grp.id).toBe(sc.expectedPrimary);
      expect(sc.grp).toEqual(frozenSnapshot[idx]);
    }
  });

  it('marks paired skill groups with different resolved primary effects as different under Differences-only while keeping unchanged support reorders equal', async () => {
    vi.resetModules();
    const freshReact = await import('react');
    const freshData = await import('@webpob/data');
    const freshCalc = await import('@webpob/calc');
    const freshCodec = await import('@webpob/codec');
    const { deriveEffectiveReferenceBuild: freshDerive } = await import('./referenceComparison');
    const { pairSkillGroupsForCompare: freshPair } = await import('./compareItemsAndSkills');
    const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');

    freshData.registerTreeData(freshData.hydrateCompactTree(poe1TreePayload));
    freshData.registerTreeData(freshData.hydrateCompactTree(poe2TreePayload));
    freshData.registerGemsData('poe1', poe1GemsPayload);
    freshData.registerGemsData('poe2', poe2GemsPayload);

    const makeSingleBuild = (game: 'poe1' | 'poe2', ids: string[], pick?: number) => {
      const version = game === 'poe1' ? '3_30' : '1_0';
      const b = freshData.createEmptyBuild(game);
      b.tree.treeVersion = version;
      b.level = 90;
      b.classId = 'Ranger';
      b.ascendancyId = '';
      b.tree.allocatedNodeIds = [freshData.getTreeForGame(game, version).classStartNodeIds.Ranger!];
      b.mainSkillGroupId = 's';
      b.skills = [{
        id: 's',
        label: 'test',
        enabled: true,
        mainActiveSkillIndex: pick,
        gems: ids.map((gemId, i) => ({
          instanceId: `g${i}`,
          gemId,
          level: 20,
          quality: 0,
          enabled: true,
        })),
      }];
      return b;
    };

    const cases = [
      { game: 'poe1' as const, name: 'vaal_toggle', left: ['poe1_vaalarc'], right: ['poe1_vaalarc'], xml: true, expectDiff: true },
      { game: 'poe1' as const, name: 'reordered_poe1', left: ['poe1_arc', 'poe1_fireball'], right: ['poe1_fireball', 'poe1_arc'], xml: true, expectDiff: true },
      { game: 'poe2' as const, name: 'reordered_poe2', left: ['poe2_comet', 'poe2_spark'], right: ['poe2_spark', 'poe2_comet'], xml: true, expectDiff: true },
      { game: 'poe2' as const, name: 'saved_fire_vs_load', left: ['poe2_explosiveshot'], right: ['ExplosiveShotAmmoPlayer'], xml: false, expectDiff: true },
      { game: 'poe1' as const, name: 'support_reorder', left: ['poe1_arc', 'poe1_supportaddedcolddamage'], right: ['poe1_supportaddedcolddamage', 'poe1_arc'], xml: true, expectDiff: false },
    ];

    const findInput = (
      node: React.ReactNode,
      testId: string,
    ): ((e: { target: { checked: boolean } }) => void) | undefined => {
      if (Array.isArray(node)) {
        for (const ch of node) {
          const found = findInput(ch, testId);
          if (found) return found;
        }
      }
      if (!freshReact.isValidElement<{ 'data-testid'?: string; onChange?: (e: { target: { checked: boolean } }) => void; children?: React.ReactNode }>(node)) {
        return undefined;
      }
      if (typeof node.type === 'function') {
        return findInput((node.type as (props: unknown) => React.ReactNode)(node.props), testId);
      }
      return node.props['data-testid'] === testId ? node.props.onChange : findInput(node.props.children, testId);
    };

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const expectedPrefix = { en: 'Selected skill ', 'zh-CN': '所选技能 ', 'zh-TW': '所選技能 ' }[locale];
      for (const tc of cases) {
        const prepare = (b: Build) => (tc.xml ? freshCodec.xmlToBuild(freshCodec.buildToPobXml(b)) : b);
        const cur = prepare(makeSingleBuild(tc.game, tc.left, tc.xml ? undefined : 1));
        const rawRef = makeSingleBuild(tc.game, tc.right, tc.xml ? undefined : 1);
        if (tc.name === 'vaal_toggle') rawRef.skills[0]!.gems[0]!.enableGlobal1 = false;
        const ref = freshDerive(prepare(rawRef), cur);

        const curPrimary = freshCalc.resolveGroupActiveCandidates(cur, cur.skills[0]!).primary?.def.id;
        const refPrimary = freshCalc.resolveGroupActiveCandidates(ref, ref.skills[0]!).primary?.def.id;
        if (tc.expectDiff) expect(curPrimary, tc.name).not.toBe(refPrimary);
        else expect(curPrimary, tc.name).toBe(refPrimary);

        const paired = freshPair(cur, ref, locale);
        expect(paired).toHaveLength(1);
        expect(paired[0]!.status).toBe('paired');
        expect(paired[0]!.different, `${locale}:${tc.name}`).toBe(tc.expectDiff);
        if (tc.expectDiff) {
          expect(paired[0]!.diffs.some(d => d.startsWith(expectedPrefix)), `${locale}:${tc.name}`).toBe(true);
        } else {
          expect(paired[0]!.diffs, `${locale}:${tc.name}`).toEqual([]);
        }

        // Verify CompareSkillsView filtering when Differences-only is checked
        const slots: { value?: unknown; deps?: readonly unknown[] }[] = [];
        const renderSkills = () => {
          let idx = 0;
          const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
            const prev = slots[idx];
            if (!prev || deps.some((v, i) => !Object.is(v, prev.deps?.[i]))) {
              slots[idx] = { value: factory(), deps };
            }
            return slots[idx++]!.value as T;
          };
          const s1 = vi.spyOn(freshReact, 'useState').mockImplementation(((init: unknown) => {
            const entry = slots[idx++] ??= { value: typeof init === 'function' ? (init as () => unknown)() : init };
            return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
          }) as typeof freshReact.useState);
          const s2 = vi.spyOn(freshReact, 'useMemo').mockImplementation(memo);
          const s3 = vi.spyOn(freshReact, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
            memo(() => fn, deps)) as typeof freshReact.useCallback);
          const s4 = vi.spyOn(freshReact, 'useRef').mockImplementation(val => memo(() => ({ current: val }), []));
          const s5 = vi.spyOn(freshReact, 'useEffect').mockImplementation(() => {});
          try {
            return FreshSkillsView({ current: cur, effectiveReference: ref, locale, onTransformBuild: () => {} });
          } finally {
            for (const h of [s1, s2, s3, s4, s5]) h.mockRestore();
          }
        };

        const beforeFilterTree = renderSkills();
        const toggle = findInput(beforeFilterTree, 'compare-skills-diff-only');
        expect(toggle).toBeDefined();
        toggle!({ target: { checked: true } });
        const filteredHtml = renderToStaticMarkup(renderSkills() as React.ReactElement);
        expect(filteredHtml.includes('<article'), `${locale}:${tc.name}:filtered`).toBe(tc.expectDiff);
        if (locale === 'zh-TW') expect(filteredHtml).not.toMatch(/[复组参备缀仅测载宝录试择败选无]/);
      }
    }
  });

  it('gates cold PoE 2 meta-grant groups at default or first index and preserves surviving primaries after removing item-granted meta wrappers', async () => {
    vi.resetModules();
    const freshData = await import('@webpob/data');
    const freshCalc = await import('@webpob/calc');
    const freshCodec = await import('@webpob/codec');
    const { deriveEffectiveReferenceBuild: freshDerive } = await import('./referenceComparison');
    const { normalizeActiveBuildSets: freshNormalize } = await import('./itemBuildTransition');
    const {
      canCopyReferenceSkillGroup: freshCan,
      copyReferenceSkillGroupToBuild: freshCopy,
      isSkillCopyRemapAmbiguous: freshAmbiguous,
      needsSkillCopyCatalogLoad: freshNeeds,
    } = await import('./compareItemsAndSkills');

    const hydratedPoe2Tree = freshData.hydrateCompactTree(poe2TreePayload);
    freshData.registerTreeData(hydratedPoe2Tree);

    // Prepare XML round-tripped snapshot for Spark-before-Ice-Strike while warm, then reset to cold
    freshData.registerGemsData('poe2', poe2GemsPayload);
    const makeMetaBuild = (seq: string[], idx: number | undefined) => {
      const b = freshData.createEmptyBuild('poe2');
      b.tree.treeVersion = '1_0';
      b.level = 90;
      b.classId = 'Ranger';
      b.ascendancyId = '';
      b.tree.allocatedNodeIds = [50459];
      b.mainSkillGroupId = 's';
      b.skills = [{
        id: 's',
        label: 'meta_test',
        enabled: true,
        mainActiveSkillIndex: idx,
        gems: seq.map((raw, i) => ({
          instanceId: `g${i}`,
          gemId: raw.replace(/^!/, ''),
          level: 20,
          quality: 0,
          enabled: true,
          fromItem: raw.startsWith('!'),
        })),
      }];
      return b;
    };
    const xmlSparkBeforeIceJson = JSON.stringify(
      freshCodec.xmlToBuild(
        freshCodec.buildToPobXml(makeMetaBuild(['!poe2_summonsquire', 'poe2_spark', 'poe2_ice_strike'], undefined)),
      ),
    );

    // Reset to cold catalog to verify first/default meta-grant groups gate until catalog loads
    vi.resetModules();
    const coldData = await import('@webpob/data');
    const coldCalc = await import('@webpob/calc');
    const { deriveEffectiveReferenceBuild: coldDerive } = await import('./referenceComparison');
    const { normalizeActiveBuildSets: coldNormalize } = await import('./itemBuildTransition');
    const {
      canCopyReferenceSkillGroup: coldCan,
      copyReferenceSkillGroupToBuild: coldCopy,
      isSkillCopyRemapAmbiguous: coldAmbiguous,
      needsSkillCopyCatalogLoad: coldNeeds,
    } = await import('./compareItemsAndSkills');

    coldData.registerTreeData(hydratedPoe2Tree);
    expect(coldData.hasOfficialGemsLoaded('poe2')).toBe(false);

    const cur = coldData.createEmptyBuild('poe2');
    cur.tree.treeVersion = '1_0';
    cur.level = 90;
    cur.classId = 'Ranger';
    cur.ascendancyId = '';
    cur.skills = [];
    cur.tree.allocatedNodeIds = [50459];

    const metaCases = [
      {
        name: 'squire_default_ammo',
        raw: { ...cur, mainSkillGroupId: 's', skills: [{ id: 's', label: 'squire_default', enabled: true, mainActiveSkillIndex: undefined, gems: [
          { instanceId: 'g0', gemId: 'poe2_summonsquire', level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'g1', gemId: 'ExplosiveShotAmmoPlayer', level: 20, quality: 0, enabled: true, fromItem: false },
        ] }] },
        expectedPrimary: 'poe2_explosiveshot',
        expectedIndex: undefined,
        expectedGems: ['poe2_explosiveshot'],
      },
      {
        name: 'squire_index1_ammo',
        raw: { ...cur, mainSkillGroupId: 's', skills: [{ id: 's', label: 'squire_1', enabled: true, mainActiveSkillIndex: 1, gems: [
          { instanceId: 'g0', gemId: 'poe2_summonsquire', level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'g1', gemId: 'ExplosiveShotAmmoPlayer', level: 20, quality: 0, enabled: true, fromItem: false },
        ] }] },
        expectedPrimary: 'poe2_explosiveshot',
        expectedIndex: 1,
        expectedGems: ['poe2_explosiveshot'],
      },
      {
        name: 'squire_xml_spark_before_ice_strike',
        raw: JSON.parse(xmlSparkBeforeIceJson) as Build,
        expectedPrimary: 'poe2_ice_strike',
        expectedIndex: 2,
        expectedGems: ['poe2_spark', 'poe2_ice_strike'],
      },
      {
        name: 'coc_ammo_before_comet',
        raw: { ...cur, mainSkillGroupId: 's', skills: [{ id: 's', label: 'coc_default', enabled: true, mainActiveSkillIndex: undefined, gems: [
          { instanceId: 'g0', gemId: 'poe2_castoncriticalstrike', level: 20, quality: 0, enabled: true, fromItem: true },
          { instanceId: 'g1', gemId: 'poe2_explosiveshotammoplayer', level: 20, quality: 0, enabled: true, fromItem: false },
          { instanceId: 'g2', gemId: 'poe2_comet', level: 20, quality: 0, enabled: true, fromItem: false },
        ] }] },
        expectedPrimary: 'poe2_comet',
        expectedIndex: 3,
        expectedGems: ['poe2_explosiveshotammoplayer', 'poe2_comet'],
      },
    ];

    const derivedCases = metaCases.map(mc => ({ ...mc, ref: coldDerive(mc.raw, cur) }));
    for (const mc of derivedCases) {
      const grp = mc.ref.skills[0]!;
      expect(coldAmbiguous(mc.ref, grp), mc.name).toBe(true);
      expect(coldNeeds(cur, mc.ref, grp), mc.name).toBe(true);
      expect(coldCan(cur, mc.ref, grp, 'en').ok, mc.name).toBe(false);
      expect(coldCopy(cur, mc.ref, grp, 'en').ok, mc.name).toBe(false);
    }

    coldData.registerGemsData('poe2', poe2GemsPayload);
    for (const mc of derivedCases) {
      const grp = mc.ref.skills[0]!;
      const snap = JSON.stringify(mc.ref);
      expect(coldCan(cur, mc.ref, grp, 'en').ok, mc.name).toBe(true);
      expect(coldCalc.resolveGroupActiveCandidates(mc.ref, grp).primary?.def.id, mc.name).toBe(mc.expectedPrimary);
      const out = coldCopy(cur, mc.ref, grp, 'en');
      if (!out.ok) throw Error(`${mc.name}: ${out.reason}`);
      const reconciled = coldCalc.reconcileGrantedSkillGroups(coldNormalize(out.nextBuild));
      const copied = reconciled.skills.at(-1)!;
      expect(copied.mainActiveSkillIndex, mc.name).toBe(mc.expectedIndex);
      expect(copied.gems.map(g => g.gemId), mc.name).toEqual(mc.expectedGems);
      expect(coldCalc.resolveGroupActiveCandidates(reconciled, copied).primary?.def.id, mc.name).toBe(mc.expectedPrimary);
      expect(JSON.stringify(mc.ref), mc.name).toBe(snap);
    }
    void [freshCan, freshCopy, freshAmbiguous, freshNeeds, freshNormalize];
  });

  it('retains incomplete cold active comparisons across failed load, external registration and warm render, gates unprefixed summonsquire, ignores reordered duplicate supports, and never leaks raw gem IDs in Chinese', async () => {
    const originalFetch = globalThis.fetch;
    try {
      vi.resetModules();
      const freshReact = await import('react');
      const freshData = await import('@webpob/data');
      const freshCalc = await import('@webpob/calc');
      const freshCodec = await import('@webpob/codec');
      const { deriveEffectiveReferenceBuild: freshDerive } = await import('./referenceComparison');
      const { normalizeActiveBuildSets: freshNormalize } = await import('./itemBuildTransition');
      const {
        canCopyReferenceSkillGroup: freshCan,
        copyReferenceSkillGroupToBuild: freshCopy,
        isSkillCopyRemapAmbiguous: freshAmbiguous,
        needsSkillCopyCatalogLoad: freshNeeds,
        pairSkillGroupsForCompare: freshPair,
      } = await import('./compareItemsAndSkills');
      const { CompareSkillsView: FreshSkillsView } = await import('../components/CompareSkillsView');

      freshData.registerTreeData(freshData.hydrateCompactTree(poe1TreePayload));
      freshData.registerTreeData(freshData.hydrateCompactTree(poe2TreePayload));

      const makeBuild = (game: 'poe1' | 'poe2', ids: string[], pick?: number): Build => {
        const version = game === 'poe1' ? '3_30' : '1_0';
        const b = freshData.createEmptyBuild(game);
        b.tree.treeVersion = version;
        b.level = 90;
        b.classId = 'Ranger';
        b.ascendancyId = '';
        b.tree.allocatedNodeIds = [freshData.getTreeForGame(game, version).classStartNodeIds.Ranger!];
        b.mainSkillGroupId = 's';
        b.skills = [{
          id: 's',
          label: 'test',
          enabled: true,
          mainActiveSkillIndex: pick,
          gems: ids.map((raw, i) => ({
            instanceId: `g${i}`,
            gemId: raw.replace(/^!/, ''),
            level: 20,
            quality: 0,
            enabled: true,
            fromItem: raw.startsWith('!'),
          })),
        }];
        return b;
      };

      // 1. P2-2: unprefixed `summonsquire` at omitted and index 1 must gate on cold catalog, then preserve Ice Strike once warm
      const emptyPoe2 = makeBuild('poe2', []);
      emptyPoe2.skills = [];
      const squireRefs = ([undefined, 1] as const).map(idx => ({
        idx,
        ref: freshDerive(makeBuild('poe2', ['!summonsquire', 'poe2_spark', 'poe2_ice_strike'], idx), emptyPoe2),
      }));
      for (const { idx, ref } of squireRefs) {
        const grp = ref.skills[0]!;
        expect(freshAmbiguous(ref, grp), `squire:${String(idx)}`).toBe(true);
        expect(freshNeeds(emptyPoe2, ref, grp), `squire:${String(idx)}`).toBe(true);
        expect(freshCan(emptyPoe2, ref, grp, 'en').ok, `squire:${String(idx)}`).toBe(false);
        expect(freshCopy(emptyPoe2, ref, grp, 'en').ok, `squire:${String(idx)}`).toBe(false);
      }

      // 2. P2-1 + P2-3 + P2-4 on cold catalog (including failed load -> external registration -> warm render)
      const coldPairs = [
        { game: 'poe1' as const, name: 'arc_frostbolt', ids: ['poe1_arc', 'poe1_frostbolt'], expectDiff: true },
        { game: 'poe2' as const, name: 'spark_fireball', ids: ['poe2_spark', 'poe2_fireball'], expectDiff: true },
        { game: 'poe1' as const, name: 'cyclone_shockwave', ids: ['poe1_cyclone', 'poe1_supportshockwave'], expectDiff: true },
        { game: 'poe1' as const, name: 'two_unresolved', ids: ['poe1_frostbolt', 'poe1_icespear'], expectDiff: true },
        { game: 'poe1' as const, name: 'ordinary_support', ids: ['poe1_arc', 'poe1_supportaddedcolddamage'], expectDiff: false },
      ];
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        for (const cp of coldPairs) {
          const cur = makeBuild(cp.game, cp.ids);
          const ref = freshDerive(makeBuild(cp.game, [...cp.ids].reverse()), cur);
          const row = freshPair(cur, ref, locale)[0]!;
          expect(row.different, `cold:${locale}:${cp.name}`).toBe(cp.expectDiff);
          expect(row.diffs.join(' '), `cold-no-id:${locale}:${cp.name}`).not.toMatch(/poe[12]_|frostbolt|icespear|fireball|supportshockwave/i);
        }
      }

      // Duplicate support reorder (enabled & disabled, cold) must stay equal
      for (const [game, active, sup] of [
        ['poe1', 'poe1_arc', 'poe1_supportaddedcolddamage'],
        ['poe2', 'poe2_spark', 'poe2_rapidcastingsupport'],
      ] as const) {
        for (const disabled of [false, true]) {
          const cur = makeBuild(game, [active, sup, sup]);
          cur.skills[0]!.gems[1]!.level = 10;
          cur.skills[0]!.gems[1]!.enabled = !disabled;
          const rev = structuredClone(cur);
          rev.skills[0]!.gems.reverse();
          const ref = freshDerive(rev, cur);
          const row = freshPair(cur, ref, 'en')[0]!;
          expect(row.different, `cold-dupsup:${game}:${String(disabled)}`).toBe(false);
          expect(row.gems.every(g => g.status === 'same'), `cold-dupsup-gems:${game}:${String(disabled)}`).toBe(true);
        }
      }

      // Mount CompareSkillsView cold on [Arc, Frostbolt] vs [Frostbolt, Arc], fail manual catalog load (503),
      // verify pair stays retained under Differences-only with retry button, then register catalog externally with stable props!
      globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
      const mixedCur = makeBuild('poe1', ['poe1_arc', 'poe1_frostbolt']);
      const mixedRef = freshDerive(makeBuild('poe1', ['poe1_frostbolt', 'poe1_arc']), mixedCur);
      const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
      const effects: Array<() => void> = [];
      const renderMounted = (locale: 'en' | 'zh-CN' | 'zh-TW') => {
        let idx = 0;
        const memo = <T>(factory: () => T, deps: readonly unknown[]) => {
          const prev = slots[idx];
          if (!prev || deps.some((v, i) => !Object.is(v, prev.deps?.[i]))) {
            slots[idx] = { value: factory(), deps };
          }
          return slots[idx++]!.value as T;
        };
        const s1 = vi.spyOn(freshReact, 'useState').mockImplementation(((init: unknown) => {
          const entry = slots[idx++] ??= { value: typeof init === 'function' ? (init as () => unknown)() : init };
          return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
        }) as typeof freshReact.useState);
        const s2 = vi.spyOn(freshReact, 'useMemo').mockImplementation(memo);
        const s3 = vi.spyOn(freshReact, 'useCallback').mockImplementation(((fn: unknown, deps: readonly unknown[]) =>
          memo(() => fn, deps)) as typeof freshReact.useCallback);
        const s4 = vi.spyOn(freshReact, 'useRef').mockImplementation(val => memo(() => ({ current: val }), []));
        const s5 = vi.spyOn(freshReact, 'useEffect').mockImplementation((effect, deps) => {
          const prev = slots[idx];
          memo(() => effects.push(() => {
            prev?.cleanup?.();
            const cleanup = effect();
            if (cleanup) entry.cleanup = cleanup;
          }), deps ?? []);
          const entry = slots[idx - 1]!;
        });
        try {
          return FreshSkillsView({ current: mixedCur, effectiveReference: mixedRef, locale, onTransformBuild: () => {} });
        } finally {
          for (const h of [s1, s2, s3, s4, s5]) h.mockRestore();
        }
      };
      const findHandler = <T,>(node: React.ReactNode, testId: string, prop: 'onClick' | 'onChange'): T | undefined => {
        if (Array.isArray(node)) {
          for (const ch of node) {
            const found = findHandler<T>(ch, testId, prop);
            if (found) return found;
          }
        }
        if (!freshReact.isValidElement<Record<string, unknown>>(node)) return undefined;
        if (typeof node.type === 'function') {
          return findHandler<T>((node.type as (p: unknown) => React.ReactNode)(node.props), testId, prop);
        }
        return node.props['data-testid'] === testId
          ? (node.props[prop] as T | undefined)
          : findHandler<T>(node.props.children as React.ReactNode, testId, prop);
      };
      const settle = async () => {
        for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
      };

      const initialTree = renderMounted('zh-CN');
      effects.splice(0).forEach(fn => fn());
      expect(freshData.hasOfficialGemsLoaded('poe1')).toBe(false);
      findHandler<(e: { target: { checked: boolean } }) => void>(initialTree, 'compare-skills-diff-only', 'onChange')!({
        target: { checked: true },
      });
      const coldFilteredTree = renderMounted('zh-CN');
      const coldFilteredHtml = renderToStaticMarkup(coldFilteredTree as React.ReactElement);
      expect(coldFilteredHtml).toContain('<article');
      expect(coldFilteredHtml).toContain('所选技能待加载完整宝石目录确认');
      expect(coldFilteredHtml).not.toMatch(/poe1_/);

      // Trigger manual load while fetch returns 503 -> failed state retains pair and renders retry button
      findHandler<() => void>(coldFilteredTree, 'compare-skill-load-catalog-s', 'onClick')!();
      await settle();
      expect(freshData.hasOfficialGemsLoaded('poe1')).toBe(false);
      const failedHtml = renderToStaticMarkup(renderMounted('zh-CN') as React.ReactElement);
      expect(failedHtml).toContain('<article');
      expect(failedHtml).toContain('compare-skill-retry-catalog-s');
      expect(failedHtml).toContain('所选技能待加载完整宝石目录确认');

      // External catalog registration with stable props refreshes rows automatically to verified primary diff!
      freshData.registerGemsData('poe1', poe1GemsPayload);
      freshData.registerGemsData('poe2', poe2GemsPayload);
      const extWarmHtml = renderToStaticMarkup(renderMounted('en') as React.ReactElement);
      expect(extWarmHtml).toContain('<article');
      expect(extWarmHtml).toContain('Selected skill Arc → Frostbolt');
      expect(extWarmHtml).not.toContain('compare-skill-retry-catalog-s');

      // Warm verification of unprefixed summonsquire copies, duplicate support reorders (saved & XML), and P2-4 same-name Lightning Bolt in all 3 locales
      for (const { idx, ref } of squireRefs) {
        const grp = ref.skills[0]!;
        const out = freshCopy(emptyPoe2, ref, grp, 'en');
        if (!out.ok) throw Error(out.reason);
        const reconciled = freshCalc.reconcileGrantedSkillGroups(freshNormalize(out.nextBuild));
        const copied = reconciled.skills.at(-1)!;
        expect(copied.mainActiveSkillIndex, `warm-squire:${String(idx)}`).toBe(2);
        expect(freshCalc.resolveGroupActiveCandidates(reconciled, copied).primary?.def.id).toBe('poe2_ice_strike');
      }

      for (const [game, active, sup] of [
        ['poe1', 'poe1_arc', 'poe1_supportaddedcolddamage'],
        ['poe2', 'poe2_spark', 'poe2_rapidcastingsupport'],
      ] as const) {
        for (const disabled of [false, true]) {
          const cur = makeBuild(game, [active, sup, sup]);
          cur.skills[0]!.gems[1]!.level = 10;
          cur.skills[0]!.gems[1]!.enabled = !disabled;
          const rev = structuredClone(cur);
          rev.skills[0]!.gems.reverse();
          for (const useXml of [false, true]) {
            const round = (b: Build) => (useXml ? freshCodec.xmlToBuild(freshCodec.buildToPobXml(b)) : b);
            const row = freshPair(round(cur), freshDerive(round(rev), cur), 'en')[0]!;
            expect(row.different, `warm-dupsup:${game}:${String(disabled)}:${String(useXml)}`).toBe(false);
          }
        }
      }

      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        const lbCur = makeBuild('poe2', ['poe2_lightningbolt', 'poe2_uniquebreachlightningbolt']);
        const lbRef = freshDerive(makeBuild('poe2', ['poe2_uniquebreachlightningbolt', 'poe2_lightningbolt']), lbCur);
        const lbRow = freshPair(lbCur, lbRef, locale)[0]!;
        expect(lbRow.different, `same-name:${locale}`).toBe(true);
        const joined = lbRow.diffs.join(' ');
        expect(joined, `no-raw-key:${locale}`).not.toMatch(/poe[12]_|uniquebreach/i);
        if (locale === 'zh-CN') expect(joined).toContain('闪电（常规技能） → 闪电（特殊触发）');
        if (locale === 'zh-TW') {
          expect(joined).toContain('雷彈（常規技能） → 雷彈（特殊觸發）');
          expect(joined).not.toMatch(/[复组参备缀仅测载宝录试择败选无电启动计总装击发弧绕弹击传闪错误级]/);
        }
        if (locale === 'en') expect(joined).toContain('Lightning Bolt (Standard skill) → Lightning Bolt (Triggered variant)');
      }

      // 3. Round 12 P2-1: Selected secondary, base-from-Vaal, mixed Vaal+base, and support-granted effects with differing selected levels
      for (const [game, x, y, idx] of [
        ['poe1', 'poe1_arc', 'poe1_arc', 1],
        ['poe1', 'poe1_vaalarc', 'poe1_vaalarc', 2],
        ['poe1', 'poe1_vaalarc', 'poe1_arc', 1],
        ['poe1', 'poe1_supportshockwave', 'poe1_supportshockwave', 1],
        ['poe2', 'poe2_spark', 'poe2_spark', 1],
        ['poe2', 'poe2_explosiveshot', 'poe2_explosiveshot', 2],
        ['poe2', 'poe2_siegeballista', 'poe2_siegeballista', 2],
      ] as const) {
        for (const useXml of [false, true]) {
          const raw = makeBuild(game, [x, y], idx);
          raw.skills[0]!.gems[0]!.level = 10;
          if (x !== y) raw.skills[0]!.gems[0]!.enableGlobal1 = false;
          const rev = structuredClone(raw);
          rev.skills[0]!.gems.reverse();
          const round = (b: Build) => (useXml ? freshCodec.xmlToBuild(freshCodec.buildToPobXml(b)) : b);
          const leftBuild = round(raw);
          const rightBuild = freshDerive(round(rev), leftBuild);
          const lPrim = freshCalc.resolveGroupActiveCandidates(leftBuild, leftBuild.skills[0]!).primary!;
          const rPrim = freshCalc.resolveGroupActiveCandidates(rightBuild, rightBuild.skills[0]!).primary!;
          expect(lPrim.def.id).toBe(rPrim.def.id);
          expect([lPrim.inst.level, rPrim.inst.level]).toEqual([10, 20]);
          for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
            const row = freshPair(leftBuild, rightBuild, locale)[0]!;
            expect(row.gems.every(g => g.status === 'same'), `r12-p2-1-gems:${x}:${y}:${String(useXml)}:${locale}`).toBe(true);
            expect(row.different, `r12-p2-1-diff:${x}:${y}:${String(useXml)}:${locale}`).toBe(true);
            expect(row.diffs.join(' ')).toContain('Lv.10 → Lv.20');
          }
        }
      }

      // Identical level reorder control on secondary/Vaal effects stays equal
      for (const [game, x, idx] of [
        ['poe1', 'poe1_vaalarc', 2],
        ['poe2', 'poe2_explosiveshot', 2],
      ] as const) {
        const same = makeBuild(game, [x, x], idx);
        const rev = structuredClone(same);
        rev.skills[0]!.gems.reverse();
        expect(freshPair(same, freshDerive(rev, same), 'en')[0]!.different).toBe(false);
      }

      // 4. Round 12 P2-2: Swapped Barbs I-III and Bone Shrapnel at fixed index 2 stay pending while cold and show resolved diff when warm
      const barbsDocs = (['', 'two', 'three'] as const).flatMap(tier =>
        ([false, true] as const).map(useXml => {
          const barbsId = `poe2_barbssupport${tier}`;
          const round = (b: Build) => (useXml ? freshCodec.xmlToBuild(freshCodec.buildToPobXml(b)) : b);
          const leftBuild = round(makeBuild('poe2', ['poe2_ice_strike', barbsId, 'poe2_boneshrapnelsupport'], 2));
          const rightBuild = freshDerive(round(makeBuild('poe2', ['poe2_ice_strike', 'poe2_boneshrapnelsupport', barbsId], 2)), leftBuild);
          for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
            const warmRow = freshPair(leftBuild, rightBuild, locale)[0]!;
            expect(warmRow.different, `warm-barbs:${barbsId}:${String(useXml)}:${locale}`).toBe(true);
            expect(warmRow.pendingCatalogVerification).toBeUndefined();
          }
          return { barbsId, useXml, leftBuild, rightBuild };
        }),
      );

      vi.resetModules();
      const coldData2 = await import('@webpob/data');
      const { pairSkillGroupsForCompare: coldPair2 } = await import('./compareItemsAndSkills');
      expect(coldData2.hasOfficialGemsLoaded('poe2')).toBe(false);
      for (const { barbsId, useXml, leftBuild, rightBuild } of barbsDocs) {
        for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
          const coldRow = coldPair2(leftBuild, rightBuild, locale)[0]!;
          expect(coldRow.different, `cold-barbs:${barbsId}:${String(useXml)}:${locale}`).toBe(true);
          expect(coldRow.pendingCatalogVerification, `cold-barbs-pending:${barbsId}:${String(useXml)}:${locale}`).toBe(true);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
