import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, EquipmentSlotId } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { resolveActiveTreeNodes } from '../setupTreeCollection.js';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
beforeAll(() => registerTreeData(tree));

function ranger(...ids: number[]) {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Ranger';
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [50459, ...ids] };
  return build;
}

function equip(build: Build, slot: EquipmentSlotId, baseName: string, ...implicits: string[]) {
  build.items[slot] = { id: slot, name: baseName, baseName, slotType: slot, quality: 0, rarity: 'NORMAL', implicits, explicits: [] };
  build.equipped[slot] = slot;
  build.activeFlaskSlots = { ...build.activeFlaskSlots, [slot]: true };
}

describe('PoE 2 campaign rewards', () => {
  it('hydrates all 19 detached rewards and accepts them as independent roots', () => {
    const rewards = Object.values(tree.nodes).filter(node => node.isQuestReward);
    expect(rewards).toHaveLength(19);
    const build = ranger(...rewards.map(n => n.id));
    const active = resolveActiveTreeNodes(build, tree);
    for (const node of rewards) {
      expect(node).toMatchObject({ isFreeAllocate: true, adjacent: [] });
      expect(active.has(node.id)).toBe(true);
      expect(node.name.zh).not.toEqual(node.name.en);
      expect(node.name.zhTw).toBeTruthy();
    }
    expect(tree.nodes[52660]?.variantEffects?.map(v => v.id)).toEqual([51539, 1322, 23584]);
    expect(runCalcSetup(build).db.sum('BASE', 'Spirit')).toBe(110);
  });

  it('uses only explicit rewards when present, retaining legacy campaign defaults otherwise', () => {
    expect(runCalcSetup(ranger()).db.sum('BASE', 'Spirit')).toBe(100);
    const build = xmlToBuild(`<PathOfBuilding2><Build level="90" className="Ranger"/>
      <Tree><Spec treeVersion="1_0" classId="2" nodes="50459,46213,52660,22820">
        <Overrides><VariantOverride nodeId="52660" effectId="23584"/><VariantOverride nodeId="22820" effectId="59392"/></Overrides>
      </Spec></Tree><Config><Input name="questAct1Freythorn" string="+30 to Spirit"/>
        <Input name="questAct3NormalThe Venom Crypts" string="25% increased Mana Regeneration Rate"/>
        <Input name="questAct2Valley of the Titans" string="+1 Charm Slot"/></Config></PathOfBuilding2>`);
    const { db } = runCalcSetup(build);
    expect(db.sum('BASE', 'Spirit')).toBe(30);
    expect(db.sum('INC', 'ManaRegen')).toBe(25);
    expect(db.getEvalContext().stats.EmptyCharms).toBe(1);
  });

  it('supersedes imported choices when allocated later without stripping identical custom mods', () => {
    const build = xmlToBuild(`<PathOfBuilding2><Build level="90" className="Ranger"/>
      <Tree><Spec treeVersion="1_0" classId="2" nodes="50459"/></Tree>
      <Config><Input name="questAct1Freythorn" boolean="false"/>
        <Input name="questAct3NormalThe Venom Crypts" string="25% increased Mana Regeneration Rate"/>
        <Input name="questAct2Valley of the Titans" string="+1 Charm Slot"/>
        <Input name="customMods" string="25% increased Mana Regeneration Rate"/></Config></PathOfBuilding2>`);
    expect(runCalcSetup(build).db.sum('INC', 'ManaRegen')).toBe(50);
    build.tree.allocatedNodeIds.push(46213, 52660, 22820);
    build.tree.masteryEffects = { 52660: '51539', 22820: '59392' };
    for (const migrated of [build, xmlToBuild(buildToPobXml(build))]) {
      const { db } = runCalcSetup(migrated);
      expect(db.sum('BASE', 'Spirit')).toBe(30);
      expect(db.sum('INC', 'ManaRegen')).toBe(25);
      expect(db.getEvalContext().stats.EmptyCharms).toBe(1);
    }
  });

  it.each(['small', 'notable'] as const)('excludes %s rewards from Hulking Form and local jewel effects', kind => {
    const build = ranger(46213, 30115, 2, 3);
    const skull = tree.nodes[46213]!;
    const version = '1_0_reward_' + kind;
    registerTreeData({ ...tree, version, nodes: {
      50459: tree.nodes[50459]!, 30115: tree.nodes[30115]!,
      46213: { ...skull, kind },
      2: { ...skull, id: 2, kind: 'jewel', stats: [], isQuestReward: false, stringId: 'socket' },
      3: { ...skull, id: 3, kind: 'small', stats: ['+10 to maximum Life'], isQuestReward: false, stringId: 'small' },
    } });
    build.tree.treeVersion = version;
    build.tree.socketedJewels = { 2: 'jewel' };
    build.items.jewel = { id: 'jewel', name: 'Synthetic', baseName: 'Time-Lost Ruby', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [], explicits: [
        '50% increased Effect of Small Passive Skills in Radius', '50% increased Effect of Notable Passive Skills in Radius',
      ] };
    const { db } = runCalcSetup(build);
    expect(db.sum('BASE', 'Spirit')).toBe(30);
    expect(db.calcStat('Life').sources.some(s => s.nodeId === 3 && s.value === 15)).toBe(true);
  });
});

describe('PoE 2 equipped and active charms', () => {
  it.each([true, false])('counts an equipped Ruby Charm once with active=%s', active => {
    const build = ranger();
    equip(build, 'Belt', 'Rawhide Belt', 'Has 2 Charm Slots');
    equip(build, 'Charm 1', 'Ruby Charm');
    build.activeFlaskSlots!['Charm 1'] = active;
    build.config.customMods = tree.nodes[16204]!.stats[0]!;
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext()).toMatchObject({
      stats: { EmptyCharms: 1 }, multipliers: { EmptyCharmSlot: 1 }, conditions: { UsingCharm: active },
    });
    expect(db.sum('BASE', 'Spirit')).toBe(140);
    expect(db.sum('BASE', 'FireResist')).toBe(active ? -25 : -50);
  });

  it('caps seven slots at six and suppresses the sixth buff while capacity is four', () => {
    const build = ranger();
    const bases = ['Thawing', 'Staunching', 'Antidote', 'Dousing', 'Grounding', 'Ruby'];
    bases.forEach((name, i) => equip(build, ('Charm ' + (i + 1)) as EquipmentSlotId, name + ' Charm'));
    for (const slots of [7, 4, 6]) {
      equip(build, 'Belt', 'Rawhide Belt', 'Has ' + slots + ' Charm Slots');
      const { db } = runCalcSetup(build);
      expect(db.getEvalContext().stats).toMatchObject({ CharmLimit: Math.min(6, slots), EmptyCharms: 0 });
      expect(db.sum('BASE', 'FireResist')).toBe(slots === 4 ? -50 : -25);
    }
  });

  it('deduplicates buffs and Wildwood empowerments while counting both equipped items', () => {
    const build = ranger();
    equip(build, 'Belt', 'Rawhide Belt', 'Has 3 Charm Slots');
    equip(build, 'Charm 1', 'Ruby Charm');
    equip(build, 'Charm 2', 'Ruby Charm');
    expect(runCalcSetup(build).db.sum('BASE', 'FireResist')).toBe(-25);
    build.config.customMods = 'Charms cannot be used\nGrants Wildwood Empowerment bonuses based on your Charms';
    const setup = runCalcSetup(build);
    const { defence } = runCalcDefence(build, setup);
    expect(defence.charmEmpowerments?.map(e => e.charmName)).toEqual(['Ruby Charm']);
    expect(setup.db.getEvalContext()).toMatchObject({
      stats: { EmptyCharms: 1 }, multipliers: { EmptyCharmSlot: 1 }, conditions: { UsingCharm: false },
    });
  });
});
