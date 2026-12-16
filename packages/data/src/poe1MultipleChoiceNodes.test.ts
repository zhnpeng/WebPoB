import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findMutuallyExclusiveMultipleChoiceOptionIds,
  hydrateCompactTree,
  type CompactTreePayload,
} from './index.js';

const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

function loadHydratedPoe1Tree(filename: string) {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8')) as CompactTreePayload;
  return hydrateCompactTree(raw);
}

describe('PoE 1 multiple-choice ascendancy metadata (3_22–3_30)', () => {
  it('hydrates all 17 isMultipleChoice parents and 62 isMultipleChoiceOption nodes on 3_30', () => {
    const tree = loadHydratedPoe1Tree('poe1-tree-3_30.json');
    const nodes = Object.values(tree.nodes);
    const mc = nodes.filter((n) => n.isMultipleChoice);
    const mco = nodes.filter((n) => n.isMultipleChoiceOption);

    expect(mc).toHaveLength(17);
    expect(mco).toHaveLength(62);

    // Ascendant Witch Ascendancy (51782) -> Elementalist (8281) / Necromancer (10099) / Occultist (12597)
    expect(tree.nodes[51782]?.isMultipleChoice).toBe(true);
    expect(tree.nodes[8281]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[10099]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[12597]?.isMultipleChoiceOption).toBe(true);

    // Reliquarian Armour Display (36489) -> The Brass Dome (56940) / Shadowstitch (48040)
    expect(tree.nodes[36489]?.isMultipleChoice).toBe(true);
    expect(tree.nodes[56940]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[48040]?.isMultipleChoiceOption).toBe(true);

    // Assassin Assassination Style (46676) -> For the Jugular (18335) / Knife in the Back (21264)
    expect(tree.nodes[46676]?.isMultipleChoice).toBe(true);
    expect(tree.nodes[18335]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[21264]?.isMultipleChoiceOption).toBe(true);

    // Bloodline Aul Legacy of the King (10696) -> 21785 / 43376 / 52349
    expect(tree.nodes[10696]?.isMultipleChoice).toBe(true);
    expect(tree.nodes[21785]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[43376]?.isMultipleChoiceOption).toBe(true);
    expect(tree.nodes[52349]?.isMultipleChoiceOption).toBe(true);

    // Mutual-exclusion helper identifies siblings under the same parent
    expect(findMutuallyExclusiveMultipleChoiceOptionIds(tree, [51782, 8281, 10099], [10099])).toEqual([8281]);
    expect(findMutuallyExclusiveMultipleChoiceOptionIds(tree, [10696, 21785, 43376], [43376])).toEqual([21785]);
  });

  it('preserves historical PoE 1 multiple-choice flags across 3_22–3_29', () => {
    for (const [file, minMc, minMco] of [
      ['poe1-tree-3_22.json', 6, 18],
      ['poe1-tree-3_25.json', 6, 18],
      ['poe1-tree-3_26.json', 6, 18],
      ['poe1-tree-3_27.json', 12, 35],
      ['poe1-tree-3_28.json', 16, 58],
      ['poe1-tree-3_29.json', 17, 62],
    ] as const) {
      const tree = loadHydratedPoe1Tree(file);
      const nodes = Object.values(tree.nodes);
      expect(nodes.filter((n) => n.isMultipleChoice).length, file).toBe(minMc);
      expect(nodes.filter((n) => n.isMultipleChoiceOption).length, file).toBe(minMco);
    }
  });
});
