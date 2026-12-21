import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { findGemByName, getGemById, getGemsForGame, setRegisteredGems } from './gems.js';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

beforeAll(() => {
  const file = new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url);
  registerGemsData('poe2', JSON.parse(readFileSync(file, 'utf8')) as CompactGemsPayload);
});

it('hydrates item-granted InbuiltTrigger skills from the PoE 2 catalog', () => {
  for (const id of ['poe2_blazingglare', 'poe2_uniquebreachlightningbolt', 'poe2_geyser', 'poe2_stormcaster']) {
    expect(getGemById('poe2', id)?.uniqueTriggered, id).toBe(true);
  }
});

it('hydrates canonical effect IDs for every item-triggered skill', () => {
  const triggered = getGemsForGame('poe2').filter(gem => gem.uniqueTriggered);
  expect(triggered).toHaveLength(24);
  for (const gem of triggered) expect(gem.grantedEffectId, gem.id).toMatch(/\S/);
  expect(getGemById('poe2', 'poe2_engulfindarkness')?.grantedEffectId)
    .toBe('EngulfedInDarknessFromHitWithChaosSkillsPlayer');
});

it('leaves ordinary gems and ascendancy triggers unflagged', () => {
  for (const id of [
    'poe2_spark', 'poe2_emberfusillade', 'poe2_corpsecloud', 'poe2_lightningbolt',
    'poe2_ascendancyelementalstorm', 'poe2_ascendancyelementalexpression', 'poe2_hollowresonance', 'poe2_darttraps',
  ]) {
    const gem = getGemById('poe2', id);
    expect(gem?.id).toBe(id);
    expect(gem?.uniqueTriggered, id).toBeUndefined();
  }
});

it('prefers ordinary gems by name and keeps uniquely named item skills discoverable', () => {
  expect(findGemByName('poe2', 'Lightning Bolt')?.id).toBe('poe2_lightningbolt');
  expect(findGemByName('poe2', 'Blazing Glare')?.id).toBe('poe2_blazingglare');
});

it('prefers the ordinary gem even when a trigger with no identifying aliases is indexed first', () => {
  const catalog = getGemsForGame('poe2');
  const ordinary = getGemById('poe2', 'poe2_lightningbolt')!;
  const triggered = { ...ordinary, id: 'poe2_trigger', uniqueTriggered: true };
  try {
    setRegisteredGems('poe2', [triggered, ordinary]);
    expect(findGemByName('poe2', 'Lightning Bolt')).toBe(ordinary);
  } finally {
    setRegisteredGems('poe2', catalog);
  }
});
