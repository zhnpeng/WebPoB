import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, EquipmentSlotId, Item, SkillGroup } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerTreeData } from '@webpob/data';
import { CompareItemsView } from '../components/CompareItemsView';
import { CompareSkillsView } from '../components/CompareSkillsView';
import { createEmptyCalcOutput } from './emptyCalcOutput';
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
const socket = { kind: 'jewel' as const, nodeId: 62152 };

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

  it('requires a real allocated socket, disallows unique sinister jewels and sockets a cloned basic jewel', () => {
    const a = treeBuild();
    const can = (nodeId: number) => canEquipReferenceItemInTarget(a, a.game, { kind: 'jewel', nodeId }, jewel, 'en');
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
  function calc(value: number, revision = 'v1') {
    const output = createEmptyCalcOutput(build);
    output.context = { requestedGame: build.game, resolvedGame: build.game,
      requestedTreeVersion: '1', resolvedTreeVersion: '1', dataRevision: revision, status: 'ready', assets: [], reasons: [] };
    output.offence.totalDps = value;
    output.defence.life = value * 2;
    output.defence.energyShield = value * 3;
    output.defence.effectiveHitPool = value * 5;
    return output;
  }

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

function group(id: string, ...ids: string[]): SkillGroup {
  return { id, label: '', enabled: true, gems: ids.map((gemId, index) =>
    ({ gemId, instanceId: id + '-' + index, level: 20, quality: 0, enabled: true })) };
}
function setup(...skills: SkillGroup[]): Build {
  return { ...createEmptyBuild('poe1'), skills, mainSkillGroupId: skills[0]?.id ?? '' };
}
const supports = ['poe1_sup_spell_echo', 'poe1_sup_lightning_pen', 'poe1_sup_controlled_destruction', 'poe1_sup_inspiration'];

describe('weighted skill comparison', () => {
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
  effectiveReference.skills[1]!.source = 'Item:1';
  effectiveReference.items.ref = { ...helmet, explicits: ['+78 to maximum [Life|Life]'] };
  effectiveReference.equipped.Helmet = 'ref';
  const props = { current, effectiveReference, locale, onTransformBuild: vi.fn() };
  const items = renderToStaticMarkup(createElement(CompareItemsView, { ...props, epoch: 1, pair: null }));
  const skills = renderToStaticMarkup(createElement(CompareSkillsView, props));
  expect(items).toMatch(/compare-items-diff-only[^>]+checked/);
  expect(items).toContain('compare-item-equip-Helmet');
  expect(items).toContain('compare-item-copy-Helmet');
  expect(items).toMatch(/compare-items-preview-all[^>]+disabled/);
  expect(items).not.toContain('[Life|');
  expect(skills).not.toMatch(/compare-skills-diff-only[^>]+checked/);
  expect(skills).toContain('compare-skill-copy-B');
  expect(skills).toMatch(/compare-skill-copy-C[^>]+disabled/);
  if (locale === 'zh-TW') expect(skills + items).not.toMatch(/[复组参备缀仅测]/);
});
