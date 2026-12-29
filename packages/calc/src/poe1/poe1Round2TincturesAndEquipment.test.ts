import { describe, expect, it } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type Item } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { evaluateActiveFlasks } from '../equipmentAndFlasks.js';
import { parseModLine } from '../modParser.js';

function emptyBuild() {
  const build = createEmptyBuild('poe1');
  const activeFlaskSlots: NonNullable<Build['activeFlaskSlots']> = {};
  return { ...build, activeFlaskSlots, skills: [], mainSkillGroupId: '' };
}

function equip(build: Build, slot: EquipmentSlotId, baseName: string, options: Partial<Item> = {}) {
  build.equipped[slot] = slot;
  build.items[slot] = {
    id: slot, name: baseName, baseName, rarity: 'MAGIC', slotType: slot,
    quality: 0, implicits: [], explicits: [], ...options,
  };
}

function equipTincture(build: ReturnType<typeof emptyBuild>, slot: EquipmentSlotId = 'Flask 1') {
  equip(build, slot, 'Prismatic Tincture', { implicits: ['100% increased Elemental Damage with Melee Weapons'] });
  build.activeFlaskSlots[slot] = true;
  equip(build, 'Weapon 1', 'Imperial Claw');
}

describe('PoE 1 Tincture and Flask equipment', () => {
  it('filters local Tincture cooldown and Mana Burn in both modifier lists', () => {
    const build = emptyBuild();
    equipTincture(build);
    const tincture = build.items['Flask 1']!;
    tincture.implicits.push('32% increased Cooldown Recovery Rate', '25% reduced Mana Burn rate');
    tincture.explicits.push('64% increased Mana Burn rate', '15% reduced Cooldown Recovery Rate');
    equip(build, 'Belt', 'Leather Belt', { explicits: ['12% increased Cooldown Recovery Rate', '10% reduced Mana Burn rate'] });

    expect(evaluateActiveFlasks(build).modLines).toEqual(['100% increased Elemental Damage with Attacks']);
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'CooldownRecovery')).toBe(12);
    expect(db.sum('INC', 'ManaBurnRate')).toBe(-10);
  });

  it.each(['Leftmost', 'Rightmost'])('excludes Flask 5 before %s Mageblood selection and allows a Tincture there', (side) => {
    const build = emptyBuild();
    equip(build, 'Belt', 'Heavy Belt', {
      name: 'Mageblood',
      rarity: 'UNIQUE',
      explicits: [`${side} 4 Magic Utility Flasks constantly apply their Flask Effects to you`],
    });
    const slots = ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const;
    for (const slot of slots) equip(build, slot, 'Granite Flask');
    build.activeFlaskSlots['Flask 5'] = true;
    expect(evaluateActiveFlasks(build, 0, { cannotUseFlaskInFifthSlot: true }).activeSlots).toEqual(slots.slice(0, 4));

    equip(build, 'Ring 1', 'Iron Ring', { implicits: ["Can't use Flask in Fifth Slot"] });
    expect(evaluateActiveFlasks(build).activeSlots).toEqual(slots.slice(0, 4));
    equipTincture(build, 'Flask 5');
    const evaluation = evaluateActiveFlasks(build);
    expect(evaluation.activeSlots).toEqual(slots);
    expect(evaluation.perFlask[4]?.autoActivatedByMageblood).toBe(false);
  });

  it('keeps the first Tincture of each canonical base in slot order and applies the limit from equipment', () => {
    const build = emptyBuild();
    equipTincture(build, 'Flask 4');
    equip(build, 'Flask 2', 'Enriched Prismatic Tincture of Overpowering', {
      implicits: ['70% increased Elemental Damage with Melee Weapons'],
    });
    equip(build, 'Flask 5', 'Rosethorn Tincture', { implicits: ['100% increased Critical Strike Chance with Melee Weapons'] });
    build.activeFlaskSlots['Flask 2'] = build.activeFlaskSlots['Flask 5'] = true;
    expect(evaluateActiveFlasks(build).activeSlots).toEqual(['Flask 2']);
    const two = evaluateActiveFlasks(build, 0, { tinctureLimit: 2 });
    expect(two.activeSlots).toEqual(['Flask 2', 'Flask 5']);
    expect(two.modLines).toContain('70% increased Elemental Damage with Attacks');
    expect(two.modLines).not.toContain('100% increased Elemental Damage with Attacks');

    const critBeforeBelt = runCalcSetup(build).db.sum('INC', 'CritChance', ModFlag.Attack);
    equip(build, 'Belt', 'Leather Belt', { explicits: ['You can have an additional Tincture active'] });
    expect(runCalcSetup(build).db.sum('INC', 'CritChance', ModFlag.Attack) - critBeforeBelt).toBe(100);
  });

  it('normalizes supported weapon coating lines for non-melee attack parts and Warden ranged weapons', () => {
    const build = emptyBuild();
    equipTincture(build);
    const modifiers = [
      ['+25% to Critical Strike Multiplier with Melee Weapons', '+25% to Critical Strike Multiplier with Attacks'],
      ['+27% to Melee Weapon Critical Strike Multiplier', '+27% to Critical Strike Multiplier with Attacks'],
      ['15% increased Melee Weapon Damage against Enemies that are on Low Life', '15% increased Attack Damage against Enemies that are on Low Life'],
      ['Melee Weapon Hits ignore Enemy Physical Damage Reduction', 'Attack Hits ignore Enemy Physical Damage Reduction'],
      ...['Chill', 'Shock', 'Blind', 'Non-Damaging Ailments'].map((ailment) =>
        [`20% increased Effect of ${ailment} from Melee Weapons`, `20% increased Effect of ${ailment}`]),
      ['Gain 3 Rage on Melee Weapon Hit', 'Gain 3 Rage on Attack Hit'],
      ['Melee Weapon Attacks have Culling Strike', 'Attacks have Culling Strike'],
      ['Melee Weapon Attacks crush Enemies', 'Attacks crush Enemies'],
    ];
    build.items['Flask 1']!.implicits = [];
    build.items['Flask 1']!.explicits = modifiers.map(([line]) => line!);
    expect(evaluateActiveFlasks(build).modLines).toEqual(modifiers.map(([, line]) => line));
    const projectileHit = ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit;
    build.activeFlaskSlots['Flask 1'] = false;
    const baselineCrit = runCalcSetup(build).db.sum('BASE', 'CritMultiplier', projectileHit);
    build.activeFlaskSlots['Flask 1'] = true;
    const { db } = runCalcSetup(build);
    expect(db.sum('BASE', 'CritMultiplier', projectileHit) - baselineCrit).toBe(52);
    expect(db.sum('BASE', 'EnemyPhysicalDamageReductionIgnoreChance', projectileHit)).toBe(100);
    expect(db.sum('BASE', 'EnemyPhysicalDamageReductionIgnoreChance', ModFlag.Spell | ModFlag.Hit)).toBe(0);
    expect(db.sum('BASE', 'RageOnHit', projectileHit)).toBe(3);
    expect(db.flag('CrushesEnemiesOnHit', projectileHit)).toBe(true);
    db.setCondition('EnemyLowLife', true);
    expect(db.sum('INC', 'Damage', projectileHit)).toBe(15);
    expect(db.sum('INC', ['ChillEffect', 'ShockEffect', 'EnemyBlindEffect', 'NonDamagingAilmentEffect'])).toBe(80);

    equip(build, 'Weapon 1', 'Short Bow');
    expect(evaluateActiveFlasks(build).modLines).toEqual(modifiers.map(([line]) => line));
    expect(evaluateActiveFlasks(build, 0, { tinctureAppliesToRangedWeapons: true }).modLines)
      .toEqual(modifiers.map(([, line]) => line));
  });

  it('scales Tinctures using Mana Burn stacks, genuinely empty slots and Mageblood Flask effects', () => {
    const build = emptyBuild();
    equipTincture(build);
    equip(build, 'Flask 3', 'Granite Flask');
    equip(build, 'Flask 5', 'Silver Flask');
    equip(build, 'Belt', 'Heavy Belt', { explicits: [
      "Can't use Flask in Fifth Slot",
      'Rightmost 1 Magic Utility Flasks constantly apply their Flask Effects to you',
      '5% increased Tincture Effect for each Mana Burn on you',
      '10% increased Tincture Effect for each Empty Flask Slot',
      '30% increased Tincture Effect while affected by a Flask',
    ] });
    build.config.rawInputs = { manaBurnStacks: 4 };
    let { db } = runCalcSetup(build);
    expect(db.getEvalContext().conditions).toMatchObject({ UsingFlask: true, FlaskActive: true, ActiveTincture: true });
    expect(db.getEvalContext().multipliers).toMatchObject({ EmptyFlaskSlot: 2, ManaBurn: 4, ManaBurnStacks: 4 });
    expect(db.sum('INC', 'ElementalDamage', ModFlag.Attack)).toBe(170);

    delete build.equipped['Flask 3'];
    build.activeFlaskSlots['Flask 5'] = true;
    ({ db } = runCalcSetup(build));
    expect(Boolean(db.getEvalContext().conditions.UsingFlask)).toBe(false);
    expect(db.sum('INC', 'ElementalDamage', ModFlag.Attack)).toBe(150);
  });

  it.each([false, true])('moves Mana Burn drain to life with Weeping Wounds enabled (%s)', (weepingWounds) => {
    const build = emptyBuild();
    equipTincture(build);
    if (weepingWounds) {
      equip(build, 'Belt', 'Leather Belt', { explicits: ['Tinctures inflict Weeping Wounds instead of Mana Burn'] });
    }
    const baseline = calculateBuild(build).defence;
    build.config.rawInputs = { manaBurnStacks: 3 };
    const manaDrain = () => runCalcSetup(build).db.sum('BASE', 'ManaDegenPercent');
    expect(manaDrain()).toBe(weepingWounds ? 0 : 3);
    const burning = calculateBuild(build).defence;
    expect(burning.manaRegen).toBe(baseline.manaRegen);
    expect(burning.lifeDegen).toBeCloseTo(weepingWounds ? baseline.life * 0.03 : 0);
    expect(burning.netLifeRegen).toBeCloseTo(baseline.netLifeRegen! - (weepingWounds ? baseline.life * 0.03 : 0));

    build.activeFlaskSlots['Flask 1'] = false;
    expect(manaDrain()).toBe(0);
    expect(calculateBuild(build).defence).toMatchObject({
      manaRegen: baseline.manaRegen, netLifeRegen: baseline.netLifeRegen,
    });
    build.config.rawInputs = { multiplierManaBurn: 3 };
    expect(manaDrain()).toBe(weepingWounds ? 0 : 3);
    expect(calculateBuild(build).defence).toMatchObject({
      manaRegen: burning.manaRegen, netLifeRegen: burning.netLifeRegen,
    });
  });

  it("scales both Alchemist's Genius bonuses by Buff Effect on Self", () => {
    const build = emptyBuild();
    equip(build, 'Flask 1', 'Granite Flask');
    equip(build, 'Belt', 'Leather Belt', { explicits: ['55% increased Effect of Buffs on you'] });
    build.activeFlaskSlots['Flask 1'] = true;
    const plain = runCalcSetup(build).db.sum('BASE', 'Armour');
    build.config.rawInputs = { buffAlchemistsGenius: true };
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'FlaskEffect')).toBe(15);
    expect(db.sum('INC', 'FlaskChargesGained')).toBe(31);
    expect(db.sum('BASE', 'Armour') - plain).toBe(225);
  });
});

describe('PoE 1 equipment scoping and precision', () => {
  it('counts a tagged weapon Accuracy modifier even for an off-hand attack', () => {
    const build = emptyBuild();
    const weaponStats = {
      weaponType: 'Claw', twoHanded: false, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5, critChance: 6,
    } as const;
    equip(build, 'Weapon 1', 'Imperial Claw', { weaponStats, explicits: ['+42 to Accuracy Rating while on Full Life'] });
    equip(build, 'Weapon 2', 'Imperial Claw', { weaponStats });
    const { db } = runCalcSetup(build);
    db.setCondition('FullLife', true);
    db.setCondition('OffHandAttack', true);
    const [accuracy] = db.entriesByPrefix('Accuracy').flatMap(([, mods]) => mods)
      .filter((mod) => mod.source.startsWith('Item (Weapon 1)'));
    expect(accuracy?.tags).toEqual([{ type: 'Condition', var: 'FullLife' }]);
    const withAccuracy = db.sum('BASE', 'Accuracy', ModFlag.Attack);
    build.items['Weapon 1']!.explicits = [];
    const without = runCalcSetup(build).db;
    without.setCondition('FullLife', true);
    without.setCondition('OffHandAttack', true);
    expect(withAccuracy - without.sum('BASE', 'Accuracy', ModFlag.Attack)).toBe(42);
  });

  it("conserves exact Armour and Evasion when Ynda's Stand replaces them with Ward", () => {
    const build = emptyBuild();
    equip(build, 'Body Armour', 'Conquest Lamellar', {
      localStatsPrecomputed: true, armourStats: { armour: 103, evasion: 107 },
    });
    equip(build, 'Belt', 'Studded Belt', {
      name: "Ynda's Stand", rarity: 'UNIQUE',
      explicits: ['Gain Ward instead of 60% of Armour and Evasion Rating from Equipped Body Armour'],
    });
    const { db, bodyLocalArmour, bodyLocalEvasion } = runCalcSetup(build);
    expect(bodyLocalArmour).toBeCloseTo(41.2);
    expect(bodyLocalEvasion).toBeCloseTo(42.8);
    expect(db.sum('BASE', 'Ward')).toBe(126);
  });
});

describe('PoE 1 equipment and Tincture rules', () => {
  const itemSource = 'Item (Helmet): Synthetic Helmet';
  const parse = (line: string) => parseModLine(line, itemSource, { game: 'poe1' });

  it.each([
    ["Can't use Flask in Fifth Slot", 'CannotUseFlaskInFifthSlot'],
    ['Tinctures apply Weeping Wounds instead of Mana Burn', 'WeepingWoundsInsteadOfManaBurn'],
    ["Gain Alchemist's Genius when you use a Flask", 'AlchemistsGeniusOnFlaskUse'],
  ])('parses %s as a semantic flag', (line, name) => {
    expect(parse(line)).toMatchObject([{ name, type: 'FLAG', value: true }]);
  });

  it.each([
    ['20% less Mana Burn rate', 'MORE', -20],
    ['20% more Mana Burn rate', 'MORE', 20],
    ['20% reduced Mana Burn rate', 'INC', -20],
    ['20% increased Mana Burn rate', 'INC', 20],
    ['Tinctures applied to you have 20% reduced Mana Burn rate', 'INC', -20],
  ])('parses %s into a signed global Mana Burn rate', (line, type, value) => {
    expect(parse(line)).toMatchObject([{ name: 'ManaBurnRate', type, value }]);
  });

  it.each([
    ['+1 to maximum active Tinctures', 1],
    ['+1% to maximum active Tinctures', 1],
    ['You can have up to 3 active Tinctures', 2],
    ['Can have an additional active Tincture', 1],
  ])('parses %s as a bonus to the default limit', (line, value) => {
    expect(parse(line)).toMatchObject([{ name: 'TinctureLimit', type: 'BASE', value }]);
  });

  it.each([
    ['5% increased Tincture Effect for each Mana Burn on you', 'ManaBurn', 5],
    ['7% reduced Tincture Effect for each Empty Flask Slot', 'EmptyFlaskSlot', -7],
    ['Tinctures applied to you have 10% increased Effect per empty Flask Slot', 'EmptyFlaskSlot', 10],
  ])('parses %s with the appropriate multiplier', (line, variable, value) => {
    expect(parse(line)).toMatchObject([{ name: 'TinctureEffect', type: 'INC', value, tags: [
      { type: 'Multiplier', var: variable },
    ] }]);
  });

  it.each([
    ['Socketed Skill Gems get a 90% Cost & Reservation Multiplier', 'SocketedCostAndReservationMultiplier', 'BASE', 90],
    ['Socketed Skill Gems get a 80% Mana Multiplier', 'SocketedCostAndReservationMultiplier', 'BASE', 80],
    ['Socketed Gems Reserve No Mana', 'SocketedNoReservation', 'FLAG', true],
    ['Socketed Gems have no Reservation', 'SocketedNoReservation', 'FLAG', true],
  ])('scopes %s to the item sockets', (line, name, type, value) => {
    expect(parse(line)).toMatchObject([{ name, type, value, tags: [{ type: 'SocketedIn', slotName: 'Helmet' }] }]);
  });

  it.each([
    ['Gain an Endurance Charge every 0.5 seconds', 'Endurance', 2],
    ['Gain a Frenzy Charge every 2 seconds', 'Frenzy', 0.5],
    ['Gain a Power Charge every 1 second', 'Power', 1],
  ])('parses %s into charge generation and eligibility', (line, charge, value) => {
    expect(parse(line)).toMatchObject([
      { name: `${charge}ChargeGenerationPerSec`, type: 'BASE', value },
      { name: `Condition:CanGain${charge}Charges`, type: 'FLAG', value: true },
    ]);
  });

  it.each([
    ['Curse Enemies with Vulnerability on Hit', 'CurseOnHit', 'Vulnerability'],
    ['Curse Enemies with Level 12 Temporal Chains on Block, with 20% increased Effect', 'CurseOnBlock', 'Level 12 Temporal Chains, with 20% increased Effect'],
    ["Inflict Assassin's Mark on Hit", 'CurseOnHit', "Assassin's Mark"],
    ['Inflict Enfeeble on Block', 'CurseOnBlock', 'Enfeeble'],
  ])('parses %s without treating it as an unconditional curse', (line, name, value) => {
    expect(parse(line)).toMatchObject([{ name, type: 'LIST', value }]);
  });
});
