import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, CharacterClassDef, PassiveTreeData } from '@webpob/core';
import {
  getClassesForGame,
  getTreeForGame,
  hydrateCompactTree,
  registerClassesData,
  registerTreeData,
  setLatestTreeVersion,
  type CompactTreePayload,
} from '@webpob/data';
import { toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import { xmlToBuild } from '../pobCode.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';
import { parseMaxrollPoe2Planner } from './maxrollPlannerImporter.js';
import {
  POE2_ALL_ASCENDANCY_META,
  POE2_V1_JEWEL_SLOTS,
} from './exportMetadata.js';

const readPublicJson = <T>(fileName: string): T =>
  JSON.parse(
    fs.readFileSync(
      new URL(`../../../../apps/web/public/data/${fileName}`, import.meta.url),
      'utf8',
    ),
  ) as T;

const POE2_V1_JEWEL_SLOT_SET = new Set<number>(POE2_V1_JEWEL_SLOTS);
const POE2_SPECIAL_JEWEL_SOCKETS = new Set<number>([17788, 11184, 3367, ...POE2_V1_JEWEL_SLOTS]);

const MAXROLL_CLASS_BY_ID: Readonly<Record<string, string>> = {
  Warrior: 'StrFourb',
  Sorceress: 'IntFourb',
  Huntress: 'DexFourb',
  Mercenary: 'StrDexFourb',
  Monk: 'DexIntFourb',
  Druid: 'StrIntFourb',
  Witch: 'IntFour',
  Ranger: 'DexFour',
  Duelist: 'StrDexFour',
  Shadow: 'DexIntFour',
};

export interface Poe2TopologyInvariantOptions {
  expectAllJewelsBound?: boolean;
}

/**
 * Reusable PoE 2 passive-tree & import topology invariant guard.
 * Verifies class/ascendancy consistency, start-node hygiene, jewel socket binding,
 * and multi-choice ascendancy variant resolution.
 */
export function assertPoe2TreeTopologyInvariants(
  build: Build,
  tree: PassiveTreeData,
  classes: readonly CharacterClassDef[],
  opts?: Poe2TopologyInvariantOptions,
): void {
  expect(build.game).toBe('poe2');

  // 1. Class & ascendancy validity
  const classDef = classes.find((c) => c.id === build.classId);
  expect(classDef, `classId "${build.classId}" must exist in classes`).toBeDefined();
  if (build.ascendancyId) {
    expect(
      classDef!.ascendancies.some((a) => a.id === build.ascendancyId),
      `ascendancyId "${build.ascendancyId}" must belong to class "${build.classId}"`,
    ).toBe(true);
  }

  // 2. Collect all allocated nodes across shared + weapon sets 1/2/3
  const allAllocatedIds = [
    ...build.tree.allocatedNodeIds,
    ...build.tree.weaponSet1NodeIds,
    ...build.tree.weaponSet2NodeIds,
    ...(build.tree.weaponSet3NodeIds ?? []),
  ];
  const allAllocatedSet = new Set<number>(allAllocatedIds);

  // 3. Every allocated ascendancy node matches build.ascendancyId (never empty!)
  for (const nodeId of allAllocatedSet) {
    const node = tree.nodes[nodeId];
    if (!node) continue;
    if (node.ascendancyId) {
      expect(
        build.ascendancyId,
        `allocated ascendancy node ${nodeId} (${node.ascendancyId}) requires non-empty build.ascendancyId`,
      ).not.toBe('');
      // Abyssal Lich shares Lich's canonical ascendancy subtree nodes after canonicalization.
      const matchesAscendancy =
        node.ascendancyId === build.ascendancyId ||
        (build.ascendancyId === 'Abyssal Lich' && node.ascendancyId === 'Lich');
      expect(
        matchesAscendancy,
        `allocated ascendancy node ${nodeId} belongs to ${node.ascendancyId} but build has ${build.ascendancyId}`,
      ).toBe(true);
    }
  }

  // 4. Every allocated classStartId node is either the resolved class start OR connected to an allocated neighbor
  const expectedStartNodeId = tree.classStartNodeIds[build.classId];
  for (const nodeId of allAllocatedSet) {
    const node = tree.nodes[nodeId];
    if (!node?.classStartId) continue;
    if (nodeId === expectedStartNodeId) continue;
    const connected = node.adjacent.some((adj) => allAllocatedSet.has(adj));
    expect(
      connected,
      `stray disconnected foreign classStart node ${nodeId} (${node.classStartId}) found on ${build.classId}/${build.ascendancyId}`,
    ).toBe(true);
  }

  // 5. Socketed jewels point to existing items, target valid jewel sockets, and never pollute build.equipped
  const equippedItemIds = new Set(Object.values(build.equipped).filter(Boolean));
  const socketedEntries = Object.entries(build.tree.socketedJewels ?? {});
  for (const [rawNodeId, itemId] of socketedEntries) {
    const nodeId = Number(rawNodeId);
    expect(
      build.items[itemId],
      `socketedJewels[${nodeId}] -> "${itemId}" must exist in build.items`,
    ).toBeDefined();
    const node = tree.nodes[nodeId];
    const isValidSocket = node?.kind === 'jewel' || POE2_SPECIAL_JEWEL_SOCKETS.has(nodeId);
    expect(
      isValidSocket,
      `socketedJewels target node ${nodeId} must be a valid jewel or special socket`,
    ).toBe(true);
    expect(
      equippedItemIds.has(itemId),
      `socketed jewel item "${itemId}" must NEVER appear in build.equipped`,
    ).toBe(false);
  }

  if (opts?.expectAllJewelsBound) {
    const jewelItems = Object.values(build.items).filter(
      (item) => item.slotType === 'Any' && !equippedItemIds.has(item.id),
    );
    const allocatedJewelSockets = [...allAllocatedSet].filter(
      (id) => tree.nodes[id]?.kind === 'jewel' || POE2_SPECIAL_JEWEL_SOCKETS.has(id),
    );
    if (allocatedJewelSockets.length >= jewelItems.length) {
      expect(socketedEntries.length).toBe(jewelItems.length);
    }
  }

  // 6. Multi-choice ascendancy nodes with masteryEffects[id] point to a valid variantEffect and have no redundant nodeOverrides[id]
  for (const [rawNodeId, effectVal] of Object.entries(build.tree.masteryEffects ?? {})) {
    const nodeId = Number(rawNodeId);
    const node = tree.nodes[nodeId];
    if (!node?.variantEffects?.length) continue;
    const matched = node.variantEffects.some((eff) => String(eff.id) === effectVal);
    expect(
      matched,
      `masteryEffects[${nodeId}]="${effectVal}" must match a valid variantEffect on ${node.name.en}`,
    ).toBe(true);
    expect(
      build.tree.nodeOverrides?.[nodeId],
      `variant node ${nodeId} (${node.name.en}) with resolved masteryEffects[${nodeId}]="${effectVal}" must not retain redundant nodeOverrides[${nodeId}]`,
    ).toBeUndefined();
  }
}

let tree10: PassiveTreeData;
let poe2Classes: CharacterClassDef[];

beforeAll(() => {
  registerClassesData('poe2', readPublicJson('poe2-classes.json'));
  for (const version of ['0_5', '1_0'] as const) {
    registerTreeData(
      hydrateCompactTree(readPublicJson<CompactTreePayload>(`poe2-tree-${version}.json`)),
    );
  }
  setLatestTreeVersion('poe2', '1_0');
  tree10 = getTreeForGame('poe2', '1_0');
  poe2Classes = getClassesForGame('poe2');
});

function pickRealAscendancyNodes(ascendancyId: string, limit = 4): number[] {
  return Object.values(tree10.nodes)
    .filter((n) => n.ascendancyId === ascendancyId)
    .map((n) => n.id)
    .sort((a, b) => a - b)
    .slice(0, limit);
}

describe('PoE 2 1.0 full 10 classes × 27 ascendancies import & topology matrix', () => {
  it('covers all 10 classes and 27 ascendancies across xmlToBuild, WeGame, Character JSON, and Maxroll', () => {
    expect(poe2Classes).toHaveLength(10);
    const allPairs = poe2Classes.flatMap((cls) =>
      cls.ascendancies.map((asc) => ({ classId: cls.id, ascendancyId: asc.id })),
    );
    expect(allPairs).toHaveLength(27);

    const sorcStartId = tree10.classStartNodeIds['Sorceress']!;
    expect(sorcStartId).toBe(54447);

    for (const { classId, ascendancyId } of allPairs) {
      const classStartId = tree10.classStartNodeIds[classId]!;
      expect(classStartId, `missing start node for ${classId}`).toBeGreaterThan(0);
      const ascNodes = pickRealAscendancyNodes(ascendancyId, 4);
      expect(ascNodes.length, `expected real ascendancy nodes for ${ascendancyId}`).toBeGreaterThan(0);

      const isSorcHub = classStartId === sorcStartId; // Sorceress & Witch share 54447

      // 1. xmlToBuild: dirty fallback XML (className="Sorceress" ascendClassName="" + stray 54447 + classStart + ascNodes)
      const xmlNodes = [...new Set([sorcStartId, classStartId, ...ascNodes])];
      const dirtyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Sorceress" ascendClassName="" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="${xmlNodes.join(',')}" />
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1" /></Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
</PathOfBuilding2>`;
      const fromXml = xmlToBuild(dirtyXml);
      expect(fromXml.classId, `xmlToBuild classId for ${classId}/${ascendancyId}`).toBe(classId);
      expect(fromXml.ascendancyId, `xmlToBuild ascendancyId for ${classId}/${ascendancyId}`).toBe(ascendancyId);
      expect(fromXml.tree.allocatedNodeIds).toContain(classStartId);
      if (!isSorcHub) {
        expect(
          fromXml.tree.allocatedNodeIds,
          `xmlToBuild must prune stray 54447 for ${classId}/${ascendancyId}`,
        ).not.toContain(sorcStartId);
      }
      assertPoe2TreeTopologyInvariants(fromXml, tree10, poe2Classes);

      // 2. parseWeGamePoe2Build: missing/unknown class_name + stray 54447 + classStart + ascNodes
      const fromWeGame = parseWeGamePoe2Build({
        roleInfo: {
          role: {
            name: `SyntheticWG_${classId}_${ascendancyId}`.replace(/\s+/g, '_'),
            level: 91,
            class_name: '',
          },
        },
        talentTree: {
          talent_tree: {
            hashes: xmlNodes,
          },
        },
      });
      expect(fromWeGame.classId, `WeGame classId for ${classId}/${ascendancyId}`).toBe(classId);
      expect(fromWeGame.ascendancyId, `WeGame ascendancyId for ${classId}/${ascendancyId}`).toBe(ascendancyId);
      if (!isSorcHub) {
        expect(fromWeGame.tree.allocatedNodeIds).not.toContain(sorcStartId);
      }
      assertPoe2TreeTopologyInvariants(fromWeGame, tree10, poe2Classes);

      // 3. parseCharacterJsonToBuild: unknown class + stray 54447 + classStart + ascNodes
      const fromChar = parseCharacterJsonToBuild({
        game: 'poe2',
        itemsJson: {
          character: {
            name: `SyntheticChar_${classId}_${ascendancyId}`.replace(/\s+/g, '_'),
            class: 'UnknownFutureClass',
            level: 93,
            passives: {
              hashes: xmlNodes,
            },
          },
        },
      });
      expect(fromChar.classId, `CharacterJSON classId for ${classId}/${ascendancyId}`).toBe(classId);
      expect(fromChar.ascendancyId, `CharacterJSON ascendancyId for ${classId}/${ascendancyId}`).toBe(ascendancyId);
      if (!isSorcHub) {
        expect(fromChar.tree.allocatedNodeIds).not.toContain(sorcStartId);
      }
      assertPoe2TreeTopologyInvariants(fromChar, tree10, poe2Classes);

      // 4. parseMaxrollPoe2Planner: official Maxroll class + internal ascendancy ID (including Duelist1/2, Shadow1/2)
      const maxrollClass = MAXROLL_CLASS_BY_ID[classId];
      const ascMeta = POE2_ALL_ASCENDANCY_META[ascendancyId];
      expect(maxrollClass, `missing Maxroll class key for ${classId}`).toBeDefined();
      expect(ascMeta, `missing ascendancy meta for ${ascendancyId}`).toBeDefined();
      const fromMaxroll = parseMaxrollPoe2Planner({
        id: `synth_${classId}_${ascMeta!.internalId}`.toLowerCase(),
        name: `Synthetic Maxroll ${classId} ${ascendancyId}`,
        game: 'poe2',
        class: maxrollClass,
        data: {
          activeProfile: 0,
          profiles: [
            {
              name: 'Default',
              class: maxrollClass,
              ascendancy: ascMeta!.internalId,
              level: 90,
              passives: {
                active: 0,
                variants: [
                  {
                    name: 'Main',
                    history: [classStartId, ...ascNodes],
                  },
                ],
              },
            },
          ],
        },
      });
      expect(fromMaxroll.classId, `Maxroll classId for ${classId}/${ascendancyId}`).toBe(classId);
      expect(fromMaxroll.ascendancyId, `Maxroll ascendancyId for ${classId}/${ascendancyId}`).toBe(ascendancyId);
      assertPoe2TreeTopologyInvariants(fromMaxroll, tree10, poe2Classes);
    }
  });
});

describe('PoE 2 1.0 full 68 jewel socket indices (0..67) binding matrix', () => {
  it('covers every kind === "jewel" node in poe2-tree-1_0.json inside POE2_V1_JEWEL_SLOTS', () => {
    expect(POE2_V1_JEWEL_SLOTS).toHaveLength(68);
    expect(POE2_V1_JEWEL_SLOT_SET.size).toBe(68);

    const treeJewelNodeIds = Object.values(tree10.nodes)
      .filter((n) => n.kind === 'jewel')
      .map((n) => n.id);
    expect(treeJewelNodeIds.length).toBeGreaterThan(0);

    for (const nodeId of treeJewelNodeIds) {
      expect(
        POE2_V1_JEWEL_SLOT_SET.has(nodeId),
        `tree jewel node ${nodeId} must be present in POE2_V1_JEWEL_SLOTS`,
      ).toBe(true);
    }
  });

  it('binds all 68 indices (0..67) cleanly through WeGame, Character JSON, and xmlToBuild', () => {
    // Use Witch/Lich because index 24 (17788, Crystalline Phylactery) is a Lich ascendancy jewel socket.
    const lichStart = tree10.classStartNodeIds['Witch']!;
    const allSlots = [...POE2_V1_JEWEL_SLOTS];

    // 1. parseCharacterJsonToBuild: all 68 jewels at x = 0..67 in one shot
    const charBuild = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticJewel68Char',
          class: 'Lich',
          level: 95,
          passives: {
            hashes: [lichStart, ...allSlots],
          },
          jewels: allSlots.map((_nodeId, idx) => ({
            id: `cj_${idx}`,
            name: `Synthetic Emerald ${idx}`,
            baseType: 'Emerald',
            inventoryId: 'PassiveJewels',
            frameType: 2,
            x: idx,
            explicitMods: [`+${idx + 1} to Dexterity`],
          })),
        },
      },
    });
    expect(Object.keys(charBuild.tree.socketedJewels ?? {})).toHaveLength(68);
    for (let idx = 0; idx < allSlots.length; idx++) {
      const nodeId = allSlots[idx]!;
      expect(charBuild.tree.socketedJewels?.[nodeId], `char x=${idx} -> node ${nodeId}`).toBe(`ggg_cj_${idx}`);
    }
    assertPoe2TreeTopologyInvariants(charBuild, tree10, poe2Classes, { expectAllJewelsBound: true });

    // 2. parseWeGamePoe2Build: all 68 PassiveJewel_<0..67>
    const wgBuild = parseWeGamePoe2Build({
      roleInfo: {
        role: {
          name: 'SyntheticJewel68WG',
          level: 95,
          class_name: '巫妖',
        },
      },
      talentTree: {
        talent_tree: {
          hashes: [lichStart, ...allSlots],
        },
      },
      jewels: {
        jewel_data: JSON.stringify(
          allSlots.map((_nodeId, idx) => ({
            socket_id: `PassiveJewel_${idx}`,
            socket_name: `珠宝插槽${idx}`,
            jewel: {
              id: `wgj_${idx}`,
              display_name: `合成翡翠${idx}`,
              name: '翡翠',
              rarity: 2,
              mod_descriptions: [{ type: 0, values: [`+${idx + 1} 敏捷`] }],
            },
          })),
        ),
      },
    });
    const treeKindJewelSlots = allSlots.filter((nodeId) => tree10.nodes[nodeId]?.kind === 'jewel');
    const overflowSpecialSlots = allSlots.filter((nodeId) => tree10.nodes[nodeId]?.kind !== 'jewel');
    expect(Object.keys(wgBuild.tree.socketedJewels ?? {})).toHaveLength(treeKindJewelSlots.length);
    for (let idx = 0; idx < allSlots.length; idx++) {
      const nodeId = allSlots[idx]!;
      const itemId = `wg_jewel_wgj_${idx}`;
      expect(wgBuild.items[itemId], `WeGame jewel item ${idx} created`).toBeDefined();
      if (tree10.nodes[nodeId]?.kind === 'jewel') {
        expect(wgBuild.tree.socketedJewels?.[nodeId], `WeGame PassiveJewel_${idx} -> ${nodeId}`).toBe(itemId);
      } else {
        // Special/overflow sockets preserve their non-radius mods via customMods
        expect(wgBuild.config.customMods).toContain(`+${idx + 1} to Dexterity`);
      }
    }
    expect(overflowSpecialSlots.length + treeKindJewelSlots.length).toBe(68);
    assertPoe2TreeTopologyInvariants(wgBuild, tree10, poe2Classes);

    // 3a. xmlToBuild via <ItemSet><Slot name="Jewel <nodeId>" itemId="..."/></ItemSet>
    const xmlItemsBlock = allSlots
      .map(
        (nodeId, idx) => `    <Item id="${idx + 1}">
Rarity: RARE
Synthetic Jewel ${nodeId}
Emerald
Implicits: 0
+${idx + 1} to Dexterity
    </Item>`,
      )
      .join('\n');
    const itemSetSlotsXml = allSlots
      .map((nodeId, idx) => `      <Slot name="Jewel ${nodeId}" itemId="${idx + 1}" />`)
      .join('\n');
    const xmlFromItemSet = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Witch" ascendClassName="Lich" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="${[lichStart, ...allSlots].join(',')}" />
  </Tree>
  <Items activeItemSet="1">
${xmlItemsBlock}
    <ItemSet id="1">
${itemSetSlotsXml}
    </ItemSet>
  </Items>
</PathOfBuilding2>`);
    expect(Object.keys(xmlFromItemSet.tree.socketedJewels ?? {})).toHaveLength(68);
    for (let idx = 0; idx < allSlots.length; idx++) {
      const nodeId = allSlots[idx]!;
      expect(xmlFromItemSet.tree.socketedJewels?.[nodeId]).toBe(`imp_item_${idx + 1}`);
    }
    assertPoe2TreeTopologyInvariants(xmlFromItemSet, tree10, poe2Classes, { expectAllJewelsBound: true });

    // 3b. xmlToBuild via <Spec><Sockets><Socket nodeId="..." itemId="..."/></Sockets></Spec>
    const specSocketsXml = allSlots
      .map((nodeId, idx) => `        <Socket nodeId="${nodeId}" itemId="${idx + 1}" />`)
      .join('\n');
    const xmlFromSockets = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Witch" ascendClassName="Lich" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="${[lichStart, ...allSlots].join(',')}">
      <Sockets>
${specSocketsXml}
      </Sockets>
    </Spec>
  </Tree>
  <Items activeItemSet="1">
${xmlItemsBlock}
    <ItemSet id="1" />
  </Items>
</PathOfBuilding2>`);
    expect(Object.keys(xmlFromSockets.tree.socketedJewels ?? {})).toHaveLength(68);
    for (let idx = 0; idx < allSlots.length; idx++) {
      const nodeId = allSlots[idx]!;
      expect(xmlFromSockets.tree.socketedJewels?.[nodeId]).toBe(`imp_item_${idx + 1}`);
    }
    assertPoe2TreeTopologyInvariants(xmlFromSockets, tree10, poe2Classes, { expectAllJewelsBound: true });
  });
});

describe('PoE 2 1.0 multi-choice ascendancy <Override dn="..."> matrix (EN / ZH-CN / ZH-TW)', () => {
  it('resolves every variant option on every multi-choice node in xmlToBuild and WeGame and clears redundant nodeOverrides', () => {
    const variantNodes = Object.values(tree10.nodes)
      .filter((n) => (n.variantEffects?.length ?? 0) > 0)
      .sort((a, b) => a.id - b.id);
    // PoE 2 1.0 ships >= 13 multi-choice ascendancy nodes (15 in current 1.0 data)
    expect(variantNodes.length).toBeGreaterThanOrEqual(13);

    const ascToClass = new Map<string, string>();
    for (const cls of poe2Classes) {
      for (const asc of cls.ascendancies) {
        ascToClass.set(asc.id, cls.id);
      }
    }

    let totalOptionLocaleCases = 0;
    for (const node of variantNodes) {
      const ascendancyId = node.ascendancyId ?? 'None';
      const classId = (node.ascendancyId ? ascToClass.get(node.ascendancyId) : undefined) ?? 'Sorceress';
      const startId = tree10.classStartNodeIds[classId]!;

      for (const effect of node.variantEffects!) {
        const localeCases: Array<{
          label: string;
          dn: string;
          stats: string[];
        }> = [
          { label: 'en', dn: effect.name.en, stats: effect.stats },
          ...(effect.name.zh
            ? [{ label: 'zh-CN', dn: effect.name.zh, stats: effect.statsZh ?? effect.stats }]
            : []),
          ...(effect.name.zhTw
            ? [{ label: 'zh-TW', dn: effect.name.zhTw, stats: effect.statsZhTw ?? effect.statsZh ?? effect.stats }]
            : []),
        ];

        for (const lc of localeCases) {
          totalOptionLocaleCases++;
          const escapeXmlText = (s: string) =>
            s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

          // 1. xmlToBuild with <Override nodeId="..." dn="...">stats</Override>
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="${classId}" ascendClassName="${ascendancyId}" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="${startId},${node.id}">
      <Overrides>
        <Override nodeId="${node.id}" dn="${escapeXmlText(lc.dn)}">
${lc.stats.map((line) => `          ${escapeXmlText(line)}`).join('\n')}
        </Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
          const fromXml = xmlToBuild(xml);
          expect(
            fromXml.tree.masteryEffects[node.id],
            `xmlToBuild node ${node.id} (${node.name.en}) variant ${effect.id} [${lc.label}: "${lc.dn}"]`,
          ).toBe(String(effect.id));
          expect(
            fromXml.tree.nodeOverrides?.[node.id],
            `xmlToBuild redundant nodeOverrides[${node.id}] must be removed`,
          ).toBeUndefined();
          assertPoe2TreeTopologyInvariants(fromXml, tree10, poe2Classes);

          // 2. parseWeGamePoe2Build with skill_overrides[id] = { name, stats }
          const fromWeGame = parseWeGamePoe2Build({
            roleInfo: {
              role: { name: 'SyntheticVariantWG', level: 90, class_name: node.ascendancyId ?? classId },
            },
            talentTree: {
              talent_tree: {
                hashes: [startId, node.id],
                skill_overrides: {
                  [String(node.id)]: {
                    name: lc.dn,
                    stats: lc.stats,
                  },
                },
              },
            },
          });
          expect(
            fromWeGame.tree.masteryEffects[node.id],
            `WeGame node ${node.id} (${node.name.en}) variant ${effect.id} [${lc.label}: "${lc.dn}"]`,
          ).toBe(String(effect.id));
          expect(
            fromWeGame.tree.nodeOverrides?.[node.id],
            `WeGame redundant nodeOverrides[${node.id}] must be omitted`,
          ).toBeUndefined();
          assertPoe2TreeTopologyInvariants(fromWeGame, tree10, poe2Classes);
        }
      }
    }
    expect(totalOptionLocaleCases).toBeGreaterThanOrEqual(90);
  });

  it('specifically resolves node 11312 (Into the Shadows / 遁入暗影) for 无踪幽影 / 無蹤幽影 / 靈巧幽影 / Elusive Shade and stats fallback', () => {
    const node = tree10.nodes[11312]!;
    expect(node.name.en).toBe('Into the Shadows');
    const elusiveShade = node.variantEffects!.find((e) => e.name.zh === '无踪幽影')!;
    expect(elusiveShade).toBeDefined();
    expect(toSimplifiedZh('無蹤幽影')).toBe('无踪幽影');
    expect(toTraditionalZh('无踪幽影')).toBeTruthy();

    const cases: Array<{ label: string; dn: string; body: string }> = [
      { label: 'zh-CN dn only', dn: '无踪幽影', body: '' },
      { label: 'zh-TW converted dn only (無蹤幽影)', dn: '無蹤幽影', body: '' },
      { label: 'official zh-TW dn (靈巧幽影)', dn: '靈巧幽影', body: '' },
      { label: 'official EN dn (Elusive Shade)', dn: 'Elusive Shade', body: '' },
      {
        label: 'custom dn ("Shadowless") with unique EN stat fallback',
        dn: 'Shadowless',
        body: 'Deflect all Hits while in Stealth',
      },
      {
        label: 'custom dn ("Shadowless") with unique Traditional ZH stat fallback',
        dn: 'Shadowless',
        body: '潛行時偏斜所有擊中',
      },
    ];

    for (const c of cases) {
      const overrideTag = c.body
        ? `<Override nodeId="11312" dn="${c.dn}">${c.body}</Override>`
        : `<Override nodeId="11312" dn="${c.dn}" />`;
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="44683,1053,11312">
      <Overrides>${overrideTag}</Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
      const build = xmlToBuild(xml);
      expect(build.tree.masteryEffects[11312], `xmlToBuild ${c.label}`).toBe(String(elusiveShade.id));
      expect(build.tree.nodeOverrides, `xmlToBuild ${c.label} clears empty nodeOverrides`).toBeUndefined();
      assertPoe2TreeTopologyInvariants(build, tree10, poe2Classes);

      const wgBuild = parseWeGamePoe2Build({
        roleInfo: { role: { name: 'SyntheticShadow11312', level: 92, class_name: '刺客' } },
        talentTree: {
          talent_tree: {
            hashes: [44683, 1053, 11312],
            skill_overrides: {
              '11312': {
                name: c.dn,
                ...(c.body ? { stats: [c.body] } : {}),
              },
            },
          },
        },
      });
      expect(wgBuild.tree.masteryEffects[11312], `WeGame ${c.label}`).toBe(String(elusiveShade.id));
      expect(wgBuild.tree.nodeOverrides?.[11312], `WeGame ${c.label} omits nodeOverrides[11312]`).toBeUndefined();
      assertPoe2TreeTopologyInvariants(wgBuild, tree10, poe2Classes);
    }
  });

  it('preserves non-variant custom <Override>, refuses ambiguous stats-only override, and leaves PoE 1 / cold imports untouched', () => {
    // 1. Non-variant override (e.g. Timeless Jewel) stays intact while variant override on 11312 is consumed
    const mixedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="44683,1053,11312,2134">
      <Overrides>
        <Override nodeId="11312" dn="無蹤幽影" />
        <Override nodeId="2134" dn="Timeless Custom Notable">
          +25 to Dexterity
        </Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
    const mixed = xmlToBuild(mixedXml);
    expect(mixed.tree.masteryEffects[11312]).toBe('7897');
    expect(mixed.tree.nodeOverrides?.[11312]).toBeUndefined();
    expect(mixed.tree.nodeOverrides?.[2134]).toEqual({
      name: 'Timeless Custom Notable',
      stats: ['+25 to Dexterity'],
    });
    assertPoe2TreeTopologyInvariants(mixed, tree10, poe2Classes);

    // 2. Ambiguous stats-only override (shared stat line across both variants of 11312) must NOT guess
    const ambiguousXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="44683,1053,11312">
      <Overrides>
        <Override nodeId="11312">Grants Skill: Into The Shadows</Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
    const ambiguous = xmlToBuild(ambiguousXml);
    expect(ambiguous.tree.masteryEffects[11312]).toBeUndefined();
    expect(ambiguous.tree.nodeOverrides?.[11312]?.stats).toEqual(['Grants Skill: Into The Shadows']);

    // 3. PoE 1 <Override> (Tattoo/Runegraft) remains 100% untouched
    const poe1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" nodes="44683,11312">
      <Overrides>
        <Override nodeId="11312" dn="Tattoo of the Ramako Makanga">
          +1 to Maximum Frenzy Charges
        </Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding>`;
    const poe1Build = xmlToBuild(poe1Xml);
    expect(poe1Build.game).toBe('poe1');
    expect(poe1Build.tree.masteryEffects[11312]).toBeUndefined();
    expect(poe1Build.tree.nodeOverrides?.[11312]).toEqual({
      name: 'Tattoo of the Ramako Makanga',
      stats: ['+1 to Maximum Frenzy Charges'],
    });

    // 4. Cold import (unhydrated minimal tree) preserves raw <Override> without dropping it
    registerTreeData({ ...tree10, nodes: {}, isOfficialFull: false });
    try {
      const coldBuild = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="44683,11312">
      <Overrides>
        <Override nodeId="11312" dn="无踪幽影">
          潜行时偏斜所有击中
        </Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`);
      expect(coldBuild.tree.masteryEffects[11312]).toBeUndefined();
      expect(coldBuild.tree.nodeOverrides?.[11312]).toEqual({
        name: '无踪幽影',
        stats: ['潜行时偏斜所有击中'],
      });
    } finally {
      registerTreeData(tree10);
    }
  });
});

describe('Combined Dirty 1.0 Shadow/Assassin + Controlled Metamorphosis + Time-Lost Emerald regression', () => {
  it('recovers class/ascendancy, prunes 54447, resolves 11312 variant, binds both jewels, and preserves ring notables', () => {
    const shadowCoNodes = [12925, 30634, 36479, 48198];
    const assassinNodes = [1053, 11312, 12799, 25344, 43404, 49159];
    const ringNotables = [2134, 29527];
    const jewelSockets = [32671, 53779];
    const allNodes = [
      54447, // stray Sorceress fallback start node
      44683, // Shadow start node
      ...shadowCoNodes,
      ...assassinNodes,
      ...ringNotables,
      ...jewelSockets,
    ];

    const dirtyCombinedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="96" className="Sorceress" ascendClassName="" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Endgame Shadow" treeVersion="1_0" nodes="${allNodes.join(',')}">
      <Overrides>
        <Override nodeId="11312" dn="无踪幽影">
          潜行时偏斜所有击中
          赋予技能：遁入暗影
        </Override>
      </Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1" /></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Controlled Metamorphosis
Diamond
Radius: Medium-Large
Implicits: 0
Only affects Passives in Medium-Large Ring
Passives in Radius can be Allocated without being connected to your tree
-12% to all Elemental Resistances
    </Item>
    <Item id="2">
Rarity: RARE
Synthetic Time-Lost Emerald
Time-Lost Emerald
Radius: Medium
Implicits: 0
Small Passive Skills in Radius also grant 4% increased Attack Speed
Notable Passive Skills in Radius also grant 12% increased Critical Hit Chance
    </Item>
    <Item id="3">
Rarity: RARE
Synthetic Assassin Dagger
Glass Shank
Implicits: 0
+20 to Dexterity
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="3" />
      <Slot name="Jewel 32671" itemId="1" />
      <Slot name="Jewel 53779" itemId="2" />
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const build = xmlToBuild(dirtyCombinedXml);

    // Core identity & pruning
    expect(build.classId).toBe('Shadow');
    expect(build.ascendancyId).toBe('Assassin');
    expect(build.tree.allocatedNodeIds).toContain(44683);
    expect(build.tree.allocatedNodeIds).not.toContain(54447);

    // Shadow node.co nodes, Assassin nodes, and Controlled Metamorphosis ring notables preserved
    for (const id of [...shadowCoNodes, ...assassinNodes, ...ringNotables, ...jewelSockets]) {
      expect(build.tree.allocatedNodeIds, `node ${id} must remain allocated`).toContain(id);
    }

    // Multi-choice ascendancy node 11312 resolved cleanly and redundant Override cleared
    expect(build.tree.masteryEffects[11312]).toBe('7897');
    expect(build.tree.nodeOverrides).toBeUndefined();

    // Both jewels bound to their exact 1.0 sockets without polluting equipped
    expect(build.tree.socketedJewels).toEqual({
      32671: 'imp_item_1',
      53779: 'imp_item_2',
    });
    expect(build.items['imp_item_1']?.name).toBe('Controlled Metamorphosis');
    expect(build.items['imp_item_2']?.baseName).toBe('Time-Lost Emerald');
    expect(build.equipped).toEqual({ 'Weapon 1': 'imp_item_3' });

    // Full topology invariant gate
    assertPoe2TreeTopologyInvariants(build, tree10, poe2Classes, { expectAllJewelsBound: true });
  });

  it('prefers Abyssal Lich over Lich when shared Lich nodes outnumber Abyssal Lich shadow nodes across all importers', () => {
    const abyssalShadows = Object.values(tree10.nodes)
      .filter((n) => n.ascendancyId === 'Abyssal Lich' && n.shadowOfNodeId !== undefined)
      .slice(0, 2)
      .map((n) => n.id);
    expect(abyssalShadows).toHaveLength(2);
    // Realistic Abyssal Lich build: 4 shared Lich nodes (incl. ascendancy hub 23710) + 2 Abyssal Lich shadow nodes
    const mixedNodes = [54447, 23710, 28431, 33570, 58932, ...abyssalShadows];

    const fromXml = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Witch" ascendClassName="" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" nodes="${mixedNodes.join(',')}" /></Tree>
</PathOfBuilding2>`);
    expect(fromXml.classId).toBe('Witch');
    expect(fromXml.ascendancyId).toBe('Abyssal Lich');
    assertPoe2TreeTopologyInvariants(fromXml, tree10, poe2Classes);

    const fromWeGame = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'SyntheticAbyssalMixed', level: 92, class_name: 'UnknownClass' } },
      talentTree: { talent_tree: { hashes: mixedNodes } },
    });
    expect(fromWeGame.classId).toBe('Witch');
    expect(fromWeGame.ascendancyId).toBe('Abyssal Lich');
    assertPoe2TreeTopologyInvariants(fromWeGame, tree10, poe2Classes);

    const fromChar = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticAbyssalMixedChar',
          class: 'UnknownClass',
          level: 92,
          passives: { hashes: mixedNodes },
        },
      },
    });
    expect(fromChar.classId).toBe('Witch');
    expect(fromChar.ascendancyId).toBe('Abyssal Lich');
    assertPoe2TreeTopologyInvariants(fromChar, tree10, poe2Classes);
  });

  it('disambiguates duplicate-name 15622, localized 11312, and multiline 57008/60964 across characterImporter, pobCode, and wegameImporter', () => {
    const forgeNode = tree10.nodes[15622]!;
    const secondForge = forgeNode.variantEffects![1]!;
    expect(secondForge).toBeDefined();

    // 1. characterImporter: ID-first + duplicate-name stat disambiguation on 15622 + Traditional ZH 11312
    const charById = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticCharOverrides',
          class: 'Infiltrator',
          level: 92,
          passives: {
            hashes: [44683, 15622, 11312],
            skill_overrides: {
              '15622': { id: String(secondForge.id), name: secondForge.name.en, stats: [] },
              '11312': { name: '無蹤幽影', stats: [] },
            },
          },
        },
      },
    });
    expect(charById.tree.masteryEffects[15622]).toBe(String(secondForge.id));
    expect(charById.tree.masteryEffects[11312]).toBe('7897');

    const charByStats = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticCharOverridesStats',
          class: 'Infiltrator',
          level: 92,
          passives: {
            hashes: [44683, 15622],
            skill_overrides: {
              '15622': { name: secondForge.name.en, stats: secondForge.stats },
            },
          },
        },
      },
    });
    expect(charByStats.tree.masteryEffects[15622]).toBe(String(secondForge.id));

    // 2. Multiline embedded-newline stat fallback on 57008 / 60964 (Restraint) across all 3 importers
    const restraintNode = tree10.nodes[57008]!;
    const restraintEffect = restraintNode.variantEffects!.find((e) => e.id === 60964)!;
    expect(restraintEffect).toBeDefined();
    const splitLines = restraintEffect.stats.flatMap((s) => s.split(/\r?\n/));

    const xmlRestraint = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Witch" ascendClassName="${restraintNode.ascendancyId ?? ''}" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" nodes="54447,57008">
      <Overrides>
        <Override nodeId="57008" dn="CustomAlias">
          ${splitLines.join('\n          ')}
        </Override>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`);
    expect(xmlRestraint.tree.masteryEffects[57008]).toBe('60964');
    expect(xmlRestraint.tree.nodeOverrides).toBeUndefined();

    const wgRestraint = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'SyntheticRestraintWG', level: 92, class_name: restraintNode.ascendancyId ?? 'Witch' } },
      talentTree: {
        talent_tree: {
          hashes: [54447, 57008],
          skill_overrides: {
            '57008': { name: 'CustomAlias', stats: splitLines },
          },
        },
      },
    });
    expect(wgRestraint.tree.masteryEffects[57008]).toBe('60964');
    expect(wgRestraint.tree.nodeOverrides?.[57008]).toBeUndefined();

    const charRestraint = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'SyntheticRestraintChar',
          class: restraintNode.ascendancyId ?? 'Witch',
          level: 92,
          passives: {
            hashes: [54447, 57008],
            skill_overrides: {
              '57008': { name: 'CustomAlias', stats: splitLines },
            },
          },
        },
      },
    });
    expect(charRestraint.tree.masteryEffects[57008]).toBe('60964');
  });
});
