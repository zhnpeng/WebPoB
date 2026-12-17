import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  hydrateCompactTree,
  registerClassesData,
  registerTreeData,
  setLatestTreeVersion,
  type CompactTreePayload,
} from '@webpob/data';
import {
  POE2_V1_JEWEL_SLOTS,
  resolvePoe2ClassFromSpecAttrs,
} from './exportMetadata.js';
import { xmlToBuild } from '../pobCode.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const readPublicJson = <T>(fileName: string): T =>
  JSON.parse(
    fs.readFileSync(new URL(`../../../../apps/web/public/data/${fileName}`, import.meta.url), 'utf8'),
  ) as T;

beforeAll(() => {
  registerClassesData('poe2', readPublicJson('poe2-classes.json'));
  for (const version of ['0_5', '1_0'] as const) {
    registerTreeData(hydrateCompactTree(readPublicJson<CompactTreePayload>(`poe2-tree-${version}.json`)));
  }
  setLatestTreeVersion('poe2', '1_0');
});

describe('Issue #35: PoE 2 1.0 68-slot jewel socket metadata & reverse lookups', () => {
  it('exports all 68 unique PoE 2 1.0 jewel slots including indices 50 (53779) and 51 (32671)', () => {
    expect(POE2_V1_JEWEL_SLOTS).toHaveLength(68);
    expect(new Set(POE2_V1_JEWEL_SLOTS).size).toBe(68);
    expect(POE2_V1_JEWEL_SLOTS[0]).toBe(26725);
    expect(POE2_V1_JEWEL_SLOTS[50]).toBe(53779);
    expect(POE2_V1_JEWEL_SLOTS[51]).toBe(32671);
    expect(POE2_V1_JEWEL_SLOTS[67]).toBe(43398);
  });

  it('reverse-resolves PoE 2 v1 and v0.5 class/ascendancy attributes accurately', () => {
    expect(
      resolvePoe2ClassFromSpecAttrs({
        treeVersion: '1_0',
        classId: '4',
        ascendClassId: '1',
        classInternalId: '4',
        ascendancyInternalId: 'Shadow1',
      }),
    ).toEqual({ classId: 'Shadow', ascendancyId: 'Assassin' });

    expect(
      resolvePoe2ClassFromSpecAttrs({
        treeVersion: '1_0',
        classId: '3',
        ascendClassId: '2',
      }),
    ).toEqual({ classId: 'Duelist', ascendancyId: 'Knight' });

    expect(
      resolvePoe2ClassFromSpecAttrs({
        treeVersion: '0_5',
        classId: '4',
        ascendClassId: '3',
      }),
    ).toEqual({ classId: 'Mercenary', ascendancyId: 'Gemling Legionnaire' });

    expect(
      resolvePoe2ClassFromSpecAttrs({
        treeVersion: '1_0',
        ascendClassId: '2',
        knownClassId: 'Shadow',
      }),
    ).toEqual({ ascendancyId: 'Infiltrator' });
  });
});

describe('Issue #35: xmlToBuild PoE 2 1.0 class/ascendancy inference & ItemSet jewel binding', () => {
  const ASSASSIN_NODES = [1053, 11312, 12799, 25344, 43404, 49159];

  it('recovers Shadow + Assassin from fallback Sorceress build with Assassin nodes and prunes disconnected 54447', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Sorceress" ascendClassName="" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="54447,44683,${ASSASSIN_NODES.join(',')}" />
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1" /></Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
</PathOfBuilding2>`;

    const build = xmlToBuild(xml);
    expect(build.game).toBe('poe2');
    expect(build.classId).toBe('Shadow');
    expect(build.ascendancyId).toBe('Assassin');
    expect(build.tree.allocatedNodeIds).toContain(44683);
    expect(build.tree.allocatedNodeIds).not.toContain(54447);
    for (const nodeId of ASSASSIN_NODES) {
      expect(build.tree.allocatedNodeIds).toContain(nodeId);
    }
  });

  it('never prunes 54447 for a genuine Sorceress/Witch build or when a neighbor of 54447 is allocated', () => {
    const sorcXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Sorceress" ascendClassName="None" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="54447,44871" />
  </Tree>
</PathOfBuilding2>`;
    const sorc = xmlToBuild(sorcXml);
    expect(sorc.classId).toBe('Sorceress');
    expect(sorc.ascendancyId).toBe('');
    expect(sorc.tree.allocatedNodeIds).toContain(54447);

    const connectedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Sorceress" ascendClassName="" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="54447,44871,44683,${ASSASSIN_NODES.join(',')}" />
  </Tree>
</PathOfBuilding2>`;
    const connected = xmlToBuild(connectedXml);
    expect(connected.classId).toBe('Shadow');
    expect(connected.ascendancyId).toBe('Assassin');
    expect(connected.tree.allocatedNodeIds).toContain(44683);
    expect(connected.tree.allocatedNodeIds).toContain(54447);
  });

  it('recovers Shadow/Duelist from Chinese names, ascendancy-in-className, and <Spec> numeric/internal IDs', () => {
    const cases: Array<[string, string, string, string]> = [
      ['暗影', '刺客', 'Shadow', 'Assassin'],
      ['影武者', '潜入者', 'Shadow', 'Infiltrator'],
      ['暗影刺客', '潛行者', 'Shadow', 'Infiltrator'],
      ['決鬥者', '武器大師', 'Duelist', 'Master at Arms'],
      ['决斗者', '骑士', 'Duelist', 'Knight'],
      ['Assassin', '', 'Shadow', 'Assassin'],
      ['刺客', 'None', 'Shadow', 'Assassin'],
      ['Master at Arms', '', 'Duelist', 'Master at Arms'],
      ['武器大师', '', 'Duelist', 'Master at Arms'],
    ];
    for (const [className, ascendClassName, expectedClass, expectedAsc] of cases) {
      const xml = `<PathOfBuilding2>
        <Build level="90" className="${className}" ascendClassName="${ascendClassName}" />
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="" /></Tree>
      </PathOfBuilding2>`;
      const build = xmlToBuild(xml);
      expect(build.classId, `${className}/${ascendClassName}`).toBe(expectedClass);
      expect(build.ascendancyId, `${className}/${ascendClassName}`).toBe(expectedAsc);
    }

    const specAttrXml = `<PathOfBuilding2>
      <Build level="90" className="" ascendClassName="" />
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="4" ascendClassId="1" classInternalId="4" ascendancyInternalId="Shadow1" nodes="44683" />
      </Tree>
    </PathOfBuilding2>`;
    const fromSpec = xmlToBuild(specAttrXml);
    expect(fromSpec.classId).toBe('Shadow');
    expect(fromSpec.ascendancyId).toBe('Assassin');
    expect(fromSpec.tree.allocatedNodeIds).toContain(44683);
    expect(fromSpec.tree.allocatedNodeIds).not.toContain(54447);

    const duelistSpecXml = `<PathOfBuilding>
      <Build level="90" className="Duelist" ascendClassName="" targetVersion="0_1" />
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" classInternalId="3" ascendancyInternalId="Duelist1" nodes="50986" />
      </Tree>
    </PathOfBuilding>`;
    const duelistFromSpec = xmlToBuild(duelistSpecXml);
    expect(duelistFromSpec.game).toBe('poe2');
    expect(duelistFromSpec.classId).toBe('Duelist');
    expect(duelistFromSpec.ascendancyId).toBe('Master at Arms');
  });

  it('binds desktop PoB2 <ItemSet> Jewel slots into tree.socketedJewels without polluting equipped', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="44683,32671,53779,26725">
      <Sockets>
        <Socket nodeId="26725" itemId="3" />
      </Sockets>
    </Spec>
  </Tree>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Time-Lost Ruby
Time-Lost Ruby
Implicits: 0
+15 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Sapphire
Sapphire
Implicits: 0
12% increased Spell Damage
    </Item>
    <Item id="3">
Rarity: RARE
Socket Precedence Emerald
Emerald
Implicits: 0
10% increased Attack Speed
    </Item>
    <Item id="4">
Rarity: RARE
Synthetic Dagger
Glass Shank
Implicits: 0
+10 to Dexterity
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="4" />
      <Slot name="Jewel 32671" itemId="1" />
      <Slot name="Jewel Socket 53779" itemId="2" />
      <Slot name="Jewel 26725" itemId="1" />
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const build = xmlToBuild(xml);
    expect(build.equipped['Weapon 1']).toBe('imp_item_4');
    expect(Object.keys(build.equipped)).toEqual(['Weapon 1']);
    expect(build.tree.socketedJewels).toEqual({
      26725: 'imp_item_3', // <Spec><Sockets> keeps precedence
      32671: 'imp_item_1',
      53779: 'imp_item_2',
    });
  });

  it('keeps PoE 1 Duelist and Shadow XMLs cleanly routed to poe1', () => {
    const poe1Duelist = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" className="Duelist" ascendClassName="Slayer" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="4" ascendClassId="1" nodes="50986" /></Tree>
</PathOfBuilding>`);
    expect(poe1Duelist.game).toBe('poe1');
    expect(poe1Duelist.classId).toBe('Duelist');
    expect(poe1Duelist.ascendancyId).toBe('Slayer');

    const poe1Shadow = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="6" ascendClassId="1" nodes="44683" /></Tree>
</PathOfBuilding>`);
    expect(poe1Shadow.game).toBe('poe1');
    expect(poe1Shadow.classId).toBe('Shadow');
    expect(poe1Shadow.ascendancyId).toBe('Assassin');
  });
});

describe('Issue #35: characterImporter & wegameImporter PoE 2 1.0 jewel sockets, aliases & inference', () => {
  const ASSASSIN_NODES = [1053, 11312, 12799, 25344, 43404, 49159];

  it('binds PoE 2 1.0 character JSON jewels at indices 50 & 51 and infers Shadow/Assassin when class is missing', () => {
    const build = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticShadow',
          class: 'UnknownFutureClass',
          level: 94,
          passives: {
            hashes: [54447, 44683, ...ASSASSIN_NODES, 53779, 32671],
          },
          jewels: [
            {
              id: 'jewel-50',
              name: 'Synthetic Jewel 50',
              baseType: 'Emerald',
              inventoryId: 'PassiveJewels',
              frameType: 2,
              x: 50,
              explicitMods: ['10% increased Attack Damage'],
            },
            {
              id: 'jewel-51',
              name: 'Synthetic Jewel 51',
              baseType: 'Time-Lost Sapphire',
              inventoryId: 'PassiveJewels',
              frameType: 2,
              x: 51,
              explicitMods: ['12% increased Spell Damage'],
            },
          ],
        },
      },
    });

    expect(build.classId).toBe('Shadow');
    expect(build.ascendancyId).toBe('Assassin');
    expect(build.tree.allocatedNodeIds).toContain(44683);
    expect(build.tree.allocatedNodeIds).not.toContain(54447);
    expect(build.tree.socketedJewels?.[53779]).toBe('ggg_jewel-50');
    expect(build.tree.socketedJewels?.[32671]).toBe('ggg_jewel-51');
  });

  it.each([
    ['暗影', 'Shadow', ''],
    ['暗影刺客', 'Shadow', ''],
    ['影武者', 'Shadow', ''],
    ['刺客', 'Shadow', 'Assassin'],
    ['潜行者', 'Shadow', 'Infiltrator'],
    ['潜入者', 'Shadow', 'Infiltrator'],
    ['决斗者', 'Duelist', ''],
    ['武器大师', 'Duelist', 'Master at Arms'],
    ['骑士', 'Duelist', 'Knight'],
    ['德鲁伊', 'Druid', ''],
    ['神谕者', 'Druid', 'Oracle'],
    ['萨满', 'Druid', 'Shaman'],
  ] as const)('recognizes PoE 2 1.0 CN alias %s in characterImporter', (alias, expectedClass, expectedAsc) => {
    const build = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'AliasHero',
          class: alias,
          level: 85,
        },
      },
    });
    expect(build.classId).toBe(expectedClass);
    expect(build.ascendancyId).toBe(expectedAsc);
  });

  it('binds WeGame PassiveJewel_50/51, infers Shadow/Assassin, and normalizes Chinese Time-Lost Jewel mods', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: {
        role: {
          name: 'SyntheticWeGameShadow',
          level: 93,
          class_name: '',
        },
      },
      talentTree: {
        talent_tree: {
          hashes: [54447, 44683, ...ASSASSIN_NODES, 53779, 32671],
        },
      },
      jewels: {
        jewel_data: JSON.stringify([
          {
            socket_id: 'PassiveJewel_50',
            socket_name: '珠宝插槽50',
            jewel: {
              id: 'wg_j50',
              display_name: '合成失落红玉',
              name: '失落的红玉',
              rarity: 2,
              mod_descriptions: [
                {
                  type: 0,
                  values: [
                    '范围内的小型天赋同时提供 获得的生命药剂充能提高 9%',
                    '范围内的核心天赋同时提供 沙盘的效果区域提高 4%',
                  ],
                },
              ],
            },
          },
          {
            socket_id: 'PassiveJewel_51',
            socket_name: '珠宝插槽51',
            jewel: {
              id: 'wg_j51',
              display_name: '合成失落翡翠',
              name: '失落的翡翠',
              rarity: 2,
              mod_descriptions: [
                {
                  type: 0,
                  values: [
                    '獲得的生命藥劑充能提高 9%',
                    '沙盤的效果區域提高 4%',
                  ],
                },
              ],
            },
          },
        ]),
      },
    });

    expect(build.classId).toBe('Shadow');
    expect(build.ascendancyId).toBe('Assassin');
    expect(build.tree.allocatedNodeIds).toContain(44683);
    expect(build.tree.allocatedNodeIds).not.toContain(54447);

    const jewel50Id = build.tree.socketedJewels?.[53779];
    const jewel51Id = build.tree.socketedJewels?.[32671];
    expect(jewel50Id).toBe('wg_jewel_wg_j50');
    expect(jewel51Id).toBe('wg_jewel_wg_j51');

    expect(build.items[jewel50Id!]?.explicits).toEqual([
      'Small Passive Skills in Radius also grant 9% increased Life Flask Charges gained',
      'Notable Passive Skills in Radius also grant Sand Disks have 4% increased Area of Effect',
    ]);
    expect(build.items[jewel51Id!]?.explicits).toEqual([
      '9% increased Life Flask Charges gained',
      'Sand Disks have 4% increased Area of Effect',
    ]);
  });
});
