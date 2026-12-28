import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { findGemByName, getGemById, getGemsForGame, setRegisteredGems } from './gems.js';
import { findPoe2ItemTriggeredSkill, POE2_ITEM_TRIGGERED_SKILLS } from './poe2/poe2ItemTriggeredSkills.js';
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
  expect(triggered).toHaveLength(31);
  for (const gem of triggered) expect(gem.grantedEffectId, gem.id).toMatch(/\S/);
  for (const id of [
    'ImpalingBladeOnStun', 'BloodNovaFromLifeFlask', 'ToxicPustuleOnPoison', 'FleshChunksOnKill',
    'MoonbeamFromPowerCharge', 'BuriedBladeFromFrenzyCharge', 'SkitteringStoneOnSlam',
  ]) {
    expect(getGemById('poe2', `poe2_triggered${id.toLowerCase()}`)).toMatchObject({
      uniqueTriggered: true, grantedEffectId: `Triggered${id}Player`,
    });
  }
  expect(getGemById('poe2', 'poe2_engulfindarkness')?.grantedEffectId)
    .toBe('EngulfedInDarknessFromHitWithChaosSkillsPlayer');
});

it('resolves the five hidden triggers by metadata without taking over the ordinary Ice Fragments names', () => {
  expect(POE2_ITEM_TRIGGERED_SKILLS).toHaveLength(5);
  for (const skill of POE2_ITEM_TRIGGERED_SKILLS) {
    expect(skill.internalOnly).toBe(true);
    expect(skill.gameId).toBeUndefined();
    const metadataId = skill.altIds?.find(id => id.startsWith('Metadata/Items/Gems/SkillGemTriggered'));
    expect(metadataId).toBeDefined();
    expect(skill.altIds).toContain(metadataId!.split('/').at(-1));
    for (const id of [skill.id, ...skill.altIds!]) {
      expect(getGemById('poe2', id), id).toBe(skill);
      expect(findPoe2ItemTriggeredSkill(id), id).toBe(skill);
    }
  }
  const hidden = getGemById('poe2', 'TriggeredIceFragmentsOnHitPlayer')!;
  expect(hidden).toMatchObject({ internalOnly: true, uniqueTriggered: true, cooldown: 0.3, skillData: { storedUses: 4 } });
  expect(Object.keys(hidden.levelScaling ?? {})).toHaveLength(40);
  expect([1, 17, 20, 40].map(level => hidden.levelScaling?.[level]?.attackDamageMultiplierPct))
    .toEqual([60, 162, 187, 497]);
  for (const [name, currentId] of [
    ['Ice Fragments', 'poe2_icefragments'], ['冰霜碎片', 'poe2_icefragments'], ['寒冰碎片', 'poe2_iceshards'],
  ] as const) {
    expect(findPoe2ItemTriggeredSkill(name)).toBeUndefined();
    expect(findGemByName('poe2', name)?.id).toBe(currentId);
  }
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
