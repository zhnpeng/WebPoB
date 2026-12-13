import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  const gems: CompactGemsPayload = JSON.parse(readFileSync(
    new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
  ));
  registerGemsData('poe2', gems);
});

function offenceFor(gemId: string) {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.tree.allocatedNodeIds = [];
  build.items = {
    sword: {
      id: 'sword', name: 'Synthetic Sword', baseName: 'Synthetic Sword', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: {
        weaponType: 'Sword', physicalMin: 100, physicalMax: 200,
        critChance: 5, attacksPerSecond: 1.6, twoHanded: false,
      },
    },
  };
  build.equipped = { 'Weapon 1': 'sword' };
  build.skills = [{
    id: 'main', label: 'Main', enabled: true,
    gems: [{ instanceId: 'active', gemId, level: 20, quality: 0, enabled: true }],
  }];
  build.mainSkillGroupId = 'main';
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyLevel: 1, enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0,
    customMods: "Your hits can't be Evaded\nNever deal Critical Hits",
  });
  return calculateBuild(build).offence;
}

describe('PoE 2 primary metric display mode', () => {
  it('exposes Charged Slash Average Damage as a single hit instead of hit DPS', () => {
    const offence = offenceFor('poe2_chargedslash');
    expect(offence.mainSkillName.en).toBe('Charged Slash');
    expect(offence.mainSkillName.zh).toBe('充能挥砍');
    expect(offence.showAverage).toBe(true);
    expect(offence.totalDps).toBeGreaterThan(0);
    expect(offence.hitChance).toBe(100);
    expect(offence.totalDps).toBe(offence.averageHit);
    expect(offence.speed).toBeGreaterThan(1);
    expect(offence.totalDps).toBeLessThan(offence.hitDps);
  });

  it('keeps Spark in DPS mode', () => {
    const offence = offenceFor('poe2_spark');
    expect(offence.mainSkillName.en).toBe('Spark');
    expect(offence.showAverage).toBeFalsy();
    expect(offence.hitDps).toBeGreaterThan(0);
    expect(offence.totalDps).toBeGreaterThanOrEqual(offence.hitDps);
  });
});
