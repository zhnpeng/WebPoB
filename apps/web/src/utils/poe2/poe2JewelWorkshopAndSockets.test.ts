import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { parseTimelessJewel } from '@webpob/calc';
import { createEmptyBuild, registerTreeData, resolveBaseItemName } from '@webpob/data';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { listPoe2JewelSocketEntries, isPoE2JewelItem } from './poe2JewelSockets';
import { resolveJewelRadiusSpec } from '../jewelRadius';
import { canAllocateDisconnectedNode } from '../passiveJumpAlloc';
import { allocateAndSocketJewelInBuild, socketJewelInBuild } from '../itemBuildTransition';
import { buildPoe2TimelessNodeAnnotations } from './poe2TimelessNodeTooltip';

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value; }];
  },
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: () => {},
}));
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../../workers/calcWorkerClient', async () => {
  const { createEmptyCalcOutput } = await import('../emptyCalcOutput');
  return { calculateBatchInWorker: vi.fn(), calculateBuildInWorker: vi.fn(async build => createEmptyCalcOutput(build)), warmCalcWorker: vi.fn(), pickBestSkillInWorker: vi.fn() };
});
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { Poe2JewelWorkshopModal, POE2_DARKNESS_MODS, POE2_HEART_PREFIXES, POE2_HEART_SUFFIXES } from '../../components/poe2/Poe2JewelWorkshopModal';

type Element = ReactElement<Record<string, any>>;
function find(value: unknown, predicate: (el: Element) => boolean): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) { const found = find(child, predicate); if (found) return found; }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const el = value as Element;
    if (predicate(el)) return el;
    return find(el.props.children, predicate);
  }
  return undefined;
}
function renderWorkshop() { hooks.cursor = 0; return Poe2JewelWorkshopModal({ onClose: () => {} }); }
function byId(value: unknown, id: string): Element {
  const found = find(value, el => el.props['data-testid'] === id);
  expect(found, id).toBeDefined(); return found!;
}

const read = (file: string) => JSON.parse(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
function jewel(name: string, explicits: string[] = [], baseName = 'Diamond', rarity: Item['rarity'] = 'UNIQUE'): Item {
  return { id: name, name, baseName, rarity, quality: 0, slotType: 'Any', implicits: [], explicits };
}
function node(id: number, kind: PassiveNode['kind'], x = 0, name = 'Node'): PassiveNode {
  return { id, kind, x, y: 0, name: { en: name, zh: name }, stats: [], adjacent: [] };
}
function fixture() {
  const tree: PassiveTreeData = { game: 'poe2', version: '0_5', bounds: { minX: -6000, maxX: 6000, minY: -6000, maxY: 6000 }, classStartNodeIds: { Witch: 1 }, nodes: {
    1: { ...node(1, 'start'), adjacent: [2, 3, 4, 5] },
    2: { ...node(2, 'jewel'), adjacent: [1] },
    3: { ...node(3, 'jewel', 5000), adjacent: [1] },
    4: { ...node(4, 'jewel'), adjacent: [1] },
    5: { ...node(5, 'jewel'), adjacent: [1] },
    10: node(10, 'keystone', 3000, 'Chaos Inoculation'),
    11: node(11, 'keystone', 3500, 'Bulwark'),
    12: node(12, 'small', 1700),
  } };
  const build = createEmptyBuild('poe2'); build.classId = 'Witch';
  build.tree = { ...build.tree, allocatedNodeIds: [1, 2, 3, 4, 5], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  return { tree, build };
}

describe('PoE 2 jewel catalog, workshop contracts and sockets', () => {
  it('publishes all nine tagged bases and all sixteen complete unique jewel entries', () => {
    const bases = read('poe2-bases.json');
    const overlay = read('poe2-i18n-zh-TW.json');
    for (const name of ['Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost Ruby', 'Time-Lost Emerald', 'Time-Lost Sapphire', 'Time-Lost Diamond', 'Timeless Jewel']) {
      expect(bases.bases[name].t).toBe('Jewel');
      expect(bases.bases[name].g).toContain('jewel');
      expect(overlay.bases[name]).toBeTruthy();
    }
    expect(bases.count).toBe(Object.keys(bases.bases).length);
    const jewels = read('poe2-uniques.json').uniques.filter((u: { s: string }) => u.s === 'Jewel');
    expect(jewels).toHaveLength(16);
    for (const entry of jewels) {
      expect(entry.zhTw).toBeTruthy(); expect(entry.bzTw).toBeTruthy();
      expect(entry.limit).toBe(entry.en === 'Grand Spectrum' ? 3 : 1);
    }
    expect(jewels.find((u: { en: string }) => u.en === 'Split Personality').variants).toHaveLength(6);
    expect(jewels.find((u: { en: string }) => u.en === 'Voices').variants).toHaveLength(3);
    expect(jewels.find((u: { en: string }) => u.en === 'Controlled Metamorphosis').variants).toHaveLength(8);
    expect(jewels.find((u: { en: string }) => u.en === 'The Adorned').e).toEqual(['70% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
    expect(jewels.find((u: { en: string }) => u.en === "Pale Sovereign's Demand")).toMatchObject({
      zh: '苍白王谕', zhTw: '蒼白君主的號令', b: 'Diamond', limit: 1,
      e: ['Grants Lesser Agility Affinity', 'Grants Moderate Marksman Affinity'],
    });
  });

  it.each(['Ruby', '红玉', '紅玉', '红宝石', 'Emerald', '翠绿', '翠綠', '翡翠', '绿宝石', 'Sapphire', '蓝玉', '藍玉', '蓝宝石', 'Diamond', '宝钻', '寶鑽', '钻石', 'Time-Lost Diamond', '失落的翡翠', '时迭红玉', '時迭翠綠', '永恒珠宝', '永恆珠寶'])('classifies localized base %s', base => {
    expect(isPoE2JewelItem(jewel('Test', [], base))).toBe(true);
  });
  it('resolves timeless and Emerald aliases before data is loaded', () => {
    expect(resolveBaseItemName('永恆珠寶', 'poe2')).toBe('Timeless Jewel');
    expect(resolveBaseItemName('失落的翡翠', 'poe2')).toBe('Time-Lost Emerald');
  });

  it.each([2, 3, 4])('exposes %i allocated Sinister sockets and Lich/Zarokh sockets in every locale', count => {
    const { build, tree } = fixture();
    const item = jewel('Voices', [`Allocates ${count} Sinister Jewel sockets`], 'Sapphire');
    build.items[item.id] = item; build.tree.socketedJewels = { 2: item.id };
    build.tree.allocatedNodeIds.push(17788, 11184);
    for (const [locale, label] of [['en', 'Sinister Jewel Socket #1'], ['zh-CN', '恶劣珠宝插槽 #1'], ['zh-TW', '惡劣珠寶插槽 #1']] as const) {
      const entries = listPoe2JewelSocketEntries(build, tree, locale);
      const voicesSinister = entries.filter(e => e.parentSocketId === 2);
      expect(voicesSinister).toHaveLength(count); expect(voicesSinister[0]?.label).toBe(label);
      expect(voicesSinister.every(e => e.allocated && e.sinisterOnlyNonUnique)).toBe(true);
      const phylactery = entries.find(e => e.nodeId === 17788);
      const zarokh = entries.find(e => e.nodeId === 11184);
      expect(phylactery?.allocated).toBe(true); expect(phylactery?.basicJewelOnly).toBe(true);
      expect(zarokh?.allocated).toBe(true); expect(zarokh?.sinisterOnlyNonUnique).toBe(true);
    }
    const rare = jewel('Rare jewel', [], 'Ruby', 'RARE');
    const next = socketJewelInBuild(build, 62152, rare, tree);
    expect(next.tree.socketedJewels?.[62152]).toBe(rare.id);
    expect(socketJewelInBuild(next, 62152, jewel('The Adorned'), tree)).toBe(next);
    expect(socketJewelInBuild(next, 11184, jewel('The Adorned'), tree)).toBe(next);
    expect(socketJewelInBuild(next, 17788, jewel('The Adorned'), tree)).toBe(next);
    expect(socketJewelInBuild(next, 17788, jewel('Time-Lost Rare', [], 'Time-Lost Ruby', 'RARE'), tree)).toBe(next);
    expect(socketJewelInBuild(next, 17788, jewel('Heroic Tragedy', [], 'Timeless Jewel'), tree)).toBe(next);
    expect(socketJewelInBuild(next, 17788, rare, tree).tree.socketedJewels?.[17788]).toBe(rare.id);
    expect(socketJewelInBuild(next, 11184, rare, tree).tree.socketedJewels?.[11184]).toBe(rare.id);
    expect(socketJewelInBuild(next, 2, null, tree).tree.socketedJewels?.[62152]).toBeUndefined();
  });

  it('keeps the From Nothing center excluded while allowing adjacent keystones', () => {
    const { build, tree } = fixture();
    const item = jewel('From Nothing', ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree']);
    build.items[item.id] = item; build.tree.socketedJewels = { 2: item.id };
    const radius = resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[2]);
    expect(radius?.outerRadius).toBe(1200); expect(radius?.affectedNodeIds).not.toContain(10);
    expect(radius?.affectedNodeIds).toContain(11);
    expect(canAllocateDisconnectedNode(build, tree, 10)).toBe(false);
    expect(canAllocateDisconnectedNode(build, tree, 11)).toBe(true);
  });

  it('uses the lowest reachable socket for localized limited jump jewels', () => {
    const { build, tree } = fixture();
    const a = jewel('可控變形', ['Only affects Passives in Small Ring']);
    const b = { ...a, id: 'duplicate' };
    build.items = { [a.id]: a, [b.id]: b }; build.tree.socketedJewels = { 3: b.id, 2: a.id };
    // Small Ring is 960..1320; only the higher-ID socket reaches this node.
    tree.nodes[15] = node(15, 'keystone', 6200, 'Lord of the Wilds');
    expect(canAllocateDisconnectedNode(build, tree, 15)).toBe(false);
    build.tree.allocatedNodeIds = [1, 3];
    expect(canAllocateDisconnectedNode(build, tree, 15)).toBe(true);
  });

  it.each(['The Adorned', 'Controlled Metamorphosis', 'Voices', 'Against the Darkness', 'From Nothing', 'Prism of Belief', 'Megalomaniac', 'Flesh Crucible', 'Heart of the Well'])('replaces conflicting Limited to: 1 %s without deleting stash items', name => {
    const { build, tree } = fixture();
    const old = jewel(name); old.id = 'old';
    const item = jewel(name); item.id = 'new';
    build.items = { old }; build.tree.socketedJewels = { 2: 'old' };
    const next = socketJewelInBuild(build, 3, item, tree);
    expect(next.tree.socketedJewels?.[2]).toBeUndefined();
    expect(next.tree.socketedJewels?.[3]).toBe('new'); expect(next.items.old).toBe(old);
  });

  it.each(["Conqueror's Demand", '苍白王谕', '蒼白君主的號令', '苍白君主的号令', '蒼白王諭',
    '苍白君王的苛求', '蒼白君王的苛求'])('replaces a socketed Pale Sovereign’s Demand imported as %s', alias => {
    const { build, tree } = fixture();
    const old = { ...jewel(alias), id: 'old' };
    const stashed = { ...jewel("Pale Sovereign's Demand"), id: 'stash' };
    const crafted = { ...stashed, id: 'new' };
    build.items = { old, stash: stashed };
    build.tree.socketedJewels = { 2: old.id };
    const next = allocateAndSocketJewelInBuild(build, 3, crafted, tree);
    expect(next.tree.socketedJewels).toEqual({ 3: crafted.id });
    expect(next.items).toMatchObject({ old, stash: stashed, new: crafted });
  });

  it.each([true, false])('updates Heroic Tragedy at #38615 on tree 1_0 with ignoreJewelLimits = %s', ignoreJewelLimits => {
    const { build, tree } = fixture();
    const solverDataset = {
      game: 'poe2' as const,
      poe2SolverByTree: { '1_0': { pools: { '6': [], '7': [] }, desecratedOverrides: [], sockets: {} } },
    };
    const tree10 = { ...tree, version: '1_0' };
    for (const id of [17820, 38615]) {
      tree10.nodes[id] = { ...node(id, 'jewel'), adjacent: [1] };
      tree10.nodes[1]!.adjacent.push(id);
      build.tree.allocatedNodeIds.push(id);
    }
    const undying = jewel('Undying Hate', ['Glorifying the defilement of 100 souls in tribute to Amanamu'], 'Timeless Jewel');
    const heroic = jewel('Heroic Tragedy', ['Remembrancing 100 songworthy deeds by the line of Medved'], 'Timeless Jewel');
    build.config.rawInputs = { ignoreJewelLimits };
    build.items = { [undying.id]: undying, [heroic.id]: heroic };
    build.tree.socketedJewels = { 17820: undying.id, 38615: heroic.id };
    const updated = { ...heroic, explicits: ['Remembrancing 101 songworthy deeds by the line of Medved'] };

    const next = allocateAndSocketJewelInBuild(build, 38615, updated, tree10, solverDataset);
    expect(next.tree.socketedJewels?.[17820]).toBe(ignoreJewelLimits ? undying.id : undefined);
    expect(next.tree.socketedJewels?.[38615]).toBe(heroic.id);
    expect(parseTimelessJewel(next.items[heroic.id]!, 'poe2')?.seed).toBe(101);
    expect(next.items[undying.id]).toBe(undying);
    expect(build.tree.socketedJewels[17820]).toBe(undying.id);
  });

  it('keeps non-Historic Limited to: 1 eviction and historical 0_5 Historic eviction even when ignoreJewelLimits is enabled', () => {
    const { build, tree } = fixture();
    const solverDataset = {
      game: 'poe2' as const,
      poe2SolverByTree: { '1_0': { pools: { '6': [], '7': [] }, desecratedOverrides: [], sockets: {} } },
    };
    const tree10 = { ...tree, version: '1_0' };
    build.config.rawInputs = { ignoreJewelLimits: true };

    // Non-Historic PoE 2 unique jewel (The Adorned): still evicts conflicting socket so the newly equipped jewel is active
    const first = { ...jewel('The Adorned', ['50% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']), id: 'first' };
    const second = { ...jewel('The Adorned', ['60% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']), id: 'second' };
    build.items = { first };
    build.tree.socketedJewels = { 2: first.id };
    expect(socketJewelInBuild(build, 3, second, tree10, solverDataset).tree.socketedJewels).toEqual({ 3: second.id });

    // Historical PoE 2 0_5 tree (no solver data): Historic bypass is inactive, so editing the second socket evicts the first
    const tree05 = { ...tree, version: '0_5' };
    const uh = { ...jewel('Undying Hate', ['Glorifying the defilement of 100 souls in tribute to Amanamu'], 'Timeless Jewel'), id: 'uh' };
    const ht = { ...jewel('Heroic Tragedy', ['Remembrancing 101 songworthy deeds by the line of Medved'], 'Timeless Jewel'), id: 'ht' };
    const histBuild = { ...build, items: { uh, ht }, tree: { ...build.tree, treeVersion: '0_5', socketedJewels: { 2: uh.id, 3: ht.id } } };
    expect(socketJewelInBuild(histBuild, 3, ht, tree05, solverDataset).tree.socketedJewels).toEqual({ 3: ht.id });
  });

  it('replaces the highest conflicting Grand Spectrum socket across all three bases', () => {
    const { build, tree } = fixture();
    for (const [i, base] of ['Ruby', 'Emerald', 'Sapphire'].entries()) {
      const item = jewel('Grand Spectrum', [], base); item.id = String(i);
      build.items[item.id] = item; build.tree.socketedJewels![i + 2] = item.id;
    }
    const next = socketJewelInBuild(build, 5, jewel('Grand Spectrum'), tree);
    expect(Object.keys(next.tree.socketedJewels!)).toEqual(['2', '3', '5']);
  });

  it.each(['影响范围: 小', '范围: 小', '範圍: 小'])('recognizes localized radius header %s', line => {
    const { tree } = fixture();
    expect(resolveJewelRadiusSpec(jewel('Rare', [line], 'Ruby', 'RARE'), 'poe2', tree, tree.nodes[2])?.outerRadius).toBe(1200);
  });
  it('applies Baryanic Leylines only to non-unique Time-Lost jewels', () => {
    const { tree } = fixture(); const item = jewel('Rare', [], 'Time-Lost Ruby', 'RARE');
    expect(resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[2], new Set([36891]))?.outerRadius).toBe(1680);
    expect(resolveJewelRadiusSpec({ ...item, rarity: 'UNIQUE' }, 'poe2', tree, tree.nodes[2], new Set([36891]))?.outerRadius).toBe(1200);
  });

  it.each([8, 12])('preserves +%i cluster attributes alongside +3 Tribute', amount => {
    const { build, tree } = fixture();
    tree.nodes[20] = { ...node(20, 'small', 300, 'Strength'), stats: [`+${amount} to Strength`] };
    const item = jewel('Undying Hate', ['Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals']);
    build.items[item.id] = item; build.tree.socketedJewels = { 2: item.id };
    const annotation = buildPoe2TimelessNodeAnnotations(build, tree).get(20);
    expect(annotation?.mode).toBe('add'); expect(annotation?.stats).toContain('+3 to Tribute');
    expect(annotation?.stats).not.toContain('+5 to Tribute');
  });

  it('honors four XML variant choices over template body defaults', () => {
    const text = ['Rarity: UNIQUE', 'Heart of the Well', 'Diamond', 'Selected Variant: 1', 'Selected Alt Variant: 2', 'Selected Alt Variant Two: 3', 'Selected Alt Variant Three: 4', 'Implicits: 0', ...Array.from({ length: 8 }, (_, i) => `{variant:${i + 1}}+${i + 1} to Strength`)].join('\n');
    const item = parseItemText(text, undefined, 'poe2', { variant: 5, variantAlts: [6, 7, 8] });
    expect(item?.explicits).toEqual(['+5 to Strength', '+6 to Strength', '+7 to Strength', '+8 to Strength']);
    expect(parseItemText(text, undefined, 'poe2')?.explicits).toEqual(['+1 to Strength', '+2 to Strength', '+3 to Strength', '+4 to Strength']);
  });
  it.each(['Against the Darkness', '抗衡黑暗', 'From Nothing', '无根之源', '無根之源'])('exports the correct default Small radius for %s', name => {
    expect(formatItemToPobText(jewel(name), 'poe2')).toContain('Radius: Small');
  });
  it('preserves an explicitly supplied radius on export', () => {
    expect(formatItemToPobText({ ...jewel('Against the Darkness'), rawText: 'Radius: Medium' }, 'poe2')).toContain('Radius: Medium');
    expect(formatItemToPobText(jewel('Against the Darkness', ['Radius: Medium']), 'poe2')).not.toContain('Radius: Small');
  });
});

describe('PoE 2 workshop interactions', () => {
  beforeEach(() => {
    const { tree, build } = fixture(); registerTreeData(tree);
    store.setState({ build, locale: 'en' }); hooks.slots = []; hooks.cursor = 0;
  });
  function choose(name: string) {
    byId(renderWorkshop(), 'poe2-workshop-kind').props.onChange({ target: { value: name } });
    return renderWorkshop();
  }
  const preview = (value: unknown) => String(byId(value, 'poe2-workshop-item-preview').props.children);
  it('keeps Against the Darkness first and offers every special jewel builder', () => {
    const modal = renderWorkshop(); const options = byId(modal, 'poe2-workshop-kind').props.children as Element[];
    expect(options[0]?.props.value).toBe('Against the Darkness');
    expect(options.map(el => el.props.value)).toEqual(expect.arrayContaining(['The Adorned', 'Grand Spectrum', 'Voices', 'Megalomaniac', 'Flesh Crucible', 'Heart of the Well', 'Time-Lost', "Pale Sovereign's Demand"]));
    expect(preview(modal)).toContain('Limited to: 1');
    expect(POE2_DARKNESS_MODS.some(line => line.startsWith('Small Passive'))).toBe(true);
    expect(POE2_DARKNESS_MODS.some(line => line.startsWith('Notable Passive'))).toBe(true);
    expect(POE2_DARKNESS_MODS).not.toContain('10% increased Damage');
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('defaults Adorned to 70%% within 13–127%% in %s', locale => {
    store.setState({ locale });
    const modal = choose('The Adorned');
    const slider = byId(modal, 'poe2-workshop-adorned-effect');
    expect(slider.props.min).toBe(13); expect(slider.props.max).toBe(127);
    expect(slider.props.value).toBe(70);
    const label = find(modal, el => el.type === 'label' && Array.isArray(el.props.children) && el.props.children.includes(slider));
    expect(label?.props.children).toContain('% (13–127%)');
    expect(label?.props.children).toContain(locale === 'en' ? 'Jewel effect' : locale === 'zh-TW' ? '珠寶效果' : '珠宝效果');
    expect(preview(modal)).toContain(locale === 'en'
      ? '70% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels'
      : locale === 'zh-TW' ? '鑲嵌已汙染魔法珠寶的珠寶插槽天賦效果增加 70%' : '含有腐化魔法珠宝的珠宝插槽天赋效果提高 70%');
  });
  it.each([
    ['0', 13], ['150', 127], ['13', 13], ['127', 127], ['70', 70], ['80.9', 80], ['invalid', 70],
  ] as const)('clamps Adorned input %s to %i%%', (input, expected) => {
    const modal = choose('The Adorned');
    byId(modal, 'poe2-workshop-adorned-effect').props.onChange({ target: { value: input } });
    const updated = renderWorkshop();
    expect(byId(updated, 'poe2-workshop-adorned-effect').props.value).toBe(expected);
    expect(preview(updated)).toContain(`${expected}% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels`);
  });
  it('creates current Voices rolls', () => {
    expect(preview(choose('Voices'))).toContain('Allocates 4 Sinister Jewel sockets');
  });
  it.each(['Small', 'Notable'])('allows two independent %s Darkness bonuses', category => {
    let modal = renderWorkshop();
    const mods = POE2_DARKNESS_MODS.filter(line => line.startsWith(category));
    const first = find(modal, el => el.type === 'select' && el.props.value === POE2_DARKNESS_MODS[0]);
    first!.props.onChange({ target: { value: mods[0] } });
    modal = renderWorkshop();
    const second = find(modal, el => el.type === 'select' && el.props.value === POE2_DARKNESS_MODS[2]);
    second!.props.onChange({ target: { value: mods[1] } });
    expect(preview(renderWorkshop()).split('\n').filter(line => line.startsWith(category))).toHaveLength(2);
  });
  it('removes legacy Chaos Resistance and supplies four desecrated Heart mods', () => {
    expect(preview(choose('Controlled Metamorphosis'))).not.toContain('Chaos Resistance');
    const lines = preview(choose('Heart of the Well')).split('\n').filter(line => !line.startsWith('Limited to:'));
    expect(lines.join('\n')).not.toContain('{desecrated}');
    expect(lines).toHaveLength(4);
    for (const line of lines.slice(0, 2)) expect(POE2_HEART_PREFIXES).toContain(line.replace('{desecrated}', ''));
    for (const line of lines.slice(2)) expect(POE2_HEART_SUFFIXES).toContain(line.replace('{desecrated}', ''));
  });
  it('bounds Undying Hate seeds to 79..30977 in Traditional Chinese', () => {
    store.setState({ locale: 'zh-TW' });
    const modal = choose('Undying Hate');
    const seed = find(modal, el => el.type === 'input' && el.props.type === 'number');
    expect(seed?.props.min).toBe(79); expect(seed?.props.max).toBe(30977);
    expect(byId(modal, 'poe2-workshop-kind').props.children.find((el: Element) => el.props.value === 'Undying Hate').props.children).toBe('不朽恨意');
  });
  it("exposes Zarokh's Gift (#11184) as an allocated Sinister socket when anointed on an equipped Amulet across locales", () => {
    const { tree, build } = fixture();
    const treeWithZarokh = {
      ...tree,
      nodes: {
        ...tree.nodes,
        11184: {
          id: 11184,
          name: { en: "Zarokh's Gift", zh: '扎洛卡之赠', zhTw: '扎洛卡之贈' },
          kind: 'notable' as const,
          x: 0,
          y: 0,
          group: 1,
          orbit: 0,
          stats: ['Sinister Jewel Socket'],
          adjacent: [],
        },
      },
    };
    for (const [locale, line] of [
      ['en', "{enchant}Allocates Zarokh's Gift"],
      ['zh-CN', '涂油: 扎洛卡之赠'],
      ['zh-TW', '配置 扎洛卡之贈'],
    ] as const) {
      const anointedBuild = {
        ...build,
        items: {
          ...build.items,
          amulet: {
            id: 'amulet',
            name: 'Solar Amulet',
            baseName: 'Solar Amulet',
            rarity: 'RARE' as const,
            slotType: 'Amulet' as const,
            quality: 0,
            implicits: [line],
            explicits: [],
          },
        },
        equipped: { ...build.equipped, Amulet: 'amulet' },
      };
      const entries = listPoe2JewelSocketEntries(anointedBuild, treeWithZarokh, locale);
      const zarokhEntry = entries.find((entry) => entry.nodeId === 11184);
      expect(zarokhEntry).toBeDefined();
      expect(zarokhEntry?.allocated).toBe(true);
      expect(zarokhEntry?.sinisterOnlyNonUnique).toBe(true);
    }

    // Weapon-set gating: Set 1 uses Weapon 1 + Weapon 2 (never Swap); Set 2 uses Weapon 1 Swap + Weapon 2 Swap.
    const weaponItem = {
      id: 'wep',
      name: 'Anointed Sceptre',
      baseName: 'Shrine Sceptre',
      rarity: 'RARE' as const,
      slotType: 'Weapon 1' as const,
      quality: 0,
      implicits: ["{enchant}Allocates Zarokh's Gift"],
      explicits: [],
    };
    const cases: Array<['Weapon 1' | 'Weapon 2' | 'Weapon 1 Swap' | 'Weapon 2 Swap', 1 | 2, boolean]> = [
      ['Weapon 1', 1, true],
      ['Weapon 2', 1, true],
      ['Weapon 1 Swap', 1, false],
      ['Weapon 2 Swap', 1, false],
      ['Weapon 1', 2, false],
      ['Weapon 2', 2, false],
      ['Weapon 1 Swap', 2, true],
      ['Weapon 2 Swap', 2, true],
    ];
    for (const [slot, activeWeaponSet, expectedActive] of cases) {
      const wsBuild = {
        ...build,
        activeWeaponSet,
        items: { ...build.items, wep: { ...weaponItem, slotType: slot } },
        equipped: { [slot]: 'wep' },
      };
      const entry = listPoe2JewelSocketEntries(wsBuild, treeWithZarokh, 'en').find((e) => e.nodeId === 11184);
      expect(Boolean(entry?.allocated)).toBe(expectedActive);
    }
  });
});
