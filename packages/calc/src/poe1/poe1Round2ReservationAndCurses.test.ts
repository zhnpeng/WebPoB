import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type CompiledGemMod, type EquipmentSlotId, type GemDefinition, type Item, type Mod, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';

function gem(id: string, name: string, properties: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit,
    stats: [], ...properties };
}

function mod(name: string, type: Mod['type'], value: Mod['value'], extra: Partial<Mod> = {}): Mod {
  return { name, type, value, source: 'Test', flags: 0, keywordFlags: 0, ...extra };
}

function compiled(name: string, type: Mod['type'], value: Mod['value'], target: CompiledGemMod['target']): CompiledGemMod {
  return { name, type, value, target, flags: 0, keywordFlags: 0 };
}

const grace = gem('poe1_grace', 'Grace', { tags: ['aura'], manaReservationPct: 50,
  compiledMods: [compiled('Evasion', 'BASE', 100, 'player')] });
const haste = gem('poe1_haste', 'Haste', { tags: ['aura'],
  compiledMods: [compiled('Speed', 'INC', 16, 'player')] });
const vitality = gem('poe1_vitality', 'Vitality', { tags: ['aura'], manaReservationFlat: 60,
  compiledMods: [compiled('LifeRegen', 'BASE', 15, 'player')] });
const herald = gem('poe1_heraldofash', 'Herald of Ash', { tags: ['herald'], manaReservationPct: 25 });
const enlighten = gem('poe1_supportenlighten', 'Enlighten Support', { category: 'support', tags: ['support'] });
const slinger = gem('poe1_supportspellslinger', 'Spellslinger Support', { category: 'support', tags: ['support'] });
const spell = gem('poe1_synthetic_spell', 'Synthetic Spell', { baseCritChance: 0, castTime: 1,
  manaCost: 100, baseDamage: { Fire: [1000, 1000] } });
const despair = gem('poe1_despair', 'Despair', { tags: ['spell', 'curse', 'hex'],
  compiledMods: [compiled('ChaosResist', 'BASE', -30, 'enemy')], levelScaling: {
    1: { compiledMods: [compiled('ChaosResist', 'BASE', -15, 'enemy')] },
    12: { compiledMods: [compiled('ChaosResist', 'BASE', -24, 'enemy')] },
  } });
const enfeeble = gem('poe1_enfeeble', 'Enfeeble', { tags: ['spell', 'curse', 'hex'],
  compiledMods: [compiled('Damage', 'MORE', -20, 'enemy')] });
const punishment = gem('poe1_punishment', 'Punishment', { tags: ['spell', 'curse', 'hex'],
  compiledMods: [{ ...compiled('DamageTaken', 'INC', 30, 'enemy'), tags: [{ type: 'Condition', var: 'LowLife' }] }] });
const mark = gem('poe1_assassinsmark', "Assassin's Mark", { tags: ['spell', 'curse', 'mark'],
  compiledMods: [compiled('SelfCritMultiplier', 'BASE', 40, 'enemy')] });
const attack = gem('poe1_synthetic_attack', 'Synthetic Attack', { tags: ['attack'],
  modFlags: ModFlag.Attack | ModFlag.Hit, keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit,
  attackDamageMultiplierPct: 100, damageEffectivenessPct: 100 });
const doubleAttack: GemDefinition = { ...attack, id: 'poe1_synthetic_double_attack',
  name: { en: 'Synthetic Double Attack', zh: 'Synthetic Double Attack' }, skillData: { doubleHitsWhenDualWielding: 1 } };
const energyBlade = gem('poe1_energyblade', 'Energy Blade', { tags: ['spell', 'buff'], modFlags: ModFlag.Spell });

function slot(build: Build, slotName: EquipmentSlotId, name: string, explicits: string[], extra: Partial<Item> = {}): Item {
  const item: Item = { id: slotName, name, baseName: name, slotType: slotName, rarity: 'RARE',
    quality: 0, implicits: [], explicits, ...extra };
  build.items[item.id] = item;
  build.equipped[slotName] = item.id;
  return item;
}

function group(id: string, defs: GemDefinition[], slotName?: EquipmentSlotId, level = 20): SkillGroup {
  return { id, label: id, enabled: true, slot: slotName, gems: defs.map((def) => ({
    instanceId: `${id}-${def.id}`, gemId: def.id, enabled: true, level: def === enlighten ? 4 : level, quality: 0,
  })) };
}

function buildWith(...skills: SkillGroup[]): Build {
  const build = createEmptyBuild('poe1');
  build.tree.allocatedNodeIds = [];
  build.config.enemyIsBoss = 'None';
  build.config.enemyFireResist = 0;
  build.config.enemyLightningResist = 0;
  build.config.enemyShocked = false;
  build.config.usePowerCharges = false;
  build.skills = skills;
  if (skills[0]) build.mainSkillGroupId = skills[0].id;
  return build;
}

let previousGems: GemDefinition[];
beforeEach(() => {
  previousGems = getGemsForGame('poe1');
  setRegisteredGems('poe1', [grace, haste, vitality, herald, enlighten, slinger, spell, despair,
    enfeeble, punishment, mark, attack, doubleAttack, energyBlade]);
});
afterEach(() => setRegisteredGems('poe1', previousGems));

describe('PoE 1 socketed cost and reservation', () => {
  it('combines socketed multipliers with Enlighten, flooring the product to four decimals', () => {
    const build = buildWith(group('Aura', [grace, enlighten], 'Helmet'));
    slot(build, 'Helmet', 'Test Helmet', ['Socketed Gems get a 93% Mana Multiplier',
      'Socketed Skill Gems get a 91% Cost & Reservation Multiplier'], {
      implicits: ['Socketed Skill Gems get a 90% Cost & Reservation Multiplier'],
    });
    const setup = runCalcSetup(build);
    expect(setup.auraEval.manaReservations).toEqual([expect.objectContaining({ multiplier: 0.6702, effectivePct: 33.51 })]);
    const { defence } = runCalcDefence(build, setup);
    expect(defence.manaReserved).toBe(Math.ceil(defence.mana * 0.3351));
    expect(setup.db.sum('BASE', 'Evasion')).toBeGreaterThanOrEqual(100);
  });

  it('applies the slot multiplier to active mana and life costs in that slot', () => {
    const build = buildWith(group('Main', [spell], 'Helmet'), group('Other', [spell]));
    slot(build, 'Helmet', 'Test Helmet', ['Socketed Skill Gems get a 90% Cost & Reservation Multiplier']);
    expect(calculateBuild(build).offence.manaCost).toBe(90);
    build.config.importedPartyMods = [mod('CostLifeInsteadOfMana', 'FLAG', true)];
    expect(calculateBuild(build).offence.lifeCost).toBe(90);
    build.mainSkillGroupId = 'Other';
    expect(calculateBuild(build).offence.lifeCost).toBe(100);
  });

  it.each(['40% reduced Reservation Efficiency', '80% increased Reservation', 'Your Skills have 80% increased Reservation'])(
    'keeps the Essence Worm aura active at zero cost while applying its global modifier %s', (globalMod) => {
      const build = buildWith(group('Aura', [grace], 'Ring 1'), group('Herald', [herald], 'Gloves'));
      slot(build, 'Ring 1', 'Essence Worm', ['Socketed Gems Reserve No Mana', globalMod], { rarity: 'UNIQUE' });
      const setup = runCalcSetup(build);
      const expected = globalMod.includes('Efficiency') ? 41.67 : 45;
      expect(setup.auraEval.manaReservations).toEqual(expect.arrayContaining([
        expect.objectContaining({ gemName: 'Grace', multiplier: 0, effectivePct: 0, effectiveFlat: 0 }),
        expect.objectContaining({ gemName: 'Herald of Ash', effectivePct: expected }),
      ]));
      expect(setup.auraEval.activeAurasAffectingPlayer.has('Grace')).toBe(true);
      expect(setup.db.sum('BASE', 'Evasion')).toBeGreaterThanOrEqual(100);
      const { defence } = runCalcDefence(build, setup);
      expect(defence.manaReserved).toBe(Math.ceil(defence.mana * expected / 100));
    },
  );

  it('zeroes flat life reservation when a flag applies to the skill slot', () => {
    const build = buildWith(group('Aura', [vitality], 'Ring 1'), group('Other', [herald], 'Ring 2'));
    build.config.importedPartyMods = [mod('BloodMagic', 'FLAG', true), mod('SocketedNoReservation', 'FLAG', true,
      { tags: [{ type: 'SlotName', slotName: 'Ring 1' }] })];
    const setup = runCalcSetup(build);
    expect(setup.auraEval.lifeReservations).toEqual(expect.arrayContaining([
      expect.objectContaining({ gemName: 'Vitality', baseFlat: 60, multiplier: 0, effectiveFlat: 0, effectivePct: 0 }),
      expect.objectContaining({ gemName: 'Herald of Ash', effectivePct: 25 }),
    ]));
  });

  it('applies Essence Worm’s reduced efficiency to other skills reserving life', () => {
    const build = buildWith(group('Aura', [grace], 'Ring 1'), group('Herald', [herald], 'Gloves'));
    build.config.importedPartyMods = [mod('BloodMagic', 'FLAG', true)];
    slot(build, 'Ring 1', 'Essence Worm', ['Socketed Gems have no Reservation', '40% reduced Reservation Efficiency of Skills']);
    expect(runCalcSetup(build).auraEval.lifeReservations).toEqual(expect.arrayContaining([
      expect.objectContaining({ gemName: 'Grace', effectivePct: 0 }),
      expect.objectContaining({ gemName: 'Herald of Ash', effectivePct: 41.67 }),
    ]));
  });

  it('uses the slot multiplier, truncation, and zero reservation for Spellslinger', () => {
    const support = gem('poe1_synthetic_support', 'Synthetic Support', { category: 'support', skillData: { supportCostMultiplier: 1.1111 } });
    setRegisteredGems('poe1', [...getGemsForGame('poe1'), support]);
    const build = buildWith(group('Spellslinger', [spell, slinger, support, enlighten], 'Helmet'));
    const helmet = slot(build, 'Helmet', 'Test Helmet', ['Socketed Skill Gems get a 90% Cost & Reservation Multiplier',
      'Socketed Gems get a 93% Mana Multiplier']);
    expect(runCalcSetup(build).auraEval.manaReservations).toEqual([
      expect.objectContaining({ multiplier: 0.8183, effectivePct: 16.36 }),
    ]);
    helmet.explicits.push('Socketed Gems have no Reservation');
    expect(runCalcSetup(build).auraEval.manaReservations).toEqual([
      expect.objectContaining({ multiplier: 0, effectivePct: 0, effectiveFlat: 0 }),
    ]);
  });
});

describe('PoE 1 equipment hexes and marks', () => {
  it('prioritizes Ring 1 over Ring 2 even when Ring 2 has a higher level and effect', () => {
    const build = buildWith();
    slot(build, 'Ring 2', 'Second Ring', ['Inflict Level 20 Punishment on Block, with 50% increased Effect']);
    slot(build, 'Ring 1', 'First Ring', ['Curse Enemies with Level 12 Despair on Hit']);
    build.config.rawInputs = { conditionEnemyLowLife: true };
    const { auraEnemyDb, db } = runCalcSetup(build);
    expect(auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(-24);
    expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
    expect(db.getEvalContext().multipliers.CurseOnEnemy).toBe(1);
  });

  it('orders equivalent slots by level, then effect, behind active gem curses', () => {
    const build = buildWith();
    slot(build, 'Gloves', 'Test Gloves', ['Curse Enemies with Level 12 Despair on Hit, with 25% increased Effect']);
    slot(build, 'Amulet', 'Test Amulet', ['Curse Enemies with Level 12 Punishment on Hit']);
    slot(build, 'Helmet', 'Test Helmet', ['Curse Enemies with Level 1 Enfeeble on Hit, with 50% increased Effect']);
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(-30);
    build.skills.push(group('Hex', [enfeeble]));
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(0);
  });

  it('blocks Hexes on Hexproof, permits Marks, and respects the ignore flag', () => {
    const build = buildWith(group('Hex', [enfeeble]));
    slot(build, 'Ring 1', 'Test Ring', ['Curse Enemies with Level 12 Despair on Hit']);
    build.config.importedPartyMods = [mod('Hexproof', 'FLAG', true, { target: 'enemy' })];
    expect(runCalcSetup(build).db.getEvalContext().conditions.EnemyCursed).toBeFalsy();
    build.items['Ring 1']!.explicits.push("Trigger Level 20 Assassin's Mark when you Hit");
    let setup = runCalcSetup(build);
    expect(setup.db.getEvalContext().conditions.EnemyMarked).toBe(true);
    expect(setup.auraEnemyDb.sum('BASE', 'SelfCritMultiplier')).toBe(40);
    build.skills = [];
    build.items['Ring 1']!.explicits.pop();
    build.config.importedPartyMods.push(mod('CursesIgnoreHexproof', 'FLAG', true));
    setup = runCalcSetup(build);
    expect(setup.auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(-24);
  });

  it('scales Punishment on block and resolves its low life condition on the enemy', () => {
    const build = buildWith();
    slot(build, 'Gloves', 'Test Gloves', ['Inflict Punishment on Block, with 20% increased Effect']);
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
    build.config.rawInputs = { conditionEnemyLowLife: true };
    const { auraEnemyDb } = runCalcSetup(build);
    auraEnemyDb.setCondition('LowLife', false);
    expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(36);
  });

  it('treats Mark of Submission as an equipment Hex and Witchfire Brew as an active flask curse', () => {
    const build = buildWith(group('Socketed Hex', [despair], 'Ring 2', 12));
    slot(build, 'Ring 2', 'Mark of Submission', ['Curse Enemies with Socketed Hex Curse Gem on Hit']);
    slot(build, 'Ring 1', 'Test Ring', ['Curse Enemies with Enfeeble on Hit']);
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(0);
    delete build.equipped['Ring 1'];
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(-24);
    delete build.equipped['Ring 2'];
    build.skills = [];
    slot(build, 'Flask 1', 'Witchfire Brew', ['Grants Level 21 Despair Curse Aura during Effect'],
      { baseName: 'Stibnite Flask', rarity: 'UNIQUE' });
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(0);
    build.activeFlaskSlots = { 'Flask 1': true };
    expect(runCalcSetup(build).auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(-30);
  });

  it.each(['Flask 4', 'Flask 5'] as const)('evaluates saved flask grants in %s with Micro-Distillery Belt', (flaskSlot) => {
    const curse = group('Saved Despair', [despair], flaskSlot, 21);
    const aura = group('Saved Haste', [haste], flaskSlot);
    const build = buildWith(curse, aura);
    slot(build, 'Belt', 'Micro-Distillery Belt', ["Can't use Flask in Fifth Slot"]);
    const flask = slot(build, flaskSlot, 'Replica Witchfire Brew', ['Grants Level 21 Despair Curse Aura during Effect'],
      { baseName: 'Stibnite Flask', rarity: 'UNIQUE' });
    for (const saved of build.skills) {
      saved.source = `Item:${flask.id}:${flask.name}`;
      saved.sourceItemId = flask.id;
      saved.gems[0]!.fromItem = true;
    }
    build.activeFlaskSlots = { [flaskSlot]: true };

    const { auraEnemyDb, db } = runCalcSetup(build);
    expect(auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(flaskSlot === 'Flask 4' ? -30 : 0);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(flaskSlot === 'Flask 4' ? 16 : 0);
    expect(build.skills.every(saved => saved.enabled)).toBe(true);
  });

  it.each(['gem', 'equipment'])('keeps a %s Hex applied at zero effect with Coiling Whisper', (source) => {
    const build = source === 'gem' ? buildWith(group('Hex', [despair], undefined, 12)) : buildWith();
    if (source === 'equipment') slot(build, 'Ring 1', 'Test Ring', ['Curse Enemies with Level 12 Despair on Hit']);
    slot(build, 'Ring 2', 'Coiling Whisper', ['Targets are Unaffected by your Hexes'], { rarity: 'UNIQUE' });
    const setup = runCalcSetup(build);
    expect(setup.auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(0);
    expect(setup.auraEnemyDb.getEvalContext().conditions.Cursed).toBe(true);
    expect(setup.db.getEvalContext().conditions.EnemyCursed).toBe(true);
    expect(setup.db.getEvalContext().multipliers.CurseOnEnemy).toBe(1);
    build.config.importedPartyMods = [mod('AdditionalCurse', 'BASE', 1)];
    if (source === 'gem') build.skills.push(group('Mark', [mark]));
    else slot(build, 'Gloves', 'Test Gloves', ["Trigger Level 20 Assassin's Mark when you Hit"]);
    const marked = runCalcSetup(build);
    expect(marked.auraEnemyDb.sum('BASE', 'SelfCritMultiplier')).toBe(40);
    expect(marked.db.getEvalContext().multipliers.CurseOnEnemy).toBe(2);
  });

  it('applies generic Curse Effect MORE modifiers and zeroes Enfeeble MORE under Coiling Whisper', () => {
    const build = buildWith(group('Hex', [enfeeble]));
    build.config.importedPartyMods = [mod('CurseEffect', 'MORE', 50, { flags: ModFlag.Spell, keywordFlags: KeywordFlag.Curse }),
      mod('CurseEffectOnSelf', 'MORE', -20, { target: 'enemy' })];
    expect(runCalcSetup(build).auraEnemyDb.more('Damage')).toBeCloseTo(0.76);
    slot(build, 'Ring 1', 'Coiling Whisper', ['Targets are Unaffected by your Hexes']);
    expect(runCalcSetup(build).auraEnemyDb.more('Damage')).toBe(1);
  });
});

describe('PoE 1 Ephemeral Edge and Energy Blade', () => {
  function sword(build: Build, hand: 'Weapon 1' | 'Weapon 2', edge: boolean) {
    return slot(build, hand, edge ? 'Ephemeral Edge' : 'Test Foil', edge ? [
      "Attacks with this Weapon have Added Maximum Lightning Damage equal to 20% of Player's Maximum Energy Shield",
    ] : [], { baseName: 'Jewelled Foil', localStatsPrecomputed: true,
      weaponStats: { physicalMin: 20, physicalMax: 20, attacksPerSecond: 1, critChance: 0, weaponType: 'Sword', twoHanded: false } });
  }

  it.each([{ skill: attack, mixedMax: 31, bothMax: 42 }, { skill: doubleAttack, mixedMax: 62, bothMax: 84 }])(
    'applies global and hand-local added damage through $skill.name.en', ({ skill, mixedMax, bothMax }) => {
      const build = buildWith(group('Main', [skill]));
      sword(build, 'Weapon 1', true);
      slot(build, 'Ring 1', 'Test Ring', ['Adds 10 to 20 Lightning Damage to Attacks']);
      build.config.importedPartyMods = [mod('EnergyShield', 'BASE', 103)];
      const setup = runCalcSetup(build);
      const defence = runCalcDefence(build, setup);
      expect(defence.defence.energyShield).toBe(106);
      expect(defence.postUniqueRes.ephemeralEdgeLightningMax).toBe(22);
      expect(calculateBuild(build).offence.damageByType.Lightning.max).toBeCloseTo(42);
      sword(build, 'Weapon 2', false);
      expect(calculateBuild(build).offence.damageByType.Lightning.max).toBeCloseTo(mixedMax);
      sword(build, 'Weapon 2', true);
      expect(calculateBuild(build).offence.damageByType.Lightning.max).toBeCloseTo(bothMax);
      const dualSetup = runCalcSetup(build);
      expect(runCalcDefence(build, dualSetup).postUniqueRes.ephemeralEdgeLightningMax).toBe(44);
      expect(dualSetup.db.entriesByPrefix('LightningMax').flatMap(([, mods]) => mods).filter((entry) =>
        entry.source.includes('Ephemeral Edge')).map((entry) => entry.tags)).toEqual([
        [{ type: 'Condition', var: 'MainHandAttack' }], [{ type: 'Condition', var: 'OffHandAttack' }],
      ]);
    },
  );

  it('uses only the Energy Blade lightning range when transforming Ephemeral Edge', () => {
    const build = buildWith(group('Main', [attack]), group('Buff', [energyBlade]));
    build.config.importedPartyMods = [mod('EnergyShield', 'BASE', 101)];
    sword(build, 'Weapon 1', true);
    const setup = runCalcSetup(build);
    const { postUniqueRes } = runCalcDefence(build, setup);
    expect(postUniqueRes.energyBlade?.active).toBe(true);
    expect(postUniqueRes.ephemeralEdgeLightningMax).toBe(0);
    const withEdge = calculateBuild(build).offence.damageByType.Lightning;
    sword(build, 'Weapon 1', false);
    expect(calculateBuild(build).offence.damageByType.Lightning).toEqual(withEdge);
  });

  it('uses only the main weapon to source added damage for a main-hand-only attack', () => {
    const build = buildWith(group('Main', [attack]));
    build.config.importedPartyMods = [mod('EnergyShield', 'BASE', 103), mod('ForceMainHand', 'FLAG', true)];
    sword(build, 'Weapon 1', false);
    sword(build, 'Weapon 2', true);
    expect(calculateBuild(build).offence.damageByType.Lightning.max).toBe(0);
    sword(build, 'Weapon 1', true);
    expect(calculateBuild(build).offence.damageByType.Lightning.max).toBe(22);
  });
});

describe('PoE 1 binary Malediction', () => {
  it('applies The Dark Seer debuff on Blind and keeps both halves binary alongside Cinderswallow Urn', () => {
    const build = buildWith(group('Main', [spell]));
    const weapon = slot(build, 'Weapon 1', 'The Dark Seer', ['Enemies Blinded by you have Malediction']);
    const inactive = calculateBuild(build);
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
    build.config.enemyBlinded = true;
    const active = calculateBuild(build);
    expect(active.offence.averageHit / inactive.offence.averageHit).toBeCloseTo(1.1);
    expect(active.defence.effectiveHitPool).toBeGreaterThan(inactive.defence.effectiveHitPool);
    slot(build, 'Flask 1', 'Cinderswallow Urn', ['Enemies Ignited by you during Effect have Malediction'],
      { rarity: 'UNIQUE', baseName: 'Silver Flask' });
    build.activeFlaskSlots = { 'Flask 1': true };
    build.config.rawInputs = { conditionEnemyIgnited: true, conditionEnemyMalediction: true };
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'Damage')).toBe(-10);
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(active.offence.averageHit);
    build.config.enemyBlinded = false;
    delete build.config.rawInputs.conditionEnemyMalediction;
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(10);
    build.activeFlaskSlots = {};
    weapon.explicits = ['Nearby Enemies have Malediction'];
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'Damage')).toBe(-10);
  });

  it.each([
    ['MaledictionOnBlind', 'conditionEnemyBlinded'],
    ['ProfaneGroundInflictsMalediction', 'conditionEnemyOnProfaneGround'],
    ['MaledictionOnIgnite', 'conditionEnemyIgnited'],
  ])('applies %s only while its configured enemy condition is active', (flag, input) => {
    const build = buildWith();
    build.config.importedPartyMods = [mod(flag, 'FLAG', true)];
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
    build.config.rawInputs = { [input]: true };
    const { auraEnemyDb } = runCalcSetup(build);
    expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(10);
    expect(auraEnemyDb.sum('INC', 'Damage')).toBe(-10);
  });
});
