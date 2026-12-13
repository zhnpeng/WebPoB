import { describe, expect, it } from 'vitest';
import type { Build, Item, Mod } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { ModDB } from '../modDb.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { calculateBuild } from '../engine.js';
import { parseModLines } from '../modParser.js';
import { evaluatePoe2Guard, POE2_RECOVERY_FLASK_BASES } from './poe2GuardAndFlasks.js';

const mod = (name: string, value: number | boolean, type: Mod['type'] = 'BASE'): Mod =>
  ({ name, value, type, source: 'Synthetic Guard Test', flags: 0, keywordFlags: 0 });

function build(game: Build['game'] = 'poe2'): Build {
  const result = createEmptyBuild(game);
  result.items = {};
  result.equipped = {};
  result.skills = [];
  result.tree.allocatedNodeIds = [];
  result.config = { ...result.config, enemyIsBoss: 'None', customMods: '',
    rawInputs: { enemyDamageType: 'Spell', enemyPhysicalDamage: 100, enemyFireDamage: 0,
      enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 } };
  return result;
}

function defence(b: Build, mods: Mod[] = []) {
  const setup = runCalcSetup(b);
  const defaults = [mod('Life', 1000, 'OVERRIDE'), mod('EnergyShield', 300, 'OVERRIDE'),
    mod('Armour', 0, 'OVERRIDE'), mod('Evasion', 0, 'OVERRIDE')];
  setup.db.addMods([...defaults.filter(base => !mods.some(override => override.type === 'OVERRIDE' && override.name === base.name)), ...mods]);
  return runCalcDefence(b, setup);
}

function flask(b: Build, kind: 'Life' | 'Mana', amount?: number, index = kind === 'Life' ? 1 : 2): Item {
  const slot = `Flask ${index}` as 'Flask 1';
  const item: Item = { id: `flask-${index}`, name: `Synthetic ${kind} Flask`, baseName: `Ultimate ${kind} Flask`,
    rarity: 'NORMAL', slotType: slot, quality: 0, implicits: [], explicits: [],
    ...(amount === undefined ? {} : { rawText: `Recovers ${amount} ${kind} over 3 Seconds` }) };
  b.items[item.id] = item;
  b.equipped[slot] = item.id;
  b.activeFlaskSlots = { ...b.activeFlaskSlots, [slot]: true };
  return item;
}

const lifeGuard = 'Life Flasks applied to you grant Guard for 10 seconds equal to 8% of the Life Recovery they apply';
const manaGuard = "Using a Mana Flask grants Guard equal to 100% of Flask's recovery amount for 10 seconds";
function guardDb(...mods: Mod[]): ModDB {
  const db = new ModDB();
  db.addMods([...parseModLines([lifeGuard, manaGuard], 'Synthetic Flask Guard', { game: 'poe2' }), ...mods]);
  return db;
}

describe('PoE 2 Guard sources and caps', () => {
  it('caps manual Guard at twice Life, or twice ES with Decree of Flight', () => {
    const b = build();
    b.config.guardAmount = 2500;
    expect(defence(b).defence).toMatchObject({ life: 1000, energyShield: 300, guard: 2000, maxGuard: 2000 });
    const decree = parseModLines(['Maximum amount of Guard is based on maximum Energy Shield instead'], 'Decree of Flight', { game: 'poe2' });
    expect(defence(b, decree).defence).toMatchObject({ guard: 600, maxGuard: 600 });
  });

  it('reads numeric and string raw inputs, while explicit zero overrides raw inputs', () => {
    const b = build();
    for (const guardAmount of [250, '250']) {
      b.config.rawInputs = { guardAmount };
      expect(evaluatePoe2Guard(b, guardDb(), 1000, 300).guardPool).toBe(250);
    }
    b.config.guardAmount = 0;
    expect(evaluatePoe2Guard(b, guardDb(), 1000, 300).guardPool).toBe(0);
  });

  it('increases max hit and EHP for 0, 500, and 5000 configured Guard', () => {
    const b = build();
    const results = [0, 500, 5000].map(guard => {
      b.config.guardAmount = guard;
      return defence(b).defence;
    });
    expect(results.map(result => result.maxPhysHitTaken)).toEqual([1300, 1800, 3300]);
    expect(results.map(result => result.effectiveHitPool)).toEqual([1300, 1800, 3300]);
    expect(results[0]!.guard).toBeUndefined();
    expect(results[0]!.maxGuard).toBeUndefined();
  });

  it('takes the maximum active source and respects disabled and unspecified flask slots', () => {
    const b = build();
    flask(b, 'Life', 1000);
    flask(b, 'Mana', 400);
    b.config.guardAmount = 250;
    const db = guardDb();
    const evaluate = () => evaluatePoe2Guard(b, db, 1000, 300);
    expect(evaluate().guardPool).toBe(400);
    expect(evaluate().sources.map(source => source.value)).toEqual([250, 80, 400]);
    b.activeFlaskSlots!['Flask 2'] = false;
    expect(evaluate().guardPool).toBe(250);
    b.config.guardAmount = 0;
    expect(evaluate().guardPool).toBe(80);
    b.activeFlaskSlots = undefined;
    expect(evaluate().guardPool).toBe(0);
  });

  it('connects parsed flask sources to the full defence calculation', () => {
    const b = build();
    flask(b, 'Life', 1000);
    flask(b, 'Mana', 400);
    b.config.guardAmount = 250;
    b.config.customMods = `${lifeGuard}\n${manaGuard}`;
    expect(defence(b).defence).toMatchObject({ guard: 400, maxPhysHitTaken: 1700, effectiveHitPool: 1700 });
  });

  it('honors direct conditional MAX mods and ignores inactive conditions', () => {
    const b = build();
    b.config.guardAmount = 250;
    const db = guardDb(mod('GuardAbsorbLimit', 350, 'MAX'));
    db.addMod({ ...mod('GuardAbsorbLimit', 900, 'MAX'), tags: [{ type: 'Condition', var: 'GuardProbe' }] });
    expect(evaluatePoe2Guard(b, db, 1000, 300).guardPool).toBe(350);
    db.setCondition('GuardProbe', true);
    expect(evaluatePoe2Guard(b, db, 1000, 300).guardPool).toBe(900);
  });

  it('produces a bilingual breakdown with sources and the correct cap note', () => {
    const b = build();
    b.config.guardAmount = 5000;
    for (const esCap of [false, true]) {
      b.config.customMods = esCap ? 'Maximum amount of Guard is based on maximum Energy Shield instead\n+300 to maximum Energy Shield' : '';
      const output = calculateBuild(b);
      const row = output.breakdowns.find(row => row.label === 'Guard')!;
      expect(row).toMatchObject({ labelZh: '护卫', labelZhTw: '防衛', category: 'defence',
        base: output.defence.guard, total: output.defence.guard, incPct: 0, moreMultiplier: 1 });
      expect(row.note).toContain(`200% of maximum ${esCap ? 'Energy Shield' : 'Life'}`);
      expect(row.sources).toContainEqual(expect.objectContaining({ source: 'Config: Guard' }));
      expect(row.sources.every(source => source.type === 'FLAG' && /\d/.test(String(source.value)))).toBe(true);
    }
  });
});

describe('PoE 2 recovery flask amounts', () => {
  const tiers = ['Lesser', 'Medium', 'Greater', 'Grand', 'Giant', 'Colossal', 'Gargantuan', 'Transcendent', 'Ultimate'];
  const life = [[50, 3], [90, 5], [150, 4], [260, 5], [340, 4], [450, 4], [710, 5], [840, 4], [920, 3]];
  const mana = [[50, 2], [70, 3], [90, 2.5], [110, 2.5], [165, 3.5], [165, 2.5], [185, 2], [285, 3.5], [310, 3]];
  for (const [kind, values] of [['Life', life], ['Mana', mana]] as const) {
    it.each(tiers.map((tier, i) => ({ base: `${tier} ${kind} Flask`, recovery: values[i]![0]!, duration: values[i]![1]! })))
    ('$base uses the official recovery and duration', ({ base, recovery, duration }) => {
      expect(POE2_RECOVERY_FLASK_BASES[base]).toEqual({ recovery, duration });
      const b = build();
      const item = flask(b, kind);
      item.baseName = base;
      const expected = Math.floor(recovery * (kind === 'Life' ? 0.08 : 1) + 1e-9);
      expect(evaluatePoe2Guard(b, guardDb(), 1000, 300).guardPool).toBe(expected);
    });
  }

  it.each(['Life', 'Mana'] as const)('scales %s quality/local recovery once, including explicit header overrides', kind => {
    const b = build();
    const item = flask(b, kind, 100);
    item.quality = 20;
    item.explicits = ['50% increased Amount Recovered', '10% reduced Recovery'];
    const db = guardDb();
    const multiplier = kind === 'Life' ? 0.08 : 1;
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(100 * multiplier);
    item.localStatsPrecomputed = false;
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(168 * multiplier);
    item.rawText = undefined;
    item.implicits = [`Recovers 200 ${kind}`];
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(336 * multiplier);
    item.localStatsPrecomputed = true;
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(200 * multiplier);
    item.implicits = [];
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo((kind === 'Life' ? 920 : 310) * 1.68 * multiplier);
  });

  it.each(['Life', 'Mana'] as const)('scales %s global recovery INC/MORE and duration, excluding all recovery rates', kind => {
    const b = build();
    flask(b, kind, 1000);
    const db = guardDb(mod(`Flask${kind}Recovery`, 50, 'INC'), mod('FlaskRecovery', 25, 'INC'),
      mod(`Flask${kind}Recovery`, 20, 'MORE'), mod('FlaskRecovery', 50, 'MORE'), mod('FlaskDuration', 100, 'INC'));
    const expected = 1000 * 1.75 * 1.2 * 1.5 * 2 * (kind === 'Life' ? 0.08 : 1);
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(expected);
    for (const stat of ['FlaskLifeRecoveryRate', 'FlaskManaRecoveryRate', 'FlaskRecoveryRate']) {
      db.addMods([mod(stat, 100, 'INC'), mod(stat, 100, 'MORE')]);
    }
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(expected);
    db.addMod(mod('FlaskDuration', -1000, 'INC'));
    expect(evaluatePoe2Guard(b, db, 10000, 0).rawMaxSource).toBeCloseTo(expected * 0.05);
  });

  it.each(['CannotRecoverLifeOutsideLeech', 'CannotRecoverLifeOtherThanLeech', 'VaalPact'])('%s excludes Life recovery while retaining Mana Guard', flag => {
    const b = build();
    flask(b, 'Life', 1000);
    flask(b, 'Mana', 400);
    const db = guardDb(mod(flag, true, 'FLAG'));
    expect(evaluatePoe2Guard(b, db, 1000, 300).sources.map(source => source.value)).toEqual([400]);
    b.activeFlaskSlots!['Flask 2'] = false;
    expect(evaluatePoe2Guard(b, db, 1000, 300).guardPool).toBe(0);
  });

  it('parses the life-leech restriction and excludes both flasks when flasks do not apply', () => {
    const b = build();
    flask(b, 'Life', 1000);
    flask(b, 'Mana', 400);
    const db = guardDb(...parseModLines(['Cannot Recover Life other than from Leech'], 'Synthetic Keystone', { game: 'poe2' }));
    expect(evaluatePoe2Guard(b, db, 1000, 300).sources.map(source => source.value)).toEqual([400]);
    db.addMods(parseModLines(['Flasks do not apply to you'], 'Synthetic Flask Restriction', { game: 'poe2' }));
    expect(evaluatePoe2Guard(b, db, 1000, 300).guardPool).toBe(0);
    b.config.guardAmount = 250;
    expect(evaluatePoe2Guard(b, db, 1000, 300).guardPool).toBe(250);
  });
});

describe('PoE 2 hit absorption order and repeated hits', () => {
  it('consumes Guard once across repeated hits, including the recovery loop', () => {
    const b = build();
    b.config.guardAmount = 500;
    expect(defence(b).defence.effectiveHitPool).toBe(1800);
    // Missing-Life recovery selects the discrete loop. Guard never replenishes per hit.
    const withRecovery = defence(b, [mod('MissingLifeBeforeEnemyHit', 1)]).defence;
    expect(withRecovery.effectiveHitPool).toBeGreaterThan(1800);
    expect(withRecovery.effectiveHitPool).toBeLessThan(1900);
  });

  it('absorbs 100% with Guard before double-Chaos ES loss', () => {
    const b = build();
    b.config.guardAmount = 500;
    const result = defence(b).defence;
    expect(result.maxChaosHitTaken).toBe(1650);
    expect(result.maxPhysHitTaken).toBe(1800);
  });

  it('spends Guard before ES, preserving full ES during hits with ES recovery', () => {
    const b = build();
    b.config.guardAmount = 500;
    b.config.rawInputs = { ...b.config.rawInputs, enemyPhysicalDamage: 400 };
    const result = defence(b, [mod('BlockChance', 50), mod('EnergyShieldOnBlock', 100),
      mod('BlockChanceMax', 100)]).defence;
    // 200 averaged damage per hit; 50 ES recovered per hit. Guard absorbs
    // 200, 200, 100; ES then absorbs 100, 200, 100, leaving 1000 Life.
    expect(result.effectiveHitPool).toBe(4400);
  });

  it('uses Life and MoM before Runic Ward, retaining Runic Ward for later hits', () => {
    const b = build();
    b.config.guardAmount = 500;
    const result = defence(b, [mod('Ward', 200), mod('Mana', 1000, 'OVERRIDE'),
      mod('DamageTakenFromManaBeforeLife', 50)]).defence;
    expect(result.maxPhysHitTaken).toBe(3000);
    expect(result.effectiveHitPool).toBe(3000);
    // Recovery before a hit can refill Life while Ward survives until Life reaches 1.
    const recovery = defence(b, [mod('Ward', 200), mod('MissingLifeBeforeEnemyHit', 1)]).defence;
    expect(recovery.effectiveHitPool).toBe(2073);
  });

  it.each(['MoltenShell', 'Steelskin', 'ArcaneCloak'] as const)('keeps PoE 1 %s unchanged by PoE 2 Guard inputs and flask modifiers', skill => {
    const b = build('poe1');
    b.config.activeGuardSkill = skill;
    const mods = [mod('Armour', 10000, 'OVERRIDE'), mod('Mana', 1000, 'OVERRIDE')];
    const baseline = defence(b, mods).defence;
    b.config.guardAmount = 5000;
    flask(b, 'Life', 1000);
    const changed = defence(b, [...mods, ...parseModLines([lifeGuard], 'Synthetic Guard', { game: 'poe2' })]).defence;
    expect(changed).toEqual(baseline);
    expect(changed.guard).toBeUndefined();
    b.config.activeGuardSkill = 'None';
    expect(baseline.maxChaosHitTaken).toBeGreaterThan(defence(b, mods).defence.maxChaosHitTaken!);
  });

  it('takes maximum Guard conversion across duplicate grants (two Glowswarms and Karui Artefacts + Glowswarm) without summing them', () => {
    const mkManaBuild = (extraLines: string[], ringCount = 1) => {
      const b = build('poe2');
      b.level = 90;
      b.items['flask_mana'] = {
        id: 'flask_mana', name: 'Ultimate Mana Flask', baseName: 'Ultimate Mana Flask',
        rarity: 'NORMAL', slotType: 'Flask 2', quality: 0, implicits: [], explicits: [],
      };
      b.equipped['Flask 2'] = 'flask_mana';
      b.activeFlaskSlots = { 'Flask 2': true };
      for (let i = 1; i <= ringCount; i++) {
        b.items[`ring_${i}`] = {
          id: `ring_${i}`, name: 'Glowswarm', baseName: 'Lazuli Ring',
          rarity: 'UNIQUE', slotType: `Ring ${i}` as 'Ring 1' | 'Ring 2', quality: 0,
          implicits: [], explicits: [manaGuard],
        };
        b.equipped[`Ring ${i}` as 'Ring 1' | 'Ring 2'] = `ring_${i}`;
      }
      b.config.customMods = extraLines.join('\n');
      return b;
    };

    const oneRing = calculateBuild(mkManaBuild([], 1));
    expect(oneRing.defence.guard).toBe(310);

    const twoRings = calculateBuild(mkManaBuild([], 2));
    expect(twoRings.defence.guard).toBe(310);

    const karuiPlusRing = calculateBuild(mkManaBuild([manaGuard], 1));
    expect(karuiPlusRing.defence.guard).toBe(310);
  });

  it('separates Flask Recovery rate text from Flask Recovery amount text across Life, Mana, and Life and Mana (INC and MORE) through calculateBuild', () => {
    const runWithFlask = (kind: 'Life' | 'Mana', customMods: string) => {
      const b = build('poe2');
      b.level = 90;
      const baseName = kind === 'Life' ? 'Ultimate Life Flask' : 'Ultimate Mana Flask';
      const slot = kind === 'Life' ? 'Flask 1' : 'Flask 2';
      b.items.fl = {
        id: 'fl', name: baseName, baseName, rarity: 'NORMAL', slotType: slot,
        quality: 0, implicits: [], explicits: [],
      };
      b.equipped[slot] = 'fl';
      b.activeFlaskSlots = { [slot]: true };
      b.config.customMods = [kind === 'Life' ? lifeGuard : manaGuard, customMods].filter(Boolean).join('\n');
      return calculateBuild(b).defence.guard;
    };

    // Baseline: Ultimate Mana Flask (310 * 100% = 310), Ultimate Life Flask (920 * 8% = 73)
    expect(runWithFlask('Mana', '')).toBe(310);
    expect(runWithFlask('Life', '')).toBe(73);

    // Rate modifiers (both "X% ... Recovery rate from Flasks" and "X% ... Flask ... Recovery rate") MUST NOT change Guard
    for (const rateLine of [
      '100% increased Mana Recovery rate from Flasks',
      '100% more Mana Recovery rate from Flasks',
      '100% increased Flask Mana Recovery rate',
      '100% increased Life and Mana Recovery rate from Flasks',
      '100% more Life and Mana Recovery rate from Flasks',
    ]) {
      expect(runWithFlask('Mana', rateLine), rateLine).toBe(310);
    }
    for (const rateLine of [
      '100% increased Life Recovery rate from Flasks',
      '100% more Life Recovery rate from Flasks',
      '100% increased Flask Life Recovery rate',
      '100% increased Life and Mana Recovery rate from Flasks',
      '100% more Life and Mana Recovery rate from Flasks',
    ]) {
      expect(runWithFlask('Life', rateLine), rateLine).toBe(73);
    }

    // Recovery amount modifiers (INC and MORE) MUST scale Guard
    expect(runWithFlask('Mana', '100% increased Mana Recovery from Flasks')).toBe(620);
    expect(runWithFlask('Mana', '50% more Mana Recovery from Flasks')).toBe(465);
    expect(runWithFlask('Mana', '100% increased Life and Mana Recovery from Flasks')).toBe(620);
    expect(runWithFlask('Life', '100% increased Life Recovery from Flasks')).toBe(147);
    expect(runWithFlask('Life', '50% more Life Recovery from Flasks')).toBe(110);
    expect(runWithFlask('Life', '100% increased Life and Mana Recovery from Flasks')).toBe(147);
  });
});
