import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type BuildConfig, type ModTag, type WeaponBaseStats } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { primeCombatStancesAndResources } from '../setupConfigAndCharges.js';

const parse = (line: string) => parseModLine(line, 'Regression', { game: 'poe2' });
const manaThreshold = 'Modifiers which add a percentage of maximum Energy Shield to your Stun or Ailment Threshold add a percentage of maximum Mana to your Stun or Ailment Threshold instead';

function buildFor(customMods = '', rawInputs: BuildConfig['rawInputs'] = {}): Build {
  const build = createEmptyBuild('poe2');
  build.level = 1;
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  build.config = { ...build.config, customMods, rawInputs, usePowerCharges: false, useFrenzyCharges: false,
    useEnduranceCharges: false, powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0, rage: 0 };
  return build;
}

function defenceFor(build: Build) {
  const setup = runCalcSetup(build);
  const result = runCalcDefence(build, setup);
  return { db: setup.db, result };
}

describe('PoE 2 upstream #2704: Energy Shield defensive thresholds', () => {
  it.each(['Stun', 'Ailment', 'Freeze'])('distinguishes the pooled %s addition from a direct PercentStat grant', stat => {
    const expected = expect.objectContaining({ name: `${stat}Threshold`, type: 'BASE', value: 1,
      tags: [{ type: 'PercentStat', stat: 'EnergyShield', percent: 12 }] });
    expect(parse(`Add 12% of maximum Energy Shield to your ${stat} Threshold`)).toEqual([stat === 'Freeze' ? expected :
      expect.objectContaining({ name: `${stat}ThresholdFromEnergyShield`, type: 'BASE', value: 12 })]);
    expect(parse(`Gain additional ${stat} Threshold equal to 12% of maximum Energy Shield`)).toEqual([expected]);
  });

  it.each(['Stun', 'Ailment', 'Freeze'])('adds and scales %s contributions against live final Energy Shield', stat => {
    const db = new ModDB();
    db.addMods(parse(`Add 8% of maximum Energy Shield to your ${stat} Threshold`));
    db.addMods(parse(`Gain additional ${stat} Threshold equal to 12% of maximum Energy Shield`));
    expect(db.sum('BASE', `${stat}Threshold`)).toBe(0);
    db.setStat('EnergyShield', 1000);
    const direct = stat === 'Freeze' ? 200 : 120;
    expect(db.sum('BASE', `${stat}Threshold`)).toBe(direct);
    db.addMods(parse(`100% increased ${stat} Threshold`));
    expect(db.calcStat(`${stat}Threshold`).total).toBe(direct * 2);
    db.setStat('EnergyShield', 2000);
    expect(db.calcStat(`${stat}Threshold`).total).toBe(direct * 4);
  });

  it('evaluates stacked threshold modifiers after the defence phase publishes final pools', () => {
    const build = buildFor(['+1000 to maximum Energy Shield', '100% increased Energy Shield',
      ...['Stun', 'Ailment', 'Freeze'].flatMap(stat => [
        `Add 8% of maximum Energy Shield to your ${stat} Threshold`,
        `Add 12% of maximum Energy Shield to your ${stat} Threshold`,
        `100% increased ${stat} Threshold`,
      ])].join('\n'));
    const { db, result } = defenceFor(build);
    expect(result.energyShield).toBeGreaterThanOrEqual(2000);
    const extra = Math.floor(result.energyShield * 0.2);
    expect(result.defence.stunThreshold).toBe((result.defence.life + extra) * 2);
    expect(result.defence.ailmentThreshold).toBe((Math.ceil(result.defence.life / 2) + extra) * 2);
    expect(db.sum('BASE', 'FreezeThreshold')).toBe(Math.ceil(result.energyShield * 0.08) + Math.ceil(result.energyShield * 0.12));
  });

  it('substitutes Mana only for Stun/Ailment ES contributions without altering shared parsed mods', () => {
    const build = buildFor(`+1000 to maximum Energy Shield\n+300 to maximum Mana\n${manaThreshold}`);
    const setup = runCalcSetup(build);
    const mods = ['Stun', 'Ailment', 'Freeze'].flatMap(stat => parse(`Add 20% of maximum Energy Shield to your ${stat} Threshold`));
    setup.db.addMods(mods);
    const result = runCalcDefence(build, setup);
    expect(setup.db.sum('BASE', 'FreezeThreshold')).toBe(Math.ceil(result.energyShield * 0.2));
    const extra = Math.floor(result.mana * 0.2);
    expect(result.defence.stunThreshold).toBe(result.defence.life + extra);
    expect(result.defence.ailmentThreshold).toBe(Math.ceil(result.defence.life / 2) + extra);
    expect(mods[2]?.tags?.[0]).toMatchObject({ type: 'PercentStat', stat: 'EnergyShield' });
  });
});

describe('PoE 2 upstream #2705: removable charges, flasks and martial weapons', () => {
  it.each(['Power', 'Frenzy', 'Endurance'] as const)('gates %s bonuses by removable charges and caps the bonus at one', charge => {
    const line = `20% increased Armour if you've consumed a${charge === 'Endurance' ? 'n' : ''} ${charge} Charge in the past 8 seconds`;
    expect(parse(line)[0]?.tags).toEqual([{ type: 'Multiplier', var: `Removable${charge}Charge`, limit: 1 }]);
    const build = buildFor(line);
    expect(runCalcSetup(build).db.sum('INC', 'Armour')).toBe(0);
    build.config[`use${charge}Charges`] = true;
    expect(runCalcSetup(build).db.sum('INC', 'Armour')).toBe(0);
    const countField = { Power: 'powerCharges', Frenzy: 'frenzyCharges', Endurance: 'enduranceCharges' } as const;
    build.config[countField[charge]] = 3;
    const active = runCalcSetup(build).db;
    expect(active.getEvalContext().multipliers[`Removable${charge}Charge`]).toBe(3);
    expect(active.sum('INC', 'Armour')).toBe(20);
    build.config.customMods += `\n+3 to Minimum ${charge} Charges`;
    const minimum = runCalcSetup(build).db;
    expect(minimum.getEvalContext().multipliers[`Removable${charge}Charge`]).toBe(0);
    expect(minimum.sum('INC', 'Armour')).toBe(0);
  });

  it.each(["you've", 'you have'])('accepts %s, singular seconds and composite charge clauses', pronoun => {
    const db = new ModDB();
    db.addMods(parse(`Gain 15% of Damage as Extra Fire Damage if ${pronoun} consumed an Endurance Charge in the past 1 second`));
    expect(db.sum('BASE', 'DamageGainAsFire')).toBe(0);
    db.setMultiplier('RemovableEnduranceCharge', 5);
    expect(db.sum('BASE', 'DamageGainAsFire')).toBe(15);
  });

  it.each([
    ['', 'UsingFlask', ['UsedLifeFlaskInPast8Sec', 'UsedManaFlaskInPast8Sec']],
    ['Life ', 'UsingLifeFlask', ['UsedLifeFlaskInPast8Sec']],
    ['Mana ', 'UsingManaFlask', ['UsedManaFlaskInPast8Sec']],
  ])('preserves the %sflask condition across both pronouns and time spellings', (flask, condition, aliases) => {
    for (const pronoun of ["you've", 'you have']) {
      for (const duration of ['1 second', '8 seconds']) {
        expect(parse(`20% increased Armour if ${pronoun} used a ${flask}Flask in the past ${duration}`)[0]?.tags)
          .toEqual([{ type: 'Condition', var: condition, varList: [condition, ...aliases] }]);
      }
    }
    if (flask === 'Mana ') expect(parse('20% increased Armour if you have used a Mana Flask Recently')[0]?.tags)
      .toEqual([{ type: 'Condition', var: 'UsedManaFlaskRecently' }]);
  });

  it.each(['Life', 'Mana'])('configures %s flask use, implies UsingFlask, and keeps the other type disabled', flask => {
    const build = buildFor([
      "20% increased Armour if you've used a Life Flask in the past 8 seconds",
      "30% increased Armour if you've used a Mana Flask in the past 8 seconds",
      "10% increased Armour if you've used a Flask in the past 8 seconds",
    ].join('\n'));
    expect(runCalcSetup(build).db.sum('INC', 'Armour')).toBe(0);
    build.config.rawInputs = { [`conditionUsing${flask}Flask`]: true };
    const db = runCalcSetup(build).db;
    expect(db.getEvalContext().conditions.UsingFlask).toBe(true);
    expect(db.sum('INC', 'Armour')).toBe(flask === 'Life' ? 30 : 40);
    build.config.rawInputs = { [`conditionUsing${flask}Flask`]: false };
    expect(runCalcSetup(build).db.sum('INC', 'Armour')).toBe(0);
  });

  it.each(['life', 'maximum Life'])('recovers a percentage of %s on kill only with a Life flask', life => {
    const line = `Recover 3% of ${life} on Kill if you have used a Life Flask in the past 8 seconds`;
    expect(parse(line)).toEqual([expect.objectContaining({ name: 'LifeOnKill', type: 'BASE', value: 1,
      tags: [{ type: 'PercentStat', stat: 'Life', percent: 3 },
        { type: 'Condition', var: 'UsingLifeFlask', varList: ['UsingLifeFlask', 'UsedLifeFlaskInPast8Sec'] }] })]);
    for (const flask of ['Life', 'Mana']) {
      const { db, result } = defenceFor(buildFor(line, { [`conditionUsing${flask}Flask`]: true }));
      expect(db.sum('BASE', 'LifeOnKill')).toBe(flask === 'Life' ? Math.ceil(result.life * 0.03) : 0);
    }
  });

  it('retains conditions on wrapped passive text and attack-only Mana cost efficiency', () => {
    const mods = parseModLines([
      "20% of Damage is taken from Mana before Life if you've\nused a Mana Flask in the past 8 seconds",
      "30% increased Mana Cost Efficiency of Attacks if you've\nused a Mana Flask in the past 8 seconds",
    ], 'Regression', { game: 'poe2' });
    const db = new ModDB();
    db.addMods(mods);
    expect(db.sum('BASE', 'DamageTakenFromManaBeforeLife')).toBe(0);
    expect(db.sum('INC', 'ManaCostEfficiency', ModFlag.Attack)).toBe(0);
    db.setCondition('UsingManaFlask', true);
    expect(db.sum('BASE', 'DamageTakenFromManaBeforeLife')).toBe(20);
    expect(db.sum('INC', 'ManaCostEfficiency', ModFlag.Attack)).toBe(30);
    expect(db.sum('INC', 'ManaCostEfficiency', ModFlag.Spell)).toBe(0);
  });

  it.each(['Bow', 'Crossbow', 'Claw', 'Dagger', 'Flail', 'Mace', 'Quarterstaff', 'Spear', 'Sword', 'Axe',
    'Wand', 'Staff', 'Sceptre', 'Shield', 'Focus', 'Quiver', 'Unarmed'] as const)('classifies %s in either hand', weaponType => {
    const martial = ['Bow', 'Crossbow', 'Claw', 'Dagger', 'Flail', 'Mace', 'Quarterstaff', 'Spear', 'Sword', 'Axe'].includes(weaponType);
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const build = buildFor('30% increased Spell Damage while wielding a Martial Weapon');
      if (weaponType !== 'Unarmed') {
        build.items.weapon = { id: 'weapon', name: `Synthetic ${weaponType}`, baseName: weaponType, rarity: 'RARE',
          slotType: slot, quality: 0, implicits: [], explicits: [],
          weaponStats: { weaponType: weaponType as WeaponBaseStats['weaponType'], twoHanded: false,
            physicalMin: 1, physicalMax: 1, attacksPerSecond: 1, critChance: 0 } };
        build.equipped[slot] = 'weapon';
      }
      const db = runCalcSetup(build).db;
      expect(db.getEvalContext().conditions.UsingMartialWeapon).toBe(martial);
      expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(martial ? 30 : 0);
      expect(db.sum('INC', 'Damage', ModFlag.Attack)).toBe(0);
    }
  });
});

describe('PoE 2 upstream #2706: combat states and modifier scopes', () => {
  it.each(['', 'Skills used while Readied have ', 'Boosted Skills have ', 'Fragment Skills have '])('maps %samount Leeched and Bleeding Magnitude to canonical stats', prefix => {
    const leech = parse(`${prefix}30% increased amount Leeched`);
    expect(leech.map(mod => mod.name)).toEqual(['LifeLeechAmount', 'ManaLeechAmount', 'EnergyShieldLeechAmount']);
    expect(parse(`${prefix}40% increased Bleeding Magnitude`)).toEqual([expect.objectContaining({
      name: 'BleedingMagnitude', type: 'INC', value: 40, keywordFlags: KeywordFlag.Bleed,
    })]);
  });

  it('gates Readied modifiers without confusing Readied with Ready Stance', () => {
    const build = buildFor([
      'Skills used while Readied have 50% increased Critical Damage Bonus',
      'Skills used while Readied have 10% increased Area of Effect',
      'Skills used while Readied Gain 5% of Damage as Extra Physical Damage',
      'Skills used while Readied have 30% increased amount Leeched',
      'Skills used while Readied deal 40% more Damage',
      'Skills used while Readied have 40% increased Bleeding Magnitude',
      '25% reduced Movement Speed Penalty while Readied',
    ].join('\n'));
    build.config.stance = 'Ready';
    for (const enabled of [false, true]) {
      build.config.rawInputs = { conditionReadied: enabled };
      const db = runCalcSetup(build).db;
      for (const [name, amount] of [['CritDamageBonusInc', 50], ['AreaOfEffect', 10], ['LifeLeechAmount', 30],
        ['ManaLeechAmount', 30], ['EnergyShieldLeechAmount', 30], ['MovementSpeedPenalty', -25]] as const) {
        expect(db.sum('INC', name)).toBe(enabled ? amount : 0);
      }
      expect(db.sum('BASE', 'DamageGainAsPhysical')).toBe(enabled ? 5 : 0);
      expect(db.more('Damage')).toBe(enabled ? 1.4 : 1);
      expect(db.sum('INC', 'BleedingMagnitude', 0, KeywordFlag.Bleed)).toBe(enabled ? 40 : 0);
      expect(db.sum('INC', 'BleedingMagnitude', 0, KeywordFlag.Poison)).toBe(0);
    }
  });

  it.each([
    ['while a Buried Blade is in your Presence', { type: 'MultiplierThreshold', var: 'BuriedBladesInPresence', threshold: 1 }],
    ['while at least 5 Buried Blades are in your Presence', { type: 'MultiplierThreshold', var: 'BuriedBladesInPresence', threshold: 5 }],
    ['per Buried Blade in your Presence', { type: 'Multiplier', var: 'BuriedBladesInPresence' }],
  ] satisfies [string, ModTag][])('emits the numeric blade gate for %s', (suffix, tag) => {
    expect(parse(`12% increased Damage ${suffix}`)[0]?.tags).toEqual([tag]);
  });

  it.each([0, 1, 4, 5])('gates and scales Buried Blade modifiers with %i blades', blades => {
    const build = buildFor([
      '12% increased Damage while a Buried Blade is in your Presence',
      '35% increased Damage while at least 5 Buried Blades are in your Presence',
      '2% increased Rage effect per Buried Blade in your Presence',
      'Gain 3 Rage on Melee Hit while a Buried Blade is in your Presence',
    ].join('\n'), { multiplierBuriedBladesInPresence: blades });
    const db = runCalcSetup(build).db;
    expect(db.getEvalContext().stats.BuriedBladesInPresence).toBe(blades);
    expect(db.getEvalContext().multipliers.BuriedBladesInPresence).toBe(blades);
    expect(db.getEvalContext().conditions.BuriedBladeInPresence).toBe(blades >= 1);
    expect(db.sum('INC', 'Damage')).toBe((blades >= 1 ? 12 : 0) + (blades >= 5 ? 35 : 0));
    expect(db.sum('INC', 'RageEffect')).toBe(blades * 2);
    expect(db.sum('BASE', 'RageOnHit', ModFlag.Melee)).toBe(blades >= 1 ? 3 : 0);
  });

  it.each([-2, 1.9, NaN, Infinity])('normalizes invalid/fractional blade count %s', raw => {
    const db = new ModDB();
    primeCombatStancesAndResources(buildFor('', { multiplierBuriedBladesInPresence: raw }).config, db, new ModDB());
    expect(db.getEvalContext().multipliers.BuriedBladesInPresence).toBe(raw === 1.9 ? 1 : 0);
  });

  it.each([
    ['conditionInStealth', 'InStealth', 'while in Stealth'],
    ['conditionStealthBrokenRecently', 'StealthBrokenRecently', 'if Stealth has broken Recently'],
    ['conditionUsedSkillFromReadyStanceRecently', 'UsedSkillFromReadyStanceRecently', "if you've used a Skill from Ready Stance Recently"],
  ])('toggles %s without leaking conditional bonuses', (key, condition, suffix) => {
    for (const enabled of [false, true]) {
      const db = runCalcSetup(buildFor(`20% increased Armour ${suffix}`, { [key]: enabled })).db;
      expect(db.getEvalContext().conditions[condition]).toBe(enabled);
      expect(db.sum('INC', 'Armour')).toBe(enabled ? 20 : 0);
      if (condition === 'UsedSkillFromReadyStanceRecently' && enabled) expect(db.getEvalContext().conditions.UsedSkillRecently).toBe(true);
    }
  });

  it('restricts Opening Blows to hits and life on hit, excluding pure damage over time', () => {
    const build = buildFor([
      'Opening Blows deal 60% increased Damage', 'Opening Blows have 45% increased Critical Damage Bonus',
      'Gain 10 Life on dealing an Opening Blow',
    ].join('\n'));
    for (const enabled of [false, true]) {
      build.config.rawInputs = { conditionOpeningBlow: enabled };
      const db = runCalcSetup(build).db;
      expect(db.sum('INC', 'Damage', ModFlag.Hit, KeywordFlag.Hit)).toBe(enabled ? 60 : 0);
      expect(db.sum('INC', 'Damage', ModFlag.Dot)).toBe(0);
      expect(db.sum('INC', 'CritDamageBonusInc', ModFlag.Hit, KeywordFlag.Hit)).toBe(enabled ? 45 : 0);
      expect(db.sum('BASE', 'LifeOnHit', ModFlag.Hit)).toBe(enabled ? 10 : 0);
      expect(db.sum('BASE', 'LifeOnHit', ModFlag.Dot)).toBe(0);
    }
  });

  it('composes scopes without losing prior conditions or bleed keywords', () => {
    expect(parse('Skills used while Readied have 40% increased Bleeding Magnitude per Buried Blade in your Presence'))
      .toEqual([expect.objectContaining({ name: 'BleedingMagnitude', keywordFlags: KeywordFlag.Bleed,
        tags: [{ type: 'Multiplier', var: 'BuriedBladesInPresence' }, { type: 'Condition', var: 'Readied' }] })]);
  });
});
