import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Item, Poe2TimelessDesecratedOverride, TimelessJewelDataset } from '@webpob/core';
import {
  getTimelessJewelData, getTreeForGame, hydrateCompactTree, registerBaseItems, registerClassesData, registerGemsData,
  registerTimelessJewelData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
import { localizeStatLine, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, toSimplifiedZh } from '@webpob/i18n';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { POE2_V1_JEWEL_SLOTS } from './exportMetadata.js';
import { exportablePoe2Overrides } from './timelessConquest.js';

let calculateBuild: (build: Build) => CalcOutput;
let solvePoe2TimelessSocket: (params: {
  jewelType: 'Undying Hate'; seed: number; socketNodeId: number; treeVersion: string; dataset: TimelessJewelDataset;
  jewel?: Item; desecratedOverrideNames?: readonly string[];
}) => { desecratedOverrides: { targetNodeId: number; override: Poe2TimelessDesecratedOverride }[] } | null;
let runCalcSetup: (build: Build) => { db: { getEvalContext(): { stats: Record<string, number> } } };
beforeAll(async () => {
  // The calculator consumes codec, so keep this reverse integration dependency test-only.
  ({ calculateBuild, runCalcSetup, solvePoe2TimelessSocket } = await vi.importActual<{
    calculateBuild: typeof calculateBuild;
    runCalcSetup: typeof runCalcSetup;
    solvePoe2TimelessSocket: typeof solvePoe2TimelessSocket;
  }>('@webpob/calc'));
  const read = (file: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerClassesData('poe2', read('classes'));
  registerGemsData('poe2', read('gems'));
  registerTimelessJewelData('poe2', read('timeless-jewels'));
  registerTreeData(hydrateCompactTree(read('tree-1_0')));
  setLatestTreeVersion('poe2', '1_0');
}, 60_000);

// Connected Witch paths to the socket, Pain Attunement, Heart of the Brave and Holy Protector.
const hashes = [
  54447, 4739, 22419, 18407, 47555, 53697, 3041, 59795, 10156, 6744, 49357, 32194, 28002,
  49938, 30494, 11741, 39131, 55596, 45569, 2672, 28267, 38615, 47931, 33722, 55048, 16820,
  7527, 4140, 4725, 49593, 34493, 54964, 23078,
];

const medved = 'Remembrancing 100 songworthy deeds by the line of Medved';
const amanamu = 'Glorifying the defilement of 100 souls in tribute to Amanamu';
const heroicOwner = 'Heroic Tragedy:Medved:100:38615';
const abyssOwner = 'Undying Hate:Amanamu:100:38615';

function character(name: string, explicitMods: string[], skillOverrides: Record<number, {
  name?: string; grantedIntelligence?: number; stats: string[];
}>, nodes = hashes, desecratedMods?: string[]) {
  return parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
    class: 'Witch', level: 90, equipment: [], skills: [],
    passives: { hashes: nodes, skill_overrides: {
      33722: { stats: ['+5 to Intelligence'] }, 47931: { stats: ['  '] }, ...skillOverrides,
    } },
    jewels: !name ? [] : [{
      id: 'timeless', inventoryId: 'PassiveJewels', x: POE2_V1_JEWEL_SLOTS.indexOf(38615),
      frameType: 3, name, baseType: 'Timeless Jewel', explicitMods, desecratedMods,
    }],
  } } });
}

describe('PoE 2 character skill_overrides for conquered notables', () => {
  it.each([
    ['Remembrancing 100 songworthy deeds by the line of Medved', 'Passives in radius are Conquered by the Kalguur',
      'Scorched Earth', '40% increased Fire Damage', '+15 to Intelligence'],
    [medved, 'Passives in radius are Conquered by the Kalguur',
      '炽炎之地', '火焰伤害提高 40%', '+15 智慧'],
    ['纪念 100 件梅德维德世系值得传唱的事迹', '范围内的天赋被卡古兰抑制',
      '焦土', '[Fire|火焰]伤害提高 40%', '+15 智慧'],
    ['緬懷100個梅德偉血脈值得歌頌的事蹟', '範圍內的天賦被卡古爾征服',
      '焦土', '增加40%[Fire|火焰]傷害', '+15智慧'],
  ])('keeps mixed damage and attribute overrides for %s', (seed, conquest, name, damage, int) => {
    const build = character('Heroic Tragedy', [seed, conquest], {
      16820: { name: '[Passive|' + name + ']', stats: [damage + '\n' + int] },
    });
    expect(build.tree.attributeOverrides).toEqual({ 33722: 'int' });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy: heroicOwner, name: 'Scorched Earth', stats: ['40% increased Fire Damage', '+15 to Intelligence'] },
    });
    for (const b of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(b.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
      expect(b.items[b.tree.socketedJewels![38615]!]!.explicits)
        .toContain('Remembrancing 100 songworthy deeds by the line of Medved');
      expect(calculateBuild(b).defence.int).toBe(35);
    }
  });

  it.each([
    ['Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      'Disciple of Darkness', '20% increased Tribute', 'Ancient Bastion', '4% increased maximum Energy Shield per 10 Tribute'],
    [amanamu, 'Passives in radius are Conquered by the Abyssals',
      '黑暗狂信者', '贡品提高 20%', '远古要塞', '每有 10 个贡品，能量护盾上限提高 4%'],
    ['赞颂以阿曼娜姆之名亵渎的 100 个灵魂', '范围内的天赋被深渊抑制',
      '黑暗门徒', '贡品提高 20%', '远古坚堡', '每有 10 个贡品，能量护盾上限提高 4%'],
    ['以100個玷污的靈魂榮耀阿姆納姆之名', '範圍內的天賦被深淵征服',
      '黑暗門徒', '增加20%貢禮', '遠古堅堡', '每有10貢禮，增加4%最大能量護盾'],
  ])('evaluates Tribute from imported notables for %s', (seed, conquest, disciple, tribute, bastion, es) => {
    const build = character('Undying Hate', [seed, conquest], {
      16820: { name: disciple, stats: [tribute] }, 23078: { name: bastion, stats: [es] },
    });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy: abyssOwner, name: 'Disciple of Darkness', stats: ['20% increased Tribute'] },
      23078: { conqueredBy: abyssOwner, name: 'Ancient Bastion', stats: ['4% increased maximum Energy Shield per 10 Tribute'] },
    });
    build.config.customMods = '+100 to maximum Energy Shield';
    for (const b of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(b.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
      // Eight ordinary smalls and two attributes give 46 Tribute, increased to 55.
      expect(runCalcSetup(b).db.getEvalContext().stats.Tribute).toBe(55);
      // The auto-conquered Arcane Ascension also converts 2% of Life to Energy Shield.
      expect(calculateBuild(b).defence.energyShield).toBe(148);
    }
  });

  it.each([
    'One Conquered Notable Passive Skill becomes Kingslayer',
    '一个被抑制的核心天赋变为 弑君者',
    '一個被征服的核心天賦技能變為 弒君者',
  ])('round-trips the desecrated item modifier %s from character and XML', modifier => {
    const canonical = 'One Conquered Notable Passive Skill becomes Kingslayer';
    const build = character('Undying Hate', [amanamu, modifier], {});
    const xml = buildToPobXml(build);
    expect(xml).toContain(canonical);
    const localizedXml = xml.replace(canonical, `{desecrated}${modifier}`);
    const restored = xmlToBuild(localizedXml);
    const reexported = buildToPobXml(restored);
    expect(reexported).toContain(`{desecrated}${canonical}`);
    const item = restored.items[restored.tree.socketedJewels![38615]!]!;
    expect(item.explicits.some(line => line.includes(canonical) || line.includes(modifier))).toBe(true);
    expect(restored.tree.nodeOverrides).toBeUndefined();
  });

  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('round-trips $id from official Chinese item text and character data', grant => {
    const roll = (template: string) => template.replace('{0}', String(grant.max));
    const expected = [{ line: roll(grant.en), bucket: 'explicit', desecrated: true }];
    for (const [language, name, baseName, rarity, conquest] of [
      ['zhCn', '不朽之恨', '永恒珠宝', '稀有度: 传奇', '范围内的天赋被深渊抑制'],
      ['zhTw', '不朽恨意', '永恆珠寶', '稀有度: 傳奇', '範圍內的天賦被深淵征服'],
    ] as const) {
      const localized = roll(grant[language]);
      const build = character(name, [amanamu, conquest], {}, hashes, [localized]);
      const id = build.tree.socketedJewels![38615]!;
      const imported = build.items[id]!;
      const pasted = parseItemText([
        rarity, name, baseName, '--------', amanamu, conquest, `{desecrated}${localized}`,
      ].join('\n'), id, 'poe2')!;
      for (const item of [imported, pasted]) {
        expect(item.modLines?.filter(line => line.desecrated), localized).toEqual(expected);
        build.items[id] = item;
        const xml = buildToPobXml(build);
        expect(xml, localized).toContain(`{desecrated}${roll(grant.en)}`);
        const restored = xmlToBuild(xml);
        const jewel = restored.items[restored.tree.socketedJewels![38615]!]!;
        expect(jewel.modLines?.filter(line => line.desecrated), localized).toEqual(expected);
      }
    }
  });

  it('imports and exports all 25 named desecrated notables with their jewel owner', () => {
    const rows = getTimelessJewelData('poe2')!.poe2SolverByTree!['1_0']!.desecratedOverrides;
    const tree = getTreeForGame('poe2', '1_0');
    expect(rows).toHaveLength(25);
    for (const { dn, dnZhTw, sd, sdZhTw } of rows) {
      const build = character('Undying Hate', [amanamu], { 16820: { name: dnZhTw, stats: sdZhTw } });
      const expected = { 16820: { name: dn, stats: sd, conqueredBy: abyssOwner } };
      expect(build.tree.nodeOverrides, dn).toEqual(expected);
      expect(exportablePoe2Overrides(build, tree, new Set(build.tree.allocatedNodeIds)), dn).toEqual(expected);
      expect(xmlToBuild(buildToPobXml(build)).tree.nodeOverrides, dn).toEqual(expected);
    }
  });

  it('preserves all 25 pasted Taiwanese desecrated names and their placements through PoB XML', () => {
    const dataset = getTimelessJewelData('poe2')!;
    const rows = dataset.poe2SolverByTree!['1_0']!.desecratedOverrides;
    expect(rows).toHaveLength(25);
    expect(rows.find(row => row.dn === 'Certain Hand')?.dnZhTw).toBe('無疑之手');
    expect(rows.find(row => row.dn === 'Unburdened Shadow')?.dnZhTw).toBe('無拘暗影');
    expect(toSimplifiedZh('無疑之手 無拘暗影')).toBe('无疑之手 无拘暗影');
    const params = { jewelType: 'Undying Hate' as const, seed: 100, socketNodeId: 38615, treeVersion: '1_0', dataset };
    for (const { dn, dnZhTw } of rows) {
      const text = [
        '物品種類: 珠寶', '稀有度: 傳奇', '不朽恨意', '永恆珠寶', '--------',
        localizeStatLine(amanamu, 'zh-TW', 'poe2'),
        '範圍內的天賦被深淵征服',
        `{desecrated}一個被征服的核心天賦技能變為 ${dnZhTw}`,
      ].join('\n');
      const build = character('Undying Hate', [amanamu], {});
      const jewelId = build.tree.socketedJewels![38615]!;
      const pasted = parseItemText(text, jewelId, 'poe2');
      if (!pasted) throw new Error(`Could not parse the pasted ${dnZhTw} jewel`);
      const direct = solvePoe2TimelessSocket({ ...params, desecratedOverrideNames: [toSimplifiedZh(dnZhTw)] });
      expect(direct?.desecratedOverrides.map(placement => placement.override.dn), dn).toEqual([dn]);
      expect(solvePoe2TimelessSocket({ ...params, jewel: pasted })?.desecratedOverrides, dn).toEqual(direct!.desecratedOverrides);

      build.items[jewelId] = pasted;
      const xml = buildToPobXml(build);
      expect(xml, dn).toContain(`{desecrated}One Conquered Notable Passive Skill becomes ${dn}`);
      const restored = xmlToBuild(xml);
      const jewel = restored.items[restored.tree.socketedJewels![38615]!]!;
      expect(solvePoe2TimelessSocket({ ...params, jewel })?.desecratedOverrides, dn).toEqual(direct!.desecratedOverrides);
    }
  });

  it('keeps multiline travel choices and lets the jewel award Tribute once', () => {
    const build = character('Undying Hate', [amanamu], {
      33722: { grantedIntelligence: 5, stats: ['+5 to Intelligence', '+3 to Tribute'] },
      2672: { stats: ['+5 to Tribute'] },
      55048: { name: 'Sacrifice of Flesh', stats: ['+10 to Intelligence'] },
    }, hashes.slice(0, 26));
    expect(build.tree.attributeOverrides).toEqual({ 33722: 'int' });
    expect(build.tree.nodeOverrides).toBeUndefined();
    expect(runCalcSetup(build).db.getEvalContext().stats.Tribute).toBe(18);
    expect(calculateBuild(build).defence.int).toBe(20);
  });

  it('keeps native Heart of the Brave stats when the client supplies a partial or complete vanilla override', () => {
    const node = getTreeForGame('poe2', '1_0').nodes[16820]!;
    for (const stats of [node.stats.slice(0, 1), node.stats]) {
      const build = character('', [], { 16820: { name: 'Heart of the Brave', stats } });
      expect(build.tree.nodeOverrides).toBeUndefined();
      expect(build.tree.allocatedNodeIds).toContain(16820);
    }
    const vanilla = character('Heroic Tragedy', [medved], { 16820: { name: node.name.en, stats: node.stats } });
    expect(vanilla.tree.nodeOverrides).toBeUndefined();
  });

  it('keeps normalized client stats and names when the jewel comes from jewel_data', () => {
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
      class: 'Witch', level: 90, equipment: [], skills: [], passives: { hashes,
        jewel_data: { 38615: { name: 'Heroic Tragedy', frameType: 3, baseType: 'Timeless Jewel', explicitMods: [medved] } },
        skill_overrides: {
          16820: { name: '腐化幻象', stats: ['30% increased Critical Hit Chance for Spells', '击中敌人时有 5% 的几率致盲敌人'] },
          28267: { name: '钢胆魄力', stats: ['10% increased Cast Speed', '有+10%滿溢機率穿透一個目標'] },
        },
      },
    } } });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy: heroicOwner, name: 'Corrupted Vision',
        stats: ['30% increased Critical Hit Chance for Spells', '5% chance to Blind Enemies on Hit'] },
      28267: { conqueredBy: heroicOwner, name: 'Forceful Energies',
        stats: ['10% increased Cast Speed', '+10% Surpassing chance to Pierce a target'] },
    });
  });

  it('strips jewel grants and repeated extras but preserves unknown conquered stats', () => {
    const build = character('Undying Hate', [amanamu, 'Conquered Notable Passive Skills also grant +2 to Intelligence',
      'Conquered Passive Skills also grant +1 to Intelligence'], {
      16820: { name: '黑暗狂信者', stats: ['20% increased Tribute', '+2 to Intelligence', '+1 to Intelligence',
        '+3 to Tribute', '+6 to Strength', '+6 to Strength'] },
      28267: { name: 'New notable', stats: ['+7 to Dexterity'] },
    });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy: abyssOwner, name: 'Disciple of Darkness', stats: ['20% increased Tribute', '+6 to Strength'] },
      28267: { conqueredBy: abyssOwner, name: 'New notable', stats: ['+7 to Dexterity'] },
    });
  });

  it('round-trips dormant assignments but only exports additive custom mods while their jewel is active', () => {
    const node = getTreeForGame('poe2', '1_0').nodes[16820]!;
    const build = character('Heroic Tragedy', [medved], {
      33722: { stats: [] },
      16820: { name: 'Scorched Earth', stats: [...node.stats, '+15 to Intelligence'] },
    }, hashes.slice(0, 26));
    const marker = '# [WebPoB:NodeOverride:16820:1]';
    expect(buildToPobXml(build)).toContain(marker);
    expect(calculateBuild(build).defence.int).toBe(30);
    const connected = build.tree.allocatedNodeIds;
    build.tree.allocatedNodeIds = connected.filter(id => id !== 28267);
    expect(buildToPobXml(build)).not.toContain(marker);
    build.tree.allocatedNodeIds = connected.filter(id => id !== 38615);
    build.tree.weaponSet1NodeIds = [38615];
    build.activeWeaponSet = 2;
    expect(buildToPobXml(build)).not.toContain(marker);
    build.activeWeaponSet = 1;
    expect(buildToPobXml(build)).toContain(marker);
    const item = build.items[build.tree.socketedJewels![38615]!]!;
    item.explicits = [amanamu];
    delete item.rawText;
    expect(buildToPobXml(build)).not.toContain(marker);
    const saved = build.tree.nodeOverrides![16820]!;
    delete saved.conqueredBy;
    expect(buildToPobXml(build)).not.toContain(marker);
    saved.conqueredBy = heroicOwner;
    delete build.tree.socketedJewels![38615];
    const xml = buildToPobXml(build);
    expect(xml).toContain('conqueredBy="' + heroicOwner + '"');
    expect(xml).not.toContain(marker);
    const restored = xmlToBuild(xml);
    expect(restored.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
    expect(calculateBuild(restored).defence.int).toBe(15);
  });

  it.each([
    ['set2', false],
    ['set2', true],
    ['set1', false],
  ] as const)('attaches conqueredBy for unambiguous %s socket imports (includeInHashes = %s) and suppresses on seed/conqueror change', (setKey, includeInHashes) => {
    const baseHashes = hashes.slice(0, 26);
    const inputHashes = includeInHashes ? baseHashes : baseHashes.filter(id => id !== 38615);
    const build = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          class: 'Witch',
          level: 90,
          equipment: [],
          skills: [],
          passives: {
            hashes: inputHashes,
            specialisations: { [setKey]: [38615] },
            skill_overrides: {
              28267: { name: 'Scorched Earth', stats: ['40% increased Fire Damage', '+15 to Intelligence'] },
            },
          },
          jewels: [{
            id: 'timeless',
            inventoryId: 'PassiveJewels',
            x: POE2_V1_JEWEL_SLOTS.indexOf(38615),
            frameType: 3,
            name: 'Heroic Tragedy',
            baseType: 'Timeless Jewel',
            explicitMods: [medved, 'Passives in radius are Conquered by the Kalguur'],
          }],
        },
      },
    });

    expect(build.tree.nodeOverrides?.[28267]?.conqueredBy).toBe(heroicOwner);
    const roundTripped = xmlToBuild(buildToPobXml(build));
    expect(roundTripped.tree.nodeOverrides?.[28267]?.conqueredBy).toBe(heroicOwner);

    if (setKey === 'set2') {
      expect(calculateBuild(roundTripped).defence.int).toBe(15);
      roundTripped.activeWeaponSet = 2;
      expect(calculateBuild(roundTripped).defence.int).toBe(30);
    } else {
      expect(calculateBuild(roundTripped).defence.int).toBe(30);
    }

    for (const replacementLine of [
      'Remembrancing 200 songworthy deeds by the line of Medved',
      'Remembrancing 100 songworthy deeds by the line of Vorana',
    ]) {
      const mutated = xmlToBuild(buildToPobXml(roundTripped));
      mutated.activeWeaponSet = setKey === 'set2' ? 2 : 1;
      const jewelId = mutated.tree.socketedJewels![38615]!;
      mutated.items[jewelId] = {
        ...mutated.items[jewelId]!,
        id: 'timeless-replaced',
        explicits: [replacementLine, 'Passives in radius are Conquered by the Kalguur'],
        rawText: undefined,
      };
      mutated.tree.socketedJewels![38615] = 'timeless-replaced';
      const afterXml = xmlToBuild(buildToPobXml(mutated));
      afterXml.activeWeaponSet = setKey === 'set2' ? 2 : 1;
      expect(calculateBuild(mutated).defence.int).toBe(15);
      expect(calculateBuild(afterXml).defence.int).toBe(15);
    }
  });
});
