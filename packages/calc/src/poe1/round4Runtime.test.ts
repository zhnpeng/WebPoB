import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild, runCalcDefence, runCalcSetup } from '../index.js';
import { prepareCalcSetup } from '../calcSetup.js';
import { convertDamage } from '../damageConversion.js';
import { buildOffenceBaseBuses } from '../fullDpsAggregator.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { registerOracleData } from '../oracleTestFixtures.js';

// Keep the benchmark scripts outside the calculation package's declaration build.
const modulePath = '../../../../scripts/oracle-diff/src/poe1Round4Benchmarks.ts';
const { POE1_ROUND4_BENCHMARKS }: { POE1_ROUND4_BENCHMARKS: { id: string; xml: string }[] } = await import(modulePath);

beforeAll(registerOracleData);
const xml = (key: string) => POE1_ROUND4_BENCHMARKS.find(row => row.id === 'poe1_r4_' + key)!.xml;
const build = (key: string) => xmlToBuild(xml(key));

describe('PoE 1 equipment and final defence', () => {
  it.each([
    ['neither', 1419, 723, 0, 0, -60, -12],
    ['ring', 1431, 733, 0, 15, -60, -12],
    ['helmet', 1826, 957, 74, 0, 0, -7],
    ['both', 1842, 971, 74, 30, 0, -7],
  ] as const)('excludes the timeless and cluster jewels with %s equipped', (key, life, mana, energyShield, lifeRegen, chaosResist, fireResist) => {
    const b = build('jewels_' + key);
    const { defence, offence } = calculateBuild(b);
    expect(defence).toMatchObject({ life, mana, energyShield, lifeRegen, chaosResist, displayedChaosResist: chaosResist,
      chaosResistOvercap: 0, fireResist, coldResist: fireResist, lightningResist: fireResist });
    expect(offence.hitDps).toBeCloseTo(3690.936, 0);
  });

  it('keeps CI mitigation independent of the zero resistance override and scales ES from sheet ChaosResist', () => {
    const b = build('jewels_both');
    const setup = runCalcSetup(b);
    setup.db.addMod({ name: 'ChaosInoculation', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    setup.db.addMod({ name: 'ChaosResist', type: 'BASE', value: 250, flags: 0, keywordFlags: 0, source: 'test' });
    expect(runCalcDefence(b, setup).defence).toMatchObject({ chaosResist: 100, displayedChaosResist: 0, chaosResistOvercap: 0, energyShield: 74 });

    const withFoulbornSaffell = build('jewels_both');
    const setupZero = runCalcSetup(withFoulbornSaffell);
    setupZero.db.addMod({ name: 'ChaosInoculation', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    setupZero.db.addMod({ name: 'EsIncreasedByChaosRes', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    expect(runCalcDefence(withFoulbornSaffell, setupZero).defence.energyShield).toBe(74);

    const withoutGlimpse = build('jewels_ring');
    const setupNeg = runCalcSetup(withoutGlimpse);
    setupNeg.db.addMod({ name: 'EnergyShield', type: 'BASE', value: 200, flags: 0, keywordFlags: 0, source: 'test' });
    setupNeg.db.addMod({ name: 'ChaosInoculation', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    setupNeg.db.addMod({ name: 'EsIncreasedByChaosRes', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    const baseNeg = runCalcSetup(withoutGlimpse);
    baseNeg.db.addMod({ name: 'EnergyShield', type: 'BASE', value: 200, flags: 0, keywordFlags: 0, source: 'test' });
    baseNeg.db.addMod({ name: 'ChaosInoculation', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'test' });
    expect(runCalcDefence(withoutGlimpse, setupNeg).defence.energyShield)
      .toBeLessThan(runCalcDefence(withoutGlimpse, baseNeg).defence.energyShield);
  });

  it('counts corrupted active equipment independently from tree jewels, Wickerman Viscera, and Grafts', () => {
    const b = build('jewels_both');
    for (const item of Object.values(b.items)) item.corrupted = item.id !== b.equipped['Ring 1'];
    expect(runCalcSetup(b).db.getEvalContext().multipliers).toMatchObject({ NonCorruptedItem: 1, CorruptedItem: 1 });
    expect(calculateBuild(b).defence.lifeRegen).toBe(15);

    const withVisceraAndGraft = build('jewels_both');
    const templateItem = withVisceraAndGraft.items[withVisceraAndGraft.equipped['Ring 1']!]!;
    withVisceraAndGraft.items.viscera = {
      ...templateItem,
      id: 'viscera',
      name: 'Scorched Arm',
      baseName: 'Scorched Arm',
      rarity: 'NORMAL',
      implicits: [],
      explicits: ['+20 to maximum Life'],
      rawText: 'Rarity: NORMAL\nScorched Arm\nImplicits: 0\n+20 to maximum Life',
      corrupted: false,
    };
    withVisceraAndGraft.items.graft = {
      ...templateItem,
      id: 'graft',
      name: 'Battering Uulgraft',
      baseName: 'Battering Uulgraft',
      rarity: 'RARE',
      implicits: [],
      explicits: ['+15% to Fire Resistance'],
      rawText: 'Rarity: RARE\nBattering Uulgraft\nImplicits: 0\n+15% to Fire Resistance\nCorrupted',
      corrupted: true,
    };
    withVisceraAndGraft.equipped.Arm = 'viscera';
    withVisceraAndGraft.equipped['Graft 1'] = 'graft';
    expect(runCalcSetup(withVisceraAndGraft).db.getEvalContext().multipliers)
      .toMatchObject({ NonCorruptedItem: 2, CorruptedItem: 0, UniqueItem: 2, NormalItem: 0, RareItem: 0 });
    expect(calculateBuild(withVisceraAndGraft).defence).toMatchObject({ life: 1873, lifeRegen: 30 });
  });

  it.each([999, 1000, 1001])('checks the inclusive regen threshold at %i final ES', value => {
    const b = build('jewels_neither');
    const setup = runCalcSetup(b);
    const mod = { flags: 0, keywordFlags: 0, source: 'test' };
    setup.db.addMod({ ...mod, name: 'EnergyShield', type: 'OVERRIDE', value });
    setup.db.addMod({ ...mod, name: 'LifeRegen', type: 'BASE', value: 15,
      tags: [{ type: 'StatThreshold', stat: 'EnergyShield', threshold: 1000 }] });
    expect(runCalcDefence(b, setup).defence.lifeRegen).toBe(value >= 1000 ? 15 : 0);
  });

  it('resolves signed elemental dependencies before the final chaos stat', () => {
    const b = build('jewels_helmet');
    const helmet = b.items[b.equipped.Helmet!]!;
    helmet.explicits = ['Fire Resistance is 75%', '+1% to Chaos Resistance per 1% Lightning Resistance'];
    expect(calculateBuild(b).defence).toMatchObject({ fireResist: 75, chaosResist: -72 });
    helmet.explicits = ['Elemental Resistances are Zero'];
    expect(calculateBuild(b).defence).toMatchObject({ fireResist: 0, coldResist: 0, lightningResist: 0 });
  });

  it('preserves global armour and weapon lines for collection', () => {
    const b = build('jewels_helmet');
    expect(resolveItemEffectiveStats(b.items[b.equipped.Helmet!]!, 'poe1').globalExplicits)
      .toContain('35% increased Global maximum Energy Shield and reduced Lightning Resistance');
    const bow = build('iron_grip');
    const weapon = bow.items[bow.equipped['Weapon 1']!]!;
    weapon.explicits = ['15% Global chance to Blind Enemies on hit'];
    expect(resolveItemEffectiveStats(weapon, 'poe1').globalExplicits).toContain(weapon.explicits[0]);
    expect(runCalcSetup(bow).db.sum('BASE', 'BlindChance')).toBe(15);
  });

  it.each([
    ['Ring 1', 'Ring 2', 1], ['Ring 2', 'Ring 1', 1],
    ['Weapon 1', 'Weapon 2', 1], ['Weapon 2 Swap', 'Weapon 1 Swap', 2],
  ] as const)('suppresses the opposite of %s before collecting grants and links', (source, target, set) => {
    const b = build('jewels_neither');
    const ring = source.startsWith('Ring');
    const item = Object.values(build('iron_will').items).find(i => i.baseName === 'Kinetic Wand')!;
    b.activeWeaponSet = set;
    b.equipped[source] = 'keeper';
    b.equipped[target] = 'blocked';
    const base = { ...item, baseName: ring ? 'Unset Ring' : item.baseName, implicits: [] };
    b.items.keeper = { ...base, id: 'keeper', explicits: [ring ? "Can't use other Rings" : 'Uses both hand slots'] };
    b.items.blocked = { ...base, id: 'blocked', explicits: ['+500 to maximum Life', 'Grants Level 20 Fireball Skill',
      'Socketed Gems are Supported by Level 20 Iron Will'] };
    b.skills.push({ ...b.skills[0]!, id: 'granted', sourceItemId: 'blocked', slot: target });
    const view = prepareCalcSetup(b).build;
    expect(view.equipped[target]).toBeUndefined();
    expect(view.skills[1]!.enabled).toBe(false);
    expect(runCalcSetup(b).db.getEvalContext().multipliers.NonCorruptedItem).toBe(1);
    expect(calculateBuild(b).defence.life).toBe(1419);
    expect(b.equipped[target]).toBe('blocked');
    expect(b.skills[1]!.enabled).toBe(true);
  });

  it('scales a flask shock once and uses the greatest active override', () => {
    const b = xmlToBuild(xml('vinktar').replace('137% increased Charges per use', '50% increased Effect'));
    const { db } = runCalcSetup(b);
    expect(db.sum('BASE', 'ShockOverride')).toBe(15);
    const mod = { source: 'test', flags: 0, keywordFlags: 0 };
    db.addMod({ ...mod, name: 'ShockOverride', type: 'BASE', value: 12 });
    db.addMod({ ...mod, name: 'ShockEffect', type: 'INC', value: 100 });
    const { playerDb, enemyDb } = buildOffenceBaseBuses(b, db);
    expect(playerDb.getEvalContext().conditions.EnemyShocked).toBe(true);
    expect(enemyDb.sum('INC', 'DamageTaken')).toBe(15);
    for (const flag of ['UsingFlask', 'DuringFlaskEffect', 'FlaskActive']) db.setCondition(flag, false);
    expect(buildOffenceBaseBuses(b, db).enemyDb.sum('INC', 'DamageTaken')).toBe(12);
    expect(calculateBuild(build('vinktar')).offence.totalDps).toBeCloseTo(83.366, 1);
  });

  it('applies the random conversion line only on the attacking hand', () => {
    const b = build('leap_slam');
    const weapon = b.items[b.equipped['Weapon 1']!]!;
    weapon.explicits = ['100% of Physical Damage from Hits with this Weapon is Converted to a random Element'];
    b.config.rawInputs = { physMode: 'COLD' };
    const damage = calculateBuild(b).offence.damageByType;
    expect(damage.Physical.average).toBe(0);
    expect(damage.Cold.average).toBeGreaterThan(0);
  });

  it('splits random physical conversion or selects the configured element', () => {
    const base = { Physical: 100, Cold: 0, Fire: 0, Lightning: 0, Chaos: 0 };
    const packets = (physMode?: string) => convertDamage({ game: 'poe1', baseMin: base, baseMax: base, physMode,
      sum: name => name === 'PhysicalDamageConvertToRandom' ? 60 : 0 }).packets;
    for (const type of ['Cold', 'Fire', 'Lightning'] as const) {
      expect([...packets()[type].values()]).toEqual([[20, 20]]);
      expect([...packets(type)[type].values()]).toEqual([[60, 60]]);
    }
  });
});

describe('PoE 1 passive contributions', () => {
  function fireball(className: string, asc: string, classId: number, ascId: number, nodes: number[]) {
    const b = xmlToBuild(xml('iron_will').replace('className="Witch" ascendClassName="None"',
      `className="${className}" ascendClassName="${asc}"`).replace(/<Spec [^>]+>/,
      `<Spec treeVersion="3_30" classId="${classId}" ascendClassId="${ascId}" nodes="${nodes.join(',')}">`));
    b.skills[0]!.gems.pop();
    delete b.equipped['Weapon 1'];
    return calculateBuild(b);
  }

  it('preserves conditional double-crit probability for Mystical Infusion', () => {
    const { offence } = fireball('Shadow', 'Assassin', 6, 1, [44683, 58229, 12850, 4242, 33954, 1945]);
    expect(offence.critChance).toBeCloseTo(8.892975, 5);
    expect(offence.critMultiplier).toBeCloseTo(151.163981, 5);
  });

  it('truncates after the Tasalio half-resistance contribution', () => {
    const { defence } = fireball('Marauder', 'Chieftain', 1, 3, [47175, 24704, 5643, 48480]);
    expect(defence).toMatchObject({ coldResist: -52, lightningResist: -52 });
  });

  it('uses Elemental Focus duration and Voracious Flame base duration for ignite', () => {
    const focus = fireball('Shadow', 'None', 6, 0, [44683, 38129, 11334, 15549, 20546, 35894, 21575, 42686]);
    const flame = fireball('Witch', 'None', 3, 0, [54447, 57264, 37569, 36542, 4397, 7938, 1031, 33755, 21958, 14936, 44184, 63903]);
    expect(focus.offence.igniteDps).toBeCloseTo(2149.686, 0);
    expect(flame.offence.igniteDps).toBeCloseTo(331.031, 1);
  });
});

describe('PoE 1 hit, support and presentation', () => {
  it.each([['icicle_mine', 6], ['icicle_fanning', 6], ['icicle_sabotage', 4]] as const)(
    '%s has no active mines by default', (key, crit) => expect(calculateBuild(build(key)).offence.critChance).toBe(crit));

  it.each([['bear_trap', 323.98], ['bladefall', 89.08]] as const)('%s can impale on physical spell hits', (key, dps) => {
    expect(calculateBuild(build(key)).offence.impaleDps).toBe(dps);
  });

  it.each(['concentrated_effect', 'awakened_area'])('%s does not scale a projectile-only hit', key => {
    const b = build(key);
    const supported = calculateBuild(b).offence.totalDps;
    b.skills[0]!.gems.pop();
    expect(supported).toBe(calculateBuild(b).offence.totalDps);
  });

  it.each([['iron_grip', 2.2], ['iron_will', 2.2]] as const)('%s transfers strength once', (key, factor) => {
    const b = build(key);
    const supported = calculateBuild(b).offence.hitDps;
    b.skills[0]!.gems.pop();
    expect(supported / calculateBuild(b).offence.hitDps).toBeCloseTo(factor, 1);
  });

  it.each(['flames_of_judgement', 'icicle_burst', 'molten_burst', 'stalking_pustule', 'storm_of_judgement',
    'volatile_anomaly', 'twister', 'voidstorm'])('%s previews a single hit without an active trigger', key => {
    const o = calculateBuild(build(key)).offence;
    expect(o.showAverage).toBe(true);
    expect(o.totalDps).toBeCloseTo(o.averageHit * o.hitChance / 100, 1);
  });

  it('shows the continuous damage of Leap Slam of Groundbreaking', () => {
    const o = calculateBuild(build('leap_slam')).offence;
    expect(o.showAverage).toBeFalsy();
    expect(o.totalDps).toBe(o.hitDps);
  });
});
