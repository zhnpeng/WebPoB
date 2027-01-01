import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { ModFlag, type Build, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getBaseItemStats, instantiateUniqueItem, type CompactUniquesPayload } from '@webpob/data';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { mergeModDbInto } from '../calcSharedHelpers.js';
import { convertDamage, DMG_BIT } from '../damageConversion.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { applyPoe2PreStatAscendancies } from './ascendancyModsPoe2.js';

beforeAll(registerOracleData);

const originalSin = snapshots.find(s => s.id === 'poe2_v1_original_sin_poison_presence')!;
const moltenTenet = snapshots.find(s => s.id === 'poe2_v1_molten_tenet_fire_armour')!;
const zeroChaos = 'Chaos Resistance of Enemies in your Presence is 0';
const enemyGain = 'Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage';
const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });
const catalog = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url),
  'utf8')) as CompactUniquesPayload;

function equipUnique(build: Build, name: string) {
  const item = instantiateUniqueItem('poe2', catalog.uniques.find(entry => entry.en === name)!, 0);
  if (item.slotType === 'Any') throw new Error(`Expected an equipment slot for ${name}`);
  build.items[item.id] = item;
  build.equipped[item.slotType] = item.id;
  return item;
}

function defenceWithContext(build: Build) {
  const setup = runCalcSetup(build);
  const { defence } = runCalcDefence(build, setup);
  return { defence, db: setup.db, ...setup.db.getEvalContext() };
}

function addSkill(build: Build, gemId: string, count = 1) {
  build.skills.push({ id: gemId, label: gemId, enabled: true, gems: [
    { instanceId: gemId, gemId, enabled: true, level: 20, quality: 0, count },
  ] });
}

function ringBuild(gemId: string, enemyDistance?: number, enemyChaosResist = 50): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Ranger';
  b.tree.treeVersion = '1_0';
  b.tree.allocatedNodeIds = [];
  Object.assign(b.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist, enemyShocked: false,
    usePowerCharges: false, customMods: '', rawInputs: enemyDistance === undefined ? {} : { enemyDistance },
  });
  const group = b.skills[0]!;
  group.includeInFullDps = true;
  group.gems = [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }];
  b.items.ring = {
    id: 'ring', name: 'Original Sin', baseName: 'Amethyst Ring', slotType: 'Ring 1',
    rarity: 'UNIQUE', quality: 0, implicits: ['+10% to Chaos Resistance'],
    explicits: ['100% of Elemental Damage Converted to Chaos Damage', '+20% to Chaos Resistance', zeroChaos],
  };
  b.equipped['Ring 1'] = 'ring';
  if (gemId === 'poe2_toxicgrenade') {
    group.gems[0]!.statSetIndex = 2;
    const weapon = 'Trarthan Cannon';
    b.items.weapon = {
      id: 'weapon', name: weapon, baseName: weapon, slotType: 'Weapon 1', rarity: 'NORMAL',
      quality: 0, implicits: [], explicits: [], weaponStats: getBaseItemStats(weapon, 0, 'poe2')!.weapon!,
    };
    b.equipped['Weapon 1'] = 'weapon';
  }
  if (gemId === 'poe2_summonspectre') {
    b.config.customMods = '+200 to Spirit';
    group.gems[0]!.skillMinion = 'Metadata/Monsters/GiantStarfish/GiantStarfish_';
    group.gems[0]!.skillMinionSkill = 4; // GSStarFishSpitImpact (Pure Chaos damaging spell; index 2 has base_deal_no_damage)
  }
  return b;
}

describe('Issue #44 — actor context across the aura merge', () => {
  it('owns one-sided records and arrays from both contexts after merging', () => {
    const target = new ModDB();
    const source = new ModDB();
    target.setEvalContext({ ...target.getEvalContext(), monsterTags: ['Beast'], baseFlags: { hit: true },
      actorConditions: { player: { FullLife: true } }, items: { Helmet: { explicitLines: ['+40 to Life'] } } });
    source.setEvalContext({ ...source.getEvalContext(), skillNameAliases: ['Spark'], skillTypes: { Spell: true },
      actorStats: { enemy: { Life: 500 } }, items: { Belt: { modifierLines: [enemyGain] } } });
    const previous = target.getEvalContext();
    const original = source.getEvalContext();
    mergeModDbInto(target, source);
    const merged = target.getEvalContext();
    merged.actorStats!.enemy!.Life = 123;
    merged.skillNameAliases![0] = 'Other';
    merged.actorConditions!.player!.FullLife = false;
    merged.skillTypes!.Spell = false;
    merged.baseFlags!.hit = false;
    expect(original.actorStats!.enemy!.Life).toBe(500);
    expect(original.skillNameAliases).toEqual(['Spark']);
    expect(original.skillTypes!.Spell).toBe(true);
    expect(previous.actorConditions!.player!.FullLife).toBe(true);
    expect(previous.baseFlags!.hit).toBe(true);
    expect(merged.monsterTags).not.toBe(previous.monsterTags);
    expect(merged.items!.Helmet!.explicitLines).not.toBe(previous.items!.Helmet!.explicitLines);
    expect(merged.items!.Belt!.modifierLines).not.toBe(original.items!.Belt!.modifierLines);
  });

  it('preserves actor and item fields, with defined aura values winning at each level', () => {
    const target = new ModDB();
    const aura = new ModDB();
    target.setEvalContext({
      actor: 'enemy', socketedIn: 'Helmet', skillName: 'Spark', skillNameAliases: ['Spark'],
      conditions: { Cursed: true }, multipliers: { Rage: 5 }, stats: { Dex: 20 },
      skillTypes: { Spell: true }, baseFlags: { hit: true }, monsterTags: ['Beast'],
      actorConditions: { enemy: { EnemyInPresence: true, Blinded: true }, player: { FullLife: true } },
      actorStats: { enemy: { Life: 400, Armour: 500 }, player: { Str: 12 } },
      items: { Belt: { name: 'Molten Tenet', corrupted: true }, Helmet: { rarity: 'RARE' } },
    });
    aura.setEvalContext({
      actor: undefined, socketedIn: undefined, skillId: 'SparkPlayer', skillPart: 2,
      conditions: { Poisoned: true }, multipliers: { Rage: 0 }, stats: { Int: 30 },
      skillTypes: { Projectile: true }, baseFlags: { projectile: true },
      actorConditions: { enemy: { Cursed: true, Blinded: false } },
      actorStats: { enemy: { Armour: 0 }, minion: { Life: 100 } },
      items: { Belt: { name: undefined, corrupted: false, explicitLines: [enemyGain] } },
    });
    target.addMods(parse(zeroChaos));
    aura.addMod({ name: 'Damage', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Aura',
      tags: [{ type: 'PerStat', actor: 'enemy', stat: 'Life', div: 100 }] });
    mergeModDbInto(target, aura);
    expect(target.getEvalContext()).toMatchObject({
      actor: 'enemy', socketedIn: 'Helmet', skillName: 'Spark', skillNameAliases: ['Spark'],
      skillId: 'SparkPlayer', skillPart: 2, monsterTags: ['Beast'],
      conditions: { Poisoned: true, Cursed: true }, multipliers: { Rage: 0 }, stats: { Dex: 20, Int: 30 },
      skillTypes: { Spell: true, Projectile: true }, baseFlags: { hit: true, projectile: true },
      actorConditions: { enemy: { EnemyInPresence: true, Blinded: false, Cursed: true }, player: { FullLife: true } },
      actorStats: { enemy: { Life: 400, Armour: 0 }, player: { Str: 12 }, minion: { Life: 100 } },
      items: { Belt: { name: 'Molten Tenet', corrupted: false, explicitLines: [enemyGain] }, Helmet: { rarity: 'RARE' } },
    });
    expect(target.override('EnemyChaosResist')).toBe(0);
    expect(target.sum('BASE', 'Damage')).toBe(20);
    expect(aura.getEvalContext().actorStats?.enemy).toEqual({ Armour: 0 });
  });
});

describe('Issue #44 — reservation and equipment modifiers', () => {
  function sparkWithReservation() {
    const b = ringBuild('poe2_spark', 20);
    b.config.customMods = '+200 to Spirit';
    addSkill(b, 'poe2_arcticarmour');
    return b;
  }

  it('removes only the local Spirit of Hand of Weeping Black, including precomputed panels', () => {
    const b = sparkWithReservation();
    const sceptre = equipUnique(b, 'Hand of Weeping Black');
    expect(parse('Has No Spirit')).toMatchObject([{ name: 'LocalHasNoSpirit', type: 'FLAG', value: true, localItem: true }]);
    for (const build of [b, xmlToBuild(buildToPobXml(b))]) {
      const { defence, db } = defenceWithContext(build);
      expect(db.override('Spirit')).toBeNull();
      expect(defence).toMatchObject({ spirit: 300, spiritReserved: 30, spiritUnreserved: 270 });
    }
    const panel = { ...sceptre, spiritBase: 150, rawText: 'Spirit: 150',
      implicits: ['+150 to Spirit'], explicits: ['50% increased Spirit', 'Has No Spirit'] };
    expect(resolveItemEffectiveStats(panel, 'poe2')).toMatchObject({ globalImplicits: [], globalExplicits: [] });
    expect(resolveItemEffectiveStats({ ...panel, rawText: undefined }, 'poe2').globalImplicits).toEqual([]);
    sceptre.explicits = sceptre.explicits.filter(line => line !== 'Has No Spirit');
    expect(calculateBuild(b).defence).toMatchObject({ spirit: 400, spiritReserved: 30 });
  });

  it('discounts only Mana Remnants alongside Arctic Armour with The Hollow Mask', () => {
    const b = sparkWithReservation();
    addSkill(b, 'poe2_manaremnants');
    expect(calculateBuild(b).defence.spiritReserved).toBe(60);
    equipUnique(b, 'The Hollow Mask');
    expect(calculateBuild(b).defence).toMatchObject({ spiritReserved: 46, spiritReservations: [
      { gemId: 'poe2_arcticarmour', reserved: 30 }, { gemId: 'poe2_manaremnants', reserved: 16 },
    ] });
  });

  it('uses final reserved and unreserved Spirit for The Sands of Time', () => {
    const b = sparkWithReservation();
    const sceptre = equipUnique(b, 'The Sands of Time');
    const { stats, db } = defenceWithContext(b);
    expect(stats).toMatchObject({ SpiritReserved: 30, SpiritUnreserved: 300 });
    expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(300);
    expect(db.sum('INC', 'ManaRegen')).toBe(9);
    const scaled = calculateBuild(b);
    sceptre.explicits = sceptre.explicits.filter(line => !line.includes('per 10'));
    const control = calculateBuild(b);
    expect(scaled.offence.hitDps).toBeCloseTo(control.offence.hitDps * 4, 1);
    expect(scaled.defence.manaRegen).toBeGreaterThan(control.defence.manaRegen);
  });

  it('keeps the Spirit deficit visible without turning the spell bonus into a penalty', () => {
    const b = sparkWithReservation();
    equipUnique(b, 'The Sands of Time');
    b.skills.at(-1)!.gems[0]!.spiritReservationOverride = 340;
    const { stats, db } = defenceWithContext(b);
    expect(stats).toMatchObject({ SpiritUnreserved: -10, SpiritReserved: 330 });
    expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(0);
  });

  it('scales Stone of Lazhwar block with current Mana, including zero and the default full pool', () => {
    const b = ringBuild('poe2_spark');
    equipUnique(b, 'Stone of Lazhwar');
    b.items.shield = { id: 'shield', name: 'Shield', baseName: 'Tower Shield', slotType: 'Weapon 2',
      rarity: 'NORMAL', quality: 0, implicits: [], explicits: [], armourStats: { blockChance: 25 } };
    b.equipped['Weapon 2'] = 'shield';
    const { mana, blockChance } = calculateBuild(b).defence;
    expect(blockChance).toBe(50);
    const cases: Record<string, number>[] = [{ manaPercent: 20 }, { currentManaPercent: 20 },
      { currentManaPercentage: 20 }, { currentMana: mana / 5 }, { currentMana: 200, maxMana: 1000 }];
    for (const rawInputs of cases) {
      b.config.rawInputs = rawInputs;
      expect(calculateBuild(b).defence.blockChance).toBe(35);
    }
    b.config.rawInputs = { manaPercent: 0 };
    expect(calculateBuild(b).defence.blockChance).toBe(25);
  });

  it('counts equipped Charms through slot six for Elevore even with inactive buffs', () => {
    const b = ringBuild('poe2_spark');
    equipUnique(b, 'Elevore');
    const empty = defenceWithContext(b);
    expect(empty.multipliers.EquippedCharm).toBe(0);
    for (const slot of ['Charm 1', 'Charm 6'] as const) {
      b.items[slot] = { id: slot, name: 'Stone Charm', baseName: 'Stone Charm', slotType: slot,
        rarity: 'NORMAL', quality: 0, implicits: [], explicits: [] };
      b.equipped[slot] = slot;
    }
    b.activeFlaskSlots = { 'Charm 1': true, 'Charm 6': false };
    const equipped = defenceWithContext(b);
    expect(equipped.multipliers.EquippedCharm).toBe(2);
    expect(equipped.db.sum('BASE', 'Life') - empty.db.sum('BASE', 'Life')).toBe(80);
    expect(equipped.defence.life - empty.defence.life).toBe(84); // 5% campaign increase
  });

  it('scales armour, block and gained damage by active undead minion count while preserving Muster type count', () => {
    const b = ringBuild('poe2_spark');
    b.config.customMods = ['+550 to Spirit', '+1% Chance to Block per Undead Minion',
      '+50 to Armour per Undead Minion', 'Gain 5% of Damage as Chaos Damage per Undead Minion'].join('\n');

    const empty = calculateBuild(b);
    expect(empty.defence).toMatchObject({ blockChance: 0, armour: 0 });
    const baseDps = empty.offence.totalDps;

    addSkill(b, 'poe2_skeletalsniper', 0);
    const zero = calculateBuild(b);
    expect(zero.defence).toMatchObject({ blockChance: 0, armour: 0 });
    expect(zero.offence.totalDps).toBeCloseTo(baseDps, 2);

    b.skills.at(-1)!.gems[0]!.count = 1;
    const one = calculateBuild(b);
    expect(one.defence).toMatchObject({ blockChance: 1, armour: 50 });
    expect(one.offence.totalDps).toBeCloseTo(186.08, 2);

    b.skills.at(-1)!.gems[0]!.count = 3;
    const three = calculateBuild(b);
    expect(three.defence).toMatchObject({ blockChance: 3, armour: 150 });
    expect(three.offence.totalDps).toBeCloseTo(baseDps * 1.15, 1);

    // Mixed group: 3 Skeletal Snipers + 2 Skeletal Warriors -> 5 active undead minions, 2 distinct Muster types.
    addSkill(b, 'poe2_skeletalwarrior', 2);
    const mixedCtx = defenceWithContext(b);
    expect(mixedCtx.multipliers.ActiveUndeadMinion).toBe(5);
    expect(mixedCtx.multipliers.PersistentUndeadMinionTypes).toBe(2);
    expect(mixedCtx.defence).toMatchObject({ blockChance: 5, armour: 250 });
    expect(mixedCtx.db.sum('BASE', 'DamageGainAsChaos')).toBe(25);
    expect(calculateBuild(b).offence.totalDps).toBeCloseTo(221.11, 2);

    // Disabling the Skeletal Warrior group leaves 3 active Skeletal Snipers.
    b.skills.at(-1)!.enabled = false;
    const afterDisable = calculateBuild(b);
    expect(afterDisable.defence).toMatchObject({ blockChance: 3, armour: 150 });
    expect(afterDisable.offence.totalDps).toBeCloseTo(baseDps * 1.15, 1);
  });
});

describe('Issue #44 — modifier conditions and resources', () => {
  const armour = '+38% of Armour also applies to Fire Damage';

  it.each([false, true])('applies conditional Armour to Fire hits with Low Life set to %s', conditionLowLife => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.level = 90;
    b.config.conditionLowLife = conditionLowLife;
    const fireHit = (line: string) => {
      b.config.customMods = `+5000 to Armour\n${line}`;
      return calculateBuild(b).defence.maxFireHitTaken!;
    };
    const baseline = fireHit('');
    const applied = fireHit(armour);
    expect(applied).toBeGreaterThan(baseline);
    expect(fireHit(armour + ' while on Low Life')).toBe(conditionLowLife ? applied : baseline);
  });

  it('recognizes Armour conditions and rejects unknown or partially matched clauses', () => {
    for (const condition of ['Stationary', 'Moving', 'Blocking', 'Leeching', 'Channelling', 'on Full Life']) {
      const db = new ModDB();
      db.addMods(parse(armour + ' while ' + condition));
      expect(db.sum('BASE', 'ArmourAppliesToFireDamageTaken')).toBe(0);
      db.setCondition(condition === 'on Full Life' ? 'FullLife' : condition, true);
      expect(db.sum('BASE', 'ArmourAppliesToFireDamageTaken')).toBe(38);
    }
    expect(parse(armour + ' while unknown')).toEqual([]);
    expect(parse(armour + ' while unknown while Moving')).toEqual([]);
  });

  it.each([
    ['Aggravate Bleeding on Enemies when they Enter your Presence', 'EnemyInPresence'],
    ['Aggravate Bleeding on targets you Freeze', 'Frozen'],
    ['Blind Chilled enemies on Hit', 'Chilled'],
    ['Blind Targets when you Poison them', 'Poisoned'],
  ])('requires the matching enemy condition for "%s"', (line, condition) => {
    const db = new ModDB();
    db.addMods(parse(line));
    const active = () => line.startsWith('Blind') ? db.sum('BASE', 'BlindChance') === 100 : db.flag('AggravateBleed');
    db.setCondition(condition, true);
    expect(active()).toBe(false);
    db.setEvalContext({ ...db.getEvalContext(), actorConditions: { enemy: { [condition]: true } } });
    expect(active()).toBe(true);
  });

  it('requires both a critical strike and an attack to aggravate bleeding', () => {
    const db = new ModDB();
    db.addMods(parse('Aggravate Bleeding on targets you Critically Hit with Attacks'));
    expect(db.flag('AggravateBleed', ModFlag.Attack)).toBe(false);
    db.setCondition('CriticalStrike', true);
    expect(db.flag('AggravateBleed', ModFlag.Spell)).toBe(false);
    expect(db.flag('AggravateBleed', ModFlag.Attack)).toBe(true);
  });

  it('keeps both Aftershock effects on Slams and checks empowerment separately', () => {
    const db = new ModDB();
    db.addMods(parse('Slam Skills you use yourself cause an additional Aftershock'));
    db.addMods(parse('50% Surpassing chance for Empowered Slams to cause an Aftershock'));
    db.setCondition('EmpoweredAttack', true);
    expect(db.sum('BASE', 'AftershockChance')).toBe(0);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Slam: true } });
    expect(db.sum('BASE', 'AftershockChance')).toBe(150);
    db.setCondition('EmpoweredAttack', false);
    expect(db.sum('BASE', 'AftershockChance')).toBe(100);
  });

  it('prevents extra deflected damage only with a Magic Barrier', () => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.level = 90;
    b.config.customMods = ['+10000 to Evasion Rating', 'Gain Deflection Rating equal to 100% of Evasion Rating',
      'Prevent +7% of Damage from Deflected Hits while you have a Magic Barrier'].join('\n');
    const before = defenceWithContext(b);
    b.config.rawInputs = { conditionHasMagicBarrier: true };
    const after = defenceWithContext(b);
    expect(before.db.sum('BASE', 'DeflectDamagePrevented')).toBe(0);
    expect(after.db.sum('BASE', 'DeflectDamagePrevented')).toBe(7);
    expect(after.defence.effectiveHitPool).toBeGreaterThan(before.defence.effectiveHitPool);
  });

  it('keeps Life and Mana flask charges separate when consuming a corpse', () => {
    const db = new ModDB();
    db.addMods(parse('Gain 3 Life Flask Charges when you Consume a Corpse'));
    expect(db.sum('BASE', 'ManaFlaskChargesOnConsumeCorpse')).toBe(0);
    db.addMods(parse('Gain 4 Mana Flask Charges when you Consume a Corpse'));
    expect(db.sum('BASE', 'LifeFlaskChargesOnConsumeCorpse')).toBe(3);
    expect(db.sum('BASE', 'ManaFlaskChargesOnConsumeCorpse')).toBe(4);
  });

  it.each(['Life', 'Mana', 'Energy Shield'])('treats blocked damage recoup as 100%% for %s', pool => {
    const mods = parse(`Damage Blocked is Recouped as ${pool}`);
    expect(mods).toMatchObject([{ name: `BlockedDamageRecoupedAs${pool.replace(' ', '')}`, type: 'BASE', value: 100 }]);
    expect(mods).toEqual(parse(`100% of damage Blocked is Recouped as ${pool}`));
  });
});

describe('Issue #44 — unique wand grants', () => {
  it.each([
    ['Grasp of Undeath', ['Mana Drain', 'Raise Husk']],
    ['Shattered Moon', ["Arohongui's Bloodmoon", 'Bloodmoon Crystals']],
  ] as const)('replaces the base spell on %s before and after XML export', (name, expected) => {
    const b = createEmptyBuild('poe2');
    equipUnique(b, name);
    for (const build of [b, xmlToBuild(buildToPobXml(b))]) {
      expect(discoverGrantedSkills(build).map(grant => grant.skillNameRaw)).toEqual(expected);
    }
  });

  it('only replaces a wand base skill for an active unique grant', () => {
    const b = createEmptyBuild('poe2');
    const wand = equipUnique(b, 'Grasp of Undeath');
    const skills = () => discoverGrantedSkills(b).map(grant => grant.skillNameRaw);
    wand.implicits = [];
    wand.explicits = ['{variant:2}Grants Skill: Level 10 Raise Husk'];
    wand.selectedVariant = 1;
    expect(skills()).toEqual(['Galvanic Field']);
    wand.selectedVariant = 2;
    expect(skills()).toEqual(['Raise Husk']);
    wand.rarity = 'RARE';
    expect(skills()).toEqual(['Raise Husk', 'Galvanic Field']);
  });
});

describe('Issue #44 — Original Sin', () => {
  it.each([50, 15])('gates Gas Grenade poison and Full DPS at %i%% Chaos Resistance', resistance => {
    const gas = (distance?: number, resist = resistance) =>
      calculateBuild(ringBuild('poe2_toxicgrenade', distance, resist)).offence;
    const zero = gas(90, 0).poisonDps;
    expect(zero).toBeGreaterThan(0);
    for (const distance of [undefined, 20, 40]) {
      expect(gas(distance)).toMatchObject({ hitDps: 0, poisonDps: zero, totalDps: zero, fullDps: zero });
    }
    for (const distance of [41, 90]) {
      const far = gas(distance);
      expect(far.poisonDps).toBeCloseTo(zero * (1 - resistance / 100), 1);
      expect(far.fullDps).toBe(far.poisonDps);
    }
  });

  it.each(['poe2_essencedrain', 'poe2_contagion', 'poe2_summonspectre'])(
    'applies the override to %s only within Presence', gemId => {
      const run = (distance: number, resist = 50) => calculateBuild(ringBuild(gemId, distance, resist)).offence;
      const near = run(20);
      expect(near.totalDps).toBeGreaterThan(0);
      expect(near.totalDps).toBe(run(90, 0).totalDps);
      expect(near.totalDps).toBeCloseTo(run(90).totalDps * 2, 1);
      if (gemId === 'poe2_contagion') expect(near.hitDps + near.poisonDps).toBe(0);
      else expect(near.hitDps).toBe(near.totalDps);
    });

  it('converts elemental damage exactly once and never overrides the player resistance', () => {
    const b = ringBuild('poe2_spark', 20);
    const setup = runCalcSetup(b);
    for (const type of ['Fire', 'Cold', 'Lightning']) {
      expect(setup.db.sum('BASE', type + 'DamageConvertToChaos')).toBe(100);
    }
    const { defence, offence } = calculateBuild(b);
    expect(defence.chaosResist).toBe(30);
    expect(offence.damageByType.Lightning.average).toBe(0);
    delete b.equipped['Ring 1'];
    expect(offence.damageByType.Chaos.average).toBe(calculateBuild(b).offence.damageByType.Lightning.average);
  });

  it.each([zeroChaos, "Enemies in your Presence's Chaos Resistance is 0", 'Enemies in your Presence have 0% Chaos Resistance'])(
    'keeps "%s" distance-gated through unique processing', line => {
      const run = (distance: number) => {
        const b = ringBuild('poe2_essencedrain', distance);
        b.items.ring!.explicits = [line];
        return calculateBuild(b).offence.hitDps;
      };
      expect(run(20)).toBeCloseTo(2 * run(90), 1);
    });

  it('overrides even negative resistance from Despair inside Presence, retaining the curse outside', () => {
    const b = xmlToBuild(originalSin.xml);
    b.config.enemyChaosResist = 15;
    b.config.enemyIsBoss = 'None';
    b.config.rawInputs = { enemyDistance: 20 };
    b.skills.push({ id: 'curse', label: 'Despair', enabled: true, gems: [
      { instanceId: 'curse', gemId: 'poe2_despair', level: 20, quality: 0, enabled: true },
    ] });
    // LuaJIT: 15 - 49 = -34% outside Presence. OVERRIDE takes precedence inside.
    expect(calculateBuild(b).offence.poisonDps).toBeCloseTo(originalSin.oracle.TotalPoisonDPS!, 2);
    b.config.rawInputs.enemyDistance = 90;
    expect(calculateBuild(b).offence.poisonDps).toBeCloseTo(originalSin.oracle.TotalPoisonDPS! * 1.34, 2);
  });
});

describe('Issue #47 — Original Sin and Molten Tenet', () => {
  const grenade = snapshots.find(s => s.id === 'poe2_v1_original_sin_molten_tenet_gain')!;
  const playerGain = 'Gain 10% of Physical Damage as Extra Fire Damage';

  it('converts weapon and skill Fire to Chaos before gaining Fire from the remaining Physical', () => {
    const b = xmlToBuild(grenade.xml);
    const { damageByType } = calculateBuild(b).offence;
    expect(grenade.oracle.KernelPhysicalToChaos).toBe(0.8);
    for (const type of ['Physical', 'Fire', 'Chaos'] as const) {
      expect(damageByType[type]).toMatchObject({
        min: grenade.oracle[type + 'Min'], max: grenade.oracle[type + 'Max'],
      });
    }
    expect(Math.abs(damageByType.Fire.average - damageByType.Physical.average / 10)).toBeLessThanOrEqual(0.06);
    const belt = b.items[b.equipped.Belt!]!;
    belt.explicits = belt.explicits.filter(line => line !== playerGain);
    expect(calculateBuild(b).offence.damageByType).toMatchObject({
      Physical: damageByType.Physical, Fire: { average: 0 }, Chaos: damageByType.Chaos,
    });
  });

  it('keeps Gas Cloud poison unchanged and separates the enemy gain inside Presence', () => {
    const b = xmlToBuild(grenade.xml);
    b.skills[0]!.gems = [{ instanceId: 'gas', gemId: 'poe2_toxicgrenade', level: 20, quality: 0,
      enabled: true, statSetIndex: 2 }];
    b.config.rawInputs!.enemyDistance = 20;
    b.config.customMods += '\nTargets can be affected by +1 of your Poisons at the same time';
    const belt = b.items[b.equipped.Belt!]!;
    expect(belt.explicits).toContain(enemyGain);
    // LuaJIT Gas Cloud with 100 flat Fire on the crossbow, before and after removing only the player's gain.
    const gas = calculateBuild(b).offence;
    expect(gas.damageByType.Fire).toMatchObject({ min: 41, max: 96 });
    expect(gas.damageByType.Chaos).toMatchObject({ min: 779, max: 779 });
    expect(gas.poisonDps).toBeCloseTo(292.9, 2);
    belt.explicits = belt.explicits.filter(line => line !== playerGain);
    const control = calculateBuild(b).offence;
    expect(control.damageByType.Fire.average).toBe(0);
    expect(control.damageByType.Chaos).toEqual(gas.damageByType.Chaos);
    expect(control.poisonDps).toBe(gas.poisonDps);
  });

  it.each(['Fire', 'Cold', 'Lightning'] as const)('applies global and skill %s gains to converted bases once', type => {
    const base = { Physical: 100, Fire: 100, Cold: 0, Lightning: 0, Chaos: 0 };
    const stats: Record<string, number> = { ElementalDamageConvertToChaos: 100 };
    for (const prefix of ['', 'Skill']) {
      for (const source of ['', 'Physical', 'Elemental', 'NonChaos']) {
        stats[prefix + source + 'DamageGainAs' + type] = 10;
      }
    }
    const { packets, poe2GainPackets } = convertDamage({
      game: 'poe2', baseMin: base, baseMax: base,
      sum: names => [names].flat().reduce((total, name) => total + (stats[name] ?? 0), 0),
    });
    // Each pass gains 20 generic + 10 Physical + 10 non-Chaos. No Elemental base remains.
    expect(packets.Chaos.get(DMG_BIT.Chaos)).toEqual([100, 100]);
    expect(packets.Fire.size).toBe(0);
    expect(poe2GainPackets[type].get(DMG_BIT[type])).toEqual([80, 80]);
    expect(poe2GainPackets.Chaos.size).toBe(0);
  });
});

describe('Issue #44 — Molten Tenet', () => {
  it('recoups the prevented part of the incoming Fire hit independently of single-hit survival', () => {
    const b = xmlToBuild(moltenTenet.xml);
    b.config.rawInputs = { enemyDistance: 20, enemyPhysicalDamage: 1000, enemyFireDamage: 1000,
      enemyLightningDamage: 0, enemyColdDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
    const { defence, stats } = defenceWithContext(b);
    expect(defence).toMatchObject({ armour: 5160, fireResist: -12, maxFireHitTaken: 1272 });
    expect(stats).toMatchObject({ PhysicalEnemyDamage: 1000, FireEnemyDamage: 1100,
      FireDamagePreventedLifeRecoupPct: 10, LifeRecoupRecoveryPct: 0, DamagePreventedManaRecoupPerHit: 0 });
    // 15% Armour mitigation and -12% Fire resistance leave 1,047.2 of 1,100 Fire.
    expect(stats.FireDamagePreventedLifeRecoupPerHit).toBeCloseTo(5.28, 6);
    expect(stats.DamagePreventedLifeRecoupPerHit).toBeCloseTo(5.28, 6);
    const belt = b.items[b.equipped.Belt!]!;
    belt.explicits = belt.explicits.filter(line => !line.includes('Recouped as Life'));
    const control = defenceWithContext(b);
    expect(control.defence.maxFireHitTaken).toBe(moltenTenet.oracle.FireMaximumHitTaken);
    expect(control.stats).toMatchObject({ FireDamagePreventedLifeRecoupPct: 0,
      FireDamagePreventedLifeRecoupPerHit: 0, DamagePreventedLifeRecoupPerHit: 0 });
  });

  it('uses post-shift damage, sums elemental and typed recoup and scales each pool once', () => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.level = 90;
    b.config.rawInputs = { enemyPhysicalDamage: 1000, enemyFireDamage: 0, enemyLightningDamage: 100,
      enemyColdDamage: 100, enemyChaosDamage: 200, enemyCritChance: 0 };
    b.config.customMods = ['+100% to all Elemental Resistances', '+50% to Chaos Resistance',
      '50% of Physical Damage taken as Fire Damage', '20% of Elemental Damage prevented Recouped as Mana',
      '10% of Fire Damage prevented Recouped as Mana', '10% of Physical Damage prevented Recouped as Life',
      '10% of Chaos Damage prevented Recouped as Life', '10% of Lightning Damage prevented Recouped as Energy Shield',
    ].join('\n');
    const setup = runCalcSetup(b);
    setup.db.addMod({ name: 'RecoupRecoveryAmount', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Test' });
    runCalcDefence(b, setup);
    expect(setup.db.getEvalContext().stats).toMatchObject({
      PhysicalDamagePreventedLifeRecoupPerHit: 0, ChaosDamagePreventedLifeRecoupPerHit: 12,
      DamagePreventedLifeRecoupPerHit: 12, FireDamagePreventedManaRecoupPct: 30,
      FireDamagePreventedManaRecoupPerHit: 90, ColdDamagePreventedManaRecoupPerHit: 12,
      LightningDamagePreventedManaRecoupPerHit: 12, DamagePreventedManaRecoupPerHit: 114,
      DamagePreventedEnergyShieldRecoupPerHit: 6,
    });
  });

  it('applies all six modifiers to their intended actors on a physical attack', () => {
    const b = xmlToBuild(moltenTenet.xml);
    b.config.rawInputs!.enemyDistance = 20;
    b.config.enemyFireResist = 0;
    const setup = runCalcSetup(b);
    runCalcDefence(b, setup);
    const { playerDb, enemyDb } = splitModDBIntoActorBuses(setup.db, { game: 'poe2' });
    expect(playerDb.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(10);
    expect(enemyDb.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(10);
    expect(playerDb.sum('BASE', 'ArmourAppliesToFireDamageTaken')).toBe(38);
    expect(playerDb.sum('BASE', 'FireDamagePreventedLifeRecoup')).toBe(10);
    expect(playerDb.sum('BASE', 'LifeRecoup')).toBe(0);
    const withBelt = calculateBuild(b);
    delete b.equipped.Belt;
    const withoutBelt = calculateBuild(b);
    expect(withBelt.defence.str - withoutBelt.defence.str).toBe(15);
    expect(withBelt.defence.fireResist - withoutBelt.defence.fireResist).toBe(38);
    const physical = withoutBelt.offence.damageByType.Physical.average;
    expect(physical).toBeGreaterThan(0);
    expect(withoutBelt.offence.damageByType.Fire.average).toBe(0);
    expect(withBelt.offence.damageByType.Physical.average).toBe(physical);
    expect(withBelt.offence.damageByType.Fire.average).toBeCloseTo(physical / 10, 2);
    expect(withBelt.offence.hitDps / withoutBelt.offence.hitDps).toBeCloseTo(1.1, 3);
  });

  it('matches the Fire maximum hit itself, even when a different element sets the weakest hit', () => {
    const b = xmlToBuild(moltenTenet.xml);
    const { defence } = calculateBuild(b);
    expect(defence.armour).toBe(moltenTenet.oracle.Armour);
    expect(defence.maxFireHitTaken).toBe(moltenTenet.oracle.FireMaximumHitTaken);
    expect(defence.maxFireHitTaken).toBeGreaterThan(defence.maxEleHitTaken);
  });

  it.each(['Fire', 'Cold', 'Lightning'] as const)('uses %s armour for that element and EHP', type => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.level = 90;
    b.config.customMods = '+5000 to Armour';
    const baseline = calculateBuild(b).defence;
    b.config.customMods += `\n+38% of Armour also applies to ${type.toLowerCase()} Damage`;
    const after = calculateBuild(b).defence;
    expect(after.effectiveHitPool).toBeGreaterThan(baseline.effectiveHitPool);
    for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
      const key = `max${element}HitTaken` as const;
      if (element === type) expect(after[key]).toBeGreaterThan(baseline[key]!);
      else expect(after[key]).toBe(baseline[key]);
    }
    const node: PassiveNode = { id: 1, kind: 'notable', name: { en: 'Smith of Kitava', zh: '奇塔弗铁匠' },
      x: 0, y: 0, adjacent: [], stats: [`Body Armour grants +38% of Armour also applies to ${type} Damage`] };
    const db = new ModDB();
    applyPoe2PreStatAscendancies(db, new Map(), [node], 0, 0, undefined, undefined, 'NORMAL');
    expect(db.sum('BASE', `ArmourAppliesTo${type}DamageTaken`)).toBe(38);
  });

  it('adds 10% of the original incoming Physical hit as Fire only within Presence', () => {
    const run = (distance: number, physical: number) => {
      const b = xmlToBuild(moltenTenet.xml);
      b.config.rawInputs = { enemyDistance: distance, enemyPhysicalDamage: physical, enemyFireDamage: 100,
        enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
      const setup = runCalcSetup(b);
      const { defence } = runCalcDefence(b, setup);
      const stats = setup.db.getEvalContext().stats;
      expect(stats.PhysicalEnemyDamage).toBe(physical);
      return { fire: stats.FireEnemyDamage, ehp: defence.effectiveHitPool };
    };
    const near = run(20, 1000);
    const far = run(90, 1000);
    expect(far.fire).toBe(100);
    expect(near.fire).toBe(200);
    expect(near.ehp).toBeLessThan(far.ehp);
    expect(run(20, 500).fire).toBe(150);
    expect(run(20, 0).fire).toBe(100);
  });

  it.each([
    [enemyGain, 'EnemyPhysicalDamageGainAsFire'],
    ['Enemies in your Presence Gain 10% of Cold Damage as Extra Lightning Damage', 'EnemyColdDamageGainAsLightning'],
    ['Enemies in your Presence Gain 10% of Damage as Extra Chaos Damage', 'EnemyDamageGainAsChaos'],
  ])('routes "%s" to the enemy with a Presence condition', (line, name) => {
    expect(parse(line)).toEqual([expect.objectContaining({ name, target: 'enemy', type: 'BASE', value: 10,
      tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'EnemyInPresence' }] })]);
  });

  it.each([20, 90])('honours an already routed enemy gain at distance %i', enemyDistance => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.config.rawInputs = { enemyDistance, enemyPhysicalDamage: 1000, enemyFireDamage: 0, enemyCritChance: 0 };
    const setup = runCalcSetup(b);
    setup.auraEnemyDb.addMod({ ...parse(enemyGain)[0]!, name: 'PhysicalDamageGainAsFire' });
    for (const name of ['Damage', 'PhysicalDamage', 'FireDamage']) {
      setup.auraEnemyDb.addMod({ name, type: 'INC', value: 10, flags: 0, keywordFlags: 0, source: 'Enemy' });
    }
    runCalcDefence(b, setup);
    const stats = setup.db.getEvalContext().stats;
    expect(stats.PhysicalEnemyDamage).toBe(1200);
    expect(stats.FireEnemyDamage).toBe(enemyDistance === 20 ? 130 : 0);
  });

  it('uses the original source for each gain, including explicit types and generic Physical gains', () => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.config.rawInputs = { enemyDistance: 20, enemyPhysicalDamage: 1000, enemyFireDamage: 200,
      enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
    b.config.customMods = [enemyGain,
      'Enemies in your Presence Gain 10% of Fire Damage as Extra Lightning Damage',
      'Enemies in your Presence Gain 10% of Damage as Extra Chaos Damage',
    ].join('\n');
    const setup = runCalcSetup(b);
    runCalcDefence(b, setup);
    expect(setup.db.getEvalContext().stats).toMatchObject({
      PhysicalEnemyDamage: 1000, FireEnemyDamage: 300, LightningEnemyDamage: 20, ChaosEnemyDamage: 100,
    });
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos', 'Elemental'])(
    'keeps %s prevented damage recoup distinct for each resource', type => {
      for (const pool of ['Life', 'Mana', 'Energy Shield']) {
        const name = `${type}DamagePrevented${pool.replace(' ', '')}Recoup`;
        expect(parse(`10% of ${type} Damage prevented Recouped as ${pool}`))
          .toEqual([expect.objectContaining({ name, type: 'BASE', value: 10 })]);
      }
    });
});
