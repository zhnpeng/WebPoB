import { describe, expect, it } from 'vitest';
import type { Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { calculateBuild, encodeClusterNodeId, evaluateAllocatedClusterJewels, ModDB } from '@webpob/calc';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { useWebPobStore, weaponComparisonSlot } from '../../store/useWebPobStore';
import { craftPreviewBuild } from '../../components/poe2/CraftingSimulatorTab';
import { analyzeConfigRelevance } from '../configRelevance';
import { computePoe2PassivePoints, getPoe2QuestPointsForLevel } from './poe2PassivePoints';

function node(id: number, stat: string, stringId?: string): PassiveNode {
  return {
    id, stringId, adjacent: [], name: { en: 'Same name', zh: '同名' },
    stats: [stat], kind: 'small', x: id, y: 0,
  };
}

const club: Item = {
  id: 'club', name: 'Echo Strike', baseName: 'Wooden Club', quality: 0,
  slotType: 'Weapon 1', rarity: 'RARE', implicits: [], explicits: [],
};

describe('PoE 2 campaign and calculation sources', () => {
  it('uses completed acts and grants the built-in campaign rewards only once', () => {
    expect([10, 12, 16, 33, 46, 54, 61, 65].map(getPoe2QuestPointsForLevel)).toEqual([0, 0, 4, 8, 12, 16, 20, 24]);
    const build = createEmptyBuild('poe2');
    const tree: PassiveTreeData = {
      game: 'poe2', version: '1_0_sync', classStartNodeIds: { Ranger: 1 },
      nodes: {
        1: { ...node(1, ''), kind: 'start' },
        46213: node(46213, '+30 to Spirit', 'QuestFlagRewardPassiveSpiritDraught1Used'),
        17386: node(17386, '+20 to maximum Life', 'QuestFlagRewardPassiveManorGargoyleUsed'),
        9654: node(9654, '5% increased maximum Mana', 'QuestFlagRewardPassiveNavaliCorpseActivated'),
        2: node(2, '+7 to maximum Life'), 3: node(3, '+7 to maximum Life'),
      },
    };
    registerTreeData(tree);
    Object.assign(build, { classId: 'Ranger', level: 90, items: {}, equipped: {}, skills: [] });
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 2, 3] };
    const baseline = calculateBuild(build);
    expect(baseline.defence.spirit).toBe(100);
    build.tree.allocatedNodeIds.push(46213, 17386, 9654);
    const output = calculateBuild(build);
    expect(output.defence).toMatchObject({
      life: baseline.defence.life, mana: baseline.defence.mana, spirit: 100,
    });
    expect(computePoe2PassivePoints(build, tree).sharedUsed).toBe(2);
    const sources = output.breakdowns.flatMap(row => row.sources).filter(s => s.source === 'Tree: Same name');
    expect(sources.map(s => s.nodeId)).toEqual([2, 3]);
  });

  it('retains the encoded cluster node through evaluation and the focus request', () => {
    const id = encodeClusterNodeId({ nodeIndex: 0, sizeIndex: 2, largeSocketIndex: 3, mediumSocketIndex: 0 });
    const jewel: Item = { ...club, slotType: 'Any', baseName: 'Large Cluster Jewel', explicits: [
      'Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets',
      'Added Small Passive Skills grant: +7 to maximum Life', '1 Added Passive Skill is Feed the Fury',
    ] };
    const db = new ModDB();
    db.addMods(evaluateAllocatedClusterJewels([{ nodeId: 2491, jewel }], [2491, id]).mods);
    expect(db.calcStat('Life').sources[0]?.nodeId).toBe(id);
    useWebPobStore.getState().setActiveTab('calcs');
    useWebPobStore.getState().focusPassiveNode(id);
    expect(useWebPobStore.getState()).toMatchObject({ activeTab: 'tree', pendingFocusNodeId: id });
    useWebPobStore.getState().setActiveTab('items');
    expect(useWebPobStore.getState().pendingFocusNodeId).toBeNull();
  });
});

describe('PoB XML and combat configuration', () => {
  it('preserves typed config after edits, legacy reward effects, league and grouped variants after cloning', () => {
    const build = xmlToBuild('<PathOfBuilding2><Build className="Ranger" level="90"/><Tree><Spec nodes=""/></Tree>' +
      '<Items><Item id="1" variant="1" variantAlt="2" variantAlt4="5">\nRarity: UNIQUE\nEcho Strike\nWooden Club\n' +
      'League: A &amp; B\nSelected Alt Variant: 9\nSelected Alt Variant2: 3\nSelected Alt Variant Three: 4\n' +
      'Selected Alt Variant5: 6\nImplicits: 0\n{variant:3}+12 to maximum Life\n</Item></Items>' +
      '<Config><Input name="configBossFaceBroken" number="3"/><Input name="questAct1Clearfell" boolean="false"/>' +
      '<Input name="conditionCritRecently" boolean="true"/><Input name="conditionBlazingCritical" boolean="false"/></Config></PathOfBuilding2>');
    expect(build.config).toMatchObject({ configBossFaceBroken: 3, conditionBlazingCritical: false });
    expect(build.config.customMods).toContain('-10% to Cold Resistance');
    const item = Object.values(build.items)[0]!;
    expect(item).toMatchObject({ variantAlts: [2, 3, 4, 5, 6], league: 'A & B' });
    expect(item.explicits).toContain('+12 to maximum Life');
    build.config.configBossFaceBroken = 0;
    build.config.conditionBlazingCritical = true;
    const xml = buildToPobXml(structuredClone(build));
    expect(xml).toContain('variantAlt5="6"');
    const copy = xmlToBuild(xml);
    expect(Object.values(copy.items)[0]).toMatchObject({ variantAlts: item.variantAlts, league: item.league });
    expect(copy.config).toMatchObject({ configBossFaceBroken: 0, conditionBlazingCritical: true });
    expect(copy.config.rawInputs?.conditionCritRecently).toBe(true);
    expect(copy.config.customMods).toContain('-10% to Cold Resistance');
  });

  it('shows Blazing Critical for enabled supports or explicit activation independently of recent crits', () => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = { conditionCritRecently: true };
    build.skills = [];
    const visible = () => analyzeConfigRelevance(build).byId.conditionBlazingCritical?.visible;
    expect(visible()).toBe(false);
    build.skills = [{ id: 'buff', enabled: true, label: '', gems: [
      { instanceId: 'support', gemId: 'poe2_blazingcriticalsupport', enabled: true, level: 1, quality: 0 },
    ] }];
    expect(visible()).toBe(true);
    build.skills[0]!.enabled = false;
    expect(visible()).toBe(false);
    build.config.conditionBlazingCritical = true;
    expect(visible()).toBe(true);
    expect(analyzeConfigRelevance(createEmptyBuild('poe1')).byId.conditionBlazingCritical).toBeUndefined();
  });
});

it('previews a shared weapon in the calculated offhand without changing the other set', () => {
  const build = createEmptyBuild('poe2');
  build.items = { club, main: { ...club, id: 'main' } };
  build.equipped = { 'Weapon 1': 'club', 'Weapon 1 Swap': 'main', 'Weapon 2 Swap': 'club', 'Weapon 2 Set 3': 'club' };
  build.activeWeaponSet = 3;
  build.skills = [{ id: 'main', enabled: true, label: '', gems: [], weaponSets: [2, 3] }];
  expect(weaponComparisonSlot(build, 'Weapon 1')).toBe('Weapon 2 Set 3');
  build.skills[0]!.weaponSets = [2];
  const slot = weaponComparisonSlot(build, 'Weapon 1');
  expect(slot).toBe('Weapon 2 Swap');
  const preview = craftPreviewBuild(build, slot, { ...club, explicits: ['+30 to maximum Life'] });
  expect(preview.equipped['Weapon 1']).toBe('club');
  expect(preview.equipped['Weapon 1 Swap']).toBe('main');
  expect(preview.items.club?.explicits).toEqual([]);
  expect(preview.items[preview.equipped[slot]!]!.explicits).toEqual(['+30 to maximum Life']);
  expect(build.equipped[slot]).toBe('club');
});
