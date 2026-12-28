import { describe, expect, it } from 'vitest';
import { formatItemToPobText } from '@webpob/codec';
import type { GameId, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { socketJewelInBuild } from './itemBuildTransition';
import { compilePassiveSearchQuery } from './passiveTreeSearch';
import {
  canOpenPoe1EndgameForSocket, canOpenPoe1TimelessForSocket, compareTreeJewelRows, matchesTreeJewelRow,
  parseTreeJewelEdit, TREE_JEWEL_PRESETS,
  treeJewelEditor, treeJewelHint, treeJewelRow, treeStashJewels,
} from './passiveTreeJewelRouting';

function jewel(id: string, baseName: string, name?: string): Item {
  return { id, name: name ?? 'Storm Star', baseName, rarity: name ? 'UNIQUE' : 'RARE',
    slotType: 'Any', quality: 0, implicits: [], explicits: ['10% increased Spell Damage'] };
}

function fixture(game: GameId) {
  const build = createEmptyBuild(game);
  const node = (id: number, adjacent: number[], kind: PassiveNode['kind'] = 'jewel'): PassiveNode =>
    ({ id, adjacent, kind, x: id, y: 0, stats: [], name: { en: 'Socket', zh: '插槽' } });
  const tree: PassiveTreeData = {
    game, version: 'test', classStartNodeIds: { [build.classId]: 1 },
    nodes: {
      1: node(1, [2, 3, 4, 6], 'start'), 2: node(2, [1]), 3: node(3, [1]),
      4: { ...node(4, [1, 2491], 'notable'), name: { en: '[Key|Heart of Thunder]', zh: '雷霆之心', zhTw: '雷霆之心' } },
      2491: node(2491, [4]), 6: node(6, [1]), 7: node(7, []),
    },
  };
  build.tree.allocatedNodeIds = [1, 2, 3];
  build.items = { active: { ...jewel('active', game === 'poe1' ? 'Cobalt Jewel' : 'Sapphire'),
    nameZh: '风暴宝石', nameZhTw: '[Storm|風暴寶石]' } };
  build.tree.socketedJewels = { 2: 'active' };
  return { build, tree };
}

describe.each(['poe1', 'poe2'] as const)('%s socket discovery', game => {
  it('orders empty, filled, cheapest reachable and finally unreachable sockets', () => {
    const { build, tree } = fixture(game);
    const rows = [7, 2491, 2, 6, 3].map(id =>
      treeJewelRow(build, tree, tree.nodes[id]!, build.tree.allocatedNodeIds.includes(id), 'en'));
    expect(rows.sort(compareTreeJewelRows).map(row => [row.node.id, row.points])).toEqual([
      [3, 0], [2, 0], [6, 1], [2491, 2], [7, null],
    ]);
    expect(rows[0]!.status).toBe('Allocated · Empty');
    expect(rows[1]!.status).toBe('Socketed: Storm Star');
    expect(rows[3]!).toMatchObject({ label: 'Jewel Socket #2491 · Near Heart of Thunder', status: '+2 pts' });
    for (const q of ['2491', '#2491', 'heart of thunder']) {
      expect(matchesTreeJewelRow(rows[3]!, compilePassiveSearchQuery(q))).toBe(true);
    }
    expect(matchesTreeJewelRow(rows[1]!, compilePassiveSearchQuery('storm star'))).toBe(true);
    expect(matchesTreeJewelRow(rows[1]!, compilePassiveSearchQuery('#2491'))).toBe(false);
  });

  it('localizes occupied, empty and reachable rows and tips in Traditional Chinese', () => {
    const { build, tree } = fixture(game);
    const rows = [2, 3, 2491].map(id => treeJewelRow(build, tree, tree.nodes[id]!, id !== 2491, 'zh-TW'));
    expect(rows.map(r => r.status)).toEqual(['已鑲嵌：風暴寶石', '已點亮 · 空槽', '+2 點可點亮']);
    expect(rows[2]!.label).toBe('珠寶插槽 #2491 · 近「雷霆之心」');
    expect(matchesTreeJewelRow(rows[0]!, compilePassiveSearchQuery('风暴宝石'))).toBe(true);
    for (const r of rows) {
      expect(r.label + r.status + treeJewelHint('zh-TW', r.occupied, r.points)).not.toMatch(/[宝点镶击调换制风]|\[.+\|/);
    }
    expect(treeJewelRow(build, tree, tree.nodes[2491]!, false, 'zh-CN').status).toBe('+2 点可点亮');
  });

  it('filters active gear, socketed items, incompatible game bases and oversized clusters', () => {
    const { build, tree } = fixture(game);
    const base = game === 'poe1' ? 'Crimson Jewel' : 'Ruby';
    Object.assign(build.items, {
      gear: jewel('gear', 'Ruby Ring'), worn: jewel('worn', base), stash: jewel('stash', base),
      other: jewel('other', game === 'poe1' ? 'Diamond' : 'Cobalt Jewel'),
      cluster: jewel('cluster', 'Large Cluster Jewel'),
    });
    build.equipped.Belt = 'worn';
    expect(treeStashJewels(build, tree, 3).map(j => j.id)).toEqual(['stash']);
    if (game === 'poe1') expect(treeStashJewels(build, tree, 32763).map(j => j.id)).toContain('cluster');
  });

  it('edits an exclusive ID in place, copies shared IDs and rejects non-jewels', () => {
    const { build, tree } = fixture(game);
    const raw = formatItemToPobText(build.items.active!, game).replace('10%', '11%');
    expect(parseTreeJewelEdit(build, tree, 2, raw)).toMatchObject({ id: 'active', explicits: ['11% increased Spell Damage'] });
    build.treeSpecs = [build.tree, { ...build.tree }];
    expect(parseTreeJewelEdit(build, tree, 2, raw)?.id).toMatch(/^tree-jewel-/);
    expect(build.items.active!.explicits).toEqual(['10% increased Spell Damage']);
    expect(parseTreeJewelEdit(build, tree, 2, 'Rarity: Rare\nStorm Star\nRuby Ring\n--------\n+10 to Strength')).toBeNull();
  });

  it('round trips every game-specific preset through the raw editor', () => {
    const { build, tree } = fixture(game);
    expect(TREE_JEWEL_PRESETS[game].map(p => p.baseName)).toEqual(game === 'poe1'
      ? ['Cobalt Jewel', 'Crimson Jewel', 'Viridian Jewel'] : ['Ruby', 'Emerald', 'Sapphire', 'Diamond']);
    for (const preset of TREE_JEWEL_PRESETS[game]) {
      const current = build.items.active!;
      const raw = formatItemToPobText({ ...current, ...preset }, game);
      const sameIdentity = preset.name === current.name && preset.baseName === current.baseName && preset.rarity === current.rarity;
      expect(parseTreeJewelEdit(build, tree, 2, raw)).toMatchObject({
        id: sameIdentity ? 'active' : expect.stringMatching(/^tree-jewel-/),
        baseName: preset.baseName, rarity: preset.rarity, explicits: preset.explicits,
      });
    }
  });
});

function socketedRuby() {
  const { build, tree } = fixture('poe2');
  tree.nodes[28544] = { ...tree.nodes[2]!, id: 28544 };
  tree.nodes[1]!.adjacent.push(28544);
  build.tree.allocatedNodeIds = [1, 28544];
  const spark = { ...jewel('orig', 'Ruby'), name: 'Spark' };
  build.items = { orig: spark };
  build.tree.socketedJewels = { 28544: 'orig' };
  return { build, tree, spark };
}

it.each([
  ['Tempest', 'Sapphire'],
  ['Spark', 'Sapphire'],
  ['Tempest', 'Ruby'],
])('keeps Spark in the stash when the tree editor replaces it with %s on %s', (name, baseName) => {
  const { build, tree, spark } = socketedRuby();
  const raw = formatItemToPobText({ ...spark, name, baseName }, 'poe2');
  const replacement = parseTreeJewelEdit(build, tree, 28544, raw);
  expect(replacement).toMatchObject({ id: expect.stringMatching(/^tree-jewel-/), name, baseName });
  const next = socketJewelInBuild(build, 28544, replacement, tree);
  expect(next.tree.socketedJewels?.[28544]).toBe(replacement!.id);
  expect(treeStashJewels(next, tree, 28544)).toEqual([spark]);
});

it('updates Spark in place when only its modifier changes', () => {
  const { build, tree, spark } = socketedRuby();
  const edit = formatItemToPobText(spark, 'poe2').replace('10%', '15%');
  const edited = socketJewelInBuild(build, 28544, parseTreeJewelEdit(build, tree, 28544, edit), tree);
  expect(edited.tree.socketedJewels?.[28544]).toBe('orig');
  expect(edited.items.orig?.explicits).toEqual(['15% increased Spell Damage']);
  expect(treeStashJewels(edited, tree, 28544)).toEqual([]);
});

it('routes empty PoE 2 sockets by stash availability and respects non-unique restrictions', () => {
  const { build, tree } = fixture('poe2');
  expect(treeJewelEditor(build, tree, 3)).toBe('workshop');
  expect(treeJewelEditor(build, tree, 2)).toBe('picker');
  build.items.stash = jewel('stash', 'Ruby');
  expect(treeJewelEditor(build, tree, 3)).toBe('picker');
  build.items.stash = jewel('stash', 'Diamond', 'From Nothing');
  expect(treeStashJewels(build, tree, 62152)).toEqual([]);
  expect(treeJewelEditor(build, tree, 62152)).toBe('picker');
  build.items.stash = jewel('stash', 'Time-Lost Sapphire');
  expect(treeStashJewels(build, tree, 17788)).toEqual([]);
  for (const item of [jewel('active', 'Timeless Jewel', 'Heroic Tragedy'),
    jewel('active', 'Diamond', 'From Nothing'), jewel('active', 'Time-Lost Ruby')]) {
    build.items.active = item;
    expect(treeJewelEditor(build, tree, 2)).toBe('workshop');
  }
});

it('excludes nested PoE 1 sockets from Timeless actions and direct editing', () => {
  const { build, tree } = fixture('poe1');
  expect(canOpenPoe1TimelessForSocket(33753)).toBe(false);
  expect(canOpenPoe1TimelessForSocket(65536)).toBe(false);
  expect(canOpenPoe1TimelessForSocket(26725)).toBe(true);
  build.tree.socketedJewels = { 33753: 'active' };
  build.items.active = jewel('active', 'Timeless Jewel', 'Lethal Pride');
  expect(treeJewelEditor(build, tree, 33753)).toBe('picker');
});

it('blocks the PoE 1 endgame builder on a cluster host but allows its nested Cobalt Jewel', () => {
  const { build } = fixture('poe1');
  build.items.host = { ...jewel('host', 'Medium Cluster Jewel'), name: 'Focus Core' };
  build.items.nested = { ...jewel('nested', 'Cobalt Jewel'), name: 'Soul Glimmer' };
  build.tree.socketedJewels = { 6910: 'host', 33753: 'nested' };
  expect(canOpenPoe1EndgameForSocket(build, 6910)).toBe(false);
  expect(canOpenPoe1EndgameForSocket(build, 33753)).toBe(true);
  expect(canOpenPoe1EndgameForSocket(build, 26725)).toBe(true);
});

it('identifies the socket-specific PoE 1 editor without redirecting empty sockets', () => {
  const { build, tree } = fixture('poe1');
  expect(treeJewelEditor(build, tree, 3)).toBe('picker');
  expect(treeJewelEditor(build, tree, 2)).toBe('picker');
  build.items.active = jewel('active', 'Timeless Jewel', 'Lethal Pride');
  expect(treeJewelEditor(build, tree, 2)).toBe('timeless');
  for (const name of ["Watcher's Eye", 'Forbidden Flesh', 'Forbidden Flame']) {
    build.items.active = jewel('active', 'Prismatic Jewel', name);
    expect(treeJewelEditor(build, tree, 2)).toBe('endgame');
  }
});
