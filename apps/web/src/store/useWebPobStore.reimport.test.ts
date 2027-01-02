import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerTreeData } from '@webpob/data';
import { parseCharacterJsonToBuild } from '@webpob/codec';
import { useWebPobStore } from './useWebPobStore';

vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})), pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

const state = useWebPobStore.getState;
const fresh = (): Build => ({ ...createEmptyBuild('poe2'), name: 'ExampleHero', items: {}, equipped: {}, skills: [], mainSkillGroupId: '' });

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) registerTreeData({ ...getTreeForGame(game), isOfficialFull: true });
});

function existingCharacter(): Build {
  const prior = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
    name: 'ExampleHero', class: 'Witch', equipment: [
      { id: 'helm', inventoryId: 'Helm', baseType: 'Iron Hat' },
      { id: 'boots', inventoryId: 'Boots', baseType: 'Rawhide Boots' },
    ],
  } } });
  const jewel: Item = { id: 'jewel', name: 'Ruby', baseName: 'Ruby', slotType: 'Any', rarity: 'NORMAL', quality: 0, implicits: [], explicits: [] };
  return {
    ...prior,
    skills: [],
    mainSkillGroupId: '',
    items: { ...prior.items, jewel },
    itemSets: [
      { id: 'plan', title: 'Planned', equipped: { Helmet: 'ggg_helm' }, weaponSet: 2 },
      { id: 'live', title: 'Current', equipped: prior.equipped, weaponSet: 1 },
    ],
    activeItemSetIndex: 1,
    treeSpecs: [prior.tree, { ...prior.tree, title: 'Planned tree', socketedJewels: { 61834: 'jewel' } }],
    activeTreeSpecIndex: 0,
  };
}

describe('replaceBuild character re-import', () => {
  it('preserves inactive equipment and tree references even when the original has no skills', async () => {
    useWebPobStore.setState({ build: existingCharacter() });
    const imported = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
      name: 'examplehero', class: 'Witch', equipment: [
        { id: 'flask', inventoryId: 'Flask', x: 1, baseType: 'Mana Flask' },
      ],
    } } });
    expect(await state().replaceBuild(imported, { reconcileCharacterSkills: true, skipBeforeReplaceBackup: true })).toBe(true);
    let build = state().build;
    expect(build.activeItemSetIndex).toBe(1);
    expect(build.equipped).toEqual({ 'Flask 2': 'ggg_flask' });
    expect(build.itemSets?.[1]).toMatchObject({ equipped: build.equipped, activeFlaskSlots: { 'Flask 2': true } });
    expect(build.items.ggg_boots).toBeUndefined();
    expect(build.treeSpecs?.[1]?.socketedJewels).toEqual({ 61834: 'jewel' });
    expect(build.items.jewel?.name).toBe('Ruby');

    state().switchItemSet(0);
    build = state().build;
    expect(build.activeWeaponSet).toBe(2);
    expect(build.items[build.equipped.Helmet!]?.baseName).toBe('Iron Hat');
  });

  it.each([
    ['AnotherHero', 'poe2', true], ['ExampleHero', 'poe1', true], ['ExampleHero', 'poe2', false],
  ] as const)('uses standalone replacement for %s in %s with reconciliation %s', async (name, game, reconcileCharacterSkills) => {
    useWebPobStore.setState({ build: existingCharacter() });
    const imported = { ...createEmptyBuild(game), name };
    await state().replaceBuild(imported, { reconcileCharacterSkills, skipBeforeReplaceBackup: true });
    expect(state().build.itemSets).toEqual(imported.itemSets);
    expect(state().build.items).toEqual(imported.items);
  });
});

describe('addGrantedSkillGroup item quality', () => {
  it('uses the source item quality when adding a group and updates only the existing primary gem', () => {
    const item: Item = {
      id: 'wand', name: 'Synthetic Wand', baseName: 'Wand', rarity: 'RARE', slotType: 'Weapon 1',
      implicits: [], explicits: ['Grants Skill: Level 12 Spark'], quality: 16.6,
    };
    const opts = { label: 'Spark', gemId: 'poe2_spark', level: 12, source: 'Item:Weapon 1:Synthetic Wand', slot: 'Weapon 1' as const };
    useWebPobStore.setState({ build: { ...fresh(), items: { wand: item }, equipped: { 'Weapon 1': 'wand' } } });
    state().addGrantedSkillGroup(opts);
    const group = state().build.skills[0]!;
    expect(group).toMatchObject({ sourceItemId: 'wand', gems: [{ fromItem: true, level: 12, quality: 17 }] });
    const support = { instanceId: 'support', gemId: 'poe2_sup_considered_casting', enabled: true, level: 1, quality: 8 };
    useWebPobStore.setState({ build: {
      ...state().build, items: { wand: { ...item, quality: -3 } }, skills: [{ ...group, gems: [...group.gems, support] }],
    } });
    state().addGrantedSkillGroup({ ...opts, sourceItemId: 'wand' });
    expect(state().build.skills).toHaveLength(1);
    expect(state().build.skills[0]).toMatchObject({ id: group.id, gems: [{ fromItem: true, level: 12, quality: 0 }, support] });
  });
});
