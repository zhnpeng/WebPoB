import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild,
  getTreeForGame,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import {
  buildPoe2TimelessNodeAnnotations,
  POE2_CONQUEROR_KEYSTONES,
} from './poe2TimelessNodeTooltip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../public/data');

let poe2Tree: PassiveTreeData;

beforeAll(() => {
  const raw = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8'),
  ) as CompactTreePayload;
  registerTreeData(hydrateCompactTree(raw));
  poe2Tree = getTreeForGame('poe2', '0_5');
});

function findPoe2SocketNearKeystoneAndSmalls(tree: PassiveTreeData): {
  socketId: number;
  keystoneId: number;
  smallId: number;
  attrSmallId: number;
  notableId: number;
} {
  const sockets = Object.values(tree.nodes).filter((n) => n.kind === 'jewel' && !n.ascendancyId);
  const rSq = 1800 * 1800; // Very Large PoE 2 = 1500 * 1.2 = 1800
  for (const sock of sockets) {
    let keystoneId: number | undefined;
    let smallId: number | undefined;
    let attrSmallId: number | undefined;
    let notableId: number | undefined;
    for (const n of Object.values(tree.nodes)) {
      if (n.id === sock.id || n.ascendancyId || n.kind === 'mastery' || n.kind === 'start' || n.kind === 'jewel') continue;
      const dx = n.x - sock.x;
      const dy = n.y - sock.y;
      if (dx * dx + dy * dy > rSq) continue;
      if (n.kind === 'keystone' && keystoneId === undefined) keystoneId = n.id;
      if (n.kind === 'notable' && notableId === undefined) notableId = n.id;
      if (n.kind === 'small') {
        const isAttr =
          n.name.en.trim().toLowerCase() === 'attribute' ||
          (n.stats.length === 1 && /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence|any Attribute)/i.test(n.stats[0]!));
        if (isAttr && attrSmallId === undefined) attrSmallId = n.id;
        if (!isAttr && smallId === undefined) smallId = n.id;
      }
    }
    if (
      keystoneId !== undefined &&
      smallId !== undefined &&
      attrSmallId !== undefined &&
      notableId !== undefined
    ) {
      return { socketId: sock.id, keystoneId, smallId, attrSmallId, notableId };
    }
  }
  throw new Error('Could not find PoE 2 jewel socket near keystone + smalls + notable');
}

describe('PoE 2 Timeless Jewel node tooltip annotations', () => {
  it('annotates Undying Hate Conqueror Keystone, deterministic Tribute smalls, and configured node overrides', () => {
    const { socketId, keystoneId, smallId, attrSmallId, notableId } =
      findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const build = createEmptyBuild('poe2');
    const uh: Item = {
      id: 'uh1',
      name: 'Undying Hate',
      nameZh: '不朽之恨',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Glorifying the defilement of 12345 souls in tribute to Ulaman',
        'Passives in radius are Conquered by the Abyssals',
      ],
    };
    build.items[uh.id] = uh;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: uh.id };
    build.tree.nodeOverrides = {
      [notableId]: {
        name: 'Abyssal Command',
        stats: ['25% increased Chaos Damage'],
      },
    };

    const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);

    // Conqueror keystone replacement
    const ksAnn = anns.get(keystoneId);
    expect(ksAnn?.mode).toBe('replace');
    expect(ksAnn?.isKeystone).toBe(true);
    expect(ksAnn?.newNameEn).toBe('Sacrifice of Sight');
    expect(ksAnn?.newNameZh).toBe('视野献祭');
    expect(ksAnn?.statsZh?.length).toBeGreaterThan(0);
    for (const line of ksAnn!.statsZh!) {
      expect(line).toMatch(/[\u3400-\u9fff]/);
    }

    // Configured override inside radius (localized Chinese title present)
    const notableAnn = anns.get(notableId);
    expect(notableAnn?.mode).toBe('replace');
    expect(notableAnn?.newNameEn).toBe('Abyssal Command');
    expect(notableAnn?.newNameZh).toMatch(/[\u3400-\u9fff]/);
    expect(notableAnn?.stats).toEqual(['25% increased Chaos Damage']);

    // Non-attribute small replaced with +5 Tribute; attribute small added +3 Tribute
    const smallAnn = anns.get(smallId);
    expect(smallAnn?.mode).toBe('replace');
    expect(smallAnn?.stats).toContain('+5 to Tribute');
    expect(smallAnn?.statsZh).toContain('+5 贡品');

    const attrAnn = anns.get(attrSmallId);
    expect(attrAnn?.mode).toBe('add');
    expect(attrAnn?.stats).toContain('+3 to Tribute');
    expect(attrAnn?.statsZh).toContain('+3 贡品');
  });

  it('annotates Heroic Tragedy Vorana Conqueror Keystone in PoE 2', () => {
    const { socketId, keystoneId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const build = createEmptyBuild('poe2');
    const ht: Item = {
      id: 'ht1',
      name: 'Heroic Tragedy',
      nameZh: '英雄的悲歌',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Remembrancing 4200 songworthy deeds by the line of Vorana',
        'Passives in radius are Conquered by the Kalguur',
      ],
    };
    build.items[ht.id] = ht;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: ht.id };

    const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
    const ksAnn = anns.get(keystoneId);
    expect(ksAnn?.mode).toBe('replace');
    expect(ksAnn?.newNameEn).toBe('Black Scythe Training');
    expect(ksAnn?.newNameZh).toBe('黑镰的训练');
    expect(ksAnn?.stats.length).toBeGreaterThanOrEqual(2);
    expect(ksAnn?.statsZh?.length).toBeGreaterThanOrEqual(2);
    for (const line of ksAnn!.statsZh!) {
      expect(line).toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('provides complete Chinese statsZh for all 8 PoE 2 Conqueror Keystones including official dataset fallback', () => {
    const entries = Object.entries(POE2_CONQUEROR_KEYSTONES);
    expect(entries.length).toBe(8);
    for (const [key, info] of entries) {
      expect(info.nameZh, `${key} nameZh`).toMatch(/[\u3400-\u9fff]/);
      expect(info.stats.length, `${key} stats`).toBeGreaterThan(0);
      expect(info.statsZh.length, `${key} statsZh`).toBeGreaterThan(0);
      for (const line of info.statsZh) {
        expect(line.trim().length, `${key} statsZh non-empty`).toBeGreaterThan(0);
        expect(line, `${key} statsZh CJK`).toMatch(/[\u3400-\u9fff]/);
      }
    }

    // Verify official poe2-timeless-jewels.json conquerorKeystones path preserves statsZh and CN name
    const officialTimeless = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-timeless-jewels.json'), 'utf8'),
    );
    registerTimelessJewelData('poe2', officialTimeless);
    try {
      const { socketId, keystoneId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
      const build = createEmptyBuild('poe2');
      const ht: Item = {
        id: 'ht2',
        name: 'Heroic Tragedy',
        nameZh: '英雄的悲歌',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [
          'Remembrancing 4200 songworthy deeds by the line of Vorana',
          'Passives in radius are Conquered by the Kalguur',
        ],
      };
      build.items[ht.id] = ht;
      build.tree.allocatedNodeIds = [socketId];
      build.tree.socketedJewels = { [socketId]: ht.id };
      const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
      const ksAnn = anns.get(keystoneId);
      expect(ksAnn?.newNameZh).toBe('黑镰的训练');
      expect(ksAnn?.statsZh?.length).toBeGreaterThanOrEqual(2);
      for (const line of ksAnn!.statsZh!) {
        expect(line).toMatch(/[\u3400-\u9fff]/);
      }
    } finally {
      registerTimelessJewelData('poe2', null);
    }
  });

  it('excludes unallocated sockets and respects active PoE 2 weapon sets (Set 1 vs Set 2)', () => {
    const { socketId, keystoneId, smallId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const build = createEmptyBuild('poe2');
    const uh: Item = {
      id: 'uh-ws',
      name: 'Undying Hate',
      nameZh: '不朽之恨',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Glorifying the defilement of 12345 souls in tribute to Ulaman',
        'Passives in radius are Conquered by the Abyssals',
      ],
    };
    build.items[uh.id] = uh;
    build.tree.socketedJewels = { [socketId]: uh.id };

    // 1. Unallocated socket -> zero annotations
    build.tree.allocatedNodeIds = [];
    build.tree.weaponSet1NodeIds = [];
    build.tree.weaponSet2NodeIds = [];
    build.activeWeaponSet = 1;
    expect(buildPoe2TimelessNodeAnnotations(build, poe2Tree).size).toBe(0);

    // 2. Socket allocated ONLY in Weapon Set 2
    build.tree.weaponSet2NodeIds = [socketId];
    // Active Weapon Set 1 -> excluded (0 annotations)
    build.activeWeaponSet = 1;
    expect(buildPoe2TimelessNodeAnnotations(build, poe2Tree).size).toBe(0);

    // Active Weapon Set 2 -> active (keystone & unallocated target smalls annotated)
    build.activeWeaponSet = 2;
    const set2Anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
    expect(set2Anns.get(keystoneId)?.newNameZh).toBe('视野献祭');
    expect(set2Anns.get(smallId)?.statsZh).toContain('+5 贡品');
  });
});
