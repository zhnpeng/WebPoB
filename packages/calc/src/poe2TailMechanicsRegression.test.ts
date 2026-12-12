import { describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { ModFlag } from '@webpob/core';
import { parseModLine } from './modParser.js';

describe('PoE 2 tail mechanics regressions', () => {
  it('routes Strength damage from Iron Grip to spells and Iron Will to projectile attacks', () => {
    for (const [line, flags] of [
      ['Iron Grip', ModFlag.Spell],
      ['Iron Will', ModFlag.Attack | ModFlag.Projectile],
    ] as const) {
      expect(parseModLine(line, 'Synthetic item', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Damage', type: 'INC', value: 1, flags,
          tags: [{ type: 'PerStat', stat: 'Str', div: 2 }] }),
        expect.objectContaining({ name: 'NoStrLifeBonus', type: 'FLAG', value: true }),
      ]);
    }
  });

  it('includes fixed life reservation when evaluating low-life critical damage', () => {
    registerGemsData('poe2', { game: 'poe2', count: 1, gems: [{
      id: 'tail_crit_spell', en: 'Synthetic Crit Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell'], ct: 1, cc: 10, bd: { Fire: [100, 100] },
    }] });
    const build = createSamplePoe2Build();
    build.items = {};
    build.equipped = {};
    build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    build.skills = [{ id: 'main', label: 'Synthetic spell', enabled: true,
      gems: [{ instanceId: 'active', gemId: 'tail_crit_spell', enabled: true, level: 20, quality: 0 }] }];
    build.mainSkillGroupId = 'main';
    build.config = { ...build.config, conditionLowLife: false,
      customMods: '30% more Critical Damage Bonus when on Low Life' };
    const full = calculateBuild(build);
    expect(full.offence.critMultiplier).toBe(200);

    build.config.customMods += '\nReserves 75% of Life';
    const reserved = calculateBuild(build);
    expect(reserved.defence.lifeUnreserved).toBe(Math.floor(reserved.defence.life / 4));
    expect(reserved.offence.critMultiplier).toBe(230);
  });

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

  it('scales hit-applied poison with cast speed for channels that specify channelTimeOverride', () => {
    registerGemsData('poe2', { game: 'poe2', count: 1, gems: [{
      id: 'tail_channel_poison', en: 'Synthetic Chaos Channel', cat: 'active', color: 'blue',
      tags: ['spell', 'chaos', 'channelling'], stypes: ['Spell', 'Chaos', 'Channel'],
      ct: 0.25, cc: 0, bd: { Chaos: [100, 100] },
      sdata: { channelRelease: true, channelTimeOverride: 0.25, minChannelTime: 0.6, showAverage: true },
    }] });
    const poisonBuild = createSamplePoe2Build();
    poisonBuild.equipped = {};
    poisonBuild.items = {};
    poisonBuild.tree = { ...poisonBuild.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    poisonBuild.skills = [{ id: 'main', label: 'Synthetic chaos channel', enabled: true,
      gems: [{ instanceId: 'active', gemId: 'tail_channel_poison', enabled: true, level: 20, quality: 0 }] }];
    poisonBuild.mainSkillGroupId = 'main';
    poisonBuild.config = { ...poisonBuild.config, enemyChaosResist: 0, customMods: '5% chance to Poison on Hit' };
    const poisonBase = calculateBuild(poisonBuild).offence;
    poisonBuild.config = { ...poisonBuild.config, enemyChaosResist: 0, customMods: '5% chance to Poison on Hit\n50% increased Cast Speed' };
    const poisonFaster = calculateBuild(poisonBuild).offence;
    expect(poisonBase.speed).toBe(4);
    expect(poisonFaster.speed).toBe(6);
    expect(poisonBase.poisonDps).toBeGreaterThan(0);
    // PoE 2 1.0 base poison duration is 4s: 4 * 0.05 * 4 = 0.80 -> min(1, 6 * 0.05 * 4) = 1.00 => 1.25x.
    expect(poisonFaster.poisonDps / poisonBase.poisonDps).toBeCloseTo(1.25, 2);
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
