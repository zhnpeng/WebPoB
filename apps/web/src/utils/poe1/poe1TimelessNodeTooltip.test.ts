import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Item, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild,
  getTimelessJewelData,
  getTreeForGame,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { toTraditionalZh } from '@webpob/i18n';
import { formatPassiveEffectStats, formatTimelessNodeTitle } from '../../components/PassiveTreeCanvas';
import { socketJewelInBuild } from '../itemBuildTransition';
import {
  buildPoe1TimelessNodeAnnotations,
  collectPoe1TimelessLutFilesForBuild,
  POE1_CONQUEROR_KEYSTONES,
  resolvePoe1TimelessPassiveNameZh,
} from './poe1TimelessNodeTooltip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../public/data');

let poe1Tree: PassiveTreeData;

beforeAll(() => {
  const raw = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8'),
  ) as CompactTreePayload;
  registerTreeData(hydrateCompactTree(raw));
  poe1Tree = getTreeForGame('poe1', '3_30');
});

function findSocketNearKeystoneAndSmalls(tree: PassiveTreeData): {
  socketId: number;
  keystoneId: number;
  smallId: number;
  attrSmallId?: number;
} {
  const sockets = Object.values(tree.nodes).filter((n) => n.kind === 'jewel' && !n.ascendancyId);
  const rSq = 1800 * 1800;
  for (const sock of sockets) {
    let keystoneId: number | undefined;
    let smallId: number | undefined;
    let attrSmallId: number | undefined;
    for (const n of Object.values(tree.nodes)) {
      if (n.id === sock.id || n.ascendancyId || n.kind === 'mastery' || n.kind === 'start' || n.kind === 'jewel') continue;
      const dx = n.x - sock.x;
      const dy = n.y - sock.y;
      if (dx * dx + dy * dy > rSq) continue;
      if (n.kind === 'keystone' && keystoneId === undefined) keystoneId = n.id;
      if (n.kind === 'small') {
        const isAttr = n.stats.length === 1 && /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence)/i.test(n.stats[0]!);
        if (isAttr && attrSmallId === undefined) attrSmallId = n.id;
        if (!isAttr && smallId === undefined) smallId = n.id;
      }
    }
    if (keystoneId !== undefined && smallId !== undefined && attrSmallId !== undefined) {
      return { socketId: sock.id, keystoneId, smallId, attrSmallId };
    }
  }
  throw new Error('Could not find PoE 1 jewel socket near keystone + smalls');
}

describe('PoE 1 static Timeless Jewel tables at socket 2491', () => {
  const socketId = 2491;
  const files = ['heroic-tragedy', 'lethal-pride', 'brutal-restraint', 'militant-faith', 'elegant-hubris'];
  const previous = getTimelessJewelData('poe1');
  beforeAll(() => {
    registerTimelessJewelData('poe1', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-timeless-jewels.json'), 'utf8')));
    for (const slug of files) {
      const file = `timeless/poe1-${slug}.bin`;
      registerTimelessLutBuffer(file, inflateRawSync(fs.readFileSync(path.join(dataDir, file))));
    }
  });
  afterAll(() => registerTimelessJewelData('poe1', previous));

  function socket(name: string, line: string, slug: string) {
    const empty = createEmptyBuild('poe1');
    empty.tree.treeVersion = poe1Tree.version;
    empty.tree.allocatedNodeIds = [socketId];
    const build = socketJewelInBuild(empty, socketId, {
      id: 'historic', name, baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any',
      quality: 0, implicits: [], explicits: [line],
    }, poe1Tree);
    expect(build.tree.nodeOverrides).toBeUndefined();
    expect(collectPoe1TimelessLutFilesForBuild(build, poe1Tree)).toEqual([`timeless/poe1-${slug}.bin`]);
    return buildPoe1TimelessNodeAnnotations(build, poe1Tree);
  }

  it.each(['Vorana', 'Medved', 'Olroth'])('resolves and localizes Heroic Tragedy rolls without overrides for %s', conqueror => {
    const roll = (seed: number) => {
      const annotations = socket('Heroic Tragedy', `Remembrancing ${seed} songworthy deeds by the line of ${conqueror}`, 'heroic-tragedy');
      const notables = [...annotations].filter(([id]) => poe1Tree.nodes[id]?.kind === 'notable');
      expect(notables).toHaveLength(11);
      for (const [id, ann] of notables) {
        expect(ann).toMatchObject({ mode: 'replace', jewelNameZh: '英雄的悲歌', seed, conqueror });
        expect(ann.newNameZh).toMatch(/[\u3400-\u9fff]/);
        expect(ann.stats.length).toBeGreaterThan(0);
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const title = formatTimelessNodeTitle(poe1Tree.nodes[id]!.name, ann, locale);
          // Static LUT rows store English stats. The tooltip localizes them on display.
          const lines = formatPassiveEffectStats(ann, locale, 'poe1');
          expect(lines).toHaveLength(ann.stats.length);
          for (const text of [title, ...lines]) {
            expect(text, `${locale} #${id} ${ann.newNameEn}`).toMatch(/[\u3400-\u9fff]/);
            expect(text).not.toMatch(/[a-z\[\]|{}]|永恒替换天赋/i);
          }
        }
      }
      return annotations;
    };
    const first = roll(100);
    expect(first.get(10016)).toMatchObject({
      newNameEn: "Mage's Ward", newNameZh: '法师结界',
      stats: ['5% Chance to Block Spell Damage', '10% chance to Restore Ward when you Block'],
    });
    expect(roll(2500).get(10016)).toMatchObject({
      newNameEn: 'Starsoaked Time', newNameZh: '星浸时光',
      stats: ['20% faster Restoration of Ward', '20% faster start of Energy Shield Recharge'],
    });
    expect(roll(100)).toEqual(first);
  });

  // Fixed rows from the shipped tables catch seed and node indexing errors, including the 20-coin step.
  it.each([
    ['Lethal Pride', 'lethal-pride', 'Commanded leadership over 14210 warriors under Kaom',
      10016, 'add', '10% reduced Enemy Stun Threshold'],
    ['Brutal Restraint', 'brutal-restraint', 'Denoted service of 1337 dekhara in the akhara of Deshret',
      10016, 'add', '25% increased Critical Strike Chance'],
    ['Militant Faith', 'militant-faith', 'Carved to glorify 5120 new faithful converted by High Templar Dominus',
      27119, 'replace', '5% additional Physical Damage Reduction while you have at least 150 Devotion'],
    ['Elegant Hubris', 'elegant-hubris', 'Commissioned 84200 coins to commemorate Caspiro',
      10016, 'replace', '80% increased Melee Physical Damage'],
    ['Elegant Hubris', 'elegant-hubris', 'Commissioned 84220 coins to commemorate Caspiro',
      10016, 'replace', '+50% to Fire Resistance'],
  ] as const)('loads the %s notable for %s (%s)', (name, slug, line, id, mode, stat) => {
    expect(poe1Tree.nodes[id]?.kind).toBe('notable');
    expect(socket(name, line, slug).get(id)).toMatchObject({ mode, stats: [stat] });
  });
});

describe('PoE 1 Timeless Jewel node tooltip annotations', () => {
  it('annotates Glorious Vanity replace-mode Conqueror Keystone and Vaal passives', () => {
    const { socketId, keystoneId, smallId } = findSocketNearKeystoneAndSmalls(poe1Tree);
    const build = createEmptyBuild('poe1');
    const gv: Item = {
      id: 'gv1',
      name: 'Glorious Vanity',
      nameZh: '光彩夺目',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Bathed in the blood of 4820 sacrificed in the name of Doryani',
        'Passives in radius are Conquered by the Vaal',
      ],
    };
    build.items[gv.id] = gv;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: gv.id };

    const annotations = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    const ksAnn = annotations.get(keystoneId);
    expect(ksAnn).toBeDefined();
    expect(ksAnn!.mode).toBe('replace');
    expect(ksAnn!.isKeystone).toBe(true);
    expect(ksAnn!.newNameEn).toBe('Corrupted Soul');
    expect(ksAnn!.newNameZh).toBe('腐化之魂');
    expect(toTraditionalZh(ksAnn!.newNameZh!)).toBe('腐化之魂');
    expect(ksAnn!.jewelNameZh).toBe('光彩夺目');
    expect(ksAnn!.stats.length).toBeGreaterThanOrEqual(2);
    expect(ksAnn!.statsZh).toBeDefined();
    expect(ksAnn!.statsZh!.length).toBe(ksAnn!.stats.length);
    for (const line of ksAnn!.statsZh!) {
      expect(line).toMatch(/[\u3400-\u9fff]/);
      expect(toTraditionalZh(line)).toMatch(/[\u3400-\u9fff]/);
    }

    const smallAnn = annotations.get(smallId);
    expect(smallAnn).toBeDefined();
    expect(smallAnn!.mode).toBe('replace');
  });

  it('annotates Lethal Pride add-mode (+2/+4 Strength) and Conqueror Keystone replacement', () => {
    const { socketId, keystoneId, smallId, attrSmallId } = findSocketNearKeystoneAndSmalls(poe1Tree);
    const build = createEmptyBuild('poe1');
    const lp: Item = {
      id: 'lp1',
      name: 'Lethal Pride',
      nameZh: '致命的骄傲',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Commanded leadership over 14210 warriors under Kaom',
        'Passives in radius are Conquered by the Karui',
      ],
    };
    build.items[lp.id] = lp;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: lp.id };

    const annotations = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    const ksAnn = annotations.get(keystoneId);
    expect(ksAnn?.mode).toBe('replace');
    expect(ksAnn?.newNameEn).toBe('Strength of Blood');
    expect(ksAnn?.newNameZh).toBe('血之力量');

    const attrAnn = annotations.get(attrSmallId!);
    expect(attrAnn?.mode).toBe('add');
    expect(attrAnn?.stats).toContain('+2 to Strength');

    const smallAnn = annotations.get(smallId);
    expect(smallAnn?.mode).toBe('add');
    expect(smallAnn?.stats).toContain('+4 to Strength');
  });

  it('annotates Militant Faith Devotion replacements/additions and Elegant Hubris small-node disablement', () => {
    const { socketId, keystoneId, smallId, attrSmallId } = findSocketNearKeystoneAndSmalls(poe1Tree);
    const build = createEmptyBuild('poe1');
    const mf: Item = {
      id: 'mf1',
      name: 'Militant Faith',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Carved to glorify 5120 new faithful converted by High Templar Dominus',
        'Passives in radius are Conquered by the Templars',
      ],
    };
    build.items[mf.id] = mf;
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: mf.id };

    const mfAnns = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    expect(mfAnns.get(keystoneId)?.newNameEn).toBe('Inner Conviction');
    expect(mfAnns.get(attrSmallId!)?.mode).toBe('replace');
    expect(mfAnns.get(attrSmallId!)?.stats).toContain('+10 to Devotion');
    expect(mfAnns.get(smallId)?.mode).toBe('add');
    expect(mfAnns.get(smallId)?.stats).toContain('+5 to Devotion');

    // Elegant Hubris disables small nodes
    const eh: Item = {
      id: 'eh1',
      name: 'Elegant Hubris',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Commissioned 84200 coins to commemorate Caspiro',
        'Passives in radius are Conquered by the Eternal Empire',
      ],
    };
    build.items = { [eh.id]: eh };
    build.tree.allocatedNodeIds = [socketId];
    build.tree.socketedJewels = { [socketId]: eh.id };
    const ehAnns = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    expect(ehAnns.get(keystoneId)?.newNameEn).toBe('Supreme Ostentation');
    expect(ehAnns.get(keystoneId)?.statsZh?.length).toBeGreaterThan(0);
    expect(ehAnns.get(smallId)?.mode).toBe('replace');
    expect(ehAnns.get(smallId)?.stats).toContain('Grants nothing');
  });

  it('excludes unallocated / deallocated source sockets while still annotating unallocated target nodes around active sockets', () => {
    const { socketId, keystoneId, smallId } = findSocketNearKeystoneAndSmalls(poe1Tree);
    const build = createEmptyBuild('poe1');
    const eh: Item = {
      id: 'eh-inactive',
      name: 'Elegant Hubris',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        'Commissioned 84200 coins to commemorate Caspiro',
        'Passives in radius are Conquered by the Eternal Empire',
      ],
    };
    build.items[eh.id] = eh;
    build.tree.socketedJewels = { [socketId]: eh.id };

    // Socket NOT allocated -> zero annotations and zero LUT files to preload
    build.tree.allocatedNodeIds = [];
    expect(buildPoe1TimelessNodeAnnotations(build, poe1Tree).size).toBe(0);
    expect(collectPoe1TimelessLutFilesForBuild(build, poe1Tree)).toEqual([]);

    // Allocate ONLY the source socket (target keystoneId & smallId remain unallocated)
    build.tree.allocatedNodeIds = [socketId];
    const activeAnns = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    expect(activeAnns.get(keystoneId)?.newNameEn).toBe('Supreme Ostentation');
    expect(activeAnns.get(smallId)?.mode).toBe('replace');

    // Deallocating the socket removes all annotations again
    build.tree.allocatedNodeIds = [];
    expect(buildPoe1TimelessNodeAnnotations(build, poe1Tree).size).toBe(0);
  });

  it('resolves real loaded Elegant Hubris LUT notables with Chinese names in zh-CN and zh-TW', () => {
    const officialTimeless = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe1-timeless-jewels.json'), 'utf8'),
    ) as {
      legionPassives?: Record<string, { id?: string; dn?: string; ks?: boolean }>;
      abyssAscendancyNotables?: Array<{ name?: string }>;
    };
    const compressed = fs.readFileSync(path.join(dataDir, 'timeless/poe1-elegant-hubris.bin'));
    const inflated = new Uint8Array(inflateRawSync(compressed));
    registerTimelessJewelData('poe1', officialTimeless);
    registerTimelessLutBuffer('timeless/poe1-elegant-hubris.bin', inflated);

    try {
      const build = createEmptyBuild('poe1');
      const socketId = 2491;
      const eh: Item = {
        id: 'eh-lut',
        name: 'Elegant Hubris',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [
          'Commissioned 84200 coins to commemorate Caspiro',
          'Passives in radius are Conquered by the Eternal Empire',
        ],
      };
      build.items[eh.id] = eh;
      build.tree.allocatedNodeIds = [socketId];
      build.tree.socketedJewels = { [socketId]: eh.id };

      const anns = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
      const replacedNotables = [...anns.entries()]
        .filter(([id, ann]) => poe1Tree.nodes[id]?.kind === 'notable' && ann.mode === 'replace')
        .map(([, ann]) => ann);
      expect(replacedNotables.length).toBeGreaterThanOrEqual(5);
      for (const ann of replacedNotables) {
        expect(ann.newNameEn).toBeTruthy();
        expect(ann.newNameZh, `${ann.newNameEn} newNameZh`).toBeTruthy();
        expect(ann.newNameZh, `${ann.newNameEn} contains CJK`).toMatch(/[\u3400-\u9fff]/);
        expect(ann.newNameZh, `${ann.newNameEn} not generic fallback`).not.toContain('永恒替换天赋');
        expect(toTraditionalZh(ann.newNameZh!)).toMatch(/[\u3400-\u9fff]/);
      }

      // Real loaded Heroic Tragedy (Kalguur) LUT seed 4200 / Vorana / socket 2491
      const htCompressed = fs.readFileSync(path.join(dataDir, 'timeless/poe1-heroic-tragedy.bin'));
      registerTimelessLutBuffer('timeless/poe1-heroic-tragedy.bin', new Uint8Array(inflateRawSync(htCompressed)));
      const htBuild = createEmptyBuild('poe1');
      const ht: Item = {
        id: 'ht-lut',
        name: 'Heroic Tragedy',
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
      htBuild.items[ht.id] = ht;
      htBuild.tree.allocatedNodeIds = [socketId];
      htBuild.tree.socketedJewels = { [socketId]: ht.id };
      const htAnns = buildPoe1TimelessNodeAnnotations(htBuild, poe1Tree);
      const htReplacedNotables = [...htAnns.entries()]
        .filter(([id, ann]) => poe1Tree.nodes[id]?.kind === 'notable' && ann.mode === 'replace')
        .map(([, ann]) => ann);
      expect(htReplacedNotables.length).toBeGreaterThanOrEqual(5);
      for (const ann of htReplacedNotables) {
        expect(ann.newNameZh, `Heroic Tragedy ${ann.newNameEn}`).toMatch(/[\u3400-\u9fff]/);
        expect(ann.newNameZh, `Heroic Tragedy ${ann.newNameEn} no fallback`).not.toContain('永恒替换天赋');
        expect(toTraditionalZh(ann.newNameZh!)).toMatch(/[\u3400-\u9fff]/);
      }

      // Every official non-Add/non-KS replacement passive across ALL PoE 1 Timeless Jewels (Eternal/Vaal/Templar/Kalguur/Abyssal)
      for (const entry of Object.values(officialTimeless.legionPassives ?? {})) {
        if (!entry.id || !entry.dn || entry.ks) continue;
        if (/^Add /.test(entry.dn) || /^Notable \d+$/.test(entry.dn)) continue;
        const zh = resolvePoe1TimelessPassiveNameZh(entry.dn);
        expect(zh, `${entry.id} (${entry.dn})`).toMatch(/[\u3400-\u9fff]/);
        expect(zh, `${entry.id} (${entry.dn}) direct CN`).not.toContain('永恒替换天赋');
      }
      for (const asc of officialTimeless.abyssAscendancyNotables ?? []) {
        if (!asc.name) continue;
        const zh = resolvePoe1TimelessPassiveNameZh(asc.name);
        expect(zh, asc.name).toMatch(/[\u3400-\u9fff]/);
        expect(zh, asc.name).not.toContain('永恒替换天赋');
      }
    } finally {
      registerTimelessJewelData('poe1', null);
    }
  });

  it('provides complete Chinese statsZh for every PoE 1 Conqueror Keystone', () => {
    const entries = Object.entries(POE1_CONQUEROR_KEYSTONES);
    expect(entries.length).toBeGreaterThanOrEqual(20);
    for (const [key, info] of entries) {
      expect(info.nameZh, `${key} nameZh`).toMatch(/[\u3400-\u9fff]/);
      expect(info.stats.length, `${key} stats`).toBeGreaterThan(0);
      expect(info.statsZh.length, `${key} statsZh length`).toBe(info.stats.length);
      for (const line of info.statsZh) {
        expect(line.trim().length, `${key} statsZh non-empty`).toBeGreaterThan(0);
        expect(line, `${key} statsZh CJK`).toMatch(/[\u3400-\u9fff]/);
      }
    }
  });
});

it("annotates only the first active Historic jewel in socket order", () => {
  const build = createEmptyBuild("poe1");
  const first: Item = {
    id: "first", name: "Lethal Pride", baseName: "Timeless Jewel",
    rarity: "UNIQUE", slotType: "Any", quality: 0, implicits: [],
    explicits: ["Commanded leadership over 10000 warriors under Kaom"],
  };
  const second: Item = { ...first, id: "second", explicits: ["Commanded leadership over 10001 warriors under Kaom"] };
  build.items = { first, second };
  build.tree.allocatedNodeIds = [6230, 31683];
  build.tree.socketedJewels = { 6230: first.id, 31683: second.id };
  const both = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
  expect(both.size).toBeGreaterThan(0);
  expect(both.get(918)?.seed).toBe(10000);
  build.tree.socketedJewels = { 6230: first.id };
  expect(both).toEqual(buildPoe1TimelessNodeAnnotations(build, poe1Tree));
});

it("maintains single-source parity with runtime getConquerorKeystoneSpec for all 5 legacy conquerors and Medved", () => {
  const legacyCases: Array<[string, string, string, string]> = [
    ["Glorious Vanity", "Bathed in the blood of 1337 sacrificed in the name of Zerphi", "Eternal Youth", "青春永驻"],
    ["Lethal Pride", "Commanded leadership over 10000 warriors under Kiloava", "Glancing Blows", "偏斜"],
    ["Brutal Restraint", "Denoted service of 1337 dekhara in the akhara of Deshret", "Wind Dancer", "风舞者"],
    ["Militant Faith", "Carved to glorify 2000 new faithful converted by High Templar Venarius", "The Agnostic", "不可知论"],
    ["Elegant Hubris", "Commissioned 2000 coins to commemorate Chitus", "Supreme Ego", "至高自我"],
    ["Heroic Tragedy", "Remembrancing 1337 songworthy deeds by the line of Medved", "The Unbreaking Circle", "不破之环"],
  ];
  for (const [name, line, expectedEn, expectedZh] of legacyCases) {
    const build = createEmptyBuild("poe1");
    build.items.j = {
      id: "j",
      name,
      baseName: "Timeless Jewel",
      rarity: "UNIQUE",
      slotType: "Any",
      quality: 0,
      implicits: [],
      explicits: [line, "Historic"],
    };
    build.tree.allocatedNodeIds = [6230, 45175];
    build.tree.socketedJewels = { 6230: "j" };
    const anns = buildPoe1TimelessNodeAnnotations(build, poe1Tree);
    const ks = anns.get(45175);
    expect(ks?.isKeystone, name).toBe(true);
    expect(ks?.newNameEn, name).toBe(expectedEn);
    expect(ks?.newNameZh, name).toBe(expectedZh);
    expect(ks?.statsZh?.every((s) => /[\u3400-\u9fff]/.test(s)), `${name} statsZh`).toBe(true);
  }
});

it.each([
  ['Strength of Blood', '血之力量', '血之力量'],
  ['Tempered by War', '战火淬炼', '戰火淬煉'],
  ['Chainbreaker', '破链者', '破鏈者'],
  ['Second Sight', '第二视界', '第二視界'],
  ['Transcendence', '超脱', '超脫'],
  ['Power of Purpose', '信念之力', '信念之力'],
  ['Supreme Decadence', '极致奢靡', '極致奢靡'],
  ['Supreme Grandstanding', '极致炫耀', '極致炫耀'],
  ['Supreme Ostentation', '极致浮夸', '極致浮誇'],
  ['Black Scythe Training', '黑镰的训练', '黑鐮的訓練'],
  ['Celestial Mathematics', '星界算术', '星界算術'],
  ['The Unbreaking Circle', '不破之环', '不破之環'],
  ['Overwhelming Hate', '压倒性仇恨', '壓倒性仇恨'],
  ['Weighted Exchange', '权重交换', '權重交換'],
] as const)('uses canonical conqueror keystone labels for %s', (en, zh, zhTw) => {
  const resolved = resolvePoe1TimelessPassiveNameZh(en);
  expect(resolved).toBe(zh);
  expect(toTraditionalZh(resolved!)).toBe(zhTw);
});

it('resolves replacement names from the tree and conqueror catalog before text fallback', () => {
  const index = new Map([['strength of blood', '版本天赋']]);
  expect(resolvePoe1TimelessPassiveNameZh('Strength of Blood', index)).toBe('版本天赋');
  expect(resolvePoe1TimelessPassiveNameZh('Strength of Blood')).toBe('血之力量');
  expect(toTraditionalZh(resolvePoe1TimelessPassiveNameZh('Corrupted Soul')!)).toBe('腐化之魂');
});
