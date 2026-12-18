import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild,
  createSamplePoe2Build,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import {
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  detectPoe2SplitPersonalityClassId,
  isPoe2SplitPersonalityJewel,
  parseAlternateClassStartLine,
  resolveActiveAlternateClassStartIds,
  resolveActiveAlternateClassStarts,
  resolveActiveTreeReachability,
  resolveClassStartNodeIdByAlias,
} from './alternateClassStart.js';
import { evaluateRadiusAndDistanceJewels, scaleJewelModLines } from './jewelAndTreeSetup.js';
import { prunePoe2OrphanAllocations } from './poe2/jewelAndTreePoe2.js';
import { computeNodePowerBatch, computeNodePowerWithRunner } from './calcBreakdown.js';
import { calculateBuild } from './engine.js';

const node = (id: number, adjacent: number[] = [], extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, name: { en: `Node ${id}`, zh: `天赋 ${id}` }, kind: 'small',
  x: id * 10_000, y: 0, stats: [], adjacent, ...extra,
});

function fixture() {
  const tree: PassiveTreeData = {
    game: 'poe2', version: '0_5', classStartNodeIds: { Warrior: 1, Ranger: 100, Sorceress: 200 },
    nodes: {
      1: node(1, [2], { kind: 'start' }),
      2: node(2, [1, 3], { kind: 'jewel' }),
      3: node(3, [2]),
      100: node(100, [101], { kind: 'start' }),
      101: node(101, [100, 102]),
      102: node(102, [101], { kind: 'jewel' }),
      200: node(200, [201], { kind: 'start' }),
      201: node(201, [200]),
    },
  };
  const sample = createSamplePoe2Build();
  const jewel = createPoe2SplitPersonalityItem('Ranger', 'split');
  const build: Build = {
    ...sample, classId: 'Warrior', ascendancyId: '', items: { split: jewel }, equipped: {},
    tree: { ...sample.tree, allocatedNodeIds: [1, 2, 3, 101, 102],
      weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: { 2: 'split' } },
  };
  return { tree, build, jewel };
}

const ids = (build: Build, tree: PassiveTreeData, mode?: 0 | 1 | 2) =>
  [...resolveActiveAlternateClassStartIds(build, tree, mode === undefined ? undefined : { mode })];

function pruned(build: Build, tree: PassiveTreeData): Set<number> {
  const active = new Set([...build.tree.allocatedNodeIds, ...build.tree.weaponSet1NodeIds, ...build.tree.weaponSet2NodeIds]);
  prunePoe2OrphanAllocations(build, tree, active);
  return active;
}

describe('AlternateClassStart forward reachability', () => {
  it.each(POE2_SPLIT_PERSONALITY_VARIANTS)('creates and detects the $id official variant', variant => {
    const item = createPoe2SplitPersonalityItem(variant.id, 'synthetic');
    expect(item.explicits).toEqual([variant.explicit]);
    expect(item).toMatchObject({ corrupted: true, baseName: 'Ruby', baseNameZh: '红玉', baseNameZhTw: '紅玉' });
    expect(item.rawText).toContain('Limited to: 1');
    expect(detectPoe2SplitPersonalityClassId(item)).toBe(variant.id);
    expect(parseAlternateClassStartLine(variant.explicit)).toBe(variant.id);
    expect(isPoe2SplitPersonalityJewel(item, 'poe1')).toBe(false);
  });

  it('activates a reachable socket without writing a virtual class start to the build', () => {
    const { build, tree } = fixture();
    const before = JSON.stringify(build);
    expect(ids(build, tree)).toEqual([100]);
    expect(pruned(build, tree)).toEqual(new Set([1, 2, 3, 101, 102]));
    expect(JSON.stringify(build)).toBe(before);
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([
      { startNodeId: 100, className: 'Ranger', sourceKind: 'jewel', sourceNodeId: 2, itemId: 'split' },
    ]);
  });

  it('ignores inventory jewels, unmapped items, and unallocated sockets', () => {
    const { build, tree } = fixture();
    build.tree.socketedJewels = {};
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree).has(101)).toBe(false);
    build.tree.socketedJewels = { 2: 'split' };
    build.tree.allocatedNodeIds = [1, 101, 102];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1]));
  });

  it('supports PoE 2 full-respec where Split Personality socket connects directly to its granted alternate start, while rejecting severed/floating sockets', () => {
    const { build, tree } = fixture();
    // In-game PoE 2 & PoB2 full-respec pattern (Gemling/Tactician refunding primary start 1
    // after connecting socket 102 [Split Ranger -> 100] through 101 to Ranger start 100):
    build.tree.allocatedNodeIds = [1, 101, 102];
    build.tree.socketedJewels = { 102: 'split' };
    expect(ids(build, tree)).toEqual([100]);
    expect(pruned(build, tree)).toEqual(new Set([1, 101, 102]));

    // Severing 101 leaves socket 102 floating (reaches neither 1 nor 100), so convergence
    // prunes 102 and revokes 100 (cannot bootstrap an unlinked floating socket!):
    build.tree.allocatedNodeIds = [1, 102];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1]));
  });

  it('cannot bootstrap mutually dependent disconnected jewels or passives', () => {
    const { build, tree } = fixture();
    build.items.other = createPoe2SplitPersonalityItem('Sorceress', 'other');
    build.tree.socketedJewels = { 102: 'other' };
    tree.nodes[201]!.stats = ["Can Allocate Passive Skills from the Ranger's starting point"];
    build.tree.allocatedNodeIds.push(201);
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1, 2, 3]));
  });

  it('cannot bootstrap two disconnected Limited-to-1 Split Personality jewels pointing at each other', () => {
    const { build, tree } = fixture();
    tree.nodes[202] = node(202, [201], { kind: 'jewel' });
    tree.nodes[201]!.adjacent.push(202);
    build.items.other = createPoe2SplitPersonalityItem('Sorceress', 'other');
    // 102 (on Ranger 100-101-102) grants Sorceress 200; 202 (on Sorceress 200-201-202) grants Ranger 100.
    // Because Split Personality is Limited to: 1, neither reaches its own granted start!
    build.tree.allocatedNodeIds = [1, 2, 3, 101, 102, 201, 202];
    build.tree.socketedJewels = { 102: 'other', 202: 'split' };
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1, 2, 3]));
  });

  it('enforces one jewel by ascending socket ID while retaining passive grants', () => {
    const { build, tree } = fixture();
    tree.nodes[3]!.kind = 'jewel';
    tree.nodes[3]!.stats = ["Can Allocate Passive Skills from the Sorceress's starting point"];
    build.items.other = createPoe2SplitPersonalityItem('Sorceress', 'other');
    build.tree.socketedJewels = { 3: 'other', 2: 'split' };
    const grants = resolveActiveAlternateClassStarts(build, tree);
    expect(grants.filter(g => g.sourceKind === 'jewel').map(g => g.sourceNodeId)).toEqual([2]);
    expect(new Set(grants.map(g => g.startNodeId))).toEqual(new Set([100, 200]));
    build.tree.socketedJewels = { 2: 'split', 3: 'other' };
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual(grants);
  });

  it('counts the first jewel even when its class equals the primary class', () => {
    const { build, tree } = fixture();
    build.items.split = createPoe2SplitPersonalityItem('Warrior', 'split');
    build.items.other = createPoe2SplitPersonalityItem('Ranger', 'other');
    build.tree.socketedJewels = { 2: 'split', 3: 'other' };
    expect(ids(build, tree)).toEqual([]);
  });

  it('orders reachable limited jewels after closing higher-ID jump sources', () => {
    const { build, tree } = fixture();
    // Jump radii allocate normal passives (e.g. small 103), which can then path to socket 102.
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[103] = node(103, [102], { kind: 'small', x: 3000 });
    tree.nodes[102]!.adjacent = [103];
    tree.nodes[102]!.x = 6000;
    tree.nodes[500] = node(500, [1], { kind: 'jewel', x: tree.nodes[103]!.x + 100 });
    tree.nodes[600] = node(600, [1], { kind: 'jewel' });
    tree.nodes[1]!.adjacent.push(500, 600);
    build.tree.allocatedNodeIds.push(103, 500, 600);
    build.items.jump = { ...build.items.split!, name: 'Intuitive Leap', rawText: '',
      explicits: ['Passives in Radius can be Allocated without being connected to your tree'] };
    build.items.other = createPoe2SplitPersonalityItem('Sorceress', 'other');
    build.tree.socketedJewels = { 102: 'split', 500: 'jump', 600: 'other' };
    expect(ids(build, tree)).toEqual([100]);
    expect(resolveActiveAlternateClassStarts(build, tree).filter(g => g.sourceKind === 'jewel')
      .map(g => g.sourceNodeId)).toEqual([102]);
  });

  it('uses the parsed selected variant rather than every variant in raw PoB text', () => {
    const { build, tree, jewel } = fixture();
    jewel.variant = 2;
    jewel.rawText = [
      'Split Personality', 'Ruby', 'Variant: Sorceress', 'Variant: Ranger',
      "{variant:1}Can Allocate Passive Skills from the Sorceress's starting point",
      "{variant:2}Can Allocate Passive Skills from the Ranger's starting point",
    ].join('\n');
    expect(ids(build, tree)).toEqual([100]);
    // Also support a raw-only caller with an explicitly selected variant.
    jewel.explicits = [];
    expect(ids(build, tree)).toEqual([100]);
  });

  it('continues passive-granted alternate roots past four chained grants', () => {
    const { build, tree } = fixture();
    build.tree.socketedJewels = {};
    let previous = 3;
    for (let index = 0; index < 8; index++) {
      const root = 300 + index * 2;
      tree.classStartNodeIds[`Synthetic${index}`] = root;
      tree.nodes[previous]!.stats = [`Can Allocate Passives from the Synthetic${index}'s starting point`];
      tree.nodes[root] = node(root, [root + 1], { kind: 'start' });
      tree.nodes[root + 1] = node(root + 1, [root]);
      build.tree.allocatedNodeIds.push(root + 1);
      previous = root + 1;
    }
    expect(ids(build, tree)).toHaveLength(8);
    expect(pruned(build, tree).has(previous)).toBe(true);
  });

  it.each([0, 1, 2] as const)('isolates a mode-%s jewel and paths from the other modes', mode => {
    const { build, tree } = fixture();
    // Connect 102 directly to Ranger start 100 so pruning shared 101 tests mode isolation rather than parent severance.
    tree.nodes[100]!.adjacent = [101, 102];
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[102]!.adjacent = [100];
    if (mode !== 0) {
      build.tree.allocatedNodeIds = [1, 101];
      build.tree[mode === 1 ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds'] = [2, 3, 102];
    }
    for (const check of [0, 1, 2] as const) {
      expect(ids(build, tree, check)).toEqual(mode === 0 || mode === check ? [100] : []);
    }
    const active = pruned(build, tree);
    expect(active.has(102)).toBe(true);
    expect(active.has(101)).toBe(mode === 0); // Shared nodes cannot rely on a weapon-set root.
  });

  it('does not let a shared socket use a weapon-set-only bridge', () => {
    const { build, tree } = fixture();
    build.tree.allocatedNodeIds = [1, 3, 101];
    build.tree.weaponSet1NodeIds = [2];
    build.tree.socketedJewels = { 3: 'split' };
    expect(ids(build, tree, 0)).toEqual([]);
    expect(ids(build, tree, 1)).toEqual([100]);
    expect(pruned(build, tree)).toEqual(new Set([1, 2]));
  });

  it('returns no roots for partial trees but preserves partial pruning selections', () => {
    const { build, tree } = fixture();
    build.tree.allocatedNodeIds = [2, 101];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([2, 101]));
    delete tree.classStartNodeIds.Warrior;
    expect(ids(build, tree)).toEqual([]);
  });

  it('can use an allocated ascendancy root when the primary root is absent', () => {
    const { build, tree } = fixture();
    build.ascendancyId = 'Pathfinder';
    build.tree.allocatedNodeIds = [50, 51, 101];
    tree.nodes[50] = node(50, [51], { name: { en: 'Pathfinder', zh: '追猎者' }, ascendancyId: 'Pathfinder' });
    tree.nodes[51] = node(51, [50], { ascendancyId: 'Pathfinder', stats: ["Can Allocate Passive Skills from the Ranger's starting point"] });
    expect(ids(build, tree)).toEqual([100]);
    build.tree.allocatedNodeIds = [51, 101];
    expect(ids(build, tree)).toEqual([]);
  });

  it('preserves PoE 1 Scion passive grants and ignores its distance-scaling jewel', () => {
    const { build, tree, jewel } = fixture();
    build.game = tree.game = 'poe1';
    tree.nodes[3]!.stats = ["Can Allocate Passives from the Sorceress's starting point"];
    expect(isPoe2SplitPersonalityJewel(jewel, 'poe1')).toBe(false);
    expect(ids(build, tree)).toEqual([200]);
    expect(resolveClassStartNodeIdByAlias(tree, 'Witch')).toBe(200);
  });
});

describe('jump-authorized sources cannot bootstrap', () => {
  const localLine = 'Passives in Radius can be Allocated without being connected to your tree';
  const remoteLine = 'Passives in Radius of Synthetic Keystone can be Allocated without being connected to your tree';

  it.each([
    ['From Nothing', remoteLine], ['Impossible Escape', remoteLine],
    ['Controlled Metamorphosis', localLine], ['Thread of Hope', localLine], ['Intuitive Leap', localLine],
    ['Synthetic Allocation', 'Allocates Node 103'],
  ])('reaches an isolated Split Personality socket via jump-to-small-passive-to-socket (%s) and prunes when jump source is removed', (name, line) => {
    const { build, tree } = fixture();
    // Disconnect socket 102 from 101, and link small passive 103 -> socket 102 (`PassiveSpec.lua:1543`
    // forbids jumping directly onto a jewel socket without an in-radius normal passive).
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[103] = node(103, [102], { kind: 'small', x: tree.nodes[2]!.x + 100 });
    tree.nodes[102]!.adjacent = [103];
    tree.nodes[102]!.x = tree.nodes[2]!.x + 5000;
    build.tree.allocatedNodeIds.push(103);
    const jump: Item = { ...build.items.split!, id: 'jump', name, rawText: '', explicits: [line] };
    build.items.jump = jump;
    build.tree.socketedJewels = { 2: 'jump', 102: 'split' };
    tree.nodes[400] = node(400, [], { kind: 'keystone', x: tree.nodes[2]!.x,
      name: { en: 'Synthetic Keystone', zh: '合成钥石' } });
    expect(ids(build, tree)).toEqual([100]);
    expect(pruned(build, tree).has(101)).toBe(true);
    // Direct jump onto floating socket 102 without small passive 103 MUST fail:
    build.tree.allocatedNodeIds = [1, 2, 3, 101, 102];
    tree.nodes[102]!.x = tree.nodes[2]!.x + 100;
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1, 2, 3]));
    // Restoring 103 while removing jump source 2 leaves 102 unable to reach 1 or 100, pruning 101/102/103:
    build.tree.allocatedNodeIds = [1, 101, 102, 103];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1]));
  });

  it('rejects Stage-B floating Split Personality socket inside From Nothing radius, while preserving legitimate full-respec via jump-to-small-passive-to-socket', () => {
    const { build, tree } = fixture();
    // Primary start 1 isolated; foreign Ranger start 100 -> small 101 -> From Nothing socket 102.
    // Floating Split Personality (Ranger) socket 103 sits directly inside From Nothing's remote radius
    // with NO adjacent small passive (`adjacent: []`). Upstream PassiveSpec.lua:1543 & UI passiveJumpAlloc.ts
    // forbid jump radii from directly allocating jewel sockets, so Stage B MUST reject 103!
    tree.nodes[400] = node(400, [], {
      kind: 'keystone',
      x: 5000,
      name: { en: 'Synthetic Keystone', zh: '合成钥石' },
    });
    tree.nodes[103] = node(103, [], { kind: 'jewel', x: 5100 });
    build.items.jump = {
      ...build.items.split!,
      id: 'jump',
      name: 'From Nothing',
      rawText: '',
      explicits: [remoteLine],
    };
    build.tree.socketedJewels = { 102: 'jump', 103: 'split' };
    build.tree.allocatedNodeIds = [1, 101, 102, 103];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1]));

    // Now add a legitimate small passive 104 inside From Nothing's remote radius linked to socket 103 (`104 - 103`):
    // Stage B legitimately reaches `100 -> 101 -> 102 [From Nothing] ~~> small 104 -> socket 103 [Split Ranger]`:
    tree.nodes[104] = node(104, [103], { kind: 'small', x: 5100 });
    tree.nodes[103]!.x = 8000;
    tree.nodes[103]!.adjacent = [104];
    build.tree.allocatedNodeIds = [1, 101, 102, 103, 104];
    expect(ids(build, tree)).toEqual([100]);
    expect(pruned(build, tree)).toEqual(new Set([1, 101, 102, 103, 104]));

    // Cutting From Nothing socket 102 collapses the jump bridge and prunes the entire foreign island:
    build.tree.allocatedNodeIds = [1, 101, 103, 104];
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree)).toEqual(new Set([1]));
  });

  it('respects annulus bounds rather than treating a ring as a disc', () => {
    const { build, tree } = fixture();
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[103] = node(103, [102], { kind: 'small', x: tree.nodes[2]!.x + 1100 });
    tree.nodes[102]!.adjacent = [103];
    tree.nodes[102]!.x = tree.nodes[2]!.x + 5000;
    build.tree.allocatedNodeIds.push(103);
    build.items.jump = { ...build.items.split!, id: 'jump', name: 'Controlled Metamorphosis', rawText: '',
      explicits: [localLine, 'Only affects Passives in Small Ring'] };
    build.tree.socketedJewels = { 2: 'jump', 102: 'split' };
    expect(ids(build, tree)).toEqual([100]);
    tree.nodes[103]!.x = tree.nodes[2]!.x + 900;
    expect(ids(build, tree)).toEqual([]);
  });

  it('requires both the Entwined Realities source and its keystone to be reachable', () => {
    const { build, tree } = fixture();
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[103] = node(103, [102], { kind: 'small', x: 5000 });
    tree.nodes[102]!.adjacent = [103];
    tree.nodes[102]!.x = 9000;
    tree.nodes[3]!.stats = ['Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated without being connected to your tree'];
    tree.nodes[400] = node(400, [3], { kind: 'keystone', x: tree.nodes[103]!.x + 100 });
    tree.nodes[3]!.adjacent.push(400);
    build.tree.allocatedNodeIds.push(103, 400);
    build.tree.socketedJewels = { 102: 'split' };
    expect(ids(build, tree)).toEqual([100]);
    tree.nodes[3]!.adjacent = [2];
    expect(ids(build, tree)).toEqual([]);
    tree.nodes[400]!.adjacent = [];
    tree.nodes[3]!.stats = [];
    build.items.inventory = { ...build.items.split!, explicits: ['Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated without being connected to your tree'] };
    expect(ids(build, tree)).toEqual([]);
    expect(pruned(build, tree).has(102)).toBe(false);
  });

  it('allows Unseen Path isolated passives to reach an adjacent socket only from a reachable granting passive', () => {
    const { build, tree } = fixture();
    tree.nodes[3]!.stats = ['Walk the Paths Not Taken'];
    tree.nodes[101]!.adjacent = [100];
    tree.nodes[103] = node(103, [102], { kind: 'small' });
    tree.nodes[102]!.adjacent = [103];
    build.tree.allocatedNodeIds.push(103);
    build.tree.socketedJewels = { 102: 'split' };
    expect(ids(build, tree)).toEqual([100]);
    // Directly isolated floating socket without an isolated small/notable passive cannot be Unseen-Path-allocated:
    build.tree.allocatedNodeIds = [1, 2, 3, 101, 102];
    tree.nodes[102]!.adjacent = [];
    expect(ids(build, tree)).toEqual([]);
    build.tree.allocatedNodeIds = [1, 2, 3, 101, 102, 103];
    tree.nodes[102]!.adjacent = [103];
    tree.nodes[3]!.adjacent = [];
    tree.nodes[2]!.adjacent = [1];
    expect(ids(build, tree)).toEqual([]);
  });
});

describe('Split Personality distance scaling is PoE 1 only', () => {
  it('scales a corrupted PoE 2 implicit normally without the PoE 1 per-node bonus', () => {
    const { build, tree, jewel } = fixture();
    jewel.implicits = ['+5 to Strength'];
    tree.nodes[2]!.stats = ['100% increased Effect of Socketed Jewel'];
    const scaled = scaleJewelModLines(jewel, [jewel], 'poe2', 100);
    expect(scaled.implicits).toEqual(['+10 to Strength']);
    const result = evaluateRadiusAndDistanceJewels([{ nodeId: 2, jewel }], tree,
      new Set(build.tree.allocatedNodeIds), 1);
    expect(result.details.some(detail => detail.kind === 'split-personality')).toBe(false);
    expect(result.addedStatLines.some(entry => entry.lines.some(line => /Strength/.test(line)))).toBe(false);
  });

  it('retains the PoE 1 default distance bonus', () => {
    const { build, tree, jewel } = fixture();
    build.game = tree.game = 'poe1';
    jewel.explicits = ['+20 to Strength'];
    const result = evaluateRadiusAndDistanceJewels([{ nodeId: 3, jewel }], tree,
      new Set(build.tree.allocatedNodeIds), 1);
    expect(result.details).toContainEqual({ nodeId: 3, jewelName: 'Split Personality',
      kind: 'split-personality', bfsDistance: 1 });
    expect(result.addedStatLines.flatMap(entry => entry.lines)).toContain('+5 to Strength');
  });
});

describe('alternate-root node power simulation', () => {
  it('seeds the shortest path with virtual roots and attaches it to shared allocations', () => {
    const { build, tree } = fixture();
    tree.version = 'alternate_start_node_power';
    tree.nodes[101]!.stats = ['+30 to maximum Life'];
    build.tree.treeVersion = tree.version;
    build.tree.allocatedNodeIds = [1, 2];
    build.tree.weaponSet1NodeIds = [3]; // An unrelated active weapon path must not absorb the new branch.
    registerTreeData(tree);
    const baseline = calculateBuild(build);
    let simulated: Build | undefined;
    const single = computeNodePowerWithRunner(build, 101, candidate => {
      simulated = candidate;
      return calculateBuild(candidate);
    }, baseline);
    expect(simulated!.tree.allocatedNodeIds).toEqual([1, 2, 101]);
    expect(simulated!.tree.weaponSet1NodeIds).toEqual([3]);
    expect(simulated!.tree.allocatedNodeIds).not.toContain(100);
    expect(single.lifeDelta).toBeGreaterThan(0);
    expect(single.lifeDelta).toBe(calculateBuild(simulated!).defence.life - baseline.defence.life);
    expect(computeNodePowerBatch(build, [101], baseline).get(101)).toEqual(single);
  });

  it('honors actively equipped gear starts/anoints while still ignoring unequipped stash items', () => {
    const { build, tree } = fixture();
    build.tree.socketedJewels = {};
    build.tree.allocatedNodeIds = [1, 101];
    // Stash-only item (not in build.equipped, not in socketedJewels) is ignored
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([]);
    // Actively equipped Amulet in build.equipped unlocks the alternate start
    build.items.amulet = {
      id: 'amulet',
      name: 'Foreign-start Amulet',
      baseName: 'Stellar Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      implicits: [],
      explicits: ["Can Allocate Passives from the Ranger's starting point"],
    };
    build.equipped.Amulet = 'amulet';
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([
      { startNodeId: 100, className: 'Ranger', sourceKind: 'item', sourceNodeId: 0, itemId: 'amulet' },
    ]);
  });

  it('rejects invalid shared grant sockets before evaluating weapon-set modes (Review P2 #1)', () => {
    const { build, tree } = fixture();
    // Make node 3 a jewel socket reachable from start 1 ONLY through set1 node 2:
    // shared=[1, 3], set1=[2, 101], Ranger Split Personality at socket 3.
    tree.nodes[2]!.kind = 'small';
    tree.nodes[3]!.kind = 'jewel';
    build.tree.allocatedNodeIds = [1, 3];
    build.tree.weaponSet1NodeIds = [2, 101];
    build.tree.socketedJewels = { 3: 'split' };
    // Socket 3 is an invalid shared orphan (cannot rely on set1 node 2), so neither
    // socket 3 nor set1 node 101 off Ranger start 100 may survive converged pruning.
    expect([...pruned(build, tree)].sort((a, b) => a - b)).toEqual([1, 2]);
  });
});

describe('PoE 2 1.0 hidden passive bridge reachability & weapon-set unlock isolation (Issue #39)', () => {
  const poe2Tree10 = hydrateCompactTree(
    JSON.parse(
      fs.readFileSync(new URL('../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload,
  );

  // Shortest Class Start paths verified on poe2-tree-1_0.json:
  const RANGER_TO_23209 = [50459, 13828, 1140, 15507, 48401, 10909, 16489, 48568, 26786, 42250, 16484, 18923, 24922, 34201, 20952, 23209];
  const RANGER_TO_62438 = [50459, 13828, 1140, 15507, 48401, 61312, 21280, 28050, 63888, 35901, 27500, 11825, 54984, 18055, 62438];
  const WARRIOR_TO_28175 = [47175, 38646, 23570, 41031, 54232, 16168, 25374, 53589, 48670, 51299, 35265, 31903, 37258, 28304, 21762, 28175];
  const MONK_TO_58593 = [44683, 10364, 55342, 17248, 53960, 8975, 61196, 56045, 11604, 17088, 16387, 24958, 41877, 33463, 58593];

  function makeV1Build(
    classId: string,
    allocatedNodeIds: number[],
    weaponSet1NodeIds: number[] = [],
    weaponSet2NodeIds: number[] = [],
  ): Build {
    const build = createEmptyBuild('poe2');
    build.classId = classId;
    build.ascendancyId = '';
    build.tree = {
      ...build.tree,
      treeVersion: '1_0',
      allocatedNodeIds,
      weaponSet1NodeIds,
      weaponSet2NodeIds,
      weaponSet3NodeIds: [],
      socketedJewels: {},
    };
    return build;
  }

  it('keeps Aspect of the Sisters (48549) and its 3 bridged notables alive via single entry 23209 -> 53835, and prunes on sever or prerequisite loss', () => {
    const sisters = [53835, 48549, 29530, 24344];
    // Outer travel nodes 23162 & 47939 are unallocated; only 23209 -> 53835 -> 48549 -> {29530, 24344} connects to Ranger Start.
    const bridged = makeV1Build('Ranger', [...RANGER_TO_23209, ...sisters]);
    const reachable = resolveActiveTreeReachability(bridged, poe2Tree10, { mode: 0 }).reachable;
    const surviving = pruned(bridged, poe2Tree10);
    for (const id of sisters) {
      expect(reachable.has(id)).toBe(true);
      expect(surviving.has(id)).toBe(true);
    }

    // Severing 23209 disconnects the entire group from Class Start -> all 4 are pruned.
    const severed = makeV1Build('Ranger', [...RANGER_TO_23209.filter((id) => id !== 23209), ...sisters]);
    const severedReachable = resolveActiveTreeReachability(severed, poe2Tree10, { mode: 0 }).reachable;
    const severedSurviving = pruned(severed, poe2Tree10);
    for (const id of sisters) {
      expect(severedReachable.has(id)).toBe(false);
      expect(severedSurviving.has(id)).toBe(false);
    }

    // Removing prerequisite 29530 locks 48549 and disconnects bridged sibling 24344 while keeping 53835.
    const missingPrereq = makeV1Build('Ranger', [...RANGER_TO_23209, 53835, 48549, 24344]);
    const missingReachable = resolveActiveTreeReachability(missingPrereq, poe2Tree10, { mode: 0 }).reachable;
    const missingSurviving = pruned(missingPrereq, poe2Tree10);
    expect(missingReachable.has(53835)).toBe(true);
    expect(missingReachable.has(48549)).toBe(false);
    expect(missingReachable.has(24344)).toBe(false);
    expect(missingSurviving.has(53835)).toBe(true);
    expect(missingSurviving.has(48549)).toBe(false);
    expect(missingSurviving.has(24344)).toBe(false);
  });

  it("keeps Viridi's Boon (27512) and Vial of Tainted Blood (22247) bridged clusters alive when one outer travel path is refunded", () => {
    // Viridi's Boon (27512, prereqs [28272, 1594]): outer travel 34282 -> 1594 refunded; 62438 -> 3597 -> 28272 -> 27512 -> 1594 stays alive.
    const viridi = makeV1Build('Ranger', [...RANGER_TO_62438, 3597, 28272, 27512, 1594]);
    const viridiReach = resolveActiveTreeReachability(viridi, poe2Tree10, { mode: 0 }).reachable;
    const viridiPruned = pruned(viridi, poe2Tree10);
    for (const id of [28272, 27512, 1594]) {
      expect(viridiReach.has(id)).toBe(true);
      expect(viridiPruned.has(id)).toBe(true);
    }

    // Vial of Tainted Blood (22247, prereqs [8827, 6475]): outer travel 16358 -> 6475 refunded; 28175 -> 21716 -> 16691 -> 8827 -> 22247 -> 6475 stays alive.
    const vial = makeV1Build('Warrior', [...WARRIOR_TO_28175, 21716, 16691, 8827, 22247, 6475]);
    const vialReach = resolveActiveTreeReachability(vial, poe2Tree10, { mode: 0 }).reachable;
    const vialPruned = pruned(vial, poe2Tree10);
    for (const id of [8827, 22247, 6475]) {
      expect(vialReach.has(id)).toBe(true);
      expect(vialPruned.has(id)).toBe(true);
    }
  });

  it('drops both 49356 and The Hollowkeeper (42078) in prunePoe2OrphanAllocations when 60239 -> 49356 is severed', () => {
    // Full connected Hollowkeeper: both 58593 -> 26556 -> 59657 -> 42078 and 58593 -> 18314 -> 60239 -> 49356 connected.
    const full = makeV1Build('Monk', [...MONK_TO_58593, 26556, 59657, 42078, 18314, 60239, 49356]);
    const fullPruned = pruned(full, poe2Tree10);
    expect(fullPruned.has(59657)).toBe(true);
    expect(fullPruned.has(49356)).toBe(true);
    expect(fullPruned.has(42078)).toBe(true);

    // Sever 60239 -> 49356 becomes unreachable, which in turn invalidates 42078's unlockConstraint [59657, 49356].
    const severed = makeV1Build('Monk', [...MONK_TO_58593, 26556, 59657, 42078, 18314, 49356]);
    const severedPruned = pruned(severed, poe2Tree10);
    expect(severedPruned.has(59657)).toBe(true);
    expect(severedPruned.has(49356)).toBe(false);
    expect(severedPruned.has(42078)).toBe(false);
  });

  it('supports weapon-set prerequisites for weapon-set hidden passives while strictly isolating shared and cross-set unlocks', () => {
    // 1) Valid WS1 hidden bridge: 53835 in shared, 48549 + 29530 + 24344 in weaponSet1NodeIds.
    const ws1Bridge = makeV1Build('Ranger', [...RANGER_TO_23209, 53835], [48549, 29530, 24344]);
    const reachMode0 = resolveActiveTreeReachability(ws1Bridge, poe2Tree10, { mode: 0 }).reachable;
    const reachMode1 = resolveActiveTreeReachability(ws1Bridge, poe2Tree10, { mode: 1 }).reachable;
    expect(reachMode0.has(53835)).toBe(true);
    expect(reachMode0.has(48549)).toBe(false);
    expect(reachMode1.has(48549)).toBe(true);
    expect(reachMode1.has(29530)).toBe(true);
    expect(reachMode1.has(24344)).toBe(true);
    const ws1Pruned = pruned(ws1Bridge, poe2Tree10);
    expect(ws1Pruned.has(48549)).toBe(true);
    expect(ws1Pruned.has(29530)).toBe(true);
    expect(ws1Pruned.has(24344)).toBe(true);

    // 2) Shared hidden passive 48549 MUST NOT be unlocked by WS1 prerequisites (29530, 24344).
    const sharedWithWs1Prereq = makeV1Build('Ranger', [...RANGER_TO_23209, 53835, 48549], [29530, 24344]);
    expect(resolveActiveTreeReachability(sharedWithWs1Prereq, poe2Tree10, { mode: 0 }).reachable.has(48549)).toBe(false);
    expect(resolveActiveTreeReachability(sharedWithWs1Prereq, poe2Tree10, { mode: 1 }).reachable.has(48549)).toBe(false);
    expect(resolveActiveTreeReachability(sharedWithWs1Prereq, poe2Tree10, { mode: 'all' }).reachable.has(48549)).toBe(false);
    const sharedPruned = pruned(sharedWithWs1Prereq, poe2Tree10);
    expect(sharedPruned.has(53835)).toBe(true);
    expect(sharedPruned.has(48549)).toBe(false);
    expect(sharedPruned.has(29530)).toBe(false);
    expect(sharedPruned.has(24344)).toBe(false);

    // 3) WS1 prerequisites MUST NOT leak unlocks to a WS2 hidden passive 48549 even in mode === 'all'.
    const crossSet = makeV1Build(
      'Ranger',
      [...RANGER_TO_23209, 53835],
      [38463, 23162, 29530, 37973, 49778, 47939, 24344],
      [48549],
    );
    expect(resolveActiveTreeReachability(crossSet, poe2Tree10, { mode: 2 }).reachable.has(48549)).toBe(false);
    expect(resolveActiveTreeReachability(crossSet, poe2Tree10, { mode: 'all' }).reachable.has(48549)).toBe(false);
    const crossPruned = pruned(crossSet, poe2Tree10);
    expect(crossPruned.has(48549)).toBe(false);
    expect(crossPruned.has(29530)).toBe(true);
    expect(crossPruned.has(24344)).toBe(true);
  });
});
