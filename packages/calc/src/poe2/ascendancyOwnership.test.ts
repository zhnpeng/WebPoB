import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild, getTreeForGame } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { semanticStat } from '../modProvenance.js';

beforeAll(registerOracleData);

function allocated(id: number, treeVersion = '1_0') {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = treeVersion;
  build.tree.allocatedNodeIds = [id];
  build.ascendancyId = getTreeForGame('poe2', treeVersion).nodes[id]!.ascendancyId!;
  return runCalcSetup(build).db;
}

it.each(['1_0', '0_5'])('uses only the %s Altered Flesh conversions', version => {
  const db = allocated(18348, version);
  const lines = db.entriesByPrefix('').flatMap(([, mods]) => mods)
    .filter(mod => /TakenAs/.test(mod.name) && /Altered Flesh/i.test(mod.source));
  expect(lines.map(m => [semanticStat(m.name), m.value]).sort()).toEqual([
    ['ColdDamageTakenAsFire', 20], ['LightningDamageTakenAsFire', 20],
    version === '1_0' ? ['PhysicalDamageTakenAsFire', 15] : ['PhysicalDamageTakenAsChaos', 20],
  ]);
});

it.each([
  [55135, 'InevitableCriticalHits'], [50042, 'AdditionalWeaponSet'],
  [8143, 'NoSpiritFromEquipment'], [26383, 'SpellBaseCritOverride'],
  [39204, 'DamageTakenFromManaBeforeLife'], [62523, 'DamageGainAsFire'],
] as const)('keeps the sole owner of #%i %s on the current tree', (id, name) => {
  expect(allocated(id).rawMods(name)).toEqual([expect.objectContaining({ sourceNodeId: id })]);
});
