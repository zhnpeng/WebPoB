import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import {
  createEmptyBuild,
  getTreeForGame,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { isPoE2JewelItem, listPoe2JewelSocketEntries } from './poe2JewelSockets';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../public/data');

describe('PoE 2 passive tree jewel socket listing', () => {
  beforeAll(() => {
    const poe2Tree = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8'),
    ) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(poe2Tree));
  });

  it('lists active Weapon Set 1/2 and occupied PoE 2 jewel sockets with localized labels', () => {
    const tree = getTreeForGame('poe2', '0_5');
    const jewelSockets = Object.values(tree.nodes).filter((n) => n.kind === 'jewel');
    expect(jewelSockets.length).toBeGreaterThanOrEqual(2);
    const [sock1, sock2] = [jewelSockets[0]!, jewelSockets[1]!];

    const sapphire: Item = {
      id: 'j1',
      name: 'Azure Shard',
      baseName: 'Sapphire',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['+12% to Cold Resistance'],
    };

    const build = createEmptyBuild('poe2');
    build.activeWeaponSet = 2;
    build.tree.allocatedNodeIds = [];
    build.tree.weaponSet1NodeIds = [sock1.id];
    build.tree.weaponSet2NodeIds = [sock2.id];
    build.items = { [sapphire.id]: sapphire };
    build.tree.socketedJewels = { [sock1.id]: sapphire.id };

    const entries = listPoe2JewelSocketEntries(build, tree, 'zh-CN');
    // Occupied socket sock1 comes first (even though allocated only in Weapon Set 1), followed by active WS2 sock2
    expect(entries.map((e) => e.nodeId)).toEqual([sock1.id, sock2.id]);
    expect(entries[0]!.item?.id).toBe('j1');
    expect(entries[0]!.allocated).toBe(false);
    expect(entries[1]!.allocated).toBe(true);
    expect(entries[1]!.maxClusterSize).toBeNull();
  });

  it('classifies PoE 2 Ruby/Emerald/Sapphire/Diamond/Time-Lost jewels without false positives on rings or flasks', () => {
    const mk = (baseName: string): Item => ({
      id: 't',
      name: 'Test',
      baseName,
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [],
    });

    expect(isPoE2JewelItem(mk('Sapphire'))).toBe(true);
    expect(isPoE2JewelItem(mk('Ruby'))).toBe(true);
    expect(isPoE2JewelItem(mk('Emerald'))).toBe(true);
    expect(isPoE2JewelItem(mk('Diamond'))).toBe(true);
    expect(isPoE2JewelItem(mk('Time-Lost Emerald'))).toBe(true);
    expect(isPoE2JewelItem(mk('失落的翡翠'))).toBe(true);
    expect(isPoE2JewelItem(mk('Diamond Ring'))).toBe(false);
    expect(isPoE2JewelItem(mk('Ruby Ring'))).toBe(false);
    expect(isPoE2JewelItem(mk('Sapphire Flask'))).toBe(false);
    expect(isPoE2JewelItem(mk('Prophecy Wand'))).toBe(false);
  });
});
