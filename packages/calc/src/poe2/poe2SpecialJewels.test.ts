import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type GemDefinition, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { createSamplePoe2Build, registerTreeData } from '@webpob/data';
import { collectAllocatedAnointNodes, computeJewelEffectScale, evaluateRadiusAndDistanceJewels, resolveActiveSocketedJewels, resolveJewelRadiusLabel, scaleJewelModLines, scaleStatLineNumeric } from '../jewelAndTreeSetup.js';
import { getPoe2JewelRadiusBounds, isPoe2AttributeTravelSmall } from './jewelAndTreePoe2.js';
import { gemMatchesFilterKey } from '../gemBonus.js';
import { parseModLines } from '../modParser.js';
import { collectSetupTree } from '../setupTreeCollection.js';
import { calculateBuild } from '../engine.js';
import { evaluateTimelessJewels, getConquerorKeystoneSpec } from '../timelessTreeRuntime.js';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';

const node = (id: number, x = 0, extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, x, y: 0, kind: 'small', name: { en: `Node ${id}`, zh: `天赋 ${id}` }, stats: [], adjacent: [], ...extra,
});
const jewel = (name: string, explicits: string[] = [], extra: Partial<Item> = {}): Item => ({
  id: name, name, baseName: 'Ruby', rarity: 'UNIQUE', implicits: [], explicits, ...extra,
} as Item);
function fixture(jewels: Item[], nodes: PassiveNode[] = [], treeVersion = '0_5') {
  const tree: PassiveTreeData = { game: 'poe2', version: treeVersion, classStartNodeIds: {}, nodes: {} };
  const sample = createSamplePoe2Build();
  const build: Build = { ...sample, ascendancyId: '', items: {}, equipped: {}, skills: [], tree: {
    ...sample.tree, treeVersion: tree.version, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {},
  } };
  jewels.forEach((item, index) => {
    const id = 100 + index;
    const key = `jewel-${index}`;
    build.items[key] = { ...item, id: key };
    build.tree.socketedJewels![id] = key;
    tree.nodes[id] = node(id, 0, { kind: 'jewel' });
    build.tree.allocatedNodeIds.push(id);
  });
  for (const n of nodes) { tree.nodes[n.id] = n; build.tree.allocatedNodeIds.push(n.id); }
  const active = new Set(build.tree.allocatedNodeIds);
  const sockets = () => resolveActiveSocketedJewels(build, tree, active);
  const radius = () => evaluateRadiusAndDistanceJewels(sockets(), tree, active, 0);
  const setup = () => { registerTreeData(tree); return collectSetupTree({ build }); };
  return { tree, build, active, sockets, radius, setup };
}
const lines = (result: ReturnType<typeof evaluateRadiusAndDistanceJewels>) => result.addedStatLines.flatMap(entry => entry.lines);

describe('PoE 2 special jewel limits and radius contracts', () => {
  it.each(['The Adorned', 'Controlled Metamorphosis', 'Split Personality', 'Voices', 'Against the Darkness', 'From Nothing', 'Prism of Belief', 'Megalomaniac', 'Flesh Crucible', 'Heart of the Well', '浮华', '可控变形', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'])('limits %s to the lowest socket', name => {
    const f = fixture([jewel(name), jewel(name)]);
    expect(f.sockets().map(entry => entry.nodeId)).toEqual([100]);
  });
  it.each(['Limited to: 1', '仅限: 1', '僅限: 1'])('honors custom %s headers', rawText => {
    expect(fixture([jewel('Synthetic', [], { rawText }), jewel('Synthetic', [], { rawText })]).sockets()).toHaveLength(1);
  });
  it('completely excludes the fourth mixed-base Grand Spectrum', () => {
    const f = fixture(['Ruby', 'Emerald', 'Sapphire', 'Ruby'].map(baseName => jewel('Grand Spectrum', ['2% increased maximum Life per Grand Spectrum'], { baseName, implicits: ['+1 to Strength'] })));
    expect(f.sockets()).toHaveLength(3);
    expect(lines(f.radius())).toEqual(Array(3).fill('6% increased maximum Life'));
    expect(f.setup().db.sum('BASE', 'Str')).toBe(fixture([]).setup().db.sum('BASE', 'Str') + 3);
    expect(f.setup().db.sum('INC', 'Life')).toBe(fixture([]).setup().db.sum('INC', 'Life') + 18);
  });
  it.each(['Against the Darkness', '抗衡黑暗', '抗击黑暗', 'Time-Lost', 'From Nothing', '无根之源', '無根之源', '从无到有', '從無到有', '无中生有', '無中生有'])('%s defaults to Small and respects legacy headers', name => {
    const item = jewel(name, [], name === 'Time-Lost' ? { baseName: 'Time-Lost Ruby', rarity: 'RARE' } : {});
    expect(getPoe2JewelRadiusBounds(item)).toEqual({ inner: 0, outer: 840 });
    expect(getPoe2JewelRadiusBounds(item, '1_0')).toEqual({ inner: 0, outer: 840 });
    expect(getPoe2JewelRadiusBounds(item, '0_5')).toEqual({ inner: 0, outer: 1200 });
    expect(resolveJewelRadiusLabel({ ...item, rawText: 'Radius: Large' }, 'poe2')).toBe('Large');
    expect(getPoe2JewelRadiusBounds({ ...item, explicits: ['Radius: Large'] }, '1_0').outer).toBe(1092);
    expect(getPoe2JewelRadiusBounds({ ...item, explicits: ['Radius: Large'] }, '0_5').outer).toBe(1560);
  });
  it.each(['影响范围: 小', '范围: 小', '範圍: 小'])('recognizes %s radius headers', header => {
    expect(getPoe2JewelRadiusBounds(jewel('Synthetic', [], { rawText: header }), '1_0').outer).toBe(840);
    expect(getPoe2JewelRadiusBounds(jewel('Synthetic', [], { rawText: header }), '0_5').outer).toBe(1200);
  });
  it('grants small-passive bonuses to +8/+12 clusters but excludes +5 travel nodes', () => {
    const nodes = [8, 12, 5].map((value, index) => node(index + 1, 100, { name: { en: 'Strength', zh: '力量' }, stats: [`+${value} to Strength`] }));
    expect(nodes.map(isPoe2AttributeTravelSmall)).toEqual([false, false, true]);
    const f = fixture([jewel('Against the Darkness', ['Small Passive Skills in Radius also grant +3 to maximum Life'])], nodes);
    expect(lines(f.radius())).toEqual(['+3 to maximum Life', '+3 to maximum Life']);
  });
  it.each([['1_0', 840, 1176], ['0_5', 1200, 1680]] as const)('scales only non-unique Time-Lost radius with Baryanic Leylines on %s', (version, radius, expanded) => {
    const nodes = [node(36891, 10000, { kind: 'notable', stats: ['Non-Unique Time-Lost Jewels have 40% increased radius'] }), node(1, expanded - 1, { stats: ['+3 to maximum Life'] })];
    const item = jewel('Synthetic', ['Small Passive Skills in Radius also grant +2 to maximum Life'], { baseName: 'Time-Lost Ruby', rarity: 'RARE' });
    expect(fixture([item], nodes, version).radius().details[0]?.radiusPx).toBe(expanded);
    expect(fixture([{ ...item, rarity: 'UNIQUE' }], nodes, version).radius().details[0]?.radiusPx).toBe(radius);
  });
  it.each(['Against the Darkness', 'Time-Lost'])('%s excludes sockets and class-option shadows from counts and stat grants', name => {
    const item = jewel(name, ['Small Passive Skills in Radius also grant +7 to maximum Life', 'Notable Passive Skills in Radius also grant +9 to maximum Mana'],
      name === 'Time-Lost' ? { baseName: 'Time-Lost Ruby', rarity: 'RARE' } : { baseName: 'Time-Lost Diamond' });
    const f = fixture([item], [
      node(1, 100), node(2, 100, { kind: 'jewel' }),
      node(3, 100, { isClassOptionShadow: true }),
      node(4, 100, { kind: 'notable', isClassOptionShadow: true }),
      node(5, 100, { kind: 'mastery' }), node(6, 100, { kind: 'start' }),
      node(7, 100, { ascendancyId: 'Oracle' }),
    ], '1_0');
    expect(f.radius().details[0]).toMatchObject({ radiusPx: 840, nodesInRadius: 1, smallsInRadius: 1, notablesInRadius: 0 });
    expect(lines(f.radius())).toEqual(['+7 to maximum Life']);
  });
  it.each(['25% increased Effect of Small Passive Skills in Radius', '范围内小型天赋效果提高 25%', 'Upgraded Small Passive Skills in Radius: 25% increased Effect'])('combines Hulking Form once with %s', effect => {
    const f = fixture([jewel('Time-Lost', [effect], { baseName: 'Time-Lost Ruby', rarity: 'RARE' })], [
      node(1, 100, { stats: ['+3 to maximum Life'] }), node(2, 10000, { kind: 'notable', stats: ['50% increased Effect of Small Passive Skills'] }),
    ]);
    expect(lines(f.radius())).toContain('+1 to maximum Life'); // trunc(3 * 1.75) - trunc(3 * 1.5)
  });
  it('combines overlapping local effects once on native passives', () => {
    const f = fixture(Array.from({ length: 2 }, () => jewel('Synthetic', ['25% increased Effect of Small Passive Skills in Radius'], { rarity: 'RARE', baseName: 'Time-Lost Ruby' })), [node(1, 100, { stats: ['+3 to maximum Life'] })]);
    expect(lines(f.radius())).toEqual(['+1 to maximum Life']);
  });
});

describe('The Adorned and socket effect scaling', () => {
  const adorned = jewel('The Adorned', ['100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
  it('adds socket and Adorned effect and preserves unscalable and condition numbers', () => {
    const item = jewel('Magic', ['+25 to maximum Life', '25% increased Effect of Small Passive Skills in Radius', '10% increased Damage if you have at least 20 Tribute', '10% increased Damage if you have Hit in the past 4 seconds'], { rarity: 'MAGIC', corrupted: true });
    expect(scaleJewelModLines(item, [adorned, item], 'poe2', 100).explicits).toEqual(['+75 to maximum Life', '25% increased Effect of Small Passive Skills in Radius', '30% increased Damage if you have at least 20 Tribute', '30% increased Damage if you have Hit in the past 4 seconds']);
  });
  it.each([[25, 1.16, 29], [50, 2.14, 107]])('truncates %s * %s accurately', (value, mult, expected) => {
    expect(scaleStatLineNumeric(`+${value} to maximum Life`, mult)).toBe(`+${expected} to maximum Life`);
  });
  it('preserves two decimal places for critical chance and leech', () => {
    expect(scaleStatLineNumeric('+1% to Critical Hit Chance', 1.25)).toBe('+1.25% to Critical Hit Chance');
    expect(scaleStatLineNumeric('1% of Physical Damage Leeched as Life', 1.25)).toBe('1.25% of Physical Damage Leeched as Life');
  });
  it('accepts the reversed Adorned wording', () => {
    const item = jewel('Magic', [], { rarity: 'MAGIC', corrupted: true });
    expect(computeJewelEffectScale(item, [jewel('The Adorned', ['Jewel Socket Passive Skills containing Corrupted Magic Jewels have 100% increased Effect'])], 'poe2').globalScale).toBe(2);
  });
  it.each([
    ['100% increased Effect of Jewel Socket Passive Skills containing', 'Corrupted Magic Jewels'],
    ['含有被腐化的魔法珠宝的', '珠宝插槽天赋效果提高 100%'],
  ])('normalizes wrapped Adorned text %j', (...description) => {
    const item = jewel('Magic', [], { rarity: 'MAGIC', corrupted: true });
    expect(computeJewelEffectScale(item, [jewel('The Adorned', description)], 'poe2').globalScale).toBe(2);
  });
  it('does not scale upgraded passive effect percentages', () => {
    expect(scaleStatLineNumeric('Upgraded Small Passive Skills in Radius: 25% increased Effect', 2)).toBe('Upgraded Small Passive Skills in Radius: 25% increased Effect');
  });
  it.each(['UNIQUE', 'RARE', 'MAGIC'] as const)('restricts Crystalline Phylactery (%s) and doubles supported socket-effect basic jewels with real wording', rarity => {
    const f = fixture([jewel('Synthetic', ['+10 to maximum Life'], { rarity }), adorned]);
    const socket = f.tree.nodes[100]!;
    delete f.tree.nodes[100];
    f.tree.nodes[17788] = {
      ...socket,
      id: 17788,
      stats: [
        'Can Socket a non-Unique Basic Jewel into the Phylactery',
        '100% increased Effect of bonuses gained from Socketed Jewel',
      ],
    };
    f.build.tree.socketedJewels![17788] = 'jewel-0'; delete f.build.tree.socketedJewels![100];
    f.active.delete(100); f.active.add(17788);
    f.build.tree.allocatedNodeIds = [...f.active];
    const entry = f.sockets().find(e => e.nodeId === 17788);
    if (rarity === 'UNIQUE') expect(entry).toBeUndefined();
    else {
      expect(scaleJewelModLines(entry!.jewel, f.sockets().map(e => e.jewel), 'poe2').explicits).toEqual(['+20 to maximum Life']);
      registerTreeData(f.tree);
      const baseSetup = collectSetupTree({
        build: { ...f.build, tree: { ...f.build.tree, socketedJewels: {} } },
      });
      const setup = collectSetupTree({ build: f.build });
      expect(setup.db.sum('BASE', 'Life') - baseSetup.db.sum('BASE', 'Life')).toBe(20);
    }
  });
  it('rejects non-unique Time-Lost in Crystalline Phylactery', () => {
    const f = fixture([jewel('Synthetic', [], { rarity: 'RARE', baseName: 'Time-Lost Ruby' })]);
    f.tree.nodes[100]!.stats = ['100% increased Effect of bonuses gained from Socketed Jewel'];
    expect(f.sockets()).toHaveLength(0);
  });
  it('keeps unique Against the Darkness radius grants at their native values', () => {
    const f = fixture([jewel('Against the Darkness', ['Small Passive Skills in Radius also grant +3 to maximum Life'])], [node(1, 100)]);
    f.tree.nodes[100]!.stats = ['100% increased Effect of Socketed Jewel'];
    expect(lines(f.radius())).toEqual(['+3 to maximum Life']);
  });
});

describe('Controlled Metamorphosis and From Nothing allocation', () => {
  it.each([['极小型', 780, 1140], ['小型', 960, 1320], ['中小型', 1140, 1500], ['中型', 1320, 1680], ['中大型', 1500, 1860], ['大型', 1680, 2040], ['極大型', 1980, 2340], ['巨型', 2160, 2520]] as const)('recognizes %s rings', (ring, inner, outer) => {
    const item = jewel('可控变形', [], { rawText: `范围: ${ring}` });
    expect(getPoe2JewelRadiusBounds(item, '0_5')).toEqual({ inner, outer });
    expect(getPoe2JewelRadiusBounds(item, '1_0')).toEqual({ inner: Math.round(inner * 0.7), outer: Math.round(outer * 0.7) });
  });
  it('strips PoB display tags before resolving an English ring', () => {
    const item = jewel('Controlled Metamorphosis', ['Only affects Passives in [Small|Small] Ring']);
    expect(getPoe2JewelRadiusBounds(item, '0_5')).toEqual({ inner: 960, outer: 1320 });
    expect(getPoe2JewelRadiusBounds(item, '1_0')).toEqual({ inner: 672, outer: 924 });
  });
  it.each(['可控变形', '可控變形'])('allows %s to jump to a keystone in its ring', name => {
    const f = fixture([jewel(name, ['Passives in Radius can be Allocated without being connected to your tree', 'Radius: Small Ring'])], [node(1, -10000, { kind: 'start', adjacent: [100] }), node(2, 1000, { kind: 'keystone' })]);
    f.tree.nodes[100]!.adjacent = [1]; f.tree.classStartNodeIds[f.build.classId] = 1;
    expect(resolveActiveTreeReachability(f.build, f.tree).reachable.has(2)).toBe(true);
  });
  it.each([['1_0', 840], ['0_5', 1200]] as const)('uses the %s From Nothing boundary and excludes non-passives', (version, radiusPx) => {
    const f = fixture([jewel('From Nothing', ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree'])], [
      node(1, -10000, { kind: 'start', adjacent: [100] }),
      node(2, 5000, { kind: 'keystone', name: { en: 'Chaos Inoculation', zh: '异灵之体' } }),
      node(3, 5000 + radiusPx), node(4, 5001 + radiusPx),
      node(5, 5100, { kind: 'jewel' }), node(6, 5100, { isClassOptionShadow: true }),
      node(7, 5100, { kind: 'mastery' }), node(8, 5100, { kind: 'start' }),
      node(9, 5100, { ascendancyId: 'oracle' }),
    ], version);
    f.tree.nodes[100]!.adjacent = [1]; f.tree.classStartNodeIds[f.build.classId] = 1;
    const reachable = resolveActiveTreeReachability(f.build, f.tree).reachable;
    expect(reachable.has(3)).toBe(true);
    for (const id of [2, 4, 5, 6, 7, 8, 9]) expect(reachable.has(id)).toBe(false);
    expect(f.radius().details[0]).toMatchObject({ kind: 'from-nothing', radiusPx, nodesInRadius: 1 });
  });
  it.each(['无上之军', '無上之軍'])('matches From Nothing target %s and grants adjacent keystones, excluding its center', name => {
    const f = fixture([jewel('From Nothing', [`Passives in Radius of ${name} can be Allocated without being connected to your tree`])], [
      node(1, -10000, { kind: 'start', adjacent: [100] }), node(2, 5000, { kind: 'keystone', name: { en: 'Unwavering Stance', zh: '无上之军', zhTw: '無上之軍' } }), node(3, 5500, { kind: 'keystone', name: { en: 'Bulwark', zh: '壁垒' } }),
    ]);
    f.tree.nodes[100]!.adjacent = [1]; f.tree.classStartNodeIds[f.build.classId] = 1;
    const reachable = resolveActiveTreeReachability(f.build, f.tree).reachable;
    expect(reachable.has(2)).toBe(false); expect(reachable.has(3)).toBe(true);
    expect(f.radius().details.find(d => d.kind === 'from-nothing')?.nodesInRadius).toBe(1);
  });
  it('does not grant jump access from a limit-disabled From Nothing', () => {
    const f = fixture([jewel('From Nothing'), jewel('From Nothing', ['Passives in Radius of Unwavering Stance can be Allocated without being connected to your tree'])], [node(1, -10000, { kind: 'start', adjacent: [100, 101] }), node(2, 5000, { kind: 'keystone', name: { en: 'Unwavering Stance', zh: '坚定之心' } }), node(3, 5500, { kind: 'keystone' })]);
    f.tree.nodes[100]!.adjacent = [1]; f.tree.nodes[101]!.adjacent = [1]; f.tree.classStartNodeIds[f.build.classId] = 1;
    expect(resolveActiveTreeReachability(f.build, f.tree).reachable.has(3)).toBe(false);
  });
});

describe('Prism of Belief exact skill names precede tag matching', () => {
  const gem = (name: string): GemDefinition => ({ id: `synthetic-${name}`, game: 'poe2', color: 'blue', stats: [], modFlags: ModFlag.Spell | ModFlag.Projectile, name: { en: name, zh: name }, category: 'active', tags: ['lightning', 'spear', 'strike', 'elemental', 'storm', 'spell', 'totem', 'projectile'], flags: ModFlag.Spell | ModFlag.Projectile, keywordFlags: KeywordFlag.Lightning | KeywordFlag.Cold | KeywordFlag.Totem } as GemDefinition);
  it.each(['Blink', 'Elemental Storm', 'Quarterstaff Strike', 'Lightning Spear', 'Spell Totem'])('limits %s bonuses to the named skill', name => {
    const key = name.toLowerCase().replace(/ /g, '+');
    expect(gemMatchesFilterKey(gem(name), key)).toBe(true);
    for (const other of ['Firestorm', 'Icestorm', 'Apocalypse', 'Storm Lance', 'Thunderous Leap', 'Dark Effigy']) expect(gemMatchesFilterKey(gem(other), key)).toBe(false);
  });
  it.each(['Tame Beast', 'Tamed Companion', 'Companion: Wolf'])('recognizes Tamed Companion alias %s', name => expect(gemMatchesFilterKey(gem(name), 'tamed+companion')).toBe(true));
  it.each(['lightning', 'projectile', 'cold+spell'])('preserves genuine %s tag bonuses', key => expect(gemMatchesFilterKey(gem('Synthetic'), key)).toBe(true));
  it('preserves genuine minion tag bonuses', () => expect(gemMatchesFilterKey({ ...gem('Synthetic'), keywordFlags: KeywordFlag.Minion }, 'minion')).toBe(true));
  it('accepts comma-containing granted skill names', () => expect(parseModLines(['+3 to Level of all Kelari, the Tainted Sands Skills'], 'Prism', { game: 'poe2' })[0]?.name).toBe('GemLevel:kelari,+the+tainted+sands'));
  it('does not strip of suffixes from PoE 2 skill names', () => expect(gemMatchesFilterKey(gem('Wave of Frost'), 'wave')).toBe(false));
});

describe('Megalomaniac, Flesh Crucible, Voices and Historic jewels', () => {
  it('parses Megalomaniac notables through PoE 2 rules', () => {
    const f = fixture([jewel('Megalomaniac', ['Allocates Wrapped Quiver'])], [node(1, 10000, { kind: 'notable', name: { en: 'Wrapped Quiver', zh: '箭袋' }, stats: ['30% increased bonuses gained from Equipped Quiver'] })]);
    f.active.delete(1); f.build.tree.allocatedNodeIds = [...f.active];
    expect(f.setup().db.sum('INC', 'QuiverEffect')).toBe(30);
  });
  it.each([['Avatar of Fire', '火之化身'], ["Giant's Blood", '巨人之血']])('allocates Flesh Crucible bare %s exactly once', (en, zh) => {
    const f = fixture([jewel('Flesh Crucible', [zh, '10% less maximum Life'])], [node(1, 10000, { kind: 'keystone', name: { en, zh }, stats: en === 'Avatar of Fire' ? ['75% of Physical Damage Converted to Fire Damage'] : ['You can wield Two-Handed Axes, Maces and Swords in one hand'] })]);
    f.active.delete(1); f.build.tree.allocatedNodeIds = [...f.active];
    expect(collectAllocatedAnointNodes(f.build, f.tree, f.active).map(n => n.id)).toEqual([1]);
    expect(f.setup().allAllocatedNodeDefs.filter(n => n.id === 1)).toHaveLength(1);
    if (en === 'Avatar of Fire') expect(f.setup().db.sum('BASE', 'PhysicalDamageConvertToFire')).toBe(75);
  });
  it.each([2, 3, 4])('activates exact ordered [62152, 26178, 23960, 39087].slice(0, %s) Voices sinister sockets and rejects uniques', count => {
    const order = [62152, 26178, 23960, 39087] as const;
    const f = fixture([jewel('Voices', [`Allocates ${count} Sinister Jewel sockets`])]);
    for (const [index, id] of [...order, 3367].entries()) {
      const key = `sinister-${index}`;
      f.build.items[key] = jewel('Basic', [], { rarity: 'RARE' });
      f.build.tree.socketedJewels![id] = key;
    }
    expect(f.sockets().filter(e => e.nodeId !== 100).map(e => e.nodeId).sort((a, b) => order.indexOf(a as typeof order[number]) - order.indexOf(b as typeof order[number]))).toEqual(order.slice(0, count));
    // Placing a UNIQUE in #62152 rejects #62152 without activating out-of-range sockets or Zarokh #3367
    f.build.items['sinister-0'] = jewel('InvalidUnique', [], { rarity: 'UNIQUE' });
    const afterUnique = f.sockets().filter(e => e.nodeId !== 100).map(e => e.nodeId);
    expect(afterUnique).not.toContain(62152);
    expect(afterUnique).not.toContain(3367);
    expect(afterUnique).toHaveLength(count - 1);
  });
  it('keeps Zarokh\'s Gift (#11184) independent from stale extra Voices sockets', () => {
    const f = fixture([jewel('Voices', ['Allocates 2 Sinister Jewel sockets'])], [node(11184, 0, { kind: 'notable', name: { en: "Zarokh's Gift", zh: '扎洛卡之赠' } })]);
    for (const id of [62152, 26178, 23960, 39087, 11184]) {
      const key = `s-${id}`;
      f.build.items[key] = jewel('Basic', [], { rarity: 'RARE' });
      f.build.tree.socketedJewels![id] = key;
    }
    const activeIds = f.sockets().filter(e => e.nodeId !== 100).map(e => e.nodeId).sort((a, b) => a - b);
    expect(activeIds).toEqual([11184, 26178, 62152]);
  });
  it('disables known Sinister sockets without Voices', () => {
    const f = fixture([]); f.build.items.basic = jewel('Basic', [], { rarity: 'RARE' }); f.build.tree.socketedJewels![62152] = 'basic';
    expect(f.sockets()).toEqual([]);
  });
  it('adds Zarokh\'s Gift to the active Sinister socket allowance', () => {
    const f = fixture([], [node(11184, 0, { kind: 'notable', name: { en: "Zarokh's Gift", zh: '赠礼' } })]);
    f.build.items.basic = jewel('Basic', [], { rarity: 'RARE' }); f.build.tree.socketedJewels![11184] = 'basic';
    expect(f.sockets()).toHaveLength(1);
  });
  it('enforces the shared Historic limit across Heroic Tragedy and Undying Hate', () => {
    const f = fixture([jewel('Heroic Tragedy', ['Remembrancing 123 songworthy deeds by the line of Vorana']), jewel('Undying Hate', ['Honouring 123 souls desecrated in the name of Kulemak'])]);
    const result = evaluateTimelessJewels(f.sockets(), f.tree, f.active, { game: 'poe2' });
    expect(result.details).toHaveLength(1);
    expect(result.details[0]?.jewelName).toBe('Heroic Tragedy');
  });
  it('Vorana does not enable Circular Teaching', () => {
    const mods = getConquerorKeystoneSpec('Heroic Tragedy', 'Vorana', 'poe2')!.buildMods('Synthetic');
    expect(mods.some(m => m.name === 'CircularTeaching')).toBe(false); expect(mods.some(m => m.name === 'NoStrLifeBonus')).toBe(true);
  });
  it('Kulemak reduces minion life', () => expect(getConquerorKeystoneSpec('Undying Hate', 'Kulemak', 'poe2')!.buildMods('Synthetic')).toContainEqual(expect.objectContaining({ name: 'MinionLife', type: 'MORE', value: -25 })));
  it('Undying Hate preserves +8/+12 attributes and scales conquered Tribute with Hulking Form', () => {
    const f = fixture([jewel('Undying Hate', ['Honouring 123 souls desecrated in the name of Kulemak'])], [node(1, 100, { name: { en: 'Strength', zh: '力量' }, stats: ['+8 to Strength'] }), node(2, 100, { name: { en: 'Intelligence', zh: '智慧' }, stats: ['+12 to Intelligence'] }), node(3, 100, { stats: ['3% increased Damage'] }), node(4, 10000, { kind: 'notable', stats: ['50% increased Effect of Small Passive Skills'] })]);
    const result = evaluateTimelessJewels(f.sockets(), f.tree, f.active, { game: 'poe2' });
    expect(result.suppressedNodeIds.has(1)).toBe(false); expect(result.suppressedNodeIds.has(2)).toBe(false); expect(result.suppressedNodeIds.has(3)).toBe(true);
    expect(result.addedMods.find(m => m.name === 'Tribute')?.value).toBe(13);
  });
  it('adds local Time-Lost effect to conquered Tribute before truncation', () => {
    const f = fixture([jewel('Undying Hate', ['Honouring 123 souls desecrated in the name of Kulemak']), jewel('Synthetic', ['25% increased Effect of Small Passive Skills in Radius'], { rarity: 'RARE', baseName: 'Time-Lost Ruby' })], [node(1, 100, { stats: ['3% increased Damage'] }), node(2, 10000, { kind: 'notable', stats: ['50% increased Effect of Small Passive Skills'] })]);
    expect(evaluateTimelessJewels(f.sockets(), f.tree, f.active, { game: 'poe2' }).addedMods.find(m => m.name === 'Tribute')?.value).toBe(8);
  });
});

describe('Heart of the Well and localized PoE 2 critical chance', () => {
  it.each(['12% increased Critical Hit Chance', '暴击率提高 12%', '暴擊率增加 12%'])('parses %s', line => expect(parseModLines([line], 'Heart', { game: 'poe2' })).toContainEqual(expect.objectContaining({ name: 'CritChance', value: 12 })));
  it.each(['12% increased Critical Hit Chance for Spells', '法术暴击率提高 12%', '法術暴擊率增加 12%'])('preserves spell scope for %s', line => expect(parseModLines([line], 'Heart', { game: 'poe2' })).toContainEqual(expect.objectContaining({ name: 'CritChance', value: 12, flags: ModFlag.Spell })));
  it('normalizes clipboard-parsed Critical Strike Chance on socketed PoE 2 jewels while gating raw parseModLine', () => {
    expect(parseModLines(['12% increased Critical Strike Chance'], 'Heart', { game: 'poe2' })).toEqual([]);
    const f = fixture([jewel('Heart of the Well', ['12% increased Critical Strike Chance', '15% increased Critical Strike Chance for Spells'])]);
    const setup = f.setup();
    expect(setup.db.sum('INC', 'CritChance')).toBe(12);
    expect(setup.db.sum('INC', 'CritChance', ModFlag.Spell)).toBe(27);
  });
  it('preserves reduced Critical Strike Chance', () => expect(parseModLines(['12% reduced Critical Strike Chance'], 'Heart', { game: 'poe2' })).toContainEqual(expect.objectContaining({ name: 'CritChance', value: -12 })));
  it.each(['Gain no inherent bonus from Strength', 'Gain no inherent bonus from Dexterity', 'Gain no inherent bonus from Intelligence', 'Minions gain 15% of their maximum Life as Extra maximum Energy Shield', '+2% to Thorns Critical Hit Chance', '10% chance to Aggravate Bleeding on targets you Hit with Attacks', '10% of Physical Damage prevented Recouped as Life'])('parses %s', line => expect(parseModLines([line], 'Heart', { game: 'poe2' })).not.toHaveLength(0));
  it('retains Tribute thresholds as conditions', () => expect(parseModLines(['20% increased Damage while you have at least 10 Tribute'], 'Synthetic', { game: 'poe2' })[0]?.tags).toContainEqual({ type: 'StatThreshold', stat: 'Tribute', threshold: 10 }));
});

// Synthetic maximum rolls from upstream Data/ModVeiled.lua UniqueHeart entries.
describe('Heart of the Well generated modifier catalog', () => {
  it.each([
    "Gain 15% of Damage as Extra Fire Damage",
    "Gain 13% of Damage as Extra Chaos Damage",
    "Gain 15% of Damage as Extra Cold Damage",
    "Gain 15% of Damage as Extra Lightning Damage",
    "Minions Revive 10% faster",
    "8% increased Skill Speed",
    "16% increased Mana Cost Efficiency",
    "18% increased Cooldown Recovery Rate",
    "50% chance to Pierce an Enemy",
    "15% increased Skill Effect Duration",
    "Minions gain 15% of their maximum Life as Extra maximum Energy Shield",
    "Minions Regenerate 3% of maximum Life per second",
    "25% increased Damage while your Companion is in your Presence",
    "10% chance to Aggravate Bleeding on targets you Hit with Attacks",
    "25% chance for Lightning Damage with Hits to be Lucky",
    "Recover 4% of maximum Life on Killing a Poisoned Enemy",
    "15% of Leech is Instant",
    "60% increased Evasion Rating from Equipped Body Armour",
    "60% increased Armour from Equipped Body Armour",
    "60% increased Energy Shield from Equipped Body Armour",
    "12% chance for Trigger skills to refund half of Energy Spent",
    "30% increased Mana Regeneration Rate while moving",
    "25% increased Culling Strike Threshold",
    "10% of Physical Damage prevented Recouped as Life",
    "+1% to all Maximum Elemental Resistances",
    "60% increased Ice Crystal Life",
    "14% increased speed of Recoup Effects",
    "Regenerate 1.5% of maximum Life per Second if you've used a Life Flask in the past 10 seconds",
    "Recover 10% of maximum Mana when a Charm is used",
    "15% chance when a Charm is used to use another Charm without consuming Charges",
    "Charms applied to you have 25% increased Effect",
    "+4% to Thorns Critical Hit Chance",
    "Gain Physical Thorns damage equal to 6% of Item Armour on Equipped Body Armour",
    "8% increased Attack Speed while a Rare or Unique Enemy is in your Presence",
    "25% increased Exposure Effect",
    "+1% to Maximum Fire Resistance",
    "+1% to Maximum Cold Resistance",
    "+1% to Maximum Lightning Resistance",
    "8% increased Skill Effect Duration",
    "12% increased Life Regeneration rate",
    "12% increased Stun Buildup",
    "10% increased Stun Threshold",
    "Gain 1 Rage on Melee Hit",
    "Gain 2 Rage when Hit by an Enemy",
    "3% of Skill Mana Costs Converted to Life Costs",
    "8% increased chance to inflict Ailments",
    "12% increased Elemental Ailment Threshold",
    "3% increased Attack Speed",
    "3% increased Cooldown Recovery Rate",
    "Debuffs on you expire 8% faster",
    "Damaging Ailments deal damage 4% faster",
    "2% increased Movement Speed",
    "10% reduced Slowing Potency of Debuffs on You",
    "8% increased Flask Charges gained",
    "8% increased Flask Effect Duration",
    "10% chance to Poison on Hit",
    "10% chance to inflict Bleeding on Hit",
    "3% increased Cast Speed",
    "8% increased Critical Hit Chance",
    "12% increased Critical Damage Bonus",
    "12% increased Critical Spell Damage Bonus",
    "8% increased Critical Hit Chance for Spells",
    "3% of Damage is taken from Mana before Life",
    "Recover 2% of maximum Life on Kill",
    "Recover 2% of maximum Mana on Kill",
    "3% of Damage taken Recouped as Life",
    "8% increased Mana Regeneration Rate",
    "Minions have 12% additional Physical Damage Reduction",
    "Minions have 3% increased Attack and Cast Speed",
    "Minions have 12% increased Critical Hit Chance",
    "Minions have +4% to all Elemental Resistances",
    "Gain additional Stun Threshold equal to 10% of maximum Energy Shield",
    "Gain additional Ailment Threshold equal to 10% of maximum Energy Shield"
]) ('supports %s', line => {
    expect(parseModLines([line], 'Heart', { game: 'poe2' })).not.toHaveLength(0);
  });
});

describe("PoE 2 Zarokh's Gift (#11184) anoint & Megalomaniac socket activation", () => {
  it("activates socket #11184 when Zarokh's Gift is anointed on an equipped item without tree allocation, excludes The Adorned, and disables radius mods (noRadius=true)", () => {
    const adorned = jewel(
      'The Adorned',
      ['100% increased Effect of Jewel Socket Passive Skills containing Corrupted Rare Jewels'],
      { baseName: 'Diamond', corrupted: true },
    );
    const f = fixture(
      [adorned],
      [
        node(1, 0, { kind: 'start', classStartId: 'Witch' }),
        node(10, 20, { kind: 'notable', name: { en: 'Nearby Notable', zh: '附近大点' }, stats: ['10% increased Spell Damage'] }),
      ],
    );
    f.tree.classStartNodeIds = { Witch: 1 };
    f.tree.nodes[1]!.adjacent = [10, 100];
    f.tree.nodes[10]!.adjacent = [1];
    f.tree.nodes[100]!.adjacent = [1];
    f.tree.nodes[11184] = node(11184, 15, {
      kind: 'notable',
      name: { en: "Zarokh's Gift", zh: '扎洛卡之赠' },
      stats: ['Sinister Jewel Socket'],
    });
    const zarokhRare: Item = {
      id: 'zarokh-rare',
      name: 'Luminous Prism',
      baseName: 'Time-Lost Sapphire',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: ['{enchant}+6% to Lightning Resistance'],
      explicits: [
        '30% increased Critical Damage Bonus',
        '{crafted}50% increased Effect of Suffixes',
        'Notable Passive Skills in Radius also grant 50% increased Spell Damage',
      ],
      corrupted: true,
    };
    f.build.items['zarokh-rare'] = zarokhRare;
    f.build.tree.socketedJewels![11184] = 'zarokh-rare';

    registerTreeData(f.tree);
    const baseRes = calculateBuild(f.build);
    expect(resolveActiveSocketedJewels(f.build, f.tree, f.active).map((e) => e.nodeId)).toEqual([100]);

    for (const anointLine of [
      "{enchant}Allocates Zarokh's Gift",
      'Allocates Zarokhs Gift',
      '涂油: 扎洛卡之赠',
      '配置 扎洛卡之贈',
    ]) {
      const buildWithAnoint: Build = {
        ...f.build,
        items: {
          ...f.build.items,
          amulet: {
            id: 'amulet',
            name: 'Gale Rosary',
            baseName: 'Absent Amulet',
            rarity: 'RARE',
            slotType: 'Amulet',
            quality: 0,
            implicits: [anointLine],
            explicits: [],
          },
        },
        equipped: { Amulet: 'amulet' },
      };
      const activeIds = resolveActiveSocketedJewels(buildWithAnoint, f.tree, f.active).map((e) => e.nodeId);
      expect(activeIds).toEqual(expect.arrayContaining([100, 11184]));
      const withRes = calculateBuild(buildWithAnoint);
      expect(withRes.defence.lightningResist - baseRes.defence.lightningResist).toBe(6);
      expect(collectSetupTree({ build: buildWithAnoint }).db.sum('INC', 'Damage', ModFlag.Spell)).toBe(10);
    }

    // Megalomaniac socketed in an allocated regular socket also unlocks #11184
    f.tree.nodes[101] = node(101, 50, { kind: 'jewel', adjacent: [1] });
    f.tree.nodes[1]!.adjacent.push(101);
    const megalo = jewel('Megalomaniac', [], {
      id: 'megalo',
      baseName: 'Diamond',
      implicits: ["{enchant}Allocates Zarokh's Gift"],
      corrupted: true,
    });
    const buildWithMegalo: Build = {
      ...f.build,
      tree: {
        ...f.build.tree,
        allocatedNodeIds: [...f.build.tree.allocatedNodeIds, 101],
        socketedJewels: { ...f.build.tree.socketedJewels, 101: 'megalo' },
      },
      items: { ...f.build.items, megalo },
    };
    expect(resolveActiveSocketedJewels(buildWithMegalo, f.tree, new Set([1, 10, 100, 101])).map((e) => e.nodeId)).toEqual(
      expect.arrayContaining([100, 101, 11184]),
    );
  });

  it('does not double-apply bare Pain Attunement on equipped gear while still granting bare keystones on Flesh Crucible', () => {
    const f = fixture([], [node(1, 0, { kind: 'start', classStartId: 'Witch' })]);
    f.tree.classStartNodeIds = { Witch: 1 };
    f.tree.nodes[55048] = node(55048, 400, {
      kind: 'keystone',
      name: { en: 'Pain Attunement', zh: '苦痛灵曲' },
      stats: ['30% less Critical Damage Bonus when on Full Life', '30% more Critical Damage Bonus when on Low Life'],
    });
    const baseBuild: Build = {
      ...createSamplePoe2Build(),
      ascendancyId: '',
      items: {},
      equipped: {},
      config: { ...createSamplePoe2Build().config, conditionLowLife: true },
      tree: { ...f.build.tree, allocatedNodeIds: [1], socketedJewels: {} },
    };
    registerTreeData(f.tree);
    expect(calculateBuild(baseBuild).offence.critMultiplier).toBe(300);

    const helmWithPa: Item = {
      id: 'helm',
      name: 'Kamasan Tiara',
      baseName: 'Kamasan Tiara',
      rarity: 'RARE',
      slotType: 'Helmet',
      quality: 0,
      implicits: ['Pain Attunement'],
      explicits: [],
    };
    const equippedRes = calculateBuild({ ...baseBuild, items: { helm: helmWithPa }, equipped: { Helmet: 'helm' } });
    // Base +100% bonus * 2.00 (Supercritical) * 1.30 (single Pain Attunement) = +260% -> 360% total (NOT 420%!)
    expect(equippedRes.offence.critMultiplier).toBe(360);

    f.tree.nodes[100] = node(100, 50, { kind: 'jewel', adjacent: [1] });
    f.tree.nodes[1]!.adjacent = [100];
    registerTreeData(f.tree);
    const fc = jewel('Flesh Crucible', ['Pain Attunement'], { id: 'fc', baseName: 'Diamond', corrupted: true });
    const jewelRes = calculateBuild({
      ...baseBuild,
      tree: { ...baseBuild.tree, allocatedNodeIds: [1, 100], socketedJewels: { 100: 'fc' } },
      items: { fc },
    });
    expect(jewelRes.offence.critMultiplier).toBe(360);
  });

  it("prevents a Time-Lost rare in no-radius Zarokh's Gift (#11184) from contaminating notableEffectByNodeId for overlapping radius jewels", () => {
    const f = fixture([], [
      node(1, 0, { kind: 'start', classStartId: 'Witch', adjacent: [10, 100] }),
      node(10, 200, { kind: 'notable', stats: ['+10 to Strength'], adjacent: [1] }),
      node(100, 100, { kind: 'jewel', adjacent: [1] }),
      node(11184, 1500, {
        kind: 'notable',
        name: { en: "Zarokh's Gift", zh: '扎洛卡之赠' },
        stats: ['Sinister Jewel Socket'],
        adjacent: [],
      }),
    ]);
    f.tree.classStartNodeIds = { Witch: 1 };
    const regularRadiusJewel = jewel('Regular Radius', ['Notable Passive Skills in Radius also grant 10% increased Spell Damage'], {
      id: 'reg',
      rarity: 'RARE',
      baseName: 'Time-Lost Sapphire',
      rawText: 'Radius: Small',
    });
    const zarokhTimeLost = jewel('Zarokh Boost', ['50% increased Effect of Notable Passive Skills in Radius'], {
      id: 'zboost',
      rarity: 'RARE',
      baseName: 'Time-Lost Ruby',
      rawText: 'Radius: Large',
    });
    const amulet: Item = {
      id: 'amulet',
      name: 'Solar Amulet',
      baseName: 'Solar Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      implicits: ["{enchant}Allocates Zarokh's Gift"],
      explicits: [],
    };
    f.build.items = { reg: regularRadiusJewel, zboost: zarokhTimeLost, amulet };
    f.build.equipped = { Amulet: 'amulet' };
    f.build.tree.allocatedNodeIds = [1, 10, 100];
    f.build.tree.socketedJewels = { 100: 'reg', 11184: 'zboost' };
    registerTreeData(f.tree);

    const setup = collectSetupTree({ build: f.build });
    // Regular radius jewel grants 10% Spell Damage on notable #10; #11184's 50% notable-effect pre-pass
    // MUST be suppressed so the bonus remains 10% (not 15%).
    expect(setup.db.sum('INC', 'Damage', ModFlag.Spell)).toBe(10);
  });
});
