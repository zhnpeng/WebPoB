import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, BuildConfig, ModTag } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { computeOffence } from '../calcOffence.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { primeCombatStancesAndResources } from '../setupConfigAndCharges.js';

type Gem = CompactGemsPayload['gems'][number];
type Inputs = NonNullable<BuildConfig['rawInputs']>;
const spell = (id: string, extra: Partial<Gem> = {}): Gem => ({
  id, en: id, cat: 'active', color: 'blue', tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'],
  ct: 1, cc: 0, mc: 24, bd: { Physical: [100, 100] }, ...extra,
});
const attack = (id: string, extra: Partial<Gem>): Gem => ({
  id, en: id, cat: 'active', color: 'red', tags: ['attack'], stypes: ['Attack', 'Damage', 'Hit'],
  ct: 1, am: 100, ...extra,
});
const support = (id: string, cmods: Gem['cmods']): Gem => ({
  id, en: id, cat: 'support', color: 'red', tags: ['support'], cmods,
});
const multiplier = (name: string): ModTag => ({ type: 'Multiplier', var: name });
const condition = (name: string): ModTag => ({ type: 'Condition', var: name });
const bloodMods: Gem['cmods'] = [
  { n: 'CorruptedBlood', t: 'BASE', v: 12.5 },
  { n: 'CorruptedBlood', t: 'INC', v: 50 },
  { n: 'CorruptedBlood', t: 'MORE', v: 20 },
];
const cooldown = { cd: 2, sdata: { storedUses: 1, baseLifeCost: 10 } };

beforeAll(() => {
  const gems: Gem[] = [
    spell('sync_spell'),
    spell('sync_hazard', { stypes: ['Spell', 'Damage', 'Hit', 'Hazard'],
      cmods: [{ n: 'CanCreateHazards', t: 'FLAG', v: true }] }),
    support('sync_rearm', [
      { n: 'HazardRearmChance', t: 'BASE', v: 70, tags: [{ type: 'SkillType', skillType: 'Hazard' }] },
      { n: 'HazardRearmChance', t: 'BASE', v: 50 },
    ]),
    attack('sync_ammo', { tags: ['attack', 'projectile'], stypes: ['Attack', 'Damage', 'Hit', 'CrossbowAmmoSkill', 'Projectile'],
      sdata: { boltCount: 2, reloadTime: 1 } }),
    support('sync_rapid', [{ n: 'Damage', t: 'MORE', v: 2, tags: [multiplier('BoltsReloadedPastFourSeconds')] }]),
    support('sync_fresh', [{ n: 'Damage', t: 'MORE', v: 1, tags: [multiplier('BoltsReloadedPastEightSeconds')] }]),
    // Preserve the fraction for the 99% boundary where fewer than one bolt is reloaded.
    support('sync_fraction', [{ n: 'Damage', t: 'MORE', v: 100,
      tags: [{ type: 'Multiplier', var: 'BoltsReloadedPastFourSeconds', noFloor: true }] }]),
    ...[99, 100, 120].map(chance => support('sync_free_' + chance,
      [{ n: 'ChanceToNotConsumeAmmo', t: 'BASE', v: chance }])),
    support('sync_instant_reload', [{ n: 'InstantReloadChance', t: 'BASE', v: 100 }]),
    support('sync_rite', [
      { n: 'Damage', t: 'MORE', v: 20, tags: [condition('UsedLifeFlaskInPast8Sec')] },
      { n: 'ManaCostEfficiency', t: 'INC', v: 20, tags: [condition('UsedManaFlaskInPast8Sec')] },
    ]),
    spell('sync_cooldown', cooldown),
    spell('sync_instant', { ...cooldown, stypes: ['Spell', 'Damage', 'Hit', 'Instant'] }),
    support('sync_constellation', [{ n: 'AdditionalCooldownUses', t: 'BASE', v: 1,
      tags: [{ type: 'SkillType', skillType: 'Instant', neg: true }] }]),
    support('sync_ward', [
      { n: 'WardCost', t: 'BASE', v: 8 },
      { n: 'WardCostAsPercentOfManaCost', t: 'BASE', v: 50 },
      { n: 'WardCostAsPercentOfLifeCost', t: 'BASE', v: 20 },
    ]),
    spell('sync_blood', { cmods: bloodMods }),
    spell('sync_dot', { sdata: { PhysicalDot: 50, duration: 2 } }),
    support('sync_blood_support', bloodMods),
    spell('sync_cry', { cmods: [...bloodMods,
      { n: 'CorruptedBloodMultiplyByMonsterPower', t: 'FLAG', v: true },
      { n: 'CorruptingBloodDPS', t: 'BASE', v: 1000 }] }),
    spell('sync_corrupted_cry', { bd: {}, hit: false, cmods: [
      { n: 'CorruptedBlood', t: 'BASE', v: 1458 },
      { n: 'CorruptedBloodMultiplyByMonsterPower', t: 'FLAG', v: true },
      { n: 'CorruptedBlood', t: 'MORE', v: -50, tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Unique' }] },
    ] }),
    attack('sync_infernal', { sdata: { fireDamagePerFlame: 400, baseFlickers: 2, flickerMoreSpeed: 113 },
      cmods: [{ n: 'AdditionalFlickersPerSacrificialFlame', t: 'BASE', v: 3, tags: [multiplier('SacrificialFlame')] }] }),
    support('sync_shift', [{ n: 'FireDamageTakenAsCold', t: 'BASE', v: 25 }]),
    spell('sync_cold', { bd: { Cold: [100, 100] } }),
    support('sync_pen', [{ n: 'ColdPenetration', t: 'BASE', v: Infinity }]),
    support('sync_large_pen', [{ n: 'ColdPenetration', t: 'BASE', v: 1e9 }]),
    attack('sync_disk', { sdata: { castTimeOverridesAttackTime: true, castTimeOverride: 0.4,
      sandDiskSpawnInterval: 0.5, sandDiskHitInterval: 0.25, duration: 1 } }),
    attack('sync_default_time', { sdata: { castTimeOverridesAttackTime: true } }),
    support('sync_duration', [{ n: 'Duration', t: 'BASE', v: 0.5 }, { n: 'PrimaryDuration', t: 'INC', v: 50 }]),
    spell('sync_stages', { en: 'Stage Test', stypes: ['Spell', 'Hit', 'Projectile', 'GainsStages'], cmods: [
      { n: 'NoAdditionalProjectiles', t: 'FLAG', v: true },
      { n: 'Multiplier:StageTestMaxStages', t: 'BASE', v: 2 },
      { n: 'MaxStagesPerAdditionalProjectile', t: 'BASE', v: 1.5 },
      { n: 'Damage', t: 'MORE', v: 10, tags: [multiplier('StageTestStage')] },
    ] }),
    support('sync_projectiles', [{ n: 'ProjectileCount', t: 'BASE', v: 3 }]),
    support('sync_more_projectiles', [{ n: 'ProjectileCount', t: 'MORE', v: 10 }]),
    { ...support('sync_devotion', []), reqTypes: ['Attack'], additionalGrantedEffectIds: ['sync_blood_nova'] },
    attack('sync_blood_nova', { en: 'Blood Nova', supportContext: 'attack', cd: 4, ct: 0, am: 264,
      stypes: ['Attack', 'Hit', 'Triggered', 'SkillGrantedBySupport', 'NonWeaponAttack', 'UseGlobalStats'],
      sdata: { fromSupport: true, allowTriggered: true, currentLifePercentage: true },
      cmods: ['PhysicalMin', 'PhysicalMax'].map(n => ({ n, t: 'BASE', v: 0.25,
        tags: [{ type: 'PercentStat', stat: 'LifeUnreserved', percentVar: 'CurrentLifePercentage' }] })) }),
    ...[25, 0.25].map((value, i) => spell('sync_nova_' + i, { bd: {}, sdata: { baseMultiplier: 2 },
      cmods: ['PhysicalMin', 'PhysicalMax'].map(n => ({ n, t: 'BASE', v: value,
        tags: [{ type: 'PercentStat', stat: 'LifeUnreserved', percentVar: 'CurrentLifePercentage' }] })) })),
  ];
  registerGemsData('poe2', { game: 'poe2', gems, count: gems.length });
});

function buildFor(skill: string, supports: string[] = [], rawInputs: Inputs = {}): Build {
  const build = createEmptyBuild('poe2');
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [] };
  build.config = { ...build.config, enemyIsBoss: 'None', enemyLevel: 1, enemyArmour: 0, enemyEvasion: 0,
    enemyColdResist: 0, enemyFireResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, customMods: 'Hits cant be Evaded', rawInputs };
  build.mainSkillGroupId = 'main';
  build.skills = [{ id: 'main', label: 'Test', enabled: true, includeInFullDps: true,
    gems: [skill, ...supports].map(id => ({ gemId: 'sync_' + id, instanceId: id, level: 20, quality: 0, enabled: true })) }];
  const weaponType = skill === 'ammo' ? 'Crossbow' : 'Quarterstaff';
  build.items = { weapon: { id: 'weapon', name: 'Synthetic', baseName: 'Synthetic ' + weaponType, rarity: 'NORMAL',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType, twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 } } };
  build.equipped = { 'Weapon 1': 'weapon' };
  return build;
}

const offence = (skill: string, supports: string[] = [], inputs?: Inputs) =>
  calculateBuild(buildFor(skill, supports, inputs)).offence;

describe('PoE 2 reload windows and Hazard rearming', () => {
  it('applies 4s and 8s reload counts to hit damage before calculating DPS', () => {
    const base = offence('ammo');
    expect(base.averageHit).toBeGreaterThan(0);
    expect(base.speed).toBe(1); // two bolts fired in one second, then one second reloading
    expect(offence('ammo', ['rapid']).averageHit / base.averageHit).toBeCloseTo(1.08);
    expect(offence('ammo', ['fresh']).averageHit / base.averageHit).toBeCloseTo(1.08);
    expect(offence('ammo', ['rapid', 'instant_reload']).averageHit / base.averageHit).toBeCloseTo(1.16);
    expect(offence('ammo', ['rapid'], { multiplierBoltsReloadedPer6Seconds: 90 }).averageHit / base.averageHit).toBeCloseTo(1.08);
    expect(offence('ammo', ['rapid'], { multiplierBoltsReloadedPer4Seconds: 0 }).averageHit).toBe(base.averageHit);
    expect(offence('ammo', ['fresh'], { multiplierBoltsReloadedPer8Seconds: 11 }).averageHit / base.averageHit).toBeCloseTo(1.11);
  });

  it('preserves fractional reloads at 99%, stops at 100%, and respects overrides even with infinite ammo', () => {
    const base = offence('ammo');
    const almost = offence('ammo', ['fraction', 'free_99']);
    expect(almost.averageHit / base.averageHit).toBeCloseTo(1.08);
    expect(almost.speed).toBeCloseTo(200 / 101, 2);
    for (const chance of [100, 120]) {
      const infinite = offence('ammo', ['fraction', 'free_' + chance]);
      expect(infinite.averageHit).toBe(base.averageHit);
      expect(infinite.speed).toBe(2);
    }
    const manual = offence('ammo', ['free_100', 'rapid', 'fresh'],
      { multiplierBoltsReloadedPer4Seconds: 5, multiplierBoltsReloadedPer8Seconds: 20 });
    expect(manual.averageHit / base.averageHit).toBeCloseTo(1.32);
  });

  it('grants 120% more DPS for a combined 120% rearm chance', () => {
    const base = offence('hazard');
    const result = offence('hazard', ['rearm']);
    expect(result.averageHit).toBe(base.averageHit);
    expect(result.hitDps / base.hitDps).toBeCloseTo(2.2);
  });
});

describe('PoE 2 configuration and costs', () => {
  it.each(['UsedLifeFlaskInPast8Sec', 'UsingLifeFlask'])('Uhtred’s Rite increases damage with %s', name => {
    const base = offence('spell', ['rite']);
    const result = offence('spell', ['rite'], { [`condition${name}`]: true });
    expect(result.averageHit / base.averageHit).toBeCloseTo(1.2);
    expect(result.manaCost).toBe(base.manaCost);
  });

  it.each(['UsedManaFlaskInPast8Sec', 'UsingManaFlask'])('Uhtred’s Rite grants mana efficiency with %s', name => {
    const base = offence('spell', ['rite']);
    const result = offence('spell', ['rite'], { [`condition${name}`]: true });
    expect(result.averageHit).toBe(base.averageHit);
    expect(result.manaCost).toBe(20);
    expect(base.manaCost).toBe(24);
  });

  it('counts active equipped Life and Mana flasks as used, independently of the toggles', () => {
    const build = buildFor('spell', ['rite'], {
      conditionUsedLifeFlaskInPast8Sec: false, conditionUsedManaFlaskInPast8Sec: false,
    });
    for (const [slot, resource] of [['Flask 1', 'Life'], ['Flask 2', 'Mana']] as const) {
      build.items[resource] = { id: resource, name: 'Synthetic', baseName: `Ultimate ${resource} Flask`,
        rarity: 'NORMAL', slotType: slot, quality: 0, implicits: [], explicits: [] };
      build.equipped[slot] = resource;
    }
    const inactive = calculateBuild(build).offence;
    build.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': true };
    const active = calculateBuild(build).offence;
    expect(active.manaCost).toBe(20);
    expect(active.averageHit / inactive.averageHit).toBeCloseTo(1.2);
  });

  it('gates Dark Whispers and caps their curse effect while priming the remaining skill options', () => {
    const { db } = runCalcSetup(buildFor('spell', [], { conditionHighMana: true, cycloneElement: 'Cold',
      multiplierDarkWhisper: 15, multiplierLeviathanScale: 6, multiplierSacrificialFlame: 3 }));
    expect(db.getEvalContext().conditions).toMatchObject({ HighMana: true, CycloneCold: true });
    expect(db.getEvalContext().conditions.CycloneLightning).toBeFalsy();
    expect(db.sum('BASE', 'Multiplier:LeviathanScale')).toBe(6);
    expect(db.sum('BASE', 'Multiplier:SacrificialFlame')).toBe(3);
    expect(db.sum('INC', 'CurseEffect')).toBe(0);
    db.setCondition('CanGainDarkWhispers', true);
    expect(db.sum('INC', 'CurseEffect')).toBe(40);
  });

  it('primes Dark Whispers from the item flag before curse magnitude is evaluated', () => {
    const db = new ModDB();
    db.addMod({ name: 'Condition:CanGainDarkWhispers', type: 'FLAG', value: true,
      source: 'Test Item', flags: 0, keywordFlags: 0 });
    primeCombatStancesAndResources(buildFor('spell', [], { multiplierDarkWhisper: 3 }).config, db, new ModDB());
    expect(db.sum('INC', 'CurseEffect')).toBe(12);
  });

  it('Constellation stores an extra non-Instant use without changing sustained speed', () => {
    const normal = offence('cooldown', ['constellation']);
    expect(normal).toHaveProperty('storedUses', 2);
    expect(normal.speed).toBe(offence('cooldown').speed);
    expect(offence('instant', ['constellation'])).toHaveProperty('storedUses', 1);
  });

  it('adds flat Ward and separately rounded Mana and Life cost shares', () => {
    const result = offence('cooldown', ['ward']);
    expect(result).toMatchObject({ manaCost: 24, lifeCost: 10, wardCost: 22 });
    expect(offence('cooldown')).not.toHaveProperty('wardCost');
  });
});

describe('PoE 2 per-application and self-hit mechanics', () => {
  it('matches the level 20 Corrupted Cry LuaJIT outputs against a Unique enemy', () => {
    // Upstream 2e216b11f, Seismic Cry 20/0 linked to Corrupting Cry I 1/0.
    for (const [monsterPower, amount] of [[10, 7290], [20, 14580]] as const) {
      const build = buildFor('corrupted_cry', [], { monsterPower });
      build.config.enemyIsBoss = 'Guardian';
      const result = calculateBuild(build).offence;
      expect(result).toHaveProperty('corruptedBlood', amount);
      expect(result.totalDps).toBe(0);
    }
  });

  it('scales only flagged Corrupted Blood by Monster Power and keeps all blood out of DPS', () => {
    const base = offence('spell');
    const ten = offence('cry', [], { monsterPower: 10 });
    const twenty = offence('cry', [], { monsterPower: 20 });
    expect(ten).toHaveProperty('corruptedBlood', 225);
    expect(twenty).toHaveProperty('corruptedBlood', 450);
    expect(offence('cry')).toHaveProperty('corruptedBlood', 450);
    // Upstream ConfigOptions.lua:727 uses type="count", defaultPlaceholderState=20 (0 falls back to 20 -> 22.5 * 20 = 450).
    expect(offence('cry', [], { monsterPower: 0 })).toHaveProperty('corruptedBlood', 450);
    for (const monsterPower of [10, 20]) {
      expect(offence('blood', [], { monsterPower })).toHaveProperty('corruptedBlood', 22.5);
    }
    expect(twenty.totalDps).toBe(base.totalDps);
    expect(twenty.fullDps).toBe(base.fullDps);
    expect(twenty.fullDps).toBeGreaterThan(0);
    expect(twenty.hitDps).toBe(ten.hitDps);
    expect(base).not.toHaveProperty('corruptedBlood');
  });

  it('retains a skill’s own DoT when it also applies Corrupted Blood', () => {
    const base = offence('dot');
    const result = offence('dot', ['blood_support']);
    expect(base.totalDps).toBeGreaterThan(base.hitDps);
    expect(result).toHaveProperty('corruptedBlood', 22.5);
    expect(result.totalDps).toBe(base.totalDps);
    expect(result.fullDps).toBe(base.fullDps);
  });

  it('Infernal Step accelerates only subsequent strikes and takes mitigated Fire damage per flame', () => {
    const one = calculateBuild(buildFor('infernal', [], { multiplierSacrificialFlame: 1 }));
    const defaultThree = calculateBuild(buildFor('infernal'));
    const build = buildFor('infernal', [], { multiplierSacrificialFlame: 3 });
    build.config.customMods += '\n+150% to Fire Resistance\n20% reduced Damage taken';
    const three = calculateBuild(build);
    expect(one.offence.speed).toBeCloseTo(2 * 5 / (1 + 4 / 2.13), 2);
    expect(defaultThree.offence.speed).toBeCloseTo(2 * 11 / (1 + 10 / 2.13), 2);
    expect(three.offence.speed).toBeCloseTo(2 * 11 / (1 + 10 / 2.13), 2);
    expect(three.offence.averageHit).toBe(one.offence.averageHit);
    expect(one.offence).toHaveProperty('selfHitDamageTaken', 400 * (1 - one.defence.fireResist / 100));
    expect(three.defence.fireResist).toBe(75);
    expect(three.offence).toHaveProperty('selfHitDamageTaken', 400 * 3 * 0.25 * 0.8);
    expect(three.offence).toHaveProperty('selfHitBreakdown', expect.arrayContaining([expect.stringContaining('1200')]));
  });

  it('mitigates Fire damage taken as Cold with the player’s Cold resistance', () => {
    const build = buildFor('infernal', ['shift'], { multiplierSacrificialFlame: 1 });
    build.config.customMods += '\n+150% to Fire Resistance';
    const { offence: result, defence } = calculateBuild(build);
    expect(result).toHaveProperty('selfHitDamageTaken',
      300 * (1 - defence.fireResist / 100) + 100 * (1 - defence.coldResist / 100));
  });

  it.each(['pen', 'large_pen'])('caps %s at zero Cold resistance and preserves already negative resistance', pen => {
    const base = offence('cold');
    const build = buildFor('cold', [pen]);
    build.config.enemyColdResist = 65;
    const { offence: positive, breakdowns } = calculateBuild(build);
    expect(positive.hitDps).toBeGreaterThan(0);
    expect(positive.hitDps).toBe(base.hitDps);
    expect(positive.offenceSummary?.dominantPenetrationPct).toBe(65);
    expect(breakdowns.flatMap(row => row.sources)).toContainEqual(
      expect.objectContaining({ value: '∞' }));
    build.config.enemyColdResist = -20;
    expect(calculateBuild(build).offence.hitDps / base.hitDps).toBeCloseTo(1.2);
  });
});

describe('PoE 2 skill timing, stages, and Blood Nova', () => {
  it.each([[100, 44.88], [50, 23.76], [0, 0]])('triggers level 20 Blood Nova at %d%% Life with a four-second cooldown', (life, physical) => {
    // LuaJIT, Cyclone + Sevira's Devotion, 65 unreserved Life, base multiplier 2.64.
    const build = buildFor('disk', ['devotion'], { multiplierCurrentLifePercentage: life });
    build.skills[0]!.mainActiveSkillIndex = 2;
    const setup = runCalcSetup(build);
    const { defence } = runCalcDefence(build, setup);
    const nova = computeOffence(build, setup.db, { ...defence, lifeUnreserved: 65 });
    expect(nova.mainSkillName.en).toBe('Blood Nova');
    expect(nova.triggerRate).toBeGreaterThan(0);
    expect(nova.triggerRate).toBeLessThanOrEqual(nova.triggerRateCap!);
    expect(nova.triggerRateCap).toBeCloseTo(0.24838549428713, 10);
    expect(nova.damageByType.Physical.min).toBe(Math.round(physical));
  });

  it('prefers an explicit attack time and uses Sand Disk intervals independently of attack speed', () => {
    const build = buildFor('disk');
    build.items.weapon!.explicits = ['25% increased Attack Speed'];
    const disk = calculateBuild(build).offence;
    expect(disk.speed).toBe(2.5);
    expect(disk.hitDps / disk.averageHit).toBeCloseTo(8);
    const longer = offence('disk', ['duration']);
    expect(longer.hitDps / longer.averageHit).toBeCloseTo(18);
    build.skills[0]!.gems[0]!.gemId = 'sync_default_time';
    expect(calculateBuild(build).offence.speed).toBe(1.25);
  });

  it('converts suppressed projectiles into stages, rounding only the final stage bonus', () => {
    const base = offence('stages');
    const build = buildFor('stages', ['projectiles']);
    build.skills[0]!.stageCount = 50;
    const capped = calculateBuild(build).offence;
    expect(capped.projectileCount).toBe(1);
    expect(capped.averageHit / base.averageHit).toBeCloseTo(1.6 / 1.2);
    build.skills[0]!.stageCount = 3;
    expect(calculateBuild(build).offence.averageHit / base.averageHit).toBeCloseTo(1.3 / 1.2);
    // floor(((1 + 3) × 1.1 − 1) × 1.5) = 5 additional stages.
    const more = offence('stages', ['projectiles', 'more_projectiles']);
    expect(more.averageHit / base.averageHit).toBeCloseTo(1.7 / 1.2);
  });

  it.each(['nova_0', 'nova_1'])('rounds %s current unreserved Life before applying base multiplier', id => {
    for (const pct of [undefined, 50, 0, -10, 120]) {
      const { offence: result, defence } = calculateBuild(buildFor(id, [],
        pct === undefined ? {} : { multiplierCurrentLifePercentage: pct }));
      const life = defence.lifeUnreserved * Math.min(100, Math.max(0, pct ?? 100)) / 100;
      const base = Math.ceil(life * 0.25) * 2;
      expect(result.damageByType.Physical).toMatchObject({ min: base, max: base });
    }
  });

  it('uses the unreserved Life pool even when maximum Life is higher', () => {
    const build = buildFor('nova_1', [], { multiplierCurrentLifePercentage: 50 });
    const setup = runCalcSetup(build);
    const { defence } = runCalcDefence(build, setup);
    const result = computeOffence(build, setup.db, { ...defence, life: 1000, lifeUnreserved: 321 });
    expect(result.damageByType.Physical.min).toBe(Math.ceil(321 * 0.5 * 0.25) * 2);
  });
});
