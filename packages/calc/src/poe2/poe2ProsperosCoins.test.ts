import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { ModFlag } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { getActiveEquippedItems } from '../calcSharedHelpers.js';
import { getActiveEquippedItemsSimple } from '../auraAndBuffRuntime.js';
import { runCalcSetup } from '../calcSetup.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { hasPoe2ProsperosCoins } from './prosperosCoins.js';

const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
beforeAll(() => registerTreeData(tree));

function coin(id: string, explicits: string[]): Item {
  return { id, name: 'Synthetic Coin', baseName: "Prospero's Coin", slotType: "Prospero's Coin 1", rarity: 'MAGIC', quality: 0, implicits: [], explicits };
}

function fixture(): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Shadow';
  build.ascendancyId = '';
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.skills = [];
  build.items = {
    first: coin('first', ['5% increased maximum Life']),
    second: coin('second', ['20% increased Attack Damage']),
  };
  build.equipped = { "Prospero's Coin 1": 'first', "Prospero's Coin 2": 'second' };
  return build;
}

describe("PoE 2 Prospero's Blade Coin activation", () => {
  it('disables and restores both Coins and their anoint on repeated passive allocation without clearing gear', () => {
    const build = fixture();
    const notable = Object.values(tree.nodes).find(node => node.kind === 'notable' && node.id !== 1053 && node.stats.length > 0 && !node.ascendancyId)!;
    build.items.second!.explicits.push(`Allocates ${notable.name.en}`);
    const stored = { ...build.equipped };
    const empty = runCalcSetup({ ...build, equipped: {} });
    const baseline = runCalcSetup(build);
    expect(baseline.db.sum('INC', 'Life')).toBe(empty.db.sum('INC', 'Life'));
    expect(baseline.db.sum('INC', 'Damage')).toBe(empty.db.sum('INC', 'Damage'));
    expect(baseline.allAllocatedNodeDefs.some(node => node.id === notable.id)).toBe(false);
    for (const allocated of [true, false, true]) {
      build.tree.allocatedNodeIds = allocated ? [1053] : [];
      const result = runCalcSetup(build);
      expect(hasPoe2ProsperosCoins(build)).toBe(allocated);
      expect(getActiveEquippedItems(build)).toHaveLength(allocated ? 2 : 0);
      expect(getActiveEquippedItemsSimple(build)).toHaveLength(allocated ? 2 : 0);
      expect(result.allAllocatedNodeDefs.some(node => node.id === notable.id)).toBe(allocated);
      const withoutCoins = runCalcSetup({ ...build, equipped: {} });
      expect(result.db.sum('INC', 'Life') - withoutCoins.db.sum('INC', 'Life')).toBe(allocated ? 5 : 0);
      expect(result.db.sum('INC', 'Damage', ModFlag.Attack) - withoutCoins.db.sum('INC', 'Damage', ModFlag.Attack)).toBe(allocated ? 20 : 0);
      expect(build.equipped).toEqual(stored);
    }
  });

  it('gates item-granted skills even when inactive sources are requested', () => {
    const build = fixture();
    build.items.first!.explicits.push('Grants Skill: Level 10 Spark');
    expect(discoverGrantedSkills(build, { includeInactive: true })).toEqual([]);
    build.tree.allocatedNodeIds = [1053];
    expect(discoverGrantedSkills(build).some(skill => skill.skillNameRaw === 'Spark')).toBe(true);
    build.tree.allocatedNodeIds = [];
    expect(discoverGrantedSkills(build)).toEqual([]);
  });

  it('accepts semantic unlock text from custom mods and allocated node overrides only in PoE 2', () => {
    const build = fixture();
    build.config.customMods = "You can equip up to 2 Prospero's Coins";
    expect(hasPoe2ProsperosCoins(build)).toBe(true);
    build.config.customMods = '';
    build.tree.nodeOverrides = { 123: { stats: ["You can equip up to 2 Prospero's Coins"] } };
    expect(hasPoe2ProsperosCoins(build)).toBe(false);
    build.tree.allocatedNodeIds = [123];
    expect(hasPoe2ProsperosCoins(build)).toBe(true);
    build.tree.allocatedNodeIds = [];
    build.tree.weaponSet2NodeIds = [123];
    expect(hasPoe2ProsperosCoins(build)).toBe(false);
    build.activeWeaponSet = 2;
    expect(hasPoe2ProsperosCoins(build)).toBe(true);
    expect(hasPoe2ProsperosCoins({ ...build, game: 'poe1' })).toBe(false);
  });

  it('finds semantic unlocks on allocated passive nodes in an explicitly supplied tree', () => {
    const build = fixture();
    build.tree.allocatedNodeIds = [123];
    const alternate = { ...tree, nodes: { ...tree.nodes, 123: { ...tree.nodes[1053]!, id: 123, stats: ["You can equip up to 2 Prospero's Coins"] } } };
    expect(hasPoe2ProsperosCoins(build, alternate)).toBe(true);
  });
});
