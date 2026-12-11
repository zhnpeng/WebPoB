import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createEmptyBuild, getGemsForGame, hydrateCompactTree, registerGemsData,
  registerTreeData, setRegisteredGems, type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { resolveActiveTreeNodes } from '../setupTreeCollection.js';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { runCalcSetup } from '../calcSetup.js';

const json = <T>(name: string): T => JSON.parse(fs.readFileSync(
  new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8')) as T;
const tree = hydrateCompactTree(json<CompactTreePayload>('poe2-tree-1_0.json'));
const variants = [
  [19007, 'Forge of the Molten One'],
  [19993, 'Tempest of the Snowy Peaks'],
  [20051, 'Conduit of the Stormy Seas'],
] as const;

beforeAll(() => {
  registerTreeData(tree);
  registerGemsData('poe2', json<CompactGemsPayload>('poe2-gems.json'));
});

function buildFor(effect: number) {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = { ...build.tree, treeVersion: '1_0', weaponSet1NodeIds: [], weaponSet2NodeIds: [],
    allocatedNodeIds: [50986, ...Object.values(tree.nodes).filter(n => n.ascendancyId === 'Master at Arms').map(n => n.id)],
    masteryEffects: { 635: String(effect) } };
  return build;
}

describe('real 1.0 Warband variant effects', () => {
  it.each(variants)('uses official effect %s to unlock exactly its four notables and grant %s', (effect, skill) => {
    const parent = tree.nodes[635]!;
    expect(parent.variantEffects?.map(v => v.id)).toEqual(variants.map(([id]) => id));
    const build = buildFor(effect);
    const active = resolveActiveTreeNodes(build, tree);
    const reachable = resolveActiveTreeReachability(build, tree).reachable;
    for (const [id] of variants) {
      expect(tree.nodes[id]).toBeUndefined();
      expect(build.tree.allocatedNodeIds).not.toContain(id);
      const branch = Object.values(tree.nodes).filter(n => n.unlockConstraint?.nodes.includes(id));
      expect(branch).toHaveLength(4);
      for (const node of branch) {
        expect(active.has(node.id), `active ${node.id}`).toBe(id === effect);
        expect(reachable.has(node.id), `reachable ${node.id}`).toBe(id === effect);
      }
    }
    const grants = discoverGrantedSkills(build).filter(g => g.sourceNodeId === 635);
    expect(grants.map(g => g.skillNameRaw)).toEqual([skill]);
    expect(grants[0]!.gem).toBeUndefined(); // No fabricated 1.0 skill damage tables.
    expect(runCalcSetup(build).allAllocatedNodeDefs.some(n => n.id === 635)).toBe(true);
  });

  it('rejects unallocated, invalid, wrong-ascendancy and orphaned selections', () => {
    const build = buildFor(19007);
    for (const invalid of [
      { ...build, tree: { ...build.tree, masteryEffects: { 635: '99999' } } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 635) } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: [...build.tree.allocatedNodeIds.filter(id => id !== 635), 19007] } },
      { ...build, ascendancyId: 'Knight' },
      { ...build, tree: { ...build.tree, allocatedNodeIds: [50986, 635, 15234] } },
    ]) {
      expect(discoverGrantedSkills(invalid).filter(g => g.sourceNodeId === 635)).toEqual([]);
      expect(resolveActiveTreeNodes(invalid, tree).has(15234)).toBe(false);
    }
  });

  it('removes old linked groups on selection change, parent removal and ascendancy change', () => {
    const original = getGemsForGame('poe2');
    // Synthetic catalog entries exercise reconciliation only; they carry no damage data.
    setRegisteredGems('poe2', [...original, ...variants.map(([id, name]) => ({
      id: `synthetic_warband_${id}`, game: 'poe2' as const, name: { en: name, zh: '测试技能' },
      category: 'active' as const, color: 'white' as const, tags: [], stats: [], qualityStats: [], modFlags: 0, keywordFlags: 0,
    }))]);
    try {
      const build = buildFor(19007);
      const grant = discoverGrantedSkills(build).find(g => g.sourceNodeId === 635)!;
      build.skills = [{ id: 'sg_grant_warband', enabled: true, label: '', source: grant.sourceTag,
        gems: [{ instanceId: 'grant', gemId: grant.gem!.id, level: 20, quality: 0, enabled: true, fromItem: true }] }];
      expect(reconcileGrantedSkillGroups(build).skills).toHaveLength(1);
      for (const changed of [
        { ...build, tree: { ...build.tree, masteryEffects: { 635: '19993' } } },
        { ...build, tree: { ...build.tree, allocatedNodeIds: [] } },
        { ...build, ascendancyId: 'Knight' },
      ]) expect(reconcileGrantedSkillGroups(changed).skills).toEqual([]);
      expect(discoverGrantedSkills({ ...build, tree: { ...build.tree, masteryEffects: { 635: '19993' } } })
        .filter(g => g.sourceNodeId === 635).map(g => g.skillNameRaw)).toEqual([variants[1][1]]);
    } finally {
      setRegisteredGems('poe2', original);
    }
  });
});
