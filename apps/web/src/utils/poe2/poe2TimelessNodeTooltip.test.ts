import { formatPoe2ConqueredByKey, localizePoe2TimelessStat, resolveActivePoe2TimelessContext, resolveActivePoe2TimelessContexts } from './poe2ConqueredNotables';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Item, Locale, PassiveTreeData } from '@webpob/core';
import { localizeStatLine, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS } from '@webpob/i18n';
import {
  createEmptyBuild,
  findShortestPathToNode,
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
const readData = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

let poe2Tree: PassiveTreeData;

beforeAll(() => {
  const raw = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8'),
  ) as CompactTreePayload;
  registerTreeData(hydrateCompactTree(raw));
  poe2Tree = getTreeForGame('poe2', '0_5');
});

describe('PoE 2 1.0 live Timeless Jewel notables', () => {
  const tree = hydrateCompactTree(readData('poe2-tree-1_0.json'));
  const dataset = readData('poe2-timeless-jewels.json');
  beforeEach(() => registerTimelessJewelData('poe2', dataset));
  afterEach(() => registerTimelessJewelData('poe2', null));

  const createSocketed = (name: string, explicits: string[], socket = 60735) => {
    const build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [socket];
    build.tree.socketedJewels = { [socket]: 'timeless' };
    build.items.timeless = {
      id: 'timeless', name, baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
      implicits: [], explicits,
    };
    return build;
  };
  const heroic = 'Remembrancing 5998 songworthy deeds by the line of Medved';
  const abyss = 'Glorifying the defilement of 15242 souls in tribute to Amanamu';

  it.each([false, true])('filters inactive conquest grants and includes active alternate variants (multiline = %s)', multiline => {
    const inactive = '{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence';
    const active = '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence';
    const build = createSocketed('Undying Hate', multiline ? [abyss, `${inactive}\r\n${active}`] : [abyss, inactive, active]);
    const jewel = build.items.timeless!;
    jewel.selectedVariant = 1;
    jewel.variantAlts = [2];

    const annotations = buildPoe2TimelessNodeAnnotations(build, tree);
    expect(annotations.get(9472)?.stats).toContain('+13 to Intelligence');
    expect(annotations.get(9472)?.stats).not.toContain('+99 to Intelligence');
  });

  it('annotates each socket’s own passives and gives its overlaps to the first socket', () => {
    const build = createSocketed('Heroic Tragedy', ['Remembrancing 100 songworthy deeds by the line of Medved'], 38615);
    build.classId = 'Witch';
    build.tree.treeVersion = tree.version;
    const allocated = new Set([tree.classStartNodeIds.Witch!]);
    for (const id of [38615, 17820, 33722]) {
      for (const node of findShortestPathToNode(tree, allocated, id)) allocated.add(node);
    }
    build.tree.allocatedNodeIds = [...allocated];
    build.items.abyss = { ...createSocketed('Undying Hate', [abyss]).items.timeless!, id: 'abyss' };
    build.tree.socketedJewels![17820] = 'abyss';
    build.config.rawInputs = { ignoreJewelLimits: true };
    const contexts = resolveActivePoe2TimelessContexts(build, tree);
    const annotations = buildPoe2TimelessNodeAnnotations(build, tree);
    expect(annotations.get(28267)).toMatchObject({
      jewelNodeId: 38615, resolutionSource: 'solved', newNameEn: 'Druidic Alliance', newNameZh: '德鲁伊同盟',
    });
    expect(annotations.get(33722)).toMatchObject({ jewelNodeId: 17820, mode: 'add', stats: ['+3 to Tribute'] });
    expect(annotations.get(16820)?.jewelNodeId).toBe(17820);
    expect(annotations.get(55048)).toMatchObject({ jewelNodeId: 17820, isKeystone: true, newNameEn: 'Sacrifice of Flesh' });
    const [first, second] = contexts;
    // An explicit list can arrive out of order and contain independently resolved contexts.
    const independentSecond = resolveActivePoe2TimelessContext({ ...build, tree: { ...build.tree, socketedJewels: { 38615: 'timeless' } } }, tree)!;
    expect(buildPoe2TimelessNodeAnnotations(build, tree, [independentSecond, first!])).toEqual(annotations);
    expect(buildPoe2TimelessNodeAnnotations(build, tree, second).get(28267)).toEqual(annotations.get(28267));

    build.config.rawInputs.ignoreJewelLimits = false;
    const limited = buildPoe2TimelessNodeAnnotations(build, tree);
    expect(limited.has(28267)).toBe(false);
    expect(new Set([...limited.values()].map(annotation => annotation.jewelNodeId))).toEqual(new Set([17820]));

    build.config.rawInputs.ignoreJewelLimits = true;
    build.tree.socketedJewels = { 17820: 'timeless', 38615: 'abyss' };
    expect(buildPoe2TimelessNodeAnnotations(build, tree).has(33722)).toBe(false);
  });

  it('solves Natural Energies and restores it when the manual replacement is cleared', () => {
    const build = createSocketed('Heroic Tragedy', [heroic]);
    const context = resolveActivePoe2TimelessContext(build, tree)!;
    const annotation = () => buildPoe2TimelessNodeAnnotations(build, tree, context).get(61104);
    expect(context.solved?.notables.get(61104)?.nameEn).toBe('Natural Energies');
    expect(build.tree.nodeOverrides).toBeUndefined();
    expect(annotation()).toMatchObject({
      mode: 'replace', resolutionSource: 'solved', newNameEn: 'Natural Energies', newNameZh: '自然精力', newNameZhTw: '自然能量',
      stats: ['40% increased maximum Energy Shield', '+10% to Lightning Resistance'],
      statsZh: ['能量护盾上限提高 40%', '+10% 闪电抗性'],
      statsZhTw: ['增加 40% 最大能量護盾', '+10% 閃電抗性'],
    });
    const automatic = annotation();
    build.tree.nodeOverrides = { 61104: {
      name: 'Scorched Earth', stats: ['40% increased Fire Damage', '+15 to Intelligence'],
      conqueredBy: formatPoe2ConqueredByKey(context.parsed, context.socketNodeId),
    } };
    expect(annotation()).toMatchObject({ resolutionSource: 'manual_override', newNameEn: 'Scorched Earth' });
    delete build.tree.nodeOverrides[61104];
    expect(annotation()).toEqual(automatic);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('places one or two Undying Hate overrides and appends their grants from %s item text', (locale: Locale) => {
    const seed = localizeStatLine(abyss, locale, 'poe2');
    const mod = (name: string) => '{desecrated}' + localizeStatLine(`One Conquered Notable Passive Skill becomes ${name}`, locale, 'poe2');
    const bonus = '+8 to Strength';
    const build = createSocketed('Undying Hate', [seed, mod('Kingslayer'), `{desecrated}Conquered Notable Passive Skills also grant ${bonus}`]);
    const annotation = (nodeId: number) => buildPoe2TimelessNodeAnnotations(build, tree).get(nodeId);
    expect(annotation(61104)).toMatchObject({
      mode: 'replace', resolutionSource: 'solved', newNameEn: 'Barbed Allegiance', newNameZh: '带刺忠诚', newNameZhTw: '帶刺忠誠',
    });
    const single = annotation(63086);
    expect(single).toMatchObject({
      mode: 'replace', resolutionSource: 'desecrated_override', newNameEn: 'Kingslayer', newNameZh: '弑君者', newNameZhTw: '弒君者',
      stats: ['50% increased Damage with Hits against Rare and Unique Enemies if you have at least 100 Tribute', bonus],
      statsZh: ['至少有 100 个贡品时，对稀有和传奇敌人的击中伤害提高 50%', localizePoe2TimelessStat(bonus, 'zh-CN')],
      statsZhTw: ['若你有至少100貢禮，增加50%對稀有和傳奇敵人的擊中傷害', localizePoe2TimelessStat(bonus, 'zh-TW')],
    });
    expect(annotation(11578)?.resolutionSource).toBe('solved');
    build.items.timeless!.explicits.push(mod('Ephemeral Contact'));
    expect(annotation(63086)).toEqual(single);
    expect(annotation(11578)).toMatchObject({
      resolutionSource: 'desecrated_override', newNameEn: 'Ephemeral Contact', newNameZh: '短暂接触', newNameZhTw: '短暫接觸',
    });
  });

  it('omits Sinister Jewel Socket passives when solved and keeps historical trees pending', () => {
    const modern = createSocketed('Heroic Tragedy', [heroic], 33631);
    expect(buildPoe2TimelessNodeAnnotations(modern, tree).has(11184)).toBe(false);
    const { socketId, notableId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const historical = createSocketed('Heroic Tragedy', [heroic], socketId);
    const context = resolveActivePoe2TimelessContext(historical, poe2Tree);
    expect(context?.solved).toBeNull();
    expect(buildPoe2TimelessNodeAnnotations(historical, poe2Tree, context).get(notableId)?.mode).toBe('conquered_pending');
    registerTimelessJewelData('poe2', null);
    expect(buildPoe2TimelessNodeAnnotations(modern, tree).has(11184)).toBe(false);
  });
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
        const isAttr = /^(?:Attribute|Strength|Dexterity|Intelligence)$/i.test(n.name.en.trim());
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
  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('localizes $id on its conquered small node in all three languages', grant => {
    const { socketId, smallId, attrSmallId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: 'uh' };
    const expected = grant.grantEn.replace('{0}', String(grant.max));
    const attribute = grant.scope === 'attribute';
    for (const template of [grant.en, grant.zhCn, grant.zhTw]) {
      build.items.uh = {
        id: 'uh', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
        implicits: [], explicits: [
          'Glorifying the defilement of 12345 souls in tribute to Ulaman',
          `{desecrated}${template.replace('{0}', String(grant.max))}`,
        ],
      };
      const annotations = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
      const annotation = annotations.get(attribute ? attrSmallId : smallId)!;
      expect(annotation.stats).toEqual([attribute ? '+3 to Tribute' : '+5 to Tribute', expected]);
      expect(annotations.get(attribute ? smallId : attrSmallId)?.stats).toEqual([attribute ? '+5 to Tribute' : '+3 to Tribute']);
      for (const [localized, locale] of [[annotation.statsZh, 'zh-CN'], [annotation.statsZhTw, 'zh-TW']] as const) {
        expect(localized?.[1]).toBe(localizePoe2TimelessStat(expected, locale));
        expect(localized?.[1]).toMatch(/\p{Script=Han}/u);
        expect(localized?.[1]).not.toMatch(/[A-Za-z\[\]|]/);
      }
    }
  });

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
    expect(ksAnn?.newNameZh).toBe('视觉牺牲');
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
    expect(set2Anns.get(keystoneId)?.newNameZh).toBe('视觉牺牲');
    expect(set2Anns.get(smallId)?.statsZh).toContain('+5 贡品');
  });

  it('enforces Limited to: 1 Historic so a second active Historic jewel never overwrites the first tooltip', () => {
    const { socketId, keystoneId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const otherSocket = Object.values(poe2Tree.nodes).find(
      (n) =>
        n.kind === 'jewel' &&
        !n.ascendancyId &&
        n.id !== socketId &&
        Math.hypot(n.x - poe2Tree.nodes[keystoneId]!.x, n.y - poe2Tree.nodes[keystoneId]!.y) <= 1800,
    );
    const secondSocketId = otherSocket?.id ?? Object.values(poe2Tree.nodes).find((n) => n.kind === 'jewel' && !n.ascendancyId && n.id !== socketId)!.id;

    const build = createEmptyBuild('poe2');
    const ht: Item = {
      id: 'ht-first',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Remembrancing 712 songworthy deeds by the line of Vorana'],
    };
    const uh: Item = {
      id: 'uh-second',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Glorifying the defilement of 712 souls in tribute to Amanamu'],
    };
    build.items[ht.id] = ht;
    build.items[uh.id] = uh;
    build.tree.allocatedNodeIds = [socketId, secondSocketId];
    build.tree.socketedJewels = {
      [socketId]: ht.id,
      [secondSocketId]: uh.id,
    };

    const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
    // Socket order resolves ascending by numeric nodeId (matching resolveActiveSocketedJewels in runtime)
    const firstActiveId = Math.min(socketId, secondSocketId);
    const expectedKeystoneEn =
      firstActiveId === socketId ? 'Black Scythe Training' : 'Sacrifice of Flesh';
    if (Math.hypot(poe2Tree.nodes[firstActiveId]!.x - poe2Tree.nodes[keystoneId]!.x, poe2Tree.nodes[firstActiveId]!.y - poe2Tree.nodes[keystoneId]!.y) <= 1800) {
      expect(anns.get(keystoneId)?.newNameEn).toBe(expectedKeystoneEn);
    }
    for (const ann of anns.values()) {
      expect(ann.jewelNodeId).toBe(firstActiveId);
    }
  });

  it('appends desecrated Conquered ... also grant bonuses and prioritizes conquest over nodeOverrides while sanitizing {0} placeholders', () => {
    const { socketId, keystoneId, smallId, attrSmallId, notableId } =
      findPoe2SocketNearKeystoneAndSmalls(poe2Tree);
    const build = createEmptyBuild('poe2');
    const uh: Item = {
      id: 'uh-desecrated',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Glorifying the defilement of 712 souls in tribute to Amanamu',
        'Conquered Attribute Passive Skills also grant +5 to Tribute',
        'Conquered Attribute Passive Skills also grant +8 to Strength',
        'Conquered Small Passive Skills also grant 5% increased Spell damage',
        'Conquered Notable Passive Skills also grant +10% to Chaos Resistance',
      ],
    };
    build.items[uh.id] = uh;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: uh.id };
    build.tree.nodeOverrides = {
      // Conquered keystone & non-attribute small must ignore pre-conquest overrides (matching runtime suppression)
      [keystoneId]: { name: 'Stale Keystone Override', stats: ['+100 to maximum Life'] },
      [smallId]: { name: 'Stale Small Override', stats: ['+100 to maximum Life'] },
      // Unconquered notable sanitizes [Key|Display] markup and drops uninterpolated {0} template strings
      [notableId]: {
        name: 'Clean Notable',
        stats: ['[Life|Maximum Life] +{0}', '+25 to [Life|Maximum Life]'],
      },
    };

    const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);

    // 1. Keystone conquest beats nodeOverrides
    expect(anns.get(keystoneId)?.newNameEn).toBe('Sacrifice of Flesh');
    expect(anns.get(keystoneId)?.stats.join(' ')).not.toContain('100 to maximum Life');

    // 2. Non-attribute small conquest beats nodeOverrides and includes desecrated small grant
    const smallAnn = anns.get(smallId);
    expect(smallAnn?.mode).toBe('replace');
    expect(smallAnn?.newNameEn).toBe('Tribute');
    expect(smallAnn?.stats).toEqual(['+5 to Tribute', '5% increased Spell damage']);
    expect(smallAnn?.statsZh?.[0]).toBe('+5 贡品');
    expect(smallAnn?.statsZh?.[1]).toMatch(/[\u3400-\u9fff]/);

    // 3. Attribute small keeps base node (mode: 'add') and includes +3 Tribute + desecrated attribute grants
    const attrAnn = anns.get(attrSmallId);
    expect(attrAnn?.mode).toBe('add');
    expect(attrAnn?.stats).toEqual([
      '+3 to Tribute',
      '+5 to Tribute',
      '+8 to Strength',
    ]);
    expect(attrAnn?.statsZh).toEqual(['+3 贡品', '+5 贡品', '+8 力量']);

    // 4. Notable drops uninterpolated `{0}` line, strips `[Life|Maximum Life]` markup, and appends desecrated notable grant
    const notableAnn = anns.get(notableId);
    expect(notableAnn?.mode).toBe('replace');
    expect(notableAnn?.stats).toEqual(['+25 to Maximum Life', '+10% to Chaos Resistance']);
    expect(notableAnn?.stats.join(' ')).not.toContain('{0}');
    expect(notableAnn?.stats.join(' ')).not.toContain('[Life|');
  });

  it('ignores stale/non-socket Historic IDs, normalizes zh-CN & zh-TW desecrated Tribute grants, heals legacy Large Heroic Tragedy radius, and auto-unsockets conflicting Historic jewels in useWebPobStore.socketJewel', async () => {
    const { resolveJewelRadiusSpec } = await import('../jewelRadius');
    const { useWebPobStore } = await import('../../store/useWebPobStore');
    const { socketId, keystoneId, attrSmallId } = findPoe2SocketNearKeystoneAndSmalls(poe2Tree);

    const build = createEmptyBuild('poe2');
    const staleVorana: Item = {
      id: 'stale-vorana',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Remembrancing 712 songworthy deeds by the line of Vorana', 'Historic'],
    };
    const zhUndying: Item = {
      id: 'zh-undying',
      name: '不朽恨意',
      baseName: '永恆珠寶',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        '以712個玷污的靈魂榮耀阿姆納姆之名',
        '被抑製的屬性天賦技能還會提供 +5 點貢品',
        '僅限：1 歷史',
      ],
    };
    build.items = { [staleVorana.id]: staleVorana, [zhUndying.id]: zhUndying };
    build.tree.allocatedNodeIds = [socketId, attrSmallId];
    // Stale socket 0 and non-socket allocated passive `attrSmallId` must NOT block `socketId`
    build.tree.socketedJewels = { 0: staleVorana.id, [attrSmallId]: staleVorana.id, [socketId]: zhUndying.id };

    const anns = buildPoe2TimelessNodeAnnotations(build, poe2Tree);
    expect(anns.get(keystoneId)?.newNameEn).toBe('Sacrifice of Flesh');
    expect(anns.get(attrSmallId)?.stats).toEqual(['+3 to Tribute', '+5 to Tribute']);
    expect(anns.get(attrSmallId)?.statsZh).toEqual(['+3 贡品', '+5 贡品']);

    // Legacy Workshop Heroic Tragedy with explicit `Radius: Large` resolves to Very Large (1800px) on canvas
    const legacyHeroic: Item = {
      id: 'legacy-ht',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Limited to: 1 Historic', 'Remembrancing 712 songworthy deeds by the line of Vorana'],
      rawText: 'Rarity: Unique\nHeroic Tragedy\nTimeless Jewel\n--------\nRadius: Large\n--------\nRemembrancing 712 songworthy deeds by the line of Vorana',
    };
    const spec = resolveJewelRadiusSpec(legacyHeroic, 'poe2', poe2Tree, poe2Tree.nodes[7960]);
    expect(spec?.outerRadius).toBe(1800);
    expect(spec?.affectedNodeIds).toContain(46742);

    // `useWebPobStore.socketJewel` enforces 1 Historic when equipping a new Historic jewel into a second socket
    const storeBuild = createEmptyBuild('poe2');
    storeBuild.tree.treeVersion = '0_5';
    storeBuild.tree.allocatedNodeIds = [7960, 54127];
    useWebPobStore.setState({ build: storeBuild });
    useWebPobStore.getState().socketJewel(7960, staleVorana);
    expect(useWebPobStore.getState().build.tree.socketedJewels?.[7960]).toBe(staleVorana.id);
    useWebPobStore.getState().socketJewel(54127, zhUndying);
    expect(useWebPobStore.getState().build.tree.socketedJewels?.[7960]).toBeUndefined();
    expect(useWebPobStore.getState().build.tree.socketedJewels?.[54127]).toBe(zhUndying.id);
  });
});

describe('PoE 2 1_0 conquered passives around 38615', () => {
  const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(
    new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
  )));
  function timelessBuild(abyss = false) {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.items.timeless = {
      id: 'timeless', name: abyss ? 'Undying Hate' : 'Heroic Tragedy',
      baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [],
      explicits: [abyss ? 'Glorifying the defilement of 79 souls in tribute to Amanamu'
        : 'Remembrancing 100 songworthy deeds by the line of Medved'],
    };
    build.tree.allocatedNodeIds = [38615, 16820];
    build.tree.socketedJewels = { 38615: 'timeless' };
    return build;
  }

  it('marks all 17 Notables pending, replaces Pain Attunement and leaves every small unchanged', () => {
    const build = timelessBuild();
    const anns = buildPoe2TimelessNodeAnnotations(build, tree);
    expect(anns.get(55048)).toMatchObject({
      mode: 'replace', isKeystone: true, newNameEn: 'Circular Teachings', newNameZh: '循证的训诫', newNameZhTw: '循環教義',
      jewelNameZh: '英雄的悲歌', jewelNameZhTw: '英雄悲劇', seed: 100,
    });
    expect(anns.size).toBe(18);
    for (const [id, ann] of anns) {
      if (id === 55048) continue;
      expect(tree.nodes[id]!.kind).toBe('notable');
      expect(ann).toMatchObject({ mode: 'conquered_pending', stats: [], statsZh: [], statsZhTw: [] });
    }
    build.tree.nodeOverrides = { 16820: { name: '焦土', stats: ['40% increased Fire Damage', '+15 to Intelligence'] } };
    expect(buildPoe2TimelessNodeAnnotations(build, tree).get(16820)).toMatchObject({
      mode: 'replace', newNameEn: 'Scorched Earth', newNameZh: '炽炎之地', newNameZhTw: '焦土',
      statsZh: ['火焰伤害提高 40%', '+15 智慧'], statsZhTw: ['增加 40% 火焰傷害', '+15 智慧'],
    });
  });

  it.each([false, true])('uses exact trilingual names across the pool, including imported aliases (abyss = %s)', abyss => {
    const build = timelessBuild(abyss);
    const context = resolveActivePoe2TimelessContext(build, tree)!;
    const { candidates, notables } = context;
    for (let start = 0; start < candidates.length; start += notables.length) {
      const batch = candidates.slice(start, start + notables.length);
      build.tree.nodeOverrides = Object.fromEntries(batch.map((p, i) => [notables[i]!.id, {
        name: [p.en, p.zhCn, p.zhTw][i % 3], stats: p.stats,
      }]));
      const anns = buildPoe2TimelessNodeAnnotations(build, tree, context);
      batch.forEach((p, i) => {
        const ann = anns.get(notables[i]!.id)!;
        expect(ann).toMatchObject({ mode: 'replace', newNameEn: p.en, newNameZh: p.zhCn, newNameZhTw: p.zhTw, stats: p.stats });
        expect(ann.statsZh).toHaveLength(p.stats.length);
        expect(ann.statsZhTw).toHaveLength(p.stats.length);
        expect([...ann.statsZh!, ...ann.statsZhTw!].join(' ')).not.toMatch(/[a-z\[\]|]/i);
      });
    }
  });

  it('replaces All Attributes near 63132 with +5 Tribute', () => {
    const build = timelessBuild(true);
    build.tree.allocatedNodeIds = [63132, 10273];
    build.tree.socketedJewels = { 63132: 'timeless' };
    expect(tree.nodes[10273]!.name.en).toBe('All Attributes');
    expect(buildPoe2TimelessNodeAnnotations(build, tree).get(10273)).toMatchObject({
      mode: 'replace', newNameEn: 'Tribute', stats: ['+5 to Tribute'], statsZh: ['+5 贡品'], statsZhTw: ['+5貢禮'],
    });
  });

  it('separates attribute, small and notable bonuses while keeping universal grants', () => {
    const build = timelessBuild(true);
    build.items.timeless!.explicits.push(
      'Conquered Notable Passive Skills also grant +8 to Strength',
      'Conquered Attribute Passive Skills also grant +5 to Dexterity',
      'Conquered Small Passive Skills also grant 4% increased Armour',
      'Conquered Passive Skills also grant +5 to Tribute',
    );
    build.tree.nodeOverrides = {
      16820: { name: 'Unresolved', stats: ['{0}'] },
      23078: { name: '黑暗狂信者', stats: ['20% increased Tribute'] },
    };
    const anns = buildPoe2TimelessNodeAnnotations(build, tree);
    expect(anns.get(33722)).toMatchObject({
      mode: 'add', stats: ['+3 to Tribute', '+5 to Dexterity', '+5 to Tribute'],
    });
    expect(anns.get(270)).toMatchObject({
      mode: 'replace', newNameZhTw: '貢禮', stats: ['+5 to Tribute', '4% increased Armour', '+5 to Tribute'],
    });
    expect(anns.get(16820)).toMatchObject({
      mode: 'conquered_pending', jewelNameZh: '不朽之恨', jewelNameZhTw: '不朽恨意',
      stats: ['+8 to Strength', '+5 to Tribute'], statsZh: ['+8 力量', '+5 贡品'], statsZhTw: ['+8 力量', '+5貢禮'],
    });
    expect(anns.get(23078)).toMatchObject({
      mode: 'replace', newNameEn: 'Disciple of Darkness', newNameZh: '黑暗狂信者', newNameZhTw: '黑暗門徒',
      stats: ['20% increased Tribute', '+8 to Strength', '+5 to Tribute'],
    });
  });

  it('suspends and restores the 28267 assignment across weapon sets, removal, reseeding and jewel swaps', () => {
    const build = timelessBuild();
    build.tree.allocatedNodeIds = [28267];
    build.tree.weaponSet1NodeIds = [38615];
    build.activeWeaponSet = 1;
    const stats = ['40% increased Fire Damage', '+15 to Intelligence'];
    build.tree.nodeOverrides = {
      28267: { name: 'Scorched Earth', stats, conqueredBy: 'Heroic Tragedy:Medved:100:38615' },
    };
    const annotation = () => buildPoe2TimelessNodeAnnotations(build, tree).get(28267);
    const active = { mode: 'replace', newNameZh: '炽炎之地', stats };
    expect(annotation()).toMatchObject(active);
    build.activeWeaponSet = 2;
    expect(annotation()).toBeUndefined();
    build.activeWeaponSet = 1;
    expect(annotation()).toMatchObject(active);
    build.tree.socketedJewels = {};
    expect(annotation()).toBeUndefined();
    build.tree.socketedJewels = { 38615: 'timeless' };
    expect(annotation()).toMatchObject(active);
    build.items.timeless!.explicits = ['Remembrancing 200 songworthy deeds by the line of Medved'];
    expect(annotation()).toMatchObject({ mode: 'conquered_pending', seed: 200, stats: [] });
    build.items.abyss = { ...timelessBuild(true).items.timeless!, id: 'abyss' };
    build.tree.socketedJewels[38615] = 'abyss';
    expect(annotation()).toMatchObject({ mode: 'conquered_pending', jewelType: 'Undying Hate', stats: [] });
    delete build.tree.nodeOverrides[28267]!.conqueredBy;
    expect(annotation()).toMatchObject({ mode: 'conquered_pending', jewelType: 'Undying Hate', stats: [] });
  });

  it('matches calc variant resolution for raw-only Selected Variant, Selected Alt Variant and legacy variantAlt', () => {
    const rawBody = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
      '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      '{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
    ].join('\n');

    for (const item of [
      {
        id: 'raw-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1,
        rawText: 'Selected Variant: 1\nSelected Alt Variant: 2\n' + rawBody,
      },
      {
        id: 'legacy-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1, variantAlt: 2,
        rawText: rawBody,
      } as Item,
      {
        id: 'raw-primary', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: 'Selected Variant: 2\n' + rawBody,
      },
    ]) {
      const build = timelessBuild(true);
      build.items.timeless = item;
      const ann = buildPoe2TimelessNodeAnnotations(build, tree).get(28267);
      expect(ann?.stats).toContain('+13 to Intelligence');
      expect(ann?.stats).not.toContain('+99 to Intelligence');
    }

    // Mixed legacy variantAlt: 2 + raw Selected Alt VariantTwo: 3 preserves BOTH grants on #28267
    const mixedBuild = timelessBuild(true);
    mixedBuild.items.timeless = {
      id: 'mixed-legacy', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], explicits: [], selectedVariant: 1, variantAlt: 2,
      rawText: 'Selected Alt VariantTwo: 3\n' + rawBody,
    } as Item;
    const mixedAnn = buildPoe2TimelessNodeAnnotations(mixedBuild, tree).get(28267);
    expect(mixedAnn?.stats).toContain('+13 to Intelligence');
    expect(mixedAnn?.stats).toContain('+99 to Intelligence');

    // Group-scoped, version-gated, and no-selection raw-only jewels reject inactive lines
    const noSelBuild = timelessBuild(true);
    noSelBuild.items.timeless = {
      id: 'no-sel', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], explicits: [], rawText: rawBody,
    };
    const noSelAnn = buildPoe2TimelessNodeAnnotations(noSelBuild, tree).get(28267);
    expect(noSelAnn?.stats).not.toContain('+13 to Intelligence');
    expect(noSelAnn?.stats).not.toContain('+99 to Intelligence');

    // Allow Duplicate Variants: true repeats the matching grant twice in tooltip stats
    const dupBuild = timelessBuild(true);
    dupBuild.items.timeless = {
      id: 'dup-allowed', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], explicits: [],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
        'Allow Duplicate Variants: true', 'Selected Variant: 2', 'Selected Alt Variant: 2',
        'Limited to: 1 Historic',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const dupAnn = buildPoe2TimelessNodeAnnotations(dupBuild, tree).get(28267);
    expect(dupAnn?.stats.filter(line => line === '+13 to Intelligence')).toHaveLength(2);

    // Structured {base:...} without headers defaults to base 1 and rejects {base:2}
    const baseImpBuild = timelessBuild(true);
    baseImpBuild.items.timeless = {
      id: 'struct-base-implicit', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{base:1}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{base:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{base:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ],
    };
    const baseImpAnns = buildPoe2TimelessNodeAnnotations(baseImpBuild, tree);
    expect(baseImpAnns.get(28267)?.stats).toContain('+13 to Intelligence');
    expect(baseImpAnns.get(28267)?.stats).not.toContain('+99 to Intelligence');
    expect([...baseImpAnns.values()].some(ann => ann.newNameEn === 'Certain Hand')).toBe(false);
  });

  it('attaches official Timeless game icon keys for replaced keystones, solved notables, desecrated overrides, and small Tribute nodes', () => {
    const officialTimeless = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-timeless-jewels.json'), 'utf8'),
    );
    registerTimelessJewelData('poe2', officialTimeless);
    try {
      const build = timelessBuild(true);
      build.items.timeless = {
        ...build.items.timeless!,
        explicits: [
          'Glorifying the defilement of 8326 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          'One Conquered Notable Passive Skill becomes Spiritkeeper',
        ],
      };

      const anns = buildPoe2TimelessNodeAnnotations(build, tree);
      expect(anns.get(55048)?.iconKey).toBe('AmanamusDefiance');
      const smallTribute = [...anns.values()].find(a => a.newNameEn === 'Tribute');
      expect(smallTribute?.iconKey).toBe('AbyssJewelNode');
      const solvedNotables = [...anns.values()].filter(a => a.resolutionSource === 'solved');
      expect(solvedNotables.length).toBeGreaterThan(0);
      for (const ann of solvedNotables) {
        expect(ann.iconKey).toMatch(/^Abyss(?:Str|Dex|Int)Notable$/);
      }
      const overrideAnn = [...anns.values()].find(a => a.resolutionSource === 'desecrated_override');
      expect(overrideAnn?.iconKey).toBe('AbyssIntNotable');
    } finally {
      registerTimelessJewelData('poe2', null);
    }
  });
});
