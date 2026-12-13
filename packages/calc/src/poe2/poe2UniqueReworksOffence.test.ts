import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type CalcOffenceOutput, type Item } from '@webpob/core';
import { createEmptyBuild, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluatePoe2Guard } from './poe2GuardAndFlasks.js';

const parse = (...lines: string[]) => parseModLines(lines, 'Synthetic Unique', { game: 'poe2' });
const skillDotDps = (offence: CalcOffenceOutput) => offence.totalDps - offence.hitDps - offence.igniteDps;
const dbFor = (...lines: string[]) => {
  const db = new ModDB();
  db.addMods(parse(...lines));
  return db;
};

beforeAll(() => {
  registerGemsData('poe2', { game: 'poe2', count: 8, gems: [
    { id: 'u1_bow', en: 'Lightning Arrow', cat: 'active', color: 'green',
      tags: ['attack', 'bow', 'projectile'], stypes: ['Attack', 'Projectile'], am: 100 },
    { id: 'u1_melee', en: 'Synthetic Alternating Strike', cat: 'active', color: 'red',
      tags: ['attack', 'melee'], stypes: ['Attack', 'Melee'], am: 100 },
    { id: 'u1_rain', en: 'Rain of Arrows', cat: 'active', color: 'green',
      tags: ['attack', 'bow', 'projectile'], stypes: ['Attack', 'Projectile', 'Rain'], am: 100 },
    { id: 'u1_spark', en: 'Spark', cat: 'active', color: 'blue',
      tags: ['spell', 'projectile', 'lightning'], stypes: ['Spell', 'Projectile'], bd: { Lightning: [100, 100] }, cc: 0, ct: 1 },
    { id: 'u1_phys_spell', en: 'Synthetic Physical Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell'], bd: { Physical: [100, 100] }, cc: 0, ct: 1 },
    { id: 'u1_fire', en: 'Synthetic Fire', cat: 'active', color: 'blue',
      tags: ['spell', 'fire'], stypes: ['Spell'], bd: { Fire: [100, 100] }, cc: 0, ct: 1,
      sdata: { FireDot: 100 } },
    { id: 'u1_grenade', en: 'Explosive Grenade', cat: 'active', color: 'red',
      tags: ['attack', 'projectile', 'grenade'], stypes: ['Attack', 'Projectile', 'Grenade'], am: 100,
      sdata: { cooldown: 10 } },
    { id: 'u1_cooldown_spell', en: 'Synthetic Cooldown Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell'], bd: { Physical: [100, 100] }, cc: 0, ct: 1,
      sdata: { cooldown: 10 } },
    { id: 'u1_wither_minion', en: 'Synthetic Withering Minion', cat: 'active', color: 'blue',
      tags: ['minion'], stypes: ['Minion'], cmods: [{ n: 'CanWither', t: 'FLAG', v: true }] },
  ] });
});

function weapon(lines: string[] = []): Item {
  return { id: 'weapon', name: 'Synthetic Weapon', baseName: 'Synthetic Bow', rarity: 'UNIQUE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: lines,
    weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 10, physicalMax: 190,
      attacksPerSecond: 1, critChance: 0 } };
}

function buildFor(gemId = 'u1_bow', customMods = ''): Build {
  const build = createEmptyBuild('poe2');
  const item = weapon();
  build.items = { [item.id]: item };
  build.equipped = { 'Weapon 1': item.id };
  build.tree.allocatedNodeIds = [];
  build.tree.weaponSet1NodeIds = [];
  build.tree.weaponSet2NodeIds = [];
  build.skills = [{ id: 'main', label: 'Synthetic Main Skill', enabled: true,
    gems: [{ instanceId: 'main', gemId, level: 20, quality: 0, enabled: true }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods, enemyIsBoss: 'None', enemyArmour: 0,
    enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
    enemyChaosResist: 0, enemyShocked: false, witheredStacks: 0, rawInputs: {} };
  return build;
}

describe('PoE 2 1.0 unique parser contracts', () => {
  it.each([['increased', 25], ['reduced', -25]])('scopes %s Offering effect away from global buffs', (kind, value) => {
    const mods = parse(`Offering Skills have 25% ${kind} Buff effect`);
    expect(mods).toHaveLength(1);
    expect(mods[0]).toMatchObject({ name: 'OfferingEffect', type: 'INC', value });
    expect(mods.some(mod => mod.name === 'BuffEffect')).toBe(false);
  });

  it.each(['Life', 'Mana'])('parses every %s flask recovery operation without changing recovery rate', resource => {
    for (const [kind, type, value] of [
      ['increased', 'INC', 65], ['reduced', 'INC', -65], ['more', 'MORE', 65], ['less', 'MORE', -65],
    ] as const) {
      expect(parse(`65% ${kind} ${resource} Flask Recovery`)).toEqual([
        expect.objectContaining({ name: `Flask${resource}Recovery`, type, value }),
      ]);
      expect(parse(`65% ${kind} Flask ${resource} Recovery rate`)).toEqual([
        expect.objectContaining({ name: `Flask${resource}RecoveryRate`, type, value }),
      ]);
    }
  });

  it.each([
    ['Cannot use Life Flasks', 'CannotUseLifeFlasks'],
    ['Non-Unique Life Flasks apply their Effects constantly', 'NonUniqueLifeFlasksConstant'],
    ['Ignite you inflict deals Chaos Damage instead of Fire Damage', 'IgniteDealsChaosDamage'],
    ['Withered you inflict also increases Fire Hit Damage Taken', 'WitheredAppliesToFireHits'],
    ['Withered you inflict also increases Fire Damage taken', 'WitheredAppliesToFire'],
  ])('emits the semantic flag for %s', (line, name) => {
    expect(parse(line)).toEqual([expect.objectContaining({ name, type: 'FLAG', value: true })]);
  });

  it('scales flask-derived Guard from 920 to 322 with Reverie recovery', () => {
    const build = buildFor();
    const flask: Item = { id: 'flask', name: 'Synthetic Life Flask', baseName: 'Ultimate Life Flask',
      rarity: 'NORMAL', slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    build.items[flask.id] = flask;
    build.equipped['Flask 1'] = flask.id;
    build.activeFlaskSlots = { 'Flask 1': true };
    const db = dbFor('Life Flasks applied to you grant Guard for 10 seconds equal to 100% of the Life Recovery they apply');
    expect(evaluatePoe2Guard(build, db, 1000, 0).guardPool).toBe(920);
    db.addMods(parse('65% less Life Flask Recovery'));
    expect(evaluatePoe2Guard(build, db, 1000, 0).guardPool).toBe(322);
  });

  it.each([['increased', 30], ['reduced', -30]])('scopes %s Grenade cooldown recovery', (kind, value) => {
    const db = dbFor(`30% ${kind} Cooldown Recovery Rate for Grenade Skills`);
    expect(db.sum('INC', 'CooldownRecovery')).toBe(0);
    db.setEvalContext({ conditions: {}, stats: {}, multipliers: {}, skillTypes: { Grenade: true } });
    expect(db.sum('INC', 'CooldownRecovery')).toBe(value);
    expect(parse(`30% ${kind} Cooldown Recovery Rate for Grenade Skills`)[0]?.tags)
      .toEqual([{ type: 'SkillType', skillType: 'Grenade' }]);
  });

  it.each([['increased', 30], ['reduced', -30]])('scopes %s Warcry recovery to its keyword', (kind, value) => {
    const db = dbFor(`30% ${kind} Warcry Cooldown Recovery Rate`);
    expect(db.sum('INC', 'CooldownRecovery', ModFlag.Spell, KeywordFlag.Spell)).toBe(0);
    expect(db.sum('INC', 'CooldownRecovery', 0, KeywordFlag.Warcry)).toBe(value);
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos', 'Elemental'])('parses %s lucky hits with the exact consumed stats', type => {
    const mods = parse(`${type} Damage with Hits is Lucky`);
    const types = type === 'Elemental' ? ['Fire', 'Cold', 'Lightning'] : [type];
    expect(mods).toEqual(types.map(element => expect.objectContaining({
      name: `${element}LuckyHitsChance`, type: 'BASE', value: 100, flags: ModFlag.Hit,
    })));
  });
});

describe('PoE 2 1.0 unique offence mechanisms', () => {
  it('applies Grenade recovery to a ten-second grenade cooldown without affecting a ten-second spell', () => {
    for (const [gem, multiplier] of [['u1_grenade', 1.3], ['u1_cooldown_spell', 1]] as const) {
      const build = buildFor(gem);
      const baseline = calculateBuild(build).offence.speed;
      build.config.customMods = '30% increased Cooldown Recovery Rate for Grenade Skills';
      expect(baseline).toBeCloseTo(0.1, 4);
      expect(calculateBuild(build).offence.speed).toBeCloseTo(baseline * multiplier, 4);
    }
  });

  it.each(['Inflicts', 'Causes'])('produces guaranteed physical attack Bleeding with %s wording', verb => {
    const build = buildFor();
    expect(calculateBuild(build).offence.bleedDps).toBe(0);
    build.items.weapon!.explicits = [`${verb} Bleeding on Hit`];
    const result = calculateBuild(build);
    expect(dbFor(`${verb} Bleeding on Hit`).sum('BASE', 'BleedChance', ModFlag.Attack)).toBe(100);
    expect(dbFor(`${verb} Bleeding on Hit`).sum('BASE', 'BleedChance', ModFlag.Spell)).toBe(0);
    expect(result.offence.bleedDps).toBeGreaterThan(0);
  });

  it('adds each element from Doomfletch weapon physical damage to attacks while excluding spells', () => {
    const line = 'Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element';
    for (const gem of ['u1_bow', 'u1_phys_spell']) {
      const build = buildFor(gem);
      const baseline = calculateBuild(build).offence;
      build.items.weapon!.explicits = [line];
      const result = calculateBuild(build).offence;
      expect(result.averageHit).toBeCloseTo(baseline.averageHit * (gem === 'u1_bow' ? 4 : 1), 3);
      if (gem === 'u1_bow') {
        for (const type of ['Fire', 'Cold', 'Lightning'] as const) {
          expect(result.damageByType[type].average).toBeCloseTo(baseline.damageByType.Physical.average, 3);
        }
      }
    }
  });

  it.each([undefined, false, true])('zeros only local physical weapon damage with precomputed=%s', precomputed => {
    const item = weapon(['No Physical Damage', 'Adds 28 to 45 Fire Damage', '100% increased Physical Damage']);
    item.localStatsPrecomputed = precomputed;
    item.weaponStats!.elementalDamage = { ...(precomputed === false ? {} : { Fire: [28, 45] as [number, number] }), Chaos: [4, 8] };
    const result = resolveItemEffectiveStats(item, 'poe2').weaponStats!;
    expect(result.physicalMin).toBe(0);
    expect(result.physicalMax).toBe(0);
    expect(result.elementalDamage!.Fire).toEqual([28, 45]);
    expect(result.elementalDamage!.Chaos).toEqual([4, 8]);
    expect(item.weaponStats!.physicalMin).toBe(10);
  });

  it('also zeros physical damage for implicit wording and keeps global added damage available', () => {
    const build = buildFor();
    build.items.weapon!.implicits = ['No Physical Damage'];
    build.items.weapon!.weaponStats!.elementalDamage = { Fire: [28, 45] };
    build.config.customMods = 'Adds 50 to 50 Physical Damage to Attacks';
    const result = calculateBuild(build).offence;
    expect(result.damageByType.Physical.average).toBeGreaterThan(0);
    expect(result.damageByType.Fire.average).toBeGreaterThan(0);
  });

  it('uses lucky physical hit rolls without changing unrelated fire damage', () => {
    const build = buildFor();
    build.items.weapon!.weaponStats!.elementalDamage = { Fire: [10, 190] };
    const baseline = calculateBuild(build).offence;
    build.items.weapon!.explicits = ['Physical Damage with Hits is Lucky'];
    const result = calculateBuild(build).offence;
    expect(result.damageByType.Physical.average / baseline.damageByType.Physical.average).toBeCloseTo(1.3, 4);
    expect(result.damageByType.Fire.average).toBe(baseline.damageByType.Fire.average);
  });

  it.each([['an', 1], ['3', 3]])('adds %s Rain projectile(s) without treating Rain Skills as a skill name', (word, count) => {
    const line = `Rain Skills fire ${word} additional Projectile${count === 1 ? '' : 's'}`;
    expect(parse(line)).toEqual([expect.objectContaining({ name: 'ProjectileCount', value: count,
      tags: [{ type: 'SkillType', skillType: 'Rain' }] })]);
    for (const [gem, extra] of [['u1_rain', count], ['u1_bow', 0]] as const) {
      const build = buildFor(gem);
      const baseline = calculateBuild(build).offence.projectileCount!;
      build.items.weapon!.implicits = [line];
      expect(calculateBuild(build).offence.projectileCount).toBe(baseline + extra);
    }
  });

  it("consumes Death's Harp implicit and explicit Surpassing chances with Bow/Attack/Projectile scope", () => {
    const lines = [50, 290].map(chance => `Bow Attacks have +${chance}% Surpassing chance to fire an additional Projectile`);
    const db = dbFor(...lines);
    expect(db.sum('BASE', 'ExtraProjectileChance', ModFlag.Attack | ModFlag.Bow | ModFlag.Projectile)).toBe(340);
    for (const gem of ['u1_bow', 'u1_spark']) {
      const build = buildFor(gem);
      const baseline = calculateBuild(build).offence.projectileCount!;
      build.items.weapon!.implicits = [lines[0]!];
      build.items.weapon!.explicits = [lines[1]!];
      // Projectile output follows the existing integer floor convention: floor(1 + 3.4) = 4.
      expect(calculateBuild(build).offence.projectileCount).toBe(gem === 'u1_bow' ? 4 : baseline);
    }
  });
});

describe('Blackflame Withered hit and ailment scope', () => {
  const hitLine = 'Withered you inflict also increases Fire Hit Damage Taken';
  const historicalLine = 'Withered you inflict also increases Fire Damage taken';

  it.each([hitLine, historicalLine])('uses player stacks and magnitude exactly once for %s', line => {
    const build = buildFor('u1_fire', '20% increased Withered Magnitude\n100% chance to Ignite');
    build.config.witheredStacks = 10;
    build.config.witheredStacksFromYou = 4;
    const baseline = calculateBuild(build).offence;
    build.config.customMods += `\n${line}`;
    const result = calculateBuild(build).offence;
    expect(result.averageHit / baseline.averageHit).toBeCloseTo(1.24, 4);
    expect(baseline.igniteDps).toBeGreaterThan(0);
    // Withered already increases all PoE 2 DoT; the hit extension must not apply it twice.
    expect(result.igniteDps).toBe(baseline.igniteDps);
    expect(skillDotDps(result)).toBeCloseTo(skillDotDps(baseline), 4);
  });

  it('keeps Fire hit unchanged at zero stacks or with zero player-inflicted stacks', () => {
    const build = buildFor('u1_fire', hitLine);
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.witheredStacks = 10;
    build.config.witheredStacksFromYou = 0;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    build.config.witheredStacks = 0;
    build.config.witheredStacksFromYou = 10;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
  });

  it('does not attribute a minion-only source of Withered to the player', () => {
    const build = buildFor('u1_fire', hitLine);
    const baseline = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'minion', label: 'Withering Minion', enabled: true,
      gems: [{ instanceId: 'minion', gemId: 'u1_wither_minion', level: 20, quality: 0, enabled: true }] });
    build.config.witheredStacks = 10;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
  });

  it('scales Fire DoT with historical Withered while the Fire hit extension adds no DoT multiplier', () => {
    const build = buildFor('u1_fire', `${historicalLine}\n100% chance to Ignite`);
    const baseline = calculateBuild(build).offence;
    build.config.witheredStacks = 10;
    const result = calculateBuild(build).offence;
    expect(result.averageHit / baseline.averageHit).toBeCloseTo(1.5, 4);
    expect(result.igniteDps / baseline.igniteDps).toBeCloseTo(1.5, 4);
    expect(skillDotDps(baseline)).toBeGreaterThan(0);
    expect(skillDotDps(result) / skillDotDps(baseline)).toBeCloseTo(1.5, 4);
    build.config.customMods = `${hitLine}\n${historicalLine}\n100% chance to Ignite`;
    expect(calculateBuild(build).offence).toEqual(result);
  });

  it('routes Blackflame Ignite through Chaos resistance without changing the Fire hit', () => {
    const build = buildFor('u1_fire', '100% chance to Ignite');
    build.config.enemyFireResist = 75;
    build.config.enemyChaosResist = 0;
    const baseline = calculateBuild(build).offence;
    build.config.customMods += '\nIgnite you inflict deals Chaos Damage instead of Fire Damage';
    const result = calculateBuild(build).offence;
    expect(baseline.igniteDps).toBeGreaterThan(0);
    expect(result.igniteDps / baseline.igniteDps).toBeCloseTo(4, 4);
    expect(result.averageHit).toBe(baseline.averageHit);
  });

  it('keeps weapon gain-as-each-element scoped strictly to its own hand when dual wielding', () => {
    const line = 'Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element';
    const makeMace = (id: string, slotType: 'Weapon 1' | 'Weapon 2', minMax: number, explicits: string[] = []): Item => ({
      id,
      name: `Synthetic Mace ${id}`,
      baseName: 'Synthetic One Hand Mace',
      rarity: 'UNIQUE',
      slotType,
      quality: 0,
      implicits: [],
      explicits,
      weaponStats: {
        weaponType: 'Mace',
        twoHanded: false,
        physicalMin: minMax,
        physicalMax: minMax,
        attacksPerSecond: 1,
        critChance: 0,
      },
    });
    const runDw = (mainPhys: number, offPhys: number, mainMod: boolean, offMod: boolean) => {
      const build = buildFor('u1_melee', "Your hits can't be Evaded\nNever deal Critical Hits");
      const main = makeMace('mh', 'Weapon 1', mainPhys, mainMod ? [line] : []);
      const off = makeMace('oh', 'Weapon 2', offPhys, offMod ? [line] : []);
      build.items = { mh: main, oh: off };
      build.equipped = { 'Weapon 1': 'mh', 'Weapon 2': 'oh' };
      return calculateBuild(build).offence;
    };

    const base = runDw(100, 100, false, false);
    const mainOnly = runDw(100, 100, true, false);
    const offOnly = runDw(100, 100, false, true);
    const both = runDw(100, 100, true, true);
    // Identical alternating hands: baseline = 1x, one hand with +300% gain = (4x + 1x)/2 = 2.5x, both = 4x.
    expect(mainOnly.averageHit / base.averageHit).toBeCloseTo(2.5, 4);
    expect(offOnly.averageHit / base.averageHit).toBeCloseTo(2.5, 4);
    expect(both.averageHit / base.averageHit).toBeCloseTo(4, 4);

    // Asymmetric hands: main=200 (with +300% -> 800), off=100 (no gain -> 100) => avg = 450 vs base avg 150 (3x, not 4x).
    const asymBase = runDw(200, 100, false, false);
    const asymMain = runDw(200, 100, true, false);
    expect(asymMain.averageHit / asymBase.averageHit).toBeCloseTo(3, 4);
  });
});
