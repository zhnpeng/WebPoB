import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { prepareCalcSetup, runCalcSetup } from '../calcSetup.js';
import { prepareTriggerActivation } from '../calcOffence.js';
import { runCalcDefence } from '../calcDefence.js';
import { calculateBuild } from '../engine.js';
import { synthesizeUnmountedTreeSkillGroups as synthesize } from '../grantedSkills.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { ModDB } from '../modDb.js';
import { primePoe2GemTags } from './gemTagProducersPoe2.js';

beforeAll(registerOracleData);

function monk() {
  const build = createEmptyBuild('poe2');
  build.classId = 'Monk';
  build.ascendancyId = 'Acolyte of Chayula';
  build.level = 90;
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [44683, 74, 1347, 50098];
  build.skills = [];
  return build;
}

it('synthesizes Waking Dream once and preserves disabled and numeric-source links', () => {
  const build = monk();
  const groups = synthesize(build);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ enabled: true, source: 'Ascendancy:Waking Dream',
    gems: [{ gemId: 'poe2_intothebreach', enabled: true, fromItem: true }] });
  expect(build.skills).toEqual([]);
  expect(synthesize(build)).toEqual(groups);
  build.skills = groups;
  expect(calculateBuild(build).defence.spiritReserved).toBe(0);
  for (const source of ['Ascendancy:Waking Dream', 'Tree:50098', 'Tree:Waking Dream', 'Node:50098']) {
    Object.assign(groups[0]!, { source, enabled: false });
    expect(synthesize(build)).toEqual([]);
    const db = new ModDB();
    primePoe2GemTags(db, new ModDB(), {}, build);
    expect(db.getEvalContext().multipliers.PurpleFlamesCount).toBeUndefined();
  }
});

it('keeps an empty main selection while applying the virtual Waking Dream buff', () => {
  const build = monk();
  build.mainSkillGroupId = '';
  expect(runCalcSetup(build).db.getEvalContext().multipliers.PurpleFlamesCount).toBe(10);
  expect(calculateBuild(build).offence.skillType).toBe('None');
  expect(build.skills).toEqual([]);
});

it('respects the active weapon set and ascendancy even for a duplicated shared allocation', () => {
  const build = monk();
  build.tree.weaponSet2NodeIds = [50098];
  expect(synthesize(build)).toEqual([]);
  build.activeWeaponSet = 2;
  expect(synthesize(build)).toHaveLength(1);
  build.ascendancyId = 'Invoker';
  expect(synthesize(build)).toEqual([]);
});

it.each(['664', '26283', '56331'])('selects Lucid Dreaming %s without duplicating the grant', choice => {
  const build = monk();
  build.tree.allocatedNodeIds.push(11771, 52395);
  build.tree.masteryEffects[52395] = choice;
  build.skills = synthesize(build);
  expect(build.skills).toHaveLength(1);
  const db = new ModDB();
  primePoe2GemTags(db, new ModDB(), {}, build);
  expect(db.getEvalContext().multipliers.PurpleFlamesCount).toBe(10);
  expect(db.flag('BreachFlameOnlyRed')).toBe(choice === '56331');
  expect(db.flag('BreachFlameOnlyBlue')).toBe(choice === '26283');
  expect(db.flag('BreachFlameOnlyPurple')).toBe(choice === '664');
  build.config.rawInputs = { purpleFlameStacks: 0 };
  primePoe2GemTags(db, new ModDB(), build.config.rawInputs, build);
  expect(db.getEvalContext().multipliers.PurpleFlamesCount).toBe(0);
});

it.each([
  ['53147', 'poe2_leylines'], ['51605', 'poe2_remnantsofkalguur'],
  ['9043', 'poe2_conductiverunes'], ['53928', 'poe2_fragmentsofthepast'],
] as const)('mounts only the explicit Forge branch %s, preserving support costs', (choice, id) => {
  const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_v101_infiltrator_forge_and_spirit_reservation')!.xml);
  build.tree.allocatedNodeIds.push(15622);
  expect(synthesize(build)).toEqual([]);
  build.tree.masteryEffects[15622] = choice;
  const groups = synthesize(build);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ source: "Ascendancy:Target: Cadigan's Forge", gems: [{ gemId: id }] });
  build.skills.push(...groups);
  expect(synthesize(build)).toEqual([]);
  expect(calculateBuild(build).defence.spiritReserved).toBe(30);
  if (id === 'poe2_leylines') {
    groups[0]!.gems.push({ instanceId: 'clarity', gemId: 'poe2_claritysupport', level: 1, quality: 0, enabled: true });
    expect(calculateBuild(build).defence.spiritReserved).toBe(40);
    build.tree.weaponSet2NodeIds = [15622];
    expect(calculateBuild(build).defence.spiritReserved).toBe(30);
    build.activeWeaponSet = 2;
    // The original 30 Spirit group is restricted to set 1.
    expect(calculateBuild(build).defence.spiritReserved).toBe(10);
    build.tree.masteryEffects[15622] = '51605';
    expect(calculateBuild(build).defence.spiritReserved).toBe(0);
  }
});

it.each([true, false])('checks mounted Waking Dream ownership with manual alias = %s', manual => {
  const build = monk();
  build.skills = synthesize(build);
  const group = build.skills[0]!;
  if (manual) {
    group.id = 'manual';
    delete group.source;
    delete group.gems[0]!.fromItem;
  }
  const usable = () => {
    const setup = runCalcSetup(build);
    const graph = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
    return Object.values(graph.byKey).some(node => node.usable);
  };
  expect(prepareCalcSetup(build).build.skills).toHaveLength(1);
  expect(usable()).toBe(true);
  group.enabled = false;
  expect(synthesize(build)).toHaveLength(0);
  expect(runCalcSetup(build).db.getEvalContext().multipliers.PurpleFlamesCount).toBeUndefined();
  group.enabled = true;
  build.tree.weaponSet2NodeIds = [50098];
  expect(usable()).toBe(false);
  build.activeWeaponSet = 2;
  expect(usable()).toBe(true);
  build.ascendancyId = 'Invoker';
  expect(usable()).toBe(false);
  build.ascendancyId = 'Acolyte of Chayula';
  build.tree.allocatedNodeIds = [44683, 74, 50098];
  expect(usable()).toBe(false);
});
