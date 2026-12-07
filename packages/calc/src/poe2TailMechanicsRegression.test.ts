import { describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from './engine.js';

describe('PoE 2 tail mechanics regressions', () => {
  it('uses cast speed for hits when a channel specifies its own stage interval', () => {
    registerGemsData('poe2', { game: 'poe2', count: 1, gems: [{
      id: 'tail_channel', en: 'Synthetic Fire Channel', cat: 'active', color: 'blue',
      tags: ['spell', 'fire', 'channelling'], stypes: ['Spell', 'Fire', 'Channel'],
      ct: 0.25, cc: 0, bd: { Fire: [100, 100] },
      sdata: { channelRelease: true, channelTimeOverride: 0.25, minChannelTime: 0.6, showAverage: true },
    }] });
    const build = createSamplePoe2Build();
    build.equipped = {};
    build.items = {};
    build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    build.skills = [{ id: 'main', label: 'Synthetic channel', enabled: true,
      gems: [{ instanceId: 'active', gemId: 'tail_channel', enabled: true, level: 20, quality: 0 }] }];
    build.mainSkillGroupId = 'main';
    build.config = { ...build.config, enemyFireResist: 0, customMods: '50% increased Cast Speed' };

    const { speed, hitDps, totalDps } = calculateBuild(build).offence;
    expect(speed).toBe(6);
    expect(totalDps).toBeGreaterThan(0);
    expect(hitDps).toBeCloseTo(6 * totalDps, 1);

    const withLowLifeMods = [
      '50% increased Cast Speed',
      '120% increased Damage with Hits against Enemies that are on Low Life',
      'Enemies in your Presence count as being on Low Life',
    ].join('\n');
    build.config.customMods = withLowLifeMods;
    build.config.rawInputs = { enemyDistance: 100 };
    expect(calculateBuild(build).offence.hitDps).toBe(hitDps);
    build.config.rawInputs = { enemyDistance: 20 };
    expect(calculateBuild(build).offence.hitDps).toBeCloseTo(2.2 * hitDps, 1);
    build.config.rawInputs.enemyDistance = 100;
    build.config.rawInputs.conditionEnemyLowLife = true;
    expect(calculateBuild(build).offence.hitDps).toBeCloseTo(2.2 * hitDps, 1);
  });

  it('keeps the Combust hit from Temper Weapon without an independent attack rate', () => {
    registerGemsData('poe2', { game: 'poe2', count: 2, gems: [
      { id: 'poe2_temperweapon', en: 'Temper Weapon', cat: 'active', color: 'white',
        tags: ['buff'], stypes: ['Buff', 'EmpowersOtherSkill', 'Channel'] },
      { id: 'poe2_temperweaponcombustionplayer', en: 'Combust', cat: 'active', color: 'white',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee', 'Triggered', 'InbuiltTrigger', 'NoAttackOrCastTime'],
        am: 100, sdata: { showAverage: true, cannotBeEvaded: true } },
    ] });
    const build = createSamplePoe2Build();
    build.items = { mace: { id: 'mace', rarity: 'RARE', name: 'Synthetic Mace', baseName: 'Test Mace',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } } };
    build.equipped = { 'Weapon 1': 'mace' };
    build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    build.skills = [{ id: 'main', label: 'Temper Weapon', enabled: true, mainActiveSkillIndex: 2,
      gems: [{ instanceId: 'active', gemId: 'poe2_temperweapon', enabled: true, level: 20, quality: 0 }] }];
    build.mainSkillGroupId = 'main';
    build.config = { ...build.config, enemyArmour: 0 };

    const { speed, hitDps, totalDps } = calculateBuild(build).offence;
    expect(speed).toBe(0);
    expect(hitDps).toBe(0);
    expect(totalDps).toBeGreaterThan(0);
  });
});
