import { grantSourceId } from './grantedEffects.js';
import { skillSource } from './modProvenance.js';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BuildConfig, GameId, Mod } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from './calcSetup.js';
import { calculateBuild } from './engine.js';
import { registerOracleData } from './oracleTestFixtures.js';
import { MECHANIC_SOURCE, ModDB } from './modDb.js';
import { applyEnemyDebuffsToEnemyDb, splitModDBIntoActorBuses } from './actorBusRuntime.js';
import { applyPoe2FesteringWoundsToEnemyDb } from './poe2/festeringWoundsPoe2.js';
import { applyPoolZeroingAndKeystoneRules } from './reservationAndPoolKeystones.js';

beforeAll(registerOracleData);

function fixture(game: GameId, rawInputs: BuildConfig['rawInputs'], ...skills: string[]) {
  const build = createEmptyBuild(game);
  build.tree.allocatedNodeIds = [];
  build.config.rawInputs = rawInputs;
  build.mainSkillGroupId = '0';
  build.skills = skills.map((gemId, i) => {
    expect(getGemById(game, gemId), gemId).toBeDefined();
    return { id: String(i), label: '', enabled: true, gems: [
      { gemId, instanceId: String(i), enabled: true, level: 20, quality: 0 },
    ] };
  });
  return build;
}

function base(name: string, value: number, source = 'Test', sourceId?: string): Mod {
  return { name, type: 'BASE', value, flags: 0, keywordFlags: 0, source, sourceId };
}

describe('actor counts', () => {
  it.each([true, false])('keeps both resonances independent in either key order, Trinity %s', enabled => {
    for (const raw of [{ configResonanceCount: 48, configUnholyResonanceCount: 5 },
      { configUnholyResonanceCount: 5, configResonanceCount: 48 }]) {
      const build = fixture('poe1', raw, 'poe1_spark');
      if (enabled) build.skills[0]!.gems.push({
        gemId: 'poe1_supporttrinity', instanceId: 'support', level: 20, quality: 0, enabled: true,
      });
      for (const variant of [build, xmlToBuild(buildToPobXml(build))]) {
        const { multipliers, stats } = runCalcSetup(variant).db.getEvalContext();
        for (const values of [multipliers, stats]) {
          expect(values).toMatchObject({ ResonanceCount: 48, UnholyResonanceCount: 5 });
        }
      }
    }
  });

  it.each([0, 10, 11, 29, 30, 249, 250, 300])('resolves raw PoE 2 Trinity resonance %i', raw => {
    const build = fixture('poe2', { configResonanceCount: raw }, 'poe2_spark', 'poe2_trinity');
    build.skills[1]!.gems[0]!.quality = 20;
    const baseline = calculateBuild(fixture('poe2', {}, 'poe2_spark')).offence;
    const offence = calculateBuild(build).offence;
    expect(offence.averageHit / baseline.averageHit).toBeCloseTo(1 + Math.floor(raw / 30) * 0.06, 3);
    expect(offence.speed).toBeCloseTo((raw >= 250 ? 1.15 : 1) / 0.7, 2);
  });

  it.each(['MaxBloodCharges', 'MaximumBloodCharges', 'BloodChargesMax'])('uses %s with no PoE 1 base', name => {
    const build = fixture('poe2', {});
    const blood = () => runCalcSetup(build).db.getEvalContext().multipliers.BloodCharge;
    expect(blood()).toBe(0);
    build.config.importedPartyMods = [base(name, 7)];
    expect(blood()).toBe(7);
    for (const override of [0, 3, 9]) {
      build.config.rawInputs = { overrideBloodCharges: override, useBloodCharges: false };
      expect(blood()).toBe(0);
      build.config.rawInputs.useBloodCharges = true;
      expect(blood()).toBe(Math.min(7, override));
    }
  });

  it.each(['poe1', 'poe2'] as const)('projects canonical counts and clamps Rage after equipment in %s', game => {
    const raw = { multiplierLifeSpentRecently: -5, skillPierceCount: 4, multiplierEnemyPiercedCount: 8,
      skillChainCount: 3, skillForkCount: 2, multiplierEnemyPresenceSeconds: 6.8, useRage: true };
    const build = fixture(game, raw);
    build.config.importedPartyMods = [base('MaximumRage', 9)];
    const { db, auraEnemyDb } = runCalcSetup(build);
    for (const actor of [db, auraEnemyDb]) {
      const { multipliers, stats } = actor.getEvalContext();
      for (const values of [multipliers, stats]) expect(values).toMatchObject({ EnemyPresenceSeconds: 6, PresenceSeconds: 6 });
    }
    expect(db.getEvalContext().multipliers).toMatchObject({
      LifeSpentRecently: 0, PiercedCount: 4, ChainCount: 3, ForkedCount: 2, Rage: 39,
    });
    build.config.rawInputs = { multiplierRage: 25, rageCount: 12 };
    expect(runCalcSetup(build).db.getEvalContext().stats.Rage).toBe(25);
    build.config.rage = 0;
    build.config.rawInputs = { ...raw, multiplierRage: 25, rageCount: 12, conditionEffective: false };
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      Rage: 0, PiercedCount: 0, ChainCount: 0, ForkedCount: 0, EnemyPresenceSeconds: 0,
    });
  });

  it('preserves distinct combo overrides and clamps noncanonical stack names', () => {
    const build = fixture('poe2', { multiplierCombo: 10, multiplierComboCount: 5, ComboCount: 4,
      multiplierComboConsumed: 3, multiplierComboStacks: 0, purpleFlameStacks: 20 });
    expect(runCalcSetup(build).db.getEvalContext().multipliers).toMatchObject({
      Combo: 10, ComboCount: 10, ComboConsumed: 3, ComboStacks: 0, PurpleFlamesCount: 10,
    });
    build.config.rawInputs = { ComboCount: 42 };
    expect(runCalcSetup(build).db.getEvalContext().multipliers).toMatchObject({ Combo: 42, ComboConsumed: 42, ComboStacks: 42 });
  });

  it('resolves a planted banner from actor maximum and caps shards and cruelty', () => {
    const build = fixture('poe1', { bannerPlanted: true, shardsConsumed: 22, overrideCruelty: 52 });
    build.config.importedPartyMods = [base('MaximumValour', 8)];
    expect(runCalcSetup(build).db.getEvalContext().multipliers).toMatchObject({
      BannerValour: 58, ValourStacks: 58, SteelShardConsumed: 12, Cruelty: 40,
    });
  });

  it('uses gem counts only when the configured stack count is absent', () => {
    const build = fixture('poe2', {}, 'poe2_winddancer', 'poe2_scavengedplating');
    for (const group of build.skills) group.gems[0]!.count = 5;
    const counts = () => runCalcSetup(build).db.getEvalContext().multipliers;
    expect(counts()).toMatchObject({ WindDancerStage: 5, ScavengedPlatingStack: 5 });
    build.config.rawInputs = { multiplierWindDancerStage: 0, multiplierScavengedPlatingStack: 20 };
    expect(counts()).toMatchObject({ WindDancerStage: 0, WindDancerStacks: 0, ScavengedPlatingStack: 12, ScavengedPlatingStacks: 12 });
  });
});

describe('hydrated gem conditions and multipliers', () => {
  it.each([
    ['PhysAsFire', 'PhysicalDamageGainAsFire', 'BASE', 15],
    ['PhysAsLightning', 'PhysicalDamageGainAsLightning', 'BASE', 15],
    ['ChaosResistance', 'ChaosResist', 'BASE', 23],
    ['RegenLife', 'LifeRegenPercent', 'BASE', 1.5],
    ['RegenMana', 'ManaRegen', 'INC', 30],
    ['SelfCurseEffect', 'CurseEffectOnSelf', 'INC', -50],
  ] as const)('routes Divine Sentinel %s to both actors and activates the linked buff once', (suffix, stat, type, bonus) => {
    const build = fixture('poe1', {}, 'poe1_absolution', 'poe1_supportdivinesentinel');
    build.skills[0]!.gems.push(build.skills.pop()!.gems[0]!);
    const before = runCalcSetup(build);
    build.config.rawInputs = { [`divineSentinel${suffix}`]: true };
    const after = runCalcSetup(build);
    for (const key of ['db', 'auraMinionDb'] as const) {
      expect(before[key].getEvalContext().conditions[`DivineSentinel${suffix}`]).toBeFalsy();
      expect(after[key].getEvalContext().conditions[`DivineSentinel${suffix}`]).toBe(true);
    }
    expect(after.db.sum(type, stat) - before.db.sum(type, stat)).toBe(bonus);
    build.skills[0]!.gems[1]!.enabled = false;
    expect(runCalcSetup(build).db.sum(type, stat)).toBe(before.db.sum(type, stat));
  });

  it.each(['Fire', 'Cold', 'Lightning', 0])('selects just one Wave of Conviction exposure for %s', value => {
    const { db, auraEnemyDb } = runCalcSetup(fixture('poe1', { waveOfConvictionExposureType: value }, 'poe1_waveofconviction'));
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      expect(db.getEvalContext().conditions[`WaveOfConviction${element}ExposureActive`]).toBe(value === element);
      expect(auraEnemyDb.sum('BASE', element + 'Resist')).toBe(value === element ? -15 : 0);
    }
  });

  it('caps Crackling Lance intensity and stacks additive modifiers with the base limit', () => {
    const build = fixture('poe1', { intensifyIntensity: 0 }, 'poe1_cracklinglance');
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { intensifyIntensity: 8 };
    expect(calculateBuild(build).offence.averageHit / baseline).toBeCloseTo(2.05, 3);
    build.config.importedPartyMods = [base('Multiplier:IntensityLimit', 1)];
    expect(runCalcSetup(build).db.getEvalContext().multipliers.Intensity).toBe(4);
    expect(calculateBuild(build).offence.averageHit / baseline).toBeCloseTo(2.4, 3);
  });

  it.each([['Cold', 'Chilled'], ['Lightning', 'Shocked'], ['Fire', 'Ignited']] as const)(
    'adds %s damage to Eye of Winter and Whirling Slash with separate actor gates', (element, ailment) => {
      const eye = fixture('poe2', {}, 'poe2_eyeofwinter');
      const before = calculateBuild(eye).offence.damageByType[element].average;
      eye.config.rawInputs = { [`eyeOfWinter${element}`]: true };
      expect(calculateBuild(eye).offence.damageByType[element].average).toBeGreaterThan(before);
      const slash = fixture('poe2', {}, 'poe2_whirlingslash');
      slash.skills[0]!.gems[0]!.skillPart = 2;
      slash.items = { spear: { id: 'spear', name: 'Spear', baseName: 'Spear', slotType: 'Weapon 1',
        quality: 0, rarity: 'NORMAL', implicits: [], explicits: [], weaponStats: {
          weaponType: 'Spear', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0,
        } } };
      slash.equipped = { 'Weapon 1': 'spear' };
      const condition = 'WhirlwindBuff' + element;
      const damage = () => calculateBuild(slash).offence.damageByType[element].average;
      expect(damage()).toBe(0);
      slash.config.rawInputs = { [`whirlwindBuff${element}`]: true };
      expect(damage()).toBeGreaterThan(0);
      slash.config.rawInputs.conditionCombat = false;
      const setup = runCalcSetup(slash);
      expect(setup.db.getEvalContext().conditions[condition]).toBeFalsy();
      expect(setup.auraEnemyDb.getEvalContext().conditions[ailment]).toBe(true);
      slash.config.rawInputs.conditionEffective = false;
      expect(runCalcSetup(slash).auraEnemyDb.getEvalContext().conditions[ailment]).toBeFalsy();
    });

  it.each([[1, 3, 3, 3, 1.2], [2, 1, 0, 0, 1.59], [3, 0, 1, 0, 1], [4, 0, 0, 1, 1]] as const)(
    'applies Elemental Conflux mode %i exactly once', (elementalConfluxElement, lightning, cold, fire, factor) => {
      const build = fixture('poe2', { elementalConfluxElement }, 'poe2_spark', 'poe2_elementalconflux');
      expect(runCalcSetup(build).db.getEvalContext().multipliers).toMatchObject({
        ElementalConfluxLightningEffect: lightning, ElementalConfluxColdEffect: cold, ElementalConfluxFireEffect: fire,
      });
      const baseline = calculateBuild(fixture('poe2', {}, 'poe2_spark')).offence.averageHit;
      expect(calculateBuild(build).offence.averageHit / baseline).toBeCloseTo(factor, 3);
    });

  it('uses one Demon Form stack source, preserving zero and respecting additive cap changes', () => {
    const build = fixture('poe2', { demonFormStacks: 0 }, 'poe2_spark', 'poe2_demonform');
    const damage = () => calculateBuild(build).offence.averageHit;
    const before = damage();
    build.config.rawInputs = {};
    expect(damage() / before).toBeCloseTo(1.3, 3);
    build.config.rawInputs.demonFormStacks = 15;
    expect(damage() / before).toBeCloseTo(1.3, 3);
    build.config.importedPartyMods = [base('Multiplier:DemonFlameMaximum', 2)];
    expect(damage() / before).toBeCloseTo(1.36, 3);
    build.config.rawInputs.inDemonForm = false;
    expect(damage()).toBe(before);
  });
});

describe('stable source attribution', () => {
  it('matches an active instance and receiver independently of a translated display name', () => {
    const build = fixture('poe1', {}, 'poe1_arcanecloak', 'poe1_arcanecloak');
    const [first, second] = build.skills.map(group => group.gems[0]!);
    const source = { source: '奥术斗篷', sourceId: grantSourceId(first!) };
    expect(skillSource(source, build, 'Arcane Cloak', first, 1)).toBe(true);
    expect(skillSource(source, build, 'Arcane Cloak', second, 1)).toBe(false);
    expect(skillSource(source, build, 'Arcane Cloak', first, 2)).toBe(false);
    expect(skillSource({ ...source, actor: 'enemy' }, build, 'Arcane Cloak')).toBe(false);
    expect(skillSource({ source: 'Skill: Arcane Cloak', sourceId: 'unrelated' }, build, 'Arcane Cloak')).toBe(false);
    expect(skillSource({ source: 'Item (Gloves): Arcane Cloak' }, build, 'Arcane Cloak')).toBe(false);
    build.skills[0]!.enabled = false;
    expect(skillSource(source, build, 'Arcane Cloak')).toBe(false);
  });

  it('preserves localized sources and IDs across parent snapshots, actor routing and slot merges', () => {
    const db = new ModDB();
    const mod = { ...base('Damage', 10, '手套', 'item:gloves:1'), type: 'MORE' as const };
    db.addMod(mod);
    db.addMod({ ...mod, sourceId: 'item:gloves:2' });
    const snapshot = db.createChild().clone();
    expect(snapshot.mergeSlotMoreMod('Item (Gloves): ', { ...mod, source: 'Gloves' }, 15, '手套（强化）')).toBe(true);
    const { playerDb } = splitModDBIntoActorBuses(snapshot, { game: 'poe1' });
    expect(playerDb.calcStat('Damage').sources).toMatchObject([
      { source: '手套（强化）', sourceId: mod.sourceId, value: 15 },
      { source: '手套', sourceId: 'item:gloves:2', value: 10 },
    ]);
    expect(db.calcStat('Damage').sources.map(s => s.source)).toEqual(['手套', '手套']);
  });

  it('counts distinct omni instances once each despite equal display names', () => {
    const db = new ModDB();
    for (const sourceId of ['item:1', 'item:2']) {
      for (const name of ['Str', 'Dex']) {
        db.addMod({ ...base(name, 10, 'Same', sourceId), type: 'MORE', omniDiv: 2 });
      }
    }
    expect(db.moreOmni(['Str', 'Dex'])).toBeCloseTo(1.21);
  });

  it('does not swallow a separate effect named Festering Wounds and updates the localized instance in place', () => {
    const db = new ModDB();
    db.addMod({ ...base('PoisonDamageTaken', 3, 'Festering Wounds', 'skill:1'), type: 'MORE',
      tags: [{ type: 'Multiplier', var: 'FesteringWounds' }] });
    applyPoe2FesteringWoundsToEnemyDb(db, 4);
    const mods = db.entriesByPrefix('PoisonDamageTaken')[0]![1];
    expect(mods).toHaveLength(2);
    mods[1]!.source = '溃烂伤口';
    applyPoe2FesteringWoundsToEnemyDb(db, 5);
    expect(db.calcStat('PoisonDamageTaken').sources).toMatchObject([
      { sourceId: 'skill:1', value: 15 },
      { sourceId: 'mech:poe2.festering_wounds', source: '溃烂伤口', value: 10 },
    ]);
  });

  it.each(['poe1', 'poe2'] as const)('reapplying %s Covered in Ash respects IDs and localized text', game => {
    const db = new ModDB();
    const name = game === 'poe1' ? 'FireDamageTaken' : 'SelfIgniteChance';
    db.addMod({ ...base(name, 3, 'Covered in Ash', 'item:1'), type: 'INC' });
    applyEnemyDebuffsToEnemyDb(db, { game, enemyCoveredInAsh: true });
    const mods = db.entriesByPrefix(name)[0]![1];
    expect(mods).toHaveLength(2);
    mods[1]!.source = '灰烬缠身';
    applyEnemyDebuffsToEnemyDb(db, { game, enemyCoveredInAsh: true });
    expect(db.calcStat(name).sources.map(s => s.sourceId)).toEqual(['item:1', MECHANIC_SOURCE.coveredInAsh]);
  });

  it('deduplicates localized Malediction without merging a second independent instance', () => {
    const build = fixture('poe1', { conditionEnemyMalediction: true });
    build.config.importedPartyMods = [
      { ...base('DamageTaken', 10, '恶语术', MECHANIC_SOURCE.malediction), type: 'INC', target: 'enemy' },
      { ...base('DamageTaken', 4, 'Malediction', 'item:2'), type: 'INC', target: 'enemy' },
    ];
    const enemy = runCalcSetup(build).auraEnemyDb;
    expect(enemy.calcStat('DamageTaken').sources.map(s => s.sourceId)).toEqual([MECHANIC_SOURCE.malediction, 'item:2']);
    expect(enemy.calcStat('Damage').sources).toContainEqual(expect.objectContaining({ sourceId: MECHANIC_SOURCE.malediction }));
  });

  it('cancels inherent dual wield block once without removing a same-labelled independent source', () => {
    const db = new ModDB();
    db.addMod({ ...base('NoInherentBlock', 0), type: 'FLAG', value: true });
    db.addMod(base('BlockChance', 20, '双持', MECHANIC_SOURCE.dualWieldBlock));
    db.addMod(base('BlockChance', 8, 'Dual Wielding', 'skill:2'));
    for (let pass = 0; pass < 2; pass++) applyPoolZeroingAndKeystoneRules({ game: 'poe1', db });
    expect(db.sum('BASE', 'BlockChance')).toBe(8);
    expect(db.calcStat('BlockChance').sources).toHaveLength(3);
  });
});

describe('late config resolution', () => {
  it('adds BASE PiercedCount once to the resolved count, up to PierceCount', () => {
    const calc = (raw: BuildConfig['rawInputs'], extra = 0) => {
      const build = fixture('poe2', raw, 'poe2_spark');
      build.config.customMods = 'Projectiles Pierce 3 additional Targets\n' +
        'Projectiles deal 15% increased Damage with Hits for each time they have Pierced';
      build.config.importedPartyMods = [base('PiercedCount', extra)];
      return calculateBuild(build).offence.hitDps;
    };
    const plain = calc({});
    const two = calc({ skillPierceCount: 2 });
    expect(two).toBeGreaterThan(plain);
    expect(calc({ skillPierceCount: 'invalid', multiplierPiercedCount: 2.8 })).toBe(two);
    expect(calc({ skillPierceCount: 2.8 })).toBe(two);
    expect(calc({ conditionEffective: false, skillPierceCount: 3 })).toBe(plain);
    expect(calc({ conditionEffective: false, skillPierceCount: 3 }, 2)).toBe(two);
    expect(calc({ multiplierEnemyPiercedCount: 1 }, 1)).toBe(two);
    expect(calc({ skillPierceCount: 2 }, 2)).toBe(calc({ skillPierceCount: 3 }));
  });

  it('uses maximum blood charges outside Combat without losing an explicit zero', () => {
    const build = fixture('poe1', { overrideBloodCharges: 0, conditionCombat: false }, 'poe1_reap');
    build.config.importedPartyMods = [base('BloodChargesMax', 2)];
    expect(runCalcSetup(build).db.getEvalContext().multipliers.BloodCharge).toBe(7);
    build.config.rawInputs!.conditionCombat = true;
    expect(runCalcSetup(build).db.getEvalContext().multipliers.BloodCharge).toBe(0);
  });
});
