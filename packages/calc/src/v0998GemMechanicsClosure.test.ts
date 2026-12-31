import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GameId, GemInstance, Mod } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './index.js';
import { computeGroupOffence, getMainSkillAilmentBreakdownMeta, getMainSkillMinionBreakdownMeta } from './calcOffence.js';
import { runCalcDefence } from './calcDefence.js';
import { runCalcSetup } from './calcSetup.js';
import { evaluateModTags, type ModEvalContext } from './modTagEval.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

const gem = (gemId: string, instance: Partial<GemInstance> = {}): GemInstance =>
  ({ gemId, instanceId: gemId, enabled: true, level: 20, quality: 0, ...instance });

function buildWith(game: GameId, ...groups: GemInstance[][]): Build {
  const build = createEmptyBuild(game);
  build.skills = groups.map((gems, i) => ({ id: String(i), label: '', enabled: true, gems }));
  build.mainSkillGroupId = '0';
  build.config.enemyArmour = 0;
  build.config.enemyEvasion = 0;
  build.config.usePowerCharges = false;
  build.config.useFrenzyCharges = false;
  build.config.useEnduranceCharges = false;
  return build;
}

function configure(build: Build, raw: NonNullable<Build['config']['rawInputs']>) {
  const copy = structuredClone(build);
  copy.config.rawInputs = { ...copy.config.rawInputs, ...raw };
  return copy;
}

function fromOracle(id: string): Build {
  return xmlToBuild(snapshots.find(snapshot => snapshot.id === id)!.xml);
}

function minionModifiers(build: Build) {
  return getMainSkillMinionBreakdownMeta(calculateBuild(build).offence)!.minionDb;
}

function skillModifiers(build: Build) {
  const setup = runCalcSetup(build);
  const defence = runCalcDefence(build, setup);
  const result = computeGroupOffence(build, { playerDb: setup.db, enemyDb: setup.auraEnemyDb, minionDb: setup.auraMinionDb },
    defence.defence, build.skills[0], setup.uniqueGearResult, setup.activePower, [], setup.preUniqueRes,
    defence.postUniqueRes, setup.expandPoe2LocalRunes, undefined, true);
  return getMainSkillAilmentBreakdownMeta(result.offence)!;
}

describe('compiled conditions', () => {
  const query = (expression: string, context: Partial<ModEvalContext> = {}) => {
    const mod: Mod = { name: 'Damage', type: 'MORE', value: 15, flags: 0, keywordFlags: 0, source: 'Test',
      tags: [{ type: 'Condition', var: expression }] };
    return evaluateModTags(mod, { conditions: {}, multipliers: {}, stats: {}, ...context }).active;
  };

  it('sums threshold lists and preserves ordinary disjunctions', () => {
    expect(query('MultiplierThreshold:FrenzyCharge|PowerCharge|EnduranceCharge:1')).toBe(false);
    expect(query('MultiplierThreshold:FrenzyCharge|PowerCharge|EnduranceCharge:2',
      { multipliers: { EnduranceCharge: 1, FrenzyCharge: 1 } })).toBe(true);
    expect(query('MultiplierThreshold:FrenzyCharge|PowerCharge:1:upper',
      { multipliers: { FrenzyCharge: 1, PowerCharge: 1 } })).toBe(false);
    expect(query('StatThreshold:A|B:5:upper', { stats: { A: 2, B: 3 } })).toBe(true);
    expect(query('StatThreshold:Chain:1', { stats: { ChainRemaining: 3 } })).toBe(false);
    expect(query('A|B', { conditions: { B: true } })).toBe(true);
    expect(query('MultiplierThreshold:NearbyAlly:1|CompanionInPresence', { conditions: { CompanionInPresence: true } })).toBe(true);
  });

  it('matches skill names, transformed variants, summoning skills and case-insensitive IDs', () => {
    expect(query('SkillName:Cleave', { skillName: 'Vaal Cleave of Rage' })).toBe(true);
    expect(query('SkillName:Cleave', { skillNameAliases: ['Cleave'] })).toBe(true);
    expect(query('SkillName:Summon Reaper', { skillName: 'Slam', summonSkillName: 'Summon Reaper of Revenants' })).toBe(true);
    expect(query('SkillId:ZombieSlam', { skillId: 'zombieslam' })).toBe(true);
    expect(query('SkillId:ZombieSlam', { skillId: 'Melee' })).toBe(false);
  });

  it('activates Charge Inhibitor when any supported charge is present', () => {
    const build = buildWith('poe2', [gem('poe2_spark'), gem('poe2_chargeinhibitorsupport', { level: 1 })]);
    const alone = calculateBuild(buildWith('poe2', [gem('poe2_spark')])).offence;
    expect(calculateBuild(build).offence.averageHit).toBe(alone.averageHit);
    build.config.useEnduranceCharges = true;
    build.config.enduranceCharges = 1;
    expect(calculateBuild(build).offence.averageHit / alone.averageHit).toBeCloseTo(1.15, 3);
  });
});

describe('PoE 2 gem combat inputs', () => {
  it.each(['poe2_manatempest', 'poe2_manabattery'])('applies %s only to mana-cost spells in another group', id => {
    const build = buildWith('poe2', [gem('poe2_spark')], [gem(id)]);
    const off = structuredClone(build);
    off.skills[1]!.enabled = false;
    const baseline = calculateBuild(off).offence;
    expect(calculateBuild(build).offence.averageHit / baseline.averageHit).toBeCloseTo(1.78, 3);
    if (id === 'poe2_manatempest') expect(skillModifiers(build).skillDb.getEvalContext().conditions.Empowered).toBe(true);
    for (const variant of [build, off]) variant.config.customMods = 'Blood Magic';
    expect(calculateBuild(build).offence.manaCost).toBe(0);
    expect(calculateBuild(build).offence.averageHit).toBe(calculateBuild(off).offence.averageHit);
  });

  it.each([
    ['poe2_chainsupport', 'skillChainCount', 0.70],
    ['poe2_chainsupporttwo', 'skillChainCount', 0.50],
    ['poe2_chainsupportthree', 'skillChainCount', 0.60],
    ['poe2_forksupport', 'skillForkCount', 0.70],
    ['poe2_piercesupport', 'skillPierceCount', 0.80],
  ] as const)('applies the %s penalty after a projectile uses its capability', (id, input, factor) => {
    const build = buildWith('poe2', [gem('poe2_spark'), gem(id, { level: 1 })]);
    const before = calculateBuild(build).offence;
    const after = calculateBuild(configure(build, { [input]: 1 })).offence;
    expect(before.averageHit).toBeGreaterThan(0);
    expect(after.averageHit / before.averageHit).toBeCloseTo(factor, 3);
    expect(calculateBuild(configure(build, { [input]: 0 })).offence.averageHit).toBe(before.averageHit);
  });

  it('still bases PoE 1 Arc on remaining chains', () => {
    const build = buildWith('poe1', [gem('poe1_arc')]);
    const before = calculateBuild(build).offence.averageHit;
    expect(calculateBuild(configure(build, { skillChainCount: 1 })).offence.averageHit).toBeLessThan(before);
  });

  it.each([
    ['poe2_freshclipsupport', 'multiplierBoltsReloadedPer8Seconds', 1],
    ['poe2_freshclipsupporttwo', 'multiplierBoltsReloadedPer8Seconds', 1],
    ['poe2_rapidclipsupport', 'multiplierBoltsReloadedPer4Seconds', 2],
  ] as const)('uses auto reloads and explicit overrides for %s', (id, input, perBolt) => {
    const build = fromOracle('poe2_crossbow_additional_bolt_instant_reload');
    build.config.enemyArmour = 0;
    build.skills[0]!.gems.push(gem(id, { level: 1 }));
    const damage = (probe: Build) => {
      const meta = skillModifiers(probe);
      return meta.skillDb.more('Damage', meta.flags, meta.keywordFlags);
    };
    const zero = damage(configure(build, { [input]: 0 }));
    expect(damage(build)).toBeGreaterThan(zero);
    expect(damage(configure(build, { [input]: 10 })) / zero).toBeCloseTo(1 + perBolt / 10, 5);
    build.config.customMods += '\n100% chance when you Reload an empty clip for that Crossbow skill to not expend Ammunition for 5 seconds';
    expect(damage(build)).toBe(zero);
  });

  it('uses configured presence time and caps Attrition damage and culling', () => {
    const build = buildWith('poe2', [gem('poe2_spark')], [gem('poe2_attrition')]);
    build.config.enemyIsBoss = 'Pinnacle';
    const at = (seconds: number) => calculateBuild(configure(build, { multiplierEnemyPresenceSeconds: seconds })).offence;
    expect(at(4).averageHit / at(0).averageHit).toBeCloseTo(1.02, 3);
    expect(at(120).averageHit / at(0).averageHit).toBeCloseTo(1.59, 3);
    expect(at(31).totalDps / at(31).hitDps).toBeCloseTo(1 / 0.95, 3);
    expect(at(30).totalDps).toBe(at(30).hitDps);
  });

  it('clamps Flameblast and Crushing Earth stages and starts at one', () => {
    const build = buildWith('poe2', [gem('poe2_flameblast')]);
    const one = calculateBuild(build).offence;
    const three = calculateBuild(configure(build, { multiplierFlameblastStage: 3 })).offence;
    expect(three.averageHit / one.averageHit).toBeCloseTo(3.25 / 1.75, 3);
    expect(calculateBuild(configure(build, { multiplierFlameblastStage: 20 })).offence.averageHit)
      .toBe(calculateBuild(configure(build, { multiplierFlameblastStage: 10 })).offence.averageHit);
    const earth = buildWith('poe2', [gem('poe2_crushingearth')]);
    expect(calculateBuild(configure(earth, { multiplierCrushingEarthStage: 3 })).offence.averageHit /
      calculateBuild(earth).offence.averageHit).toBeCloseTo(3.4 / 1.8, 3);
  });

  it.each([
    ['poe2_concoctsupport', 0.20], ['poe2_concoctsupporttwo', 0.30],
  ] as const)('scales %s bleed with equipped flask charges', (id, fraction) => {
    const build = buildWith('poe2', [gem('poe2_boneshatter'), gem(id, { level: 1 })]);
    build.items.weapon = parseItemText('Rarity: NORMAL\nMarauding Mace', 'weapon', 'poe2')!;
    build.equipped['Weapon 1'] = 'weapon';
    build.config.customMods = '100% chance to inflict Bleeding on Hit';
    const before = calculateBuild(build).offence.bleedDps;
    build.items.flask = parseItemText('Rarity: NORMAL\nGreater Life Flask\nConsumes 10 of 71 Charges on use', 'flask', 'poe2')!;
    build.equipped['Flask 1'] = 'flask';
    expect(before).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.bleedDps / before).toBeCloseTo(1 + 0.03 * Math.floor(71 * fraction), 3);
  });

  it.each([
    ['poe2_ambrosiasupport', 0.14, 2], ['poe2_ambrosiasupporttwo', 0.35, 1],
  ] as const)('scales %s extra lightning with equipped flask charges', (id, fraction, perCharge) => {
    const build = buildWith('poe2', [gem('poe2_spark'), gem(id, { level: 1 })]);
    const before = calculateBuild(build).offence.averageHit;
    build.items.flask = parseItemText('Rarity: NORMAL\nGreater Mana Flask\nConsumes 10 of 71 Charges on use', 'flask', 'poe2')!;
    build.equipped['Flask 2'] = 'flask';
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1 + perCharge * Math.floor(71 * fraction) / 100, 3);
  });

  it.each([['poe2_refractionsupport', 20, 15], ['poe2_refractionsupporttwo', 30, 20]] as const)
    ('applies %s to player defence from a planted banner', (id, armour, deflection) => {
      const build = buildWith('poe2', [gem('poe2_spark')], [gem('poe2_warbanner'), gem(id, { level: 1 })]);
      expect(runCalcSetup(build).db.sum('BASE', 'EvasionGainAsDeflection')).toBe(0);
      const db = runCalcSetup(configure(build, { bannerPlanted: true, multiplierValourStacks: 20 })).db;
      expect(db.getEvalContext().multipliers.ValourStacks).toBe(20);
      for (const element of ['Fire', 'Cold', 'Lightning']) {
        expect(db.sum('BASE', `ArmourAppliesTo${element}DamageTaken`)).toBe(armour);
      }
      expect(db.sum('BASE', 'EvasionGainAsDeflection')).toBe(deflection);
    });

  it('clamps Whirlwind stage multipliers', () => {
    const build = buildWith('poe2', [gem('poe2_whirlwindlance', { statSetIndex: 2 })]);
    build.items.weapon = parseItemText('Rarity: NORMAL\nHunting Spear', 'weapon', 'poe2')!;
    build.equipped['Weapon 1'] = 'weapon';
    const at = (stages: number) => skillModifiers(configure(build, { multiplierWhirlwindStages: stages })).skillDb.getEvalContext().multipliers;
    expect(at(1).WhirlwindStageAfterFirst).toBe(0);
    expect(at(3).WhirlwindStageAfterFirst).toBe(2);
    expect(at(9).WhirlwindStages).toBe(4);
    expect(at(9).WhirlwindStageAfterFirst).toBe(3);
    const three = skillModifiers(configure(build, { multiplierWhirlwindStages: 3 }));
    expect(three.skillDb.more('Damage', three.flags, three.keywordFlags)).toBe(4);
  });
});

describe('PoE 1 global buffs and minion skills', () => {
  function withSword(...gems: GemInstance[]) {
    const build = buildWith('poe1', gems);
    build.items.weapon = parseItemText('Rarity: NORMAL\nCorsair Sword', 'weapon', 'poe1')!;
    build.equipped['Weapon 1'] = 'weapon';
    return build;
  }

  it.each(['poe1_vaalcleave', 'poe1_vaalcleavealtx'])('uses the enabled %s buff on Cleave of Rage', id => {
    const build = withSword(gem('poe1_cleavealtx'));
    build.skills.push({ id: 'buff', label: '', enabled: true,
      gems: [gem(id, { enableGlobal1: true, enableGlobal2: false })] });
    const low = configure(build, { conditionEnemyLowLife: true });
    const baseline = structuredClone(low);
    baseline.skills[1]!.gems[0]!.enableGlobal1 = false;
    expect(calculateBuild(low).offence.averageHit / calculateBuild(baseline).offence.averageHit).toBeCloseTo(1.6, 3);
    expect(calculateBuild(build).offence.areaOfEffectMod).toBe(1.6);
    expect(calculateBuild(build).offence.averageHit).toBe(calculateBuild(baseline).offence.averageHit);
  });

  it('uses the Rage Support threshold and inherent 1% more attack damage per Rage', () => {
    const build = withSword(gem('poe1_cleave'), gem('poe1_supportrage'));
    const zero = calculateBuild(build).offence;
    const nine = calculateBuild(configure(build, { useRage: true, rageCount: 9 })).offence;
    const ten = calculateBuild(configure(build, { useRage: true, rageCount: 10 })).offence;
    expect(nine.averageHit / zero.averageHit).toBeCloseTo(1.09, 3);
    expect(ten.averageHit / zero.averageHit).toBeCloseTo(1.1, 3);
    expect(nine.speed).toBe(zero.speed);
    expect(ten.speed / zero.speed).toBeCloseTo(1.19, 2);
  });

  it('clamps Steel Shards before increasing Lancing Steel projectile count', () => {
    const build = withSword(gem('poe1_lancingsteel'));
    const at = (count: number) => configure(build, { multiplierSteelShardConsumed: count });
    expect(runCalcSetup(at(30)).db.getEvalContext().multipliers.SteelShardConsumed).toBe(12);
    const projectiles = (count: number) => calculateBuild(at(count)).offence.projectileCount!;
    expect(projectiles(0)).toBeGreaterThan(0);
    expect(projectiles(2)).toBe(2 * projectiles(0));
    expect(projectiles(30)).toBe(3 * projectiles(0));
  });
  it.each(['poe1_summonreaper', 'poe1_summonreaperaltx', 'poe1_summonreaperalty'])('applies %s penalties only to other minions', id => {
    const zombie = buildWith('poe1', [gem('poe1_raisezombie')], [gem(id)]);
    const reaper = buildWith('poe1', [gem(id)], [gem('poe1_raisezombie')]);
    expect(minionModifiers(zombie).more('Damage')).toBeCloseTo(0.71);
    expect(minionModifiers(zombie).more('Life')).toBeCloseTo(1.38 * 0.71);
    const zombieLife = (build: Build) => calculateBuild(build).allies?.find(ally => ally.gemId === 'poe1_raisezombie')?.life ?? 0;
    const penalizedLife = zombieLife(zombie);
    expect(minionModifiers(reaper).more('Life')).toBe(1);
    expect(minionModifiers(reaper).more('Damage')).toBe(id === 'poe1_summonreaperaltx' ? 0.7 : 1);
    zombie.skills[1]!.enabled = false;
    expect(minionModifiers(zombie).more('Damage')).toBe(1);
    expect(penalizedLife / zombieLife(zombie)).toBeCloseTo(5431 / 7648, 3);
  });

  it('uses the ZombieSlam skill ID only for the selected Slam', () => {
    const build = buildWith('poe1', [gem('poe1_raisezombiealtx', { skillMinionSkill: 2 })]);
    const slam = minionModifiers(build);
    expect(slam.sum('INC', 'CooldownRecovery')).toBe(76);
    expect(slam.sum('INC', 'AreaOfEffect')).toBe(76);
    expect(calculateBuild(build).offence.areaOfEffectMod).toBe(1.76);
    build.skills[0]!.gems[0]!.skillMinionSkill = 1;
    expect(minionModifiers(build).sum('INC', 'CooldownRecovery')).toBe(0);
  });

  it('supplies Fresh Meat critical stats and Adrenaline to the supported minion', () => {
    const build = buildWith('poe1', [gem('poe1_raisezombie'), gem('poe1_supportfreshmeat')]);
    const minion = minionModifiers(configure(build, { conditionFreshMeatActive: true }));
    expect(minion.sum('BASE', 'CritChance')).toBe(3.9);
    expect(minion.sum('BASE', 'CritMultiplier')).toBe(69);
    expect(minion.sum('INC', 'Damage')).toBe(100);
    expect(minion.sum('INC', 'Speed')).toBe(25);
    expect(minionModifiers(build).sum('BASE', 'CritChance')).toBe(0);
  });

  it('collects Innervation, Holy Relic Boon and Siphoning Trap across groups', () => {
    const build = buildWith('poe1', [gem('poe1_arc')], [gem('poe1_fireball'), gem('poe1_supportinnervate')],
      [gem('poe1_summonholyrelic')], [gem('poe1_siphoningtrap')]);
    const off = runCalcSetup(build).db;
    const active = runCalcSetup(configure(build, { conditionInnervationActive: true, conditionHolyRelicBoonActive: true,
      conditionSiphoningTrapSiphoning: true, multiplierEnemyAffectedBySiphoningTrap: 2 })).db;
    expect(active.sum('BASE', 'LightningMax') - off.sum('BASE', 'LightningMax')).toBe(145);
    expect(active.sum('BASE', 'LifeRegen') - off.sum('BASE', 'LifeRegen')).toBeCloseTo(154.5833 + 324.4 + 2 * 32.4333);
    expect(active.sum('BASE', 'ManaRegen') - off.sum('BASE', 'ManaRegen')).toBeCloseTo(17.2 + 2 * 1.7167);
  });

  it('activates Companionship with exactly one summoned minion or the explicit condition', () => {
    const build = buildWith('poe1', [gem('poe1_summonreaper'), gem('poe1_supportcompanionship')]);
    expect(runCalcSetup(build).db.sum('BASE', 'takenFromMinionBeforeYou')).toBe(15);
    expect(minionModifiers(build).more('DamageTaken')).toBeCloseTo(0.72);
    expect(calculateBuild(build).defence.maxPhysHitTaken / calculateBuild(configure(build, { TotalMinionLife: 0 })).defence.maxPhysHitTaken)
      .toBeCloseTo(1 / 0.85, 2);
    build.skills.push({ id: 'second', label: '', enabled: true, gems: [gem('poe1_raisezombie')] });
    expect(runCalcSetup(build).db.sum('BASE', 'takenFromMinionBeforeYou')).toBe(0);
    expect(minionModifiers(configure(build, { conditionOnlyMinion: true })).more('DamageTaken')).toBeCloseTo(0.72);
  });

  it('caps Blood Charges and accounts for both Reap damage and life cost', () => {
    const build = fromOracle('poe1_reap_three_blood_charges');
    const zero = calculateBuild(configure(build, { useBloodCharges: false })).offence;
    const three = calculateBuild(build).offence;
    expect(three.totalDps).toBeCloseTo(4062.5, 0);
    expect(three.averageHit / zero.averageHit).toBeCloseTo(1.45, 3);
    expect(three.lifeCost).toBe(73);
    expect(calculateBuild(configure(build, { overrideBloodCharges: 99 })).offence.averageHit / zero.averageHit)
      .toBeCloseTo(1.75, 3);
  });

  it.each(['poe1_vaalreap', 'poe1_vaalreapaltx'])('grants +4 maximum Blood Charges from a separate %s primary buff', id => {
    const base = structuredClone(fromOracle('poe1_reap_three_blood_charges'));
    delete base.config.rawInputs!.overrideBloodCharges;
    delete base.config.rawInputs!.multiplierBloodCharges;
    const baseOff = calculateBuild(base).offence;
    expect(baseOff.averageHit).toBeCloseTo(531.06, 1);
    expect(baseOff.lifeCost).toBe(92);

    const withVaal = structuredClone(base);
    withVaal.skills.push({
      id: 'vaal-reap-buff',
      label: '',
      enabled: true,
      gems: [gem(id, { enableGlobal1: true, enableGlobal2: false })],
    });
    const vaalOff = calculateBuild(withVaal).offence;
    expect(runCalcSetup(withVaal).db.getEvalContext().multipliers.BloodCharge).toBe(9);
    expect(vaalOff.averageHit).toBeCloseTo(713.39, 1);
    expect(vaalOff.lifeCost).toBe(128);

    // Duplicate Vaal Reap gems do not stack past +4 maximum Blood Charges, and disabling enableGlobal1 restores 5 charges.
    const dupVaal = structuredClone(withVaal);
    dupVaal.skills.push({
      id: 'vaal-reap-dup',
      label: '',
      enabled: true,
      gems: [gem('poe1_vaalreap', { enableGlobal1: true, enableGlobal2: false })],
    });
    expect(runCalcSetup(dupVaal).db.getEvalContext().multipliers.BloodCharge).toBe(9);

    withVaal.skills[1]!.gems[0]!.enableGlobal1 = false;
    const disabledOff = calculateBuild(withVaal).offence;
    expect(runCalcSetup(withVaal).db.getEvalContext().multipliers.BloodCharge).toBe(5);
    expect(disabledOff.averageHit).toBeCloseTo(531.06, 1);
    expect(disabledOff.lifeCost).toBe(92);
  });
});
