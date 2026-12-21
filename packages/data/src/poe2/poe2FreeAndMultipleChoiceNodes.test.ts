import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findMutuallyExclusiveMultipleChoiceOptionIds,
  hydrateCompactTree,
  type CompactTreePayload,
} from '../index.js';

const DATA_DIR = path.resolve(__dirname, '../../../../apps/web/public/data');

function loadHydratedTree(filename: string) {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8')) as CompactTreePayload;
  return hydrateCompactTree(raw);
}

describe('PoE 2 isFreeAllocate & isMultipleChoice / isMultipleChoiceOption tree metadata', () => {
  it('hydrates exact 1.0 upstream free and multiple-choice ascendancy flags without marking Warband notables free', () => {
    const tree = loadHydratedTree('poe2-tree-1_0.json');
    const nodes = Object.values(tree.nodes);

    const freeIds = nodes.filter((n) => n.isFreeAllocate && !n.isQuestReward).map((n) => n.id).sort((a, b) => a - b);
    const questRewardIds = nodes.filter((n) => n.isQuestReward).map((n) => n.id).sort((a, b) => a - b);
    const mcIds = nodes.filter((n) => n.isMultipleChoice).map((n) => n.id).sort((a, b) => a - b);
    const mcoIds = nodes.filter((n) => n.isMultipleChoiceOption).map((n) => n.id).sort((a, b) => a - b);

    // 7 Master at Arms Weapon Masteries + Sanguimancy (8415) + Smith's Masterwork (9988) + Sacred Unity (28254)
    expect(freeIds).toEqual([8415, 8478, 9988, 13437, 18262, 18378, 28254, 32805, 46444, 49122]);
    // 19 PoB2 v0.27.0 campaign quest reward nodes (#2970)
    expect(questRewardIds).toHaveLength(19);
    expect(questRewardIds).toContain(46213); // Gembloom Skull
    expect(questRewardIds).toContain(52660); // Venom Draught
    // Master at Arms Traditions of Combat (34566)
    expect(mcIds).toEqual([34566]);
    // Maraketh (37), Vaal (1718), Karui (49874) Artefacts
    expect(mcoIds).toEqual([37, 1718, 49874]);

    // Revealed Warband notables behind Lessons in War (635) cost ascendancy points (neither free nor mco)
    const warbandNotableIds = [2349, 5252, 9029, 15234, 15479, 26959, 29066, 38214, 40578, 52449, 54987, 62321];
    for (const id of warbandNotableIds) {
      const node = tree.nodes[id];
      expect(node, `expected Warband notable ${id}`).toBeDefined();
      expect(node?.isFreeAllocate).toBeUndefined();
      expect(node?.isMultipleChoiceOption).toBeUndefined();
    }
  });

  it('preserves historical 0_1–0_5 free and multiple-choice ascendancy flags', () => {
    const t01 = loadHydratedTree('poe2-tree-0_1.json');
    expect(t01.nodes[42416]?.isMultipleChoice).toBe(true);
    expect(t01.nodes[41875]?.isMultipleChoiceOption).toBe(true);
    expect(t01.nodes[59542]?.isMultipleChoiceOption).toBe(true);

    const t02 = loadHydratedTree('poe2-tree-0_2.json');
    expect(t02.nodes[9988]?.isFreeAllocate).toBe(true);

    const t03 = loadHydratedTree('poe2-tree-0_3.json');
    expect(t03.nodes[8415]?.isFreeAllocate).toBe(true);
    expect(t03.nodes[9988]?.isFreeAllocate).toBe(true);

    const t05 = loadHydratedTree('poe2-tree-0_5.json');
    expect(t05.nodes[8415]?.isFreeAllocate).toBe(true);
    expect(t05.nodes[9988]?.isFreeAllocate).toBe(true);
    expect(t05.nodes[28254]?.isFreeAllocate).toBe(true);
    expect(t05.nodes[16433]?.isMultipleChoice).toBe(true);
    expect(t05.nodes[57253]?.isMultipleChoiceOption).toBe(true);
    expect(t05.nodes[12795]?.isMultipleChoiceOption).toBe(true);
  });

  it('returns only mutually exclusive sibling isMultipleChoiceOption IDs under the same allocated parent', () => {
    const tree = loadHydratedTree('poe2-tree-1_0.json');

    // Switching from Maraketh Artefacts (37) to Karui Artefacts (49874) under Traditions of Combat (34566)
    expect(
      findMutuallyExclusiveMultipleChoiceOptionIds(tree, [34566, 37, 49874], [49874]),
    ).toEqual([37]);

    // Allocating a second free Weapon Mastery under Manifold Master (50042) is NOT mutually exclusive
    expect(
      findMutuallyExclusiveMultipleChoiceOptionIds(tree, [50042, 8478, 13437], [13437]),
    ).toEqual([]);
  });
});
