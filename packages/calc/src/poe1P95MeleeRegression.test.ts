import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';

describe('PoE 1 on-hit Onslaught cadence', () => {
  it('requires a removable Endurance Charge even when hit recently', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['You gain Onslaught for 5 seconds per Endurance Charge when Hit'], 'Synthetic', { game: 'poe1' }));
    db.setCondition('BeenHitRecently', true);
    db.setMultiplier('EnduranceCharge', 4);
    db.setMultiplier('RemovableEnduranceCharge', 0);
    expect(db.flag('Onslaught')).toBe(false);
    db.setMultiplier('RemovableEnduranceCharge', 1);
    expect(db.flag('Onslaught')).toBe(true);
    db.setCondition('BeenHitRecently', false);
    expect(db.flag('Onslaught')).toBe(false);
  });
});

describe('PoE 1 melee offence and supporting buffs', () => {
  beforeAll(registerOracleData);

  function synthetic(id: string) {
    const benchmark = snapshots.find((entry) => entry.id === id);
    if (!benchmark) throw new Error(`Missing benchmark ${id}`);
    return xmlToBuild(benchmark.xml);
  }

  it('applies generic triple damage and enables Champion Intimidate by default', () => {
    const build = synthetic('poe1_p95_champion_intimidate_triple_damage');
    const base = calculateBuild(build);
    build.config.rawInputs = { ...build.config.rawInputs, conditionChampionIntimidate: false };
    const noIntimidate = calculateBuild(build);
    expect(base.offence.offenceSummary?.dominantEnemyDamageTakenPct).toBe(10);
    expect(noIntimidate.offence.offenceSummary?.dominantEnemyDamageTakenPct).toBeUndefined();
    expect(parseModLines(['100% chance to deal Triple Damage'], 'Synthetic', { game: 'poe1' }))
      .toEqual([expect.objectContaining({ name: 'TripleDamageChance', type: 'BASE', value: 100 })]);
  });

  it('averages confirmation across weapons with different local accuracy', () => {
    const out = calculateBuild(synthetic('poe1_p95_dual_wield_local_accuracy'));
    expect(out.offence.hitChance).toBe(27);
    expect(out.offence.critChance).toBe(1.35);
  });

  it('applies Spider Web resistance to the enemy when webs are active', () => {
    const build = synthetic('poe1_p95_spider_web_resistance');
    const active = calculateBuild(build);
    build.config.rawInputs = { ...build.config.rawInputs, aspectOfTheSpiderWebStacks: 0 };
    const inactive = calculateBuild(build);
    expect(active.offence.offenceSummary?.dominantEnemyResistPct).toBe(build.config.enemyFireResist - 15);
    expect(inactive.offence.offenceSummary?.dominantEnemyResistPct).toBe(build.config.enemyFireResist);
    expect(active.defence.fireResist).toBe(inactive.defence.fireResist);
  });

  it('applies Eclipse bonuses and limits Holy Relic to successful attacks', () => {
    const build = synthetic('poe1_p95_holy_relic_attack_trigger');
    const triggered = calculateBuild(build);
    const attackGroup = build.skills[1]!;
    const attack = calculateBuild({ ...build, mainSkillGroupId: attackGroup.id });
    expect(triggered.offence.mainSkillLevel).toBe(22);
    expect(triggered.offence.mainSkillQuality).toBe(16);
    expect(triggered.offence.speed).toBeCloseTo(attack.offence.speed * attack.offence.hitChance / 100, 2);
    expect(calculateBuild({ ...build, skills: [build.skills[0]!] }).offence.speed)
      .toBeGreaterThan(triggered.offence.speed);
  });

  it('combines Guardian and party critical multipliers and applies culling once', () => {
    const build = synthetic('poe1_p95_minion_guardian_party_culling');
    const both = calculateBuild(build).offence;
    expect(both.critMultiplier).toBe(230);
    expect(both.totalDps).toBeCloseTo(both.hitDps / 0.9, 2);
    build.config.importedPartyMods = [];
    const guardianOnly = calculateBuild(build).offence;
    expect(guardianOnly.critMultiplier).toBe(180);
    expect(guardianOnly.totalDps).toBeCloseTo(guardianOnly.hitDps / 0.9, 2);
  });

  it('counts sockets from preceding groups in the same equipment slot', () => {
    const build = synthetic('poe1_p95_matching_socket_quality_offset');
    const twoGroups = calculateBuild(build).offence;
    const oneGroup = calculateBuild({ ...build, skills: build.skills.slice(1) }).offence;
    expect(twoGroups.hitDps).toBeLessThan(oneGroup.hitDps);
  });
});
