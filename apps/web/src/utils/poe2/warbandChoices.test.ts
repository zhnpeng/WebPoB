import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import { createEmptyBuild, getSelectedPassiveVariantEffect, hydrateCompactTree, resolvePassiveUnlockSet } from '@webpob/data';
import { isWarbandPreviewNode, selectWarbandChoice } from './warbandChoices';

const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
function makeBuild(): Build {
  const build = createEmptyBuild('poe2');
  return { ...build, classId: 'Duelist', ascendancyId: 'Master at Arms', tree: { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [62386, 42459, 635] } };
}

describe('Warband choice transitions', () => {
  it('all three official choices replace each other using one persisted String(effectId)', () => {
    let build = makeBuild();
    for (const id of [19007, 19993, 20051]) {
      build = selectWarbandChoice(build, tree, 635, String(id));
      expect(build.tree.masteryEffects[635]).toBe(String(id));
      expect(build.tree.allocatedNodeIds).toEqual([62386, 42459, 635]);
      const restored: Build = JSON.parse(JSON.stringify(build));
      expect(getSelectedPassiveVariantEffect(tree.nodes[635], restored.tree.masteryEffects[635])?.id).toBe(id);
      const unlock = resolvePassiveUnlockSet(tree, new Set(restored.tree.allocatedNodeIds), restored.tree.masteryEffects, restored.ascendancyId);
      expect([19007, 19993, 20051].filter(option => unlock.has(option))).toEqual([id]);
    }
  });

  it('clears the choice and does not mutate the previous build', () => {
    const original = makeBuild();
    const chosen = selectWarbandChoice(original, tree, 635, '19007');
    expect(original.tree.masteryEffects[635]).toBeUndefined();
    const cleared = selectWarbandChoice(chosen, tree, 635, '');
    expect(cleared.tree.masteryEffects[635]).toBeUndefined();
    expect(chosen.tree.masteryEffects[635]).toBe('19007');
    expect(resolvePassiveUnlockSet(tree, new Set(cleared.tree.allocatedNodeIds), cleared.tree.masteryEffects).has(19007)).toBe(false);
  });

  it('rejects an unallocated parent, wrong ascendancy, invalid effect, and PoE 1', () => {
    const build = makeBuild();
    const invalidBuilds = [
      { ...build, game: 'poe1' as const },
      { ...build, ascendancyId: 'Knight' },
      { ...build, tree: { ...build.tree, treeVersion: '0_5' } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: [62386, 42459] } },
    ];
    for (const candidate of invalidBuilds) expect(selectWarbandChoice(candidate, tree, 635, '19007')).toBe(candidate);
    expect(selectWarbandChoice(build, tree, 635, '20052')).toBe(build);
    expect(selectWarbandChoice(build, tree, 42459, '19007')).toBe(build);
  });

  it('recognizes exactly four blank previews, whose slots overlap all three branches', () => {
    const blanks = Object.values(tree.nodes).filter(node => isWarbandPreviewNode(node.name.en));
    expect(blanks.map(node => node.id).sort((a, b) => a - b)).toEqual([2714, 36093, 56149, 65349]);
    for (const blank of blanks) {
      // Official variants round to neighboring integer coordinates (up to one pixel apart).
      const branches = Object.values(tree.nodes).filter(node => Math.hypot(node.x - blank.x, node.y - blank.y) <= 1 && node.unlockConstraint?.nodes.some(id => [19007, 19993, 20051].includes(id)));
      expect(branches).toHaveLength(3);
    }
    expect(isWarbandPreviewNode('Warband: invented')).toBe(false);
  });

  it('replaces any previously allocated blank previews with the chosen real branch', () => {
    const build = makeBuild();
    build.tree.allocatedNodeIds.push(65349, 2714);
    build.tree.weaponSet1NodeIds = [56149];
    build.tree.weaponSet2NodeIds = [36093];
    const selected = selectWarbandChoice(build, tree, 635, '19007');
    expect(selected.tree.allocatedNodeIds).toEqual([62386, 42459, 635]);
    expect(selected.tree.weaponSet1NodeIds).toEqual([]);
    expect(selected.tree.weaponSet2NodeIds).toEqual([]);
  });
});
