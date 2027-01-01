import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type GemInstance, type Item, type Mod, type SkillGroup } from '@webpob/core';
import { registerOracleWorkerData } from '../oracleTestFixtures.js';
import { resolveSkillGroupPseudoLinks } from '../itemPseudoLinks.js';
import { hydrateCompactTree, registerBaseItems, registerTreeData, createEmptyBuild, getGemById, registerGemsData, resolveDefaultEnemyDefences,
  type CompactTreePayload } from '@webpob/data';
import { resolveGroupActiveCandidates } from '../activeSkillResolver.js';
import { computeOffence } from '../calcOffence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { resolvePoe1GuardianOffence } from '../minionOffenceEngine.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines } from '../modParser.js';

const treePath = new URL('../../../../apps/web/public/data/poe1-tree-3_30.json', import.meta.url);
const tree = JSON.parse(readFileSync(treePath, 'utf8')) as CompactTreePayload;

function expectNodeMod(id: number, line: string, expected: Partial<Mod>): void {
  const stats = tree.nodes.find(node => node.id === id)?.st ?? [];
  const options = { game: 'poe1' } as const;
  expect(stats).toContain(line);
  expect(parseModLines(stats, 'Tree', options)).toContainEqual(expect.objectContaining(expected));
  if (!line.includes('\n')) {
    expect(parseModLine(line, 'Tree', options)).toContainEqual(expect.objectContaining(expected));
  }
}

describe('PoE 1 3.30 passive modifier parsing', () => {
  it.each([
    [930, '12% increased Damage with Bows', 'Damage', 12, ModFlag.Bow],
    [8566, '10% increased Physical Damage with Bows', 'PhysicalDamage', 10, ModFlag.Bow],
    [3651, '10% increased Damage with One Handed Weapons', 'Damage', 10, ModFlag.Weapon1H],
    [1909, '12% increased Physical Damage with Two Handed Melee Weapons', 'PhysicalDamage', 12, ModFlag.Weapon2H | ModFlag.WeaponMelee],
    [2411, '16% increased Physical Damage with Maces or Sceptres', 'PhysicalDamage', 16, ModFlag.Mace],
    [4336, '16% increased Physical Damage with Swords', 'PhysicalDamage', 16, ModFlag.Sword],
    [4940, '30% increased Physical Damage with Axes', 'PhysicalDamage', 30, ModFlag.Axe],
    [22407, '12% increased Physical Damage with Wands', 'PhysicalDamage', 12, ModFlag.Wand],
    [22728, '10% increased Elemental Damage with Staves', 'ElementalDamage', 10, ModFlag.Staff],
    [24677, '12% increased Elemental Damage with Maces or Sceptres', 'ElementalDamage', 12, ModFlag.Mace],
    [30926, '10% increased Elemental Damage with Wands', 'ElementalDamage', 10, ModFlag.Wand],
  ] as const)('parses weapon hit damage at node %s', (id, line, name, value, weaponFlags) => {
    expectNodeMod(id, line, { name, type: 'INC', value, flags: weaponFlags | ModFlag.Hit, keywordFlags: 0 });
  });

  it.each([
    [529, 'Claw Attacks deal 25% increased Damage with Ailments', 25, ModFlag.Claw],
    [1909, 'Attacks with Two Handed Melee Weapons deal 12% increased Damage with Ailments', 12, ModFlag.Weapon2H | ModFlag.WeaponMelee],
    [2411, 'Mace or Sceptre Attacks deal 16% increased Damage with Ailments', 16, ModFlag.Mace],
    [4336, 'Sword Attacks deal 16% increased Damage with Ailments', 16, ModFlag.Sword],
    [4940, 'Axe Attacks deal 30% increased Damage with Ailments', 30, ModFlag.Axe],
    [18901, 'Attacks with Melee Weapons deal 4% increased Damage with Ailments', 4, ModFlag.WeaponMelee],
    [20167, 'Dagger Attacks deal 20% increased Damage with Ailments', 20, ModFlag.Dagger],
    [22407, 'Wand Attacks deal 12% increased Damage with Ailments', 12, ModFlag.Wand],
    [42623, 'Attacks with One Handed Weapons deal 20% increased Damage with Ailments', 20, ModFlag.Weapon1H],
  ] as const)('parses weapon ailment damage at node %s', (id, line, value, weaponFlags) => {
    expectNodeMod(id, line, { name: 'Damage', type: 'INC', value, flags: weaponFlags | ModFlag.Ailment, keywordFlags: 0 });
  });

  it.each([
    [1761, 'Staff Attacks deal 15% increased Damage with Hits and Ailments', 15, ModFlag.Staff],
    [3424, 'Dagger Attacks deal 10% increased Damage with Hits and Ailments', 10, ModFlag.Dagger],
    [5629, 'Claw Attacks deal 12% increased Damage with Hits and Ailments', 12, ModFlag.Claw],
    [6633, 'Mace or Sceptre Attacks deal 10% increased Damage with Hits and Ailments', 10, ModFlag.Mace],
    [9262, 'Sword Attacks deal 10% increased Damage with Hits and Ailments', 10, ModFlag.Sword],
    [19388, 'Axe Attacks deal 10% increased Damage with Hits and Ailments', 10, ModFlag.Axe],
    [29552, 'Wand Attacks deal 16% increased Damage with Hits and Ailments', 16, ModFlag.Wand],
    [49318, 'Attacks with Two Handed Melee Weapons deal 25% increased Damage with Hits and Ailments', 25, ModFlag.Weapon2H | ModFlag.WeaponMelee],
  ] as const)('parses damage with both weapon hits and ailments at node %s', (id, line, value, flags) => {
    expectNodeMod(id, line, { name: 'Damage', type: 'INC', value, flags, keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment });
  });

  it('scopes reservation and cost to the specified skills', () => {
    expectNodeMod(258, '66% increased Mana Reservation Efficiency of Herald Skills', {
      name: 'ManaReservationEfficiency', type: 'INC', value: 66, tags: [{ type: 'SkillType', skillType: 'Herald' }],
    });
    expectNodeMod(2081, '10% increased Mana Reservation Efficiency of Curse Aura Skills', {
      name: 'ManaReservationEfficiency', type: 'INC', value: 10,
      tags: [{ type: 'SkillType', skillType: 'Aura' }, { type: 'SkillType', skillType: 'Hex' }],
    });
    expectNodeMod(18661, '10% increased Mana Reservation Efficiency of Skills that throw Mines', {
      name: 'ManaReservationEfficiency', type: 'INC', value: 10, keywordFlags: KeywordFlag.Mine,
    });
    expectNodeMod(19196, '8% increased Reservation Efficiency of Skills', { name: 'ReservationEfficiency', type: 'INC', value: 8 });
    expectNodeMod(7285, '15% increased Cost Efficiency of Attacks', { name: 'CostEfficiency', type: 'INC', value: 15, flags: ModFlag.Attack });
    expectNodeMod(12032, '10% increased Mana Cost Efficiency of Spells', {
      name: 'ManaCostEfficiency', type: 'INC', value: 10, flags: ModFlag.Spell,
    });
    expectNodeMod(2348, '20% increased Mana Cost Efficiency of Link Skills', {
      name: 'ManaCostEfficiency', type: 'INC', value: 20, tags: [{ type: 'SkillType', skillType: 'Link' }],
    });
    expectNodeMod(15400, '20% increased Mana Cost Efficiency of Curse Skills', {
      name: 'ManaCostEfficiency', type: 'INC', value: 20, keywordFlags: KeywordFlag.Curse,
    });
  });

  it('parses conditioned attack ailments, rage, tinctures, and gain as extra', () => {
    expectNodeMod(861, 'Attack Skills deal 30% increased Damage with Ailments while holding a Shield', {
      name: 'Damage', type: 'INC', value: 30, flags: ModFlag.Ailment, keywordFlags: KeywordFlag.Attack,
      tags: [{ type: 'Condition', var: 'UsingShield' }],
    });
    expectNodeMod(13807, 'Attack Skills deal 10% increased Damage with Ailments while Dual Wielding', {
      name: 'Damage', type: 'INC', value: 10, flags: ModFlag.Ailment, keywordFlags: KeywordFlag.Attack,
      tags: [{ type: 'Condition', var: 'DualWielding' }],
    });
    expectNodeMod(42861, 'Gain 1 Rage on Attack Hit', { name: 'RageOnHit', type: 'BASE', value: 1, flags: ModFlag.Attack | ModFlag.Hit });
    expectNodeMod(25795, 'You can have 2 additional Tinctures active', { name: 'TinctureLimit', type: 'BASE', value: 2 });
    expectNodeMod(655, 'Tinctures applied to you have 5% reduced Mana Burn rate', { name: 'ManaBurnRate', type: 'INC', value: -5 });
    expectNodeMod(40104, 'Tinctures applied to you have 50% less Mana Burn rate', { name: 'ManaBurnRate', type: 'MORE', value: -50 });
    expectNodeMod(13019, 'Tinctures inflict Weeping Wounds instead of Mana Burn\nEffects that interact with Mana Burn interact with Weeping Wounds instead', {
      name: 'WeepingWoundsInsteadOfManaBurn', type: 'FLAG', value: true,
    });
    for (const type of ['Fire', 'Cold', 'Lightning']) {
      expectNodeMod(54928, 'Gain 25% of Weapon Physical Damage as Extra Damage of a random Element', {
        name: `PhysicalDamageGainAs${type}`, type: 'BASE', value: 25 / 3, flags: ModFlag.Attack,
        tags: [{ type: 'Condition', var: 'Unarmed', neg: true }],
      });
    }
  });

  it('parses the new mitigation modifiers on the shipped tree', () => {
    expectNodeMod(14001, '10% of Damage taken from Stunning Hits is Recovered as Life', {
      name: 'StunningHitDamageRecoveredAsLifePct', type: 'BASE', value: 10,
    });
    expectNodeMod(50679, '-10% to maximum Chance to Block Attack Damage\n-10% to maximum Chance to Block Spell Damage\n+2% Chance to Block Spell Damage for each 1% Overcapped Chance to Block Attack Damage', {
      name: 'VersatileCombatantRatio', type: 'MAX', value: 2,
    });
    const acrobatics = 'Modifiers to Chance to Suppress Spell Damage instead apply to Chance to Dodge Spell Hits at 50% of their value\nMaximum Chance to Dodge Spell Hits is 75%';
    expectNodeMod(54307, acrobatics, { name: 'ConvertSpellSuppressionToSpellDodge', type: 'FLAG', value: true });
    expectNodeMod(54307, acrobatics, { name: 'ConvertSpellSuppressionToSpellDodgePct', type: 'MAX', value: 50 });
    expectNodeMod(54307, acrobatics, { name: 'SpellSuppressionChance', type: 'OVERRIDE', value: 0 });
    expectNodeMod(54307, acrobatics, { name: 'SpellDodgeChanceMax', type: 'OVERRIDE', value: 75 });
    const mastery = tree.nodes.find(node => node.id === 8872)?.me?.find(effect => effect.id === 14796);
    expect(parseModLines(mastery?.st ?? [], 'Tree', { game: 'poe1' })).toContainEqual(
      expect.objectContaining({ name: 'NoInherentBlock', type: 'FLAG', value: true }),
    );
  });
});

const gem = (gemId: string, overrides: Partial<GemInstance> = {}): GemInstance =>
  ({ instanceId: gemId, gemId, enabled: true, level: 20, quality: 0, ...overrides });
const group = (id: string, gems: GemInstance[], overrides: Partial<SkillGroup> = {}): SkillGroup =>
  ({ id, label: id, enabled: true, gems, ...overrides });

function fixture(...skills: SkillGroup[]): Build {
  const build = createEmptyBuild('poe1');
  build.level = 90;
  build.tree.allocatedNodeIds = [];
  build.skills = skills;
  build.mainSkillGroupId = skills[0]!.id;
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0, enemyShocked: false, shockValue: 0,
  });
  return build;
}

function item(id: string, slotType: Item['slotType'], overrides: Partial<Item> = {}): Item {
  return { id, name: id, baseName: id, slotType, rarity: 'RARE', quality: 0, implicits: [], explicits: [], ...overrides };
}

function sword(id: string, overrides: Partial<Item> = {}): Item {
  return item(id, 'Weapon 1', {
    weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 2, critChance: 0 },
    ...overrides,
  });
}

function guardianBuild(guardian: GemInstance, ...equipment: Item[]): Build {
  const build = fixture(group('guardian', [guardian]));
  Object.assign(build.config, {
    enemyIsBoss: 'Pinnacle', enemyLevel: 84, ...resolveDefaultEnemyDefences('poe1', 'Pinnacle', 84),
  });
  build.items = Object.fromEntries(equipment.map(gear => [gear.id, gear]));
  build.itemSets = [
    { id: '1', title: 'Player', equipped: {} },
    { id: '2', title: 'Guardian', equipped: Object.fromEntries(equipment.map(gear => [gear.slotType, gear.id])) },
  ];
  return build;
}

function guardianFoil(slotType: 'Weapon 1' | 'Weapon 2' = 'Weapon 1'): Item {
  return sword('foil', {
    slotType,
    baseName: 'Jewelled Foil',
    localStatsPrecomputed: false,
    weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 32, physicalMax: 60,
      attacksPerSecond: 1.6, critChance: 5.5 },
    explicits: ['300% increased Physical Damage', 'Adds 25 to 45 Physical Damage',
      '30% increased Attack Speed', '50% increased Critical Strike Chance'],
  });
}

function guardianKris(slotType: 'Weapon 1' | 'Weapon 2', implicit = 0): Item {
  return item('kris', slotType, {
    baseName: 'Platinum Kris', rarity: 'NORMAL',
    implicits: implicit ? [`${implicit}% increased Global Critical Strike Chance`] : [],
    weaponStats: { weaponType: 'Dagger', twoHanded: false, physicalMin: 24, physicalMax: 95,
      attacksPerSecond: 1.2, critChance: 9 },
  });
}

describe('PoE 1 selected skills and minion offence', () => {
  beforeAll(() => {
    const path = new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url);
    registerGemsData('poe1', JSON.parse(readFileSync(path, 'utf8')));
  });

  it('inspects an explicitly selected disabled SRS group', () => {
    const build = fixture(group('utility', [gem('poe1_flamedash')]),
      group('minions', [gem('poe1_summonragingspirit')], { enabled: false }));
    build.mainSkillGroupId = 'minions';
    const result = calculateBuild(build).offence;
    expect(result.mainSkillName.en).toBe('Summon Raging Spirit');
    expect(result.damageByType.Fire.average).toBeGreaterThan(0);
    expect(result.hitDps).toBeGreaterThan(0);
  });

  it.each([
    ['poe1_supportprismaticburst', 'poe1_prismaticburst'],
    ['poe1_supportimpendingdoom', 'poe1_doomblast'],
  ])('counts the active effect granted by %s in socket order', (support, grantedEffect) => {
    const main = group('main', [gem(support), gem('poe1_summonragingspirit'), gem('poe1_flamedash')],
      { mainActiveSkillIndex: 2 });
    const build = fixture(main);
    const choices = resolveGroupActiveCandidates(build, main);
    expect(choices.activeCandidates[0]?.def.id).toBe(grantedEffect);
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('Summon Raging Spirit');
  });

  it('keeps non-GlobalEffect Vaal damage skills in socket order while filtering GlobalEffect Vaal Arc when enableGlobal1 is false', () => {
    const fissureGroup = group('main', [gem('poe1_vaalvolcanicfissure', { enableGlobal1: false }), gem('poe1_flamedash')],
      { mainActiveSkillIndex: 2 });
    expect(calculateBuild(fixture(fissureGroup)).offence.mainSkillName.en).toBe('Volcanic Fissure');

    const arcGroup = group('main', [gem('poe1_vaalarc', { enableGlobal1: false }), gem('poe1_flamedash')],
      { mainActiveSkillIndex: 2 });
    expect(calculateBuild(fixture(arcGroup)).offence.mainSkillName.en).toBe('Flame Dash');
  });

  it('gives no per-golem damage bonus to a build without an active golem', () => {
    const build = fixture(group('attack', [gem('poe1_flamedash')]));
    const defence = calculateBuild(build).defence;
    const db = new ModDB();
    db.addMod({ name: 'Damage', type: 'INC', value: 50, flags: 0, keywordFlags: 0,
      source: 'Primordial Bond', tags: [{ type: 'PerStat', stat: 'ActiveGolemLimit', div: 1 }] });
    const plain = computeOffence(build, db, defence);
    expect(plain.averageHit).toBe(computeOffence(build, new ModDB(), defence).averageHit);
    build.skills.push(group('golem', [gem('poe1_summonstonegolem')]));
    expect(computeOffence(build, db, defence).averageHit / plain.averageHit).toBeCloseTo(1.5, 3);
  });

  it.each(['poe1_summonragingspirit', 'poe1_summonragingspiritaltx'])('scales %s physical base before fire conversion', id => {
    const main = group('main', [gem(id)]);
    const build = fixture(main);
    const plain = calculateBuild(build).offence;
    expect(plain.damageByType.Physical.average).toBe(0);
    expect(plain.damageByType.Cold.average).toBe(0);
    main.gems.push(gem('poe1_supportmeleephysicaldamage'));
    const melee = calculateBuild(build).offence;
    expect(melee.damageByType.Fire.average / plain.damageByType.Fire.average).toBeCloseTo(1.49, 2);
    build.skills.push(group('aura', [gem('poe1_hatred')]));
    const hatred = calculateBuild(build).offence;
    expect(hatred.damageByType.Cold.average / hatred.damageByType.Fire.average).toBeCloseTo(0.39, 2);
    build.config.rawInputs = { minionBuffUnholyMight: true };
    const unholyMight = calculateBuild(build).offence;
    expect(unholyMight.damageByType.Chaos.average / unholyMight.damageByType.Fire.average).toBeCloseTo(1, 2);
  });

  it('uses the guardian ItemSet for both weapons, armour and overcapped resistance', () => {
    const guardian = gem('poe1_animateguardianaltx', { skillMinionItemSet: '2', skillMinionSkill: 2 });
    const build = fixture(group('guardian', [guardian]));
    const weapon = sword('replica', { name: 'Replica Dreamfeather', rarity: 'UNIQUE',
      explicits: ['+200 to Armour', '1% increased Attack Damage per 450 Armour'] });
    const helmet = item('helmet', 'Helmet', { name: 'The Formless Flame', rarity: 'UNIQUE',
      armourStats: { armour: 1000, evasion: 0, energyShield: 0 },
      explicits: ['Armour is increased by Overcapped Fire Resistance'] });
    const body = item('resist', 'Body Armour', { explicits: ['+85% to Fire Resistance'] });
    build.items = { replica: weapon, helmet, resist: body };
    build.itemSets = [
      { id: '1', title: 'Player', equipped: {} },
      { id: '2', title: 'Guardian', equipped: { 'Weapon 1': 'replica', 'Weapon 2': 'replica', Helmet: 'helmet', 'Body Armour': 'resist' } },
    ];
    const minionDb = new ModDB();
    const definition = getGemById('poe1', guardian.gemId)!;
    resolvePoe1GuardianOffence(build, guardian, definition, 20, minionDb);
    // PoB L70 guardian armour = round(14047 * 0.5), plus both swords and the helmet.
    const armour = Math.round((7024 + 400 + 1000) * 1.5);
    expect(minionDb.getEvalContext().stats.Armour).toBe(armour);
    expect(minionDb.sum('INC', 'Damage', ModFlag.Attack)).toBe(2 * Math.floor(armour / 450));
    const dual = calculateBuild(build).offence;
    expect(dual.speed).toBe(2.2);
    expect(dual.damageByType.Lightning.average).toBeCloseTo(dual.damageByType.Physical.average, 2);
    delete build.itemSets[1]!.equipped['Weapon 2'];
    const single = calculateBuild(build).offence;
    expect(single.speed).toBe(2);
    expect(dual.averageHit).toBeGreaterThan(single.averageHit);
  });

  it.each([
    ['poe1_animateguardianaltx', 1, 143.696634],
    ['poe1_animateguardianaltx', 2, 700.131123],
    ['poe1_animateguardianaltx', undefined, 143.696634],
    ['poe1_animateguardian', 2, 112.526877],
  ] as const)('uses %s skill index %s with asymmetric dual wielding', (id, skillMinionSkill, expected) => {
    const guardian = gem(id, { skillMinionSkill, skillMinionItemSet: '2' });
    const club = item('club', 'Weapon 2', {
      baseName: 'Driftwood Club', rarity: 'NORMAL',
      weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 6, physicalMax: 8,
        attacksPerSecond: 1.45, critChance: 5 },
    });
    const build = guardianBuild(guardian, guardianFoil(), club);
    const offence = calculateBuild(build).offence;
    const smite = id === 'poe1_animateguardianaltx' && skillMinionSkill === 2;
    expect(offence.damageByType.Lightning.average > 0).toBe(smite);
    expect(offence.speed).toBe(1.88);
    expect(offence.hitChance).toBe(100);
    expect(Math.abs(offence.totalDps / expected - 1),
      `Combined DPS ${offence.totalDps} vs PoB 1 LuaJIT 55021d3 ${expected}`).toBeLessThan(0.005);
  });

  it.each([
    { main: 'foil', off: 'kris', skillMinionSkill: 1, implicit: 50, offHandSpeed: 1.2,
      speed: 1.674146, dps: 149.728188 },
    { main: 'foil', off: 'kris', skillMinionSkill: 2, implicit: 50, offHandSpeed: undefined,
      speed: 2.288, dps: 1669.537152 },
    { main: 'foil', off: 'kris', skillMinionSkill: 2, implicit: 0, offHandSpeed: undefined,
      speed: 2.288, dps: 1649.592337 },
    { main: 'kris', off: 'foil', skillMinionSkill: 2, implicit: 50, offHandSpeed: 2.08,
      speed: 1.674146, dps: 722.073285 },
    { main: 'kris', off: 'kris', skillMinionSkill: 2, implicit: 50, offHandSpeed: undefined,
      speed: 1.32, dps: 177.736020 },
  ])('matches Guardian main $main and off $off for skill $skillMinionSkill with $implicit% dagger crit implicit', ({
    main, off, skillMinionSkill, implicit, offHandSpeed, speed, dps,
  }) => {
    const guardian = gem('poe1_animateguardianaltx', { skillMinionSkill, skillMinionItemSet: '2' });
    const build = guardianBuild(guardian,
      main === 'foil' ? guardianFoil() : guardianKris('Weapon 1', implicit),
      off === 'foil' ? guardianFoil('Weapon 2') : guardianKris('Weapon 2', implicit));
    const minionDb = new ModDB();
    const profile = resolvePoe1GuardianOffence(build, guardian, getGemById('poe1', guardian.gemId)!, 20, minionDb);
    expect(profile.attacksPerSecond).toBeCloseTo(main === 'foil' ? 2.08 : 1.2);
    if (offHandSpeed === undefined) expect(profile.guardianOffHand).toBeUndefined();
    else expect(profile.guardianOffHand?.attacksPerSecond).toBeCloseTo(offHandSpeed);
    expect(minionDb.getEvalContext().conditions.DualWielding).toBe(true);
    expect(minionDb.more('Speed', ModFlag.Attack)).toBeCloseTo(1.1);
    expect(minionDb.sum('INC', 'CritChance')).toBe((main === off ? 2 : 1) * implicit);

    const offence = calculateBuild(build).offence;
    expect(offence.speed).toBeCloseTo(speed, 2);
    expect(Math.abs(offence.totalDps / dps - 1),
      `Combined DPS ${offence.totalDps} vs PoB 1 LuaJIT 55021d3 ${dps}`).toBeLessThan(0.005);
  });

  it.each([
    { name: 'Platinum Kris with Smite', skill: 2, weapons: [guardianKris('Weapon 1')], more: 7, dps: 1100.918325 },
    { name: 'Platinum Kris with Melee', skill: 1, weapons: [guardianKris('Weapon 1')], more: 1, dps: 34.5072 },
    { name: 'Platinum Kris and Jewelled Foil with Smite', skill: 2,
      weapons: [guardianKris('Weapon 1', 50), guardianFoil('Weapon 2')], more: 7, dps: 1388.858803 },
    { name: 'unarmed Melee', skill: 1, weapons: [], more: 7, dps: 0 },
    { name: 'unarmed Smite', skill: 2, weapons: [], more: 7, dps: 0 },
    { name: 'unarmed Melee with added physical damage', skill: 1, weapons: [], addedPhysical: true,
      more: 7, dps: 46.816875 },
    { name: 'unarmed Smite with added physical damage', skill: 2, weapons: [], addedPhysical: true,
      more: 7, dps: 228.4384375 },
  ])('matches Facebreaker on Guardian $name', ({ skill, weapons, addedPhysical, more, dps }) => {
    const guardian = gem('poe1_animateguardianaltx', { skillMinionSkill: skill, skillMinionItemSet: '2' });
    const gloves = item('facebreaker', 'Gloves', {
      name: 'Facebreaker', baseName: 'Strapped Mitts', rarity: 'UNIQUE',
      explicits: ['600% more Physical Damage with Unarmed Melee Attacks',
        ...(addedPhysical ? ['Adds 10 to 20 Physical Damage to Attacks'] : [])],
    });
    const build = guardianBuild(guardian, ...weapons, gloves);
    const minionDb = new ModDB();
    const profile = resolvePoe1GuardianOffence(build, guardian, getGemById('poe1', guardian.gemId)!, 20, minionDb);
    const unarmed = weapons.length === 0;
    expect(minionDb.getEvalContext().conditions.Unarmed).toBe(unarmed);
    expect(profile.attacksPerSecond).toBe(unarmed ? 1 : 1.2);
    expect(profile.critChance).toBe(unarmed ? 5 : 9);
    expect(minionDb.more('PhysicalDamage', profile.modFlags)).toBe(more);
    if (profile.guardianOffHand) {
      expect(minionDb.more('PhysicalDamage', profile.guardianOffHand.modFlags)).toBe(1);
    }

    const offence = calculateBuild(build).offence;
    if (dps === 0) expect(offence.totalDps).toBe(0);
    else expect(Math.abs(offence.totalDps / dps - 1),
      `Combined DPS ${offence.totalDps} vs PoB 1 LuaJIT 55021d3 ${dps}`).toBeLessThan(0.005);
  });

  it('uses the effective cooldown, quality and level of a same-slot General’s Cry', () => {
    const attack = gem('poe1_bladeflurry', { skillPart: 1, stageCount: 6 });
    const cry = gem('poe1_generalscry', { quality: 10 });
    const build = fixture(
      group('attack', [attack, gem('poe1_supportoverexertion')], { slot: 'Body Armour' }),
      group('cry', [cry, gem('poe1_autoexertion'), gem('poe1_supportenhance', { level: 3 })], { slot: 'Body Armour' }),
    );
    const body = item('dialla', 'Body Armour', { sockets: 'G-R R-R-G',
      explicits: ['Gems Socketed in Red Sockets have +2 to Level', 'Gems Socketed in Green Sockets have +30% Quality'] });
    const amulet = item('ashes', 'Amulet', { explicits: ['+1 to Level of all Skill Gems', '+24% to Quality of all Skill Gems'] });
    build.items = { dialla: body, ashes: amulet, blade: sword('blade') };
    build.equipped = { 'Weapon 1': 'blade', 'Body Armour': body.id, Amulet: amulet.id };
    build.config.customMods = "Your Hits can't be Evaded\nWarcries have 50% increased Cooldown Recovery Rate";
    const channel = calculateBuild(build).offence;
    attack.skillPart = 2;
    const release = calculateBuild(build).offence;
    expect(release.hitDps / channel.hitDps).toBeCloseTo(1.75, 3);
    expect(release.manaCost).toBe(0);
    // Cry Q60 = 10 + 10 matching socket + 24 Ashes + 16 Enhance.
    // Autoexertion Lv22/Q10 contributes 21 + 5% recovery, plus the 50% Warcry modifier.
    expect(channel.hitDps / (channel.averageHit * channel.speed)).toBeCloseTo(8 * 0.58, 2);
    build.config.customMods += '\nExerted Attacks deal 30% increased Damage';
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(release.averageHit);

    const db = new ModDB();
    const defence = calculateBuild(build).defence;
    const plain = computeOffence(build, db, defence);
    db.addMod({ name: 'ExertDoubleDamageChance', type: 'BASE', value: 100, flags: ModFlag.Attack,
      keywordFlags: 0, source: 'Exertion fixture' });
    expect(computeOffence(build, db, defence).averageHit / plain.averageHit).toBeCloseTo(2, 3);
  });

  it('reports Herald of Thunder storm hit rate and excludes Area and Spell damage', () => {
    const main = group('storm', [gem('poe1_heraldofthunder', { quality: 20 })], { slot: 'Helmet' });
    const build = fixture(main);
    const helmet = item('crest', 'Helmet', { name: 'Crest of Desire', rarity: 'UNIQUE',
      explicits: ['+8 to Level of Socketed Gems', '+50% to Quality of Socketed Gems', 'Socketed Skills deal Double Damage'] });
    const ring = item('secret', 'Ring 1', { name: 'Storm Secret', rarity: 'UNIQUE',
      explicits: ["Herald of Thunder's Storms Hit Enemies with 50% increased Frequency"] });
    build.items = { crest: helmet, secret: ring };
    build.equipped = { Helmet: helmet.id, 'Ring 1': ring.id, 'Ring 2': ring.id };
    const storm = calculateBuild(build).offence;
    expect(storm.speed).toBe(10.8);
    build.config.customMods = '100% increased Area Damage\n100% increased Spell Damage\n100% increased Cast Speed';
    const modifiedStorm = calculateBuild(build);
    expect(modifiedStorm.offence.hitDps).toBe(storm.hitDps);
    expect(modifiedStorm.breakdowns.find(row => row.section === 'offence_speed')).toMatchObject({
      label: 'Storm Hit Frequency', base: 4, incPct: 170, moreMultiplier: 1, total: storm.speed,
    });
    const { db } = runCalcSetup(build);
    db.addMod({ name: 'HeraldOfThunderHitFrequency', type: 'MORE', value: 25,
      flags: 0, keywordFlags: 0, source: 'Frequency fixture' });
    const fasterStorm = computeOffence(build, db, modifiedStorm.defence);
    expect(fasterStorm.speed).toBe(13.5);
    expect(fasterStorm.offenceBreakdowns?.find(row => row.section === 'offence_speed')).toMatchObject({
      base: 4, incPct: 170, moreMultiplier: 1.25, total: 13.5,
    });
  });

  it('adds two Volcanic Fissure projectiles at 20% quality', () => {
    const volcano = gem('poe1_volcanicfissure', { skillPart: 2 });
    const build = fixture(group('fissure', [volcano]));
    const plain = calculateBuild(build).offence.projectileCount!;
    volcano.quality = 20;
    expect(calculateBuild(build).offence.projectileCount).toBe(plain + 2);
  });

  it.each([
    ['poe1_shieldcrush', 'Physical', 510, 765, 10, 15],
    ['poe1_shieldcrushaltx', 'Fire', 660, 991, 19, 29],
  ] as const)('uses level 26 base and shield scaling on the overlapping part of %s', (id, type, min, max, perMin, perMax) => {
    const crush = gem(id, { level: 26, skillPart: 2 });
    const build = fixture(group('crush', [crush]));
    const shield = item('shield', 'Weapon 2', { armourStats: { armour: 150, evasion: 0, energyShield: 0 } });
    build.items.shield = shield;
    build.equipped['Weapon 2'] = shield.id;
    const overlap = calculateBuild(build);
    const db = new ModDB();
    db.setStat('ArmourOnWeapon 2', 150);
    const isolated = computeOffence(build, db, overlap.defence);
    expect(isolated.damageByType[type]).toMatchObject({ min: min + 10 * perMin, max: max + 10 * perMax });
    crush.skillPart = 1;
    expect(overlap.offence.hitDps / calculateBuild(build).offence.hitDps).toBeCloseTo(2, 3);
    if (type === 'Physical') {
      db.addMod({ name: 'Condition:ShieldThrowCrushNoArmourEvasion', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: 'Fixture' });
      const noScaling = computeOffence(build, db, overlap.defence);
      expect(noScaling.damageByType.Physical).toMatchObject({ min, max });
    }
  });
});

describe('PoE 1 weapon sets, reservation and skill cadence', () => {
  beforeAll(() => {
    const data = (name: string) => JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/poe1-${name}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(tree));
    registerGemsData('poe1', data('gems'));
    registerBaseItems(data('bases'));
    registerOracleWorkerData('poe1');
  });

  function witch(...groups: SkillGroup[]) {
    const build = createEmptyBuild('poe1');
    build.classId = 'Witch';
    build.level = 90;
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [54447];
    Object.assign(build.config, { enemyIsBoss: 'Pinnacle', enemyLevel: 84, ...resolveDefaultEnemyDefences('poe1', 'Pinnacle', 84),
      usePowerCharges: false, enemyShocked: false, shockValue: 0 });
    build.skills = groups;
    build.mainSkillGroupId = groups[0]!.id;
    return build;
  }

  function spiders() {
    const support = (id: string) => gem(id, { level: 21, quality: 20 });
    const build = witch(
      group('shield', ['poe1_supportwitheringtouch', 'poe1_supportunboundailments', 'poe1_supportdamageonfulllife'].map(support),
        { slot: 'Weapon 2' }),
      group('spiders', [gem('poe1_raisespiders', { level: 1, fromItem: true, count: 20, skillMinion: 'SpiderMinion', skillMinionSkill: 1 })],
        { slot: 'Weapon 1', source: 'Item:1:Arakaali\'s Fang, Fiend Dagger', sourceItemId: 'dagger', includeInFullDps: true }),
      group('dagger', [gem('poe1_supportgreatermultistrike', { level: 4, quality: 11 }),
        support('poe1_sup_minion_damage'), support('poe1_supportpredator')], { slot: 'Weapon 1' }),
    );
    build.mainSkillGroupId = 'spiders';
    build.items.dagger = item('dagger', 'Weapon 1', { name: "Arakaali's Fang", baseName: 'Fiend Dagger',
      rarity: 'UNIQUE', sockets: 'R-B-B', implicits: ['Trigger Level 1 Raise Spiders on Kill'] });
    build.items.shield = item('shield', 'Weapon 2', { name: 'The Squire', baseName: 'Elegant Round Shield',
      rarity: 'UNIQUE', sockets: 'G-B-R', armourStats: { blockChance: 25 },
      explicits: ['+6% to Quality of Socketed Support Gems', 'Socketed Support Gems can also Support Skills from your Main Hand',
        '+4% Chance to Block'] });
    build.equipped = { 'Weapon 1': 'dagger', 'Weapon 2': 'shield' };
    Object.assign(build.config, { enemyArmour: 0, witheredStacks: 15, rawInputs: { deathmarkDeathmarkActive: true, minionsConditionFullLife: true } });
    return build;
  }

  // LuaJIT 55021d35, twenty spiders. Full DPS sums unrounded contributions.
  it.each([
    ['linked', 7258.64, 29235.14, 729875.67, 29],
    ['moved', 7258.64, 29235.14, 729875.67, 29],
    ['off', 3242.37, 3285.24, 130552.22, 29],
    ['disabled', 3242.37, 3285.24, 130552.22, 29],
    ['bare', 3242.37, 3285.24, 130552.22, 0],
    ['noMain', 1800.73, 6124.62, 158507.07, 29],
    ['swap', 774.47, 650.55, 28500.35, 0],
  ] as const)('keeps only active links and block in the %s layout', (layout, hit, poison, full, block) => {
    const build = spiders();
    if (layout === 'off') build.skills[0]!.slot = 'Weapon 2 Swap';
    if (layout === 'disabled') build.skills[0]!.enabled = false;
    if (layout === 'noMain') build.skills[2]!.slot = 'Weapon 1 Swap';
    if (layout === 'bare') delete build.equipped['Weapon 2'];
    if (layout === 'swap' || layout === 'moved') build.activeWeaponSet = 2;
    if (layout === 'moved') {
      build.equipped = { 'Weapon 1 Swap': 'dagger', 'Weapon 2 Swap': 'shield' };
      for (const g of build.skills) g.slot = g.slot === 'Weapon 1' ? 'Weapon 1 Swap' : 'Weapon 2 Swap';
    }
    const { offence, defence } = calculateBuild(build);
    expect(offence.hitDps).toBeCloseTo(hit, 1);
    expect(offence.poisonDps).toBeCloseTo(poison, 1);
    expect(offence.fullDps).toBeCloseTo(full, 0);
    expect(defence.blockChance).toBe(block);
    const links = resolveSkillGroupPseudoLinks(build, build.skills[1]!).squireBridgedSupports;
    expect(links.filter(link => link.applied).map(link => link.quality))
      .toEqual(['linked', 'moved', 'noMain'].includes(layout) ? [36, 36, 36] : []);
    expect(build.skills[0]!.gems[0]!.quality).toBe(20);
  });

  it('requires a Withered source or an explicit enemy condition for configured stacks', () => {
    const build = spiders();
    build.activeWeaponSet = 2;
    const poison = () => calculateBuild(build).offence.poisonDps;
    expect(poison()).toBeCloseTo(650.55, 1);
    build.skills.push(group('wither', [gem('poe1_wither')]));
    expect(poison()).toBeCloseTo(1236.05, 1);
    build.skills[3]!.enabled = false;
    expect(poison()).toBeCloseTo(650.55, 1);
    build.config.rawInputs = { ...build.config.rawInputs, conditionEnemyWithered: true };
    expect(poison()).toBeCloseTo(1236.05, 1);
  });

  it.each([
    [25309, 1236.05], [40813, 1528.80], [65153, 1236.05],
  ] as const)('keeps passive Withered sources on node %i with the swap set empty', (node, poison) => {
    const build = spiders();
    build.activeWeaponSet = 2;
    build.tree.allocatedNodeIds.push(node);
    expect(calculateBuild(build).offence.poisonDps).toBeCloseTo(poison, 1);
  });

  it.each([
    ['poe1_bladevortex', 1, 1 / 0.6], ['poe1_bladevortex', 2, 2.5 / 0.6], ['poe1_bladevortex', 3, 4 / 0.6],
    ['poe1_cremation', 1, 1], ['poe1_cremationalty', 1, 1], ['poe1_voidsphere', 1, 2.5],
    ['poe1_flamethrowertrap', 1, 10], ['poe1_flamethrowertrap', 2, 1 / 0.3],
    ['poe1_lightningspiretrap', 1, 1 / 0.36], ['poe1_tornado', 1, 4],
  ] as const)('computes the hit frequency of %s part %i independently of cast speed', (id, skillPart, rate) => {
    const build = witch(group('spell', [gem(id, { skillPart })]));
    const { hitDps, averageHit } = calculateBuild(build).offence;
    expect(hitDps / averageHit).toBeCloseTo(rate, 2);
  });

  it.each([
    ['poe1_summonholyrelic', 1], ['poe1_summonholyrelicaltx', 1],
    ['poe1_summonlightninggolem', 0.125], ['poe1_summonlightninggolemaltx', 0.125],
  ] as const)('applies the default minion ability cadence for %s', (id, rate) => {
    const build = witch(group('minion', [gem(id)]));
    expect(calculateBuild(build).offence.speed).toBe(rate);
  });

  it.each([[790, 338.79], [799, 338.79], [800, 344.74], [845, 344.74], [895, 344.74]] as const)(
    'uses complete 100-mana brackets for Bladefall of Trarthus at %i mana', (mana, dps) => {
      const build = witch(group('bladefall', [gem('poe1_bladefallaltz')]));
      build.config.customMods = `+400 to all Attributes\n+${mana - 790} to maximum Mana`;
      const result = calculateBuild(build);
      expect(result.defence.mana).toBe(mana);
      expect(result.offence.totalDps).toBeCloseTo(dps, 1);
    },
  );

  it('exempts only the named aura for both socketed and granted skills', () => {
    const build = witch(group('fireball', [gem('poe1_fireball')]), group('armour', [gem('poe1_determination')]),
      group('wrath', [gem('poe1_wrath')]));
    build.equipped.Amulet = 'amulet';
    const amulet = item('amulet', 'Amulet', { explicits: ['+13 to all Attributes', 'Determination has no Reservation'] });
    build.items.amulet = amulet;
    expect(calculateBuild(build).defence.manaUnreserved).toBe(298);
    amulet.explicits.pop();
    expect(calculateBuild(build).defence.manaUnreserved).toBe(0);
    build.skills.length = 1;
    amulet.explicits = ['+30 to all Attributes', 'Grants Level 15 Envy', 'Envy has no Reservation'];
    const { manaUnreserved, mana } = calculateBuild(build).defence;
    expect(manaUnreserved).toBe(mana);
    amulet.explicits.pop();
    expect(calculateBuild(build).defence.manaUnreserved).toBeLessThan(mana);
  });

  it.each([
    ['poe1_supportawakenedenlighten', 4, 10], ['poe1_supportenlighten', 3, 11],
    ['poe1_supportelementalpenetration', 20, 15], ['poe1_supporthextouch', 20, 15],
    ['poe1_supportencumbrance', 1, 24],
  ] as const)('uses the effective level of %s for Heavy Strike cost', (id, level, cost) => {
    const build = witch(group('strike', [gem('poe1_heavystrike'), gem(id, { level })]));
    build.items.sword = sword('sword');
    build.equipped['Weapon 1'] = 'sword';
    expect(calculateBuild(build).offence.manaCost).toBe(cost);
  });

  it('uses the granted Precision level before its local reservation efficiency', () => {
    const build = witch(group('spell', [gem('poe1_fireball')]));
    build.equipped.Amulet = 'amulet';
    build.items.amulet = item('amulet', 'Amulet', {
      explicits: ['Grants Level 30 Precision', 'Precision has 100% increased Mana Reservation Efficiency'],
    });
    expect(calculateBuild(build).defence.manaUnreserved).toBe(462);
  });

  it('excludes the granting armour from the check for other equipped Life modifiers', () => {
    const build = witch(group('spell', [gem('poe1_fireball')]));
    build.equipped['Body Armour'] = 'body';
    build.items.body = item('body', 'Body Armour', {
      explicits: ['Recover 2% of Life on Kill', '+850 to maximum Life if there are no Life Modifiers on other Equipped Items'],
    });
    const before = calculateBuild(build).defence.life;
    build.items.ring = item('ring', 'Ring 1', { explicits: ['+10 to maximum Life'] });
    build.equipped['Ring 1'] = 'ring';
    expect(calculateBuild(build).defence.life).toBe(before - 850 + 10);
  });

  it('distinguishes zero Intelligence from disabling only its mana bonus', () => {
    const build = witch(group('spell', [gem('poe1_fireball')]));
    build.config.customMods = 'You have no Intelligence';
    expect(calculateBuild(build).defence).toMatchObject({ int: 0, mana: 574 });
    build.config.customMods = 'Intelligence provides no inherent bonus to Maximum Mana';
    expect(calculateBuild(build).defence).toMatchObject({ int: 32, mana: 574 });
  });

  it.each([
    ['+10% Chance to Block Attack Damage while not Cursed', 'conditionCursed', 35, 25],
    ['You are at Maximum Chance to Block Attack Damage if you have not Blocked Recently', 'conditionBlockedRecently', 75, 25],
    ['No Chance to Block', 'conditionCursed', 0, 0],
  ] as const)('evaluates conditional and local block for %s', (line, condition, before, after) => {
    const build = witch(group('spell', [gem('poe1_fireball')]));
    build.equipped['Weapon 2'] = 'shield';
    build.items.shield = item('shield', 'Weapon 2', { baseName: 'Elegant Round Shield',
      armourStats: { blockChance: 25 }, explicits: [line] });
    expect(calculateBuild(build).defence.blockChance).toBe(before);
    build.config.rawInputs = { [condition]: true };
    expect(calculateBuild(build).defence.blockChance).toBe(after);
  });

  it.each([
    ['Duelist', 'Champion', [50986, 24984, 41433], 13374, 88.6625],
    ['Templar', 'Guardian', [61525, 409, 40010, 4494, 16745], 19641, 723.3083],
    ['Shadow', 'Assassin', [44683, 58229, 12850, 4242, 55686], 48239, 153.2203],
    ['Witch', '', [54447, 9920, 48836], 52553, 22.96],
  ] as const)('preserves the %s %s passive contribution to Fireball hit DPS', (classId, ascendancyId, path, node, delta) => {
    const build = witch(group('spell', [gem('poe1_fireball')]));
    build.classId = classId;
    build.ascendancyId = ascendancyId;
    build.tree.allocatedNodeIds = [...path];
    build.config.customMods = '+400 to all Attributes';
    const before = calculateBuild(build).offence.hitDps;
    build.tree.allocatedNodeIds.push(node);
    const after = calculateBuild(build).offence.hitDps;
    expect(Math.abs((after - before) / delta - 1)).toBeLessThan(0.005);
  });

  it('counts the totem limit for Ritual of Awakening and respects an explicit count', () => {
    const build = witch(group('totem', [gem('poe1_fireball'), gem('poe1_sup_spell_totem')]));
    build.classId = 'Templar';
    build.ascendancyId = 'Hierophant';
    build.tree.allocatedNodeIds = [61525, 30940, 26714, 1105, 14870];
    build.config.customMods = '+400 to all Attributes';
    const base = calculateBuild(build).defence;
    build.tree.allocatedNodeIds.push(34434);
    for (const count of [undefined, 0, 1] as const) {
      build.config.rawInputs = count === undefined ? {} : { TotemsSummoned: count };
      const result = calculateBuild(build).defence;
      expect(result.lifeRegen - base.lifeRegen).toBeCloseTo(13.3 * (count ?? 2), 1);
      expect(result.manaRegen - base.manaRegen).toBeCloseTo(5.5 * (count ?? 2), 1);
    }
  });
});
