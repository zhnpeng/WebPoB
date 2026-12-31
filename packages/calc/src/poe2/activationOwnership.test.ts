import { beforeAll, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { computeOffence, prepareTriggerActivation } from '../calcOffence.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { calculateBuild } from '../engine.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import type { Build } from '@webpob/core';

beforeAll(registerOracleData);

function activation(build: Build) {
  const setup = runCalcSetup(build);
  return prepareTriggerActivation(build, setup, runCalcDefence(build, setup), 1);
}

function granted(slot: string, item: string, skills: string) {
  return xmlToBuild(`<PathOfBuilding2><Build className="Sorceress" level="90" mainSocketGroup="1"/>
    <Tree><Spec treeVersion="1_0" nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1">${skills}</SkillSet></Skills>
    <Items activeItemSet="1"><Item id="1">
${item}
    </Item><ItemSet id="1"><Slot name="${slot}" itemId="1"/></ItemSet></Items><Config/></PathOfBuilding2>`);
}

it('uses one valid physical Storm Caster carrier in either group order', () => {
  const build = granted('Belt', `Rarity: UNIQUE
Byrnabas
Wide Belt
Implicits: 1
Grants Skill: Level 20 Storm Caster`,
    `<Skill enabled="true" source="Item:1:Byrnabas, Wide Belt" slot="Belt" includeInFullDPS="true">
      <Gem skillId="ByrnabasTornadoColdPlayer" fromItem="true" nameSpec="Storm Caster" level="20" enabled="true"/>
    </Skill>`);
  const group = build.skills[0]!;
  expect(group.sourceItemId).toBeTruthy();
  const clone = structuredClone(group);
  clone.id = 'copy';
  clone.gems[0]!.instanceId = 'copy-gem';
  const invalid: typeof clone = { ...clone, id: 'a', weaponSets: [2] };
  const disabled = { ...clone, id: 'b', enabled: false };
  const carriers = new Set<string>();
  for (const skills of [[invalid, disabled, clone, group], [group, clone, disabled, invalid]]) {
    build.skills = skills;
    const graph = activation(build);
    const active = Object.values(graph.byKey).filter(node => node.usable && node.grantOwnerKey);
    // The Tornado and its secondary effect each keep one carrier.
    expect(active).toHaveLength(2);
    expect(new Set(active.map(node => node.grantOwnerKey)).size).toBe(2);
    const storm = active.find(node => node.grantOwnerKey?.includes('ByrnabasTornadoColdPlayer'))!;
    carriers.add(storm.actionKey);
    expect(storm.events).toMatchObject({ hits: 5, uses: 0 });
    expect(Object.values(graph.byKey).reduce((sum, node) => sum + node.events.hits, 0)).toBe(5);
    const { offence } = calculateBuild(build);
    expect(offence).toMatchObject({ speed: 0, hitDps: 298.2, totalDps: 59.64, fullDps: 298.2 });
    expect(offence.fullDpsBreakdown).toHaveLength(1);
    const setup = runCalcSetup(build);
    expect(computeOffence(build, setup.db, runCalcDefence(build, setup).defence).fullDps).toBe(298.2);
  }
  expect(carriers.size).toBe(1);
  clone.enabled = false;
  expect(calculateBuild(build).offence.fullDps).toBe(298.2);
});

it('retains two distinct granted effects on one wand', () => {
  const build = granted('Weapon 1', `Rarity: RARE
Test Wand
Dueling Wand
Implicits: 2
Grants Skill: Level 20 Spellslinger
Grants Skill: Level 20 Elemental Discharge
Trigger Elemental Discharge when you Consume Ignite`,
    ['MetaSpellslingerPlayer', 'TriggeredElementalDischargeOnConsumeIgnitePlayer'].map((id, i) =>
      `<Skill enabled="true" source="Item:1:Test Wand, Dueling Wand" slot="Weapon 1">
      <Gem skillId="${id}" fromItem="true" nameSpec="${i ? 'Elemental Discharge' : 'Spellslinger'}" level="20" enabled="true"/>
      </Skill>`).join(''));
  const keys = Object.values(activation(build).byKey).map(node => node.grantOwnerKey).filter(Boolean);
  expect(new Set(keys).size).toBe(2);
});

it('keeps default life and spirit for explicit and automatic bow previews and restores them on swap back', () => {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.level = 90;
  build.skills[0]!.gems[0]!.gemId = 'poe2_lightningarrow';
  build.items.wand = { id: 'wand', baseName: 'Dueling Wand', name: 'Wand', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: ['+100 to maximum Life', '+30 to Spirit'] };
  build.items.bow = { id: 'bow', baseName: 'Shortbow', name: 'Bow', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Bow', physicalMin: 20, physicalMax: 30, attacksPerSecond: 1.5, twoHanded: true, critChance: 5 } };
  build.equipped['Weapon 1'] = 'wand';
  build.equipped['Weapon 1 Swap'] = 'bow';
  const pools = (b: Build) => {
    const { life, spirit } = calculateBuild(b).defence;
    return { life, spirit };
  };
  const defaultPools = pools({ ...build, skills: [] });
  const swapped = { ...build, activeWeaponSet: 2 as const };
  const own = calculateBuild(swapped);
  expect(own.offence.hitDps).toBeGreaterThan(0);
  expect(defaultPools.life).toBeGreaterThan(own.defence.life);
  expect(defaultPools.spirit).toBeGreaterThan(own.defence.spirit!);
  expect(activation(swapped)).toMatchObject({ activeSet: 2, defaultSet: 1 });
  for (const sets of [[2], [1, 2], [2]] as const) {
    build.skills[0]!.weaponSets = [...sets];
    const preview = calculateBuild(build);
    expect(preview.defence).toMatchObject(defaultPools);
    expect(preview.offence.hitDps).toBe(own.offence.hitDps);
  }
  delete build.equipped['Weapon 1 Swap'];
  build.equipped['Weapon 1 Set 3'] = 'bow';
  build.skills[0]!.weaponSets = undefined;
  expect(calculateBuild(build).offence.hitDps).toBe(0);
});

it('separates identical Benevolence grants by physical ID and rejects a conflicting owner', () => {
  const hands = [1, 2];
  const build = xmlToBuild(`<PathOfBuilding2><Build level="90" className="Duelist" mainSocketGroup="1"/>
    <Tree><Spec treeVersion="1_0" nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1">${hands.map(id => `
      <Skill enabled="true" source="Item:${id}:Benevolence, Commander Sword" slot="Weapon ${id}" includeInFullDPS="true">
        <Gem skillId="ParrySwordPlayer" fromItem="true" nameSpec="Parry" level="20" enabled="true"/>
      </Skill>`).join('')}</SkillSet></Skills>
    <Items activeItemSet="1">${hands.map(id => `<Item id="${id}">
Rarity: UNIQUE
Benevolence
Commander Sword
Implicits: 1
Grants Level 20 Parry Skill
    </Item>`).join('')}
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
    </Items><Config/></PathOfBuilding2>`);
  const nodes = () => {
    const setup = runCalcSetup(build);
    const graph = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
    return Object.values(graph.byKey).filter(node => node.grantOwnerKey);
  };
  expect(new Set(nodes().filter(node => node.usable).map(node => node.grantOwnerKey)).size).toBe(2);
  const second = build.skills[1]!;
  second.sourceItemId = build.equipped['Weapon 1'];
  expect(nodes().map(node => node.reason)).toContain('missing_grant');
  second.source = 'Item:1:Benevolence, Commander Sword';
  build.equipped['Weapon 2'] = build.equipped['Weapon 1'];
  const mirrored = nodes();
  expect(mirrored.filter(node => node.usable)).toHaveLength(1);
  expect(mirrored.map(node => node.reason)).toContain('duplicate_grant');
});
