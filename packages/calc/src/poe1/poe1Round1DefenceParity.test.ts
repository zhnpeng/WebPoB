import { describe, expect, it } from 'vitest';
import type { Build, Item, Mod, PassiveNode } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup, type CalcSetupResult } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { applyPoolZeroingAndKeystoneRules } from '../reservationAndPoolKeystones.js';

const mod = (name: string, value: number | boolean, type: Mod['type'] = typeof value === 'boolean' ? 'FLAG' : 'BASE'): Mod =>
  ({ name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic' });

const testBuild = (rawInputs: NonNullable<Build['config']['rawInputs']> = {}) => {
  const build = createEmptyBuild('poe1');
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  build.config = { ...build.config, enemyLevel: 1, enemyIsBoss: 'None', rawInputs: {
    enemyDamageType: 'Spell', enemyCritChance: 0, enemyPhysicalDamage: 100,
    enemyFireDamage: 0, enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0,
    ...rawInputs,
  } };
  return build;
};

function run(build: Build, mods: Mod[], prepare?: (setup: CalcSetupResult) => void) {
  const setup = runCalcSetup(build);
  setup.db.addMods(mods);
  prepare?.(setup);
  return { ...runCalcDefence(build, setup), db: setup.db };
}

const item = (name: string, slotType: Item['slotType'], explicits: string[] = []): Item => ({
  id: name, name, slotType, explicits, baseName: 'Synthetic', rarity: 'UNIQUE', quality: 0, implicits: [],
});

describe('PoE 1 defence parity', () => {
  it('sets the Acrobatics conversion flag from either the allocated node or the keystone flag', () => {
    const node: PassiveNode = {
      id: 1, name: { en: 'Acrobatics', zh: '移形换影' }, kind: 'keystone', x: 0, y: 0, adjacent: [], stats: [],
    };
    for (const fromNode of [true, false]) {
      const db = new ModDB();
      if (!fromNode) db.addMod(mod('Acrobatics', true));
      applyPoolZeroingAndKeystoneRules({ game: 'poe1', db, allocatedNodes: fromNode ? [node] : [] });
      expect(db.flag('ConvertSpellSuppressionToSpellDodge')).toBe(true);
    }
  });

  it('converts uncapped suppression without removing its base and distinguishes displayed and unlucky dodge', () => {
    const build = testBuild();
    const result = run(build, [mod('Acrobatics', true), mod('SpellSuppressionChance', 140),
      mod('SpellSuppressionChance', 0, 'OVERRIDE'), mod('DodgeChanceIsUnlucky', true)]);
    expect(result.db.sum('BASE', 'SpellSuppressionChance')).toBe(140);
    expect(result.db.sum('BASE', 'SpellDodgeChance')).toBe(70);
    expect(result.defence.spellSuppressionChance).toBe(0);
    expect(result.defence.spellDodgeChance).toBe(70);
    expect(result.defence.mitigationBreakdown!.avoidanceSummary!.dodgePct).toBe(49);
    expect(result.defence.mitigationBreakdown!.totalMitigatedDamage).toBe(100);

    const capped = run(build, [mod('ConvertSpellSuppressionToSpellDodge', true),
      mod('ConvertSpellSuppressionToSpellDodgePct', 25, 'MAX'), mod('SpellSuppressionChance', 140),
      mod('SpellDodgeChance', 30), mod('SpellDodgeChanceMax', -20), mod('AttackDodgeChance', 80),
      mod('AttackDodgeChanceMax', 20, 'OVERRIDE')]);
    expect(capped.defence.spellDodgeChance).toBeCloseTo(55);
    expect(capped.defence.attackDodgeChance).toBe(20);
  });

  it.each([['3_22', 50, 40], ['3_25', 65, 10]])('uses the %s Versatile Combatant fallback caps', (version, max, overcapSpellBlock) => {
    const build = testBuild();
    build.tree.treeVersion = version;
    build.config.customMods = 'Versatile Combatant';
    const { defence } = run(build, [mod('BlockChance', 70)]);
    expect(defence.maxBlockChance).toBe(max);
    expect(defence.maxSpellBlockChance).toBe(max);
    expect(defence.blockChance).toBe(max);
    expect(defence.spellBlockChance).toBe(overcapSpellBlock);
  });

  it('scales Versatile Combatant as base spell block and applies Glancing Blows once', () => {
    const build = testBuild();
    build.tree.treeVersion = '3_25';
    build.config.customMods = 'Glancing Blows\nVersatile Combatant';
    const { defence, rawAttackBlock, rawSpellBlock } = run(build, [mod('BlockChance', 33.3),
      mod('BlockChance', 5, 'INC'), mod('SpellBlockChance', 5), mod('SpellBlockChance', 20, 'INC'),
      mod('VersatileCombatantRatio', 3, 'MAX')]);
    expect(rawAttackBlock).toBe(70);
    expect(rawSpellBlock).toBe(50);
    expect(defence.blockChance).toBe(65);
    expect(defence.spellBlockChance).toBe(50);
  });

  it('recomputes spell block when Iron Fortress changes attack overcap after pools', () => {
    const build = testBuild();
    build.tree.treeVersion = '3_25';
    build.config.customMods = 'Versatile Combatant';
    const armour = item('The Iron Fortress', 'Body Armour', ['+1% Chance to Block Attack Damage per 50 Strength']);
    build.items = { armour };
    build.equipped = { 'Body Armour': 'armour' };
    const spellBlock = { ...mod('SpellBlockChance', 1), tags: [{ type: 'PerStat' as const, stat: 'Str', div: 50 }] };
    const { defence, rawAttackBlock, postUniqueRes } = run(build, [mod('Str', 550, 'OVERRIDE'), mod('BlockChance', 60), spellBlock],
      ({ db }) => {
        // Exercise the item fallback path in the absence of a parsed attack-block line.
        db.entriesByPrefix('BlockChancePerAttr:Strength').find(([name]) => name === 'BlockChancePerAttr:Strength')?.[1].splice(0);
      });
    expect(postUniqueRes.ironFortressBlockBonus).toBe(11);
    expect(rawAttackBlock).toBe(71);
    expect(defence.spellBlockChance).toBe(23);
  });

  it.each([['Projectile', 'BlockChance', 'ProjectileBlockChanceIsLucky', 64],
    ['SpellProjectile', 'SpellBlockChance', 'SpellProjectileBlockChanceIsUnlucky', 16]])(
    'evaluates %s block luck using its category flag', (category, base, flag, expected) => {
      const { defence } = run(testBuild({ enemyDamageType: category }), [mod(base, 40), mod(flag, true)]);
      expect(defence.mitigationBreakdown!.avoidanceSummary!.blockPct).toBe(expected);
    },
  );

  it('caps both initial and recovered ES and rounds Aegis armour recovery up', () => {
    const build = testBuild({ enemyPhysicalDamage: 0, enemyFireDamage: 122 });
    const mods = [mod('ChaosInoculation', true), mod('EnergyShield', 2500, 'OVERRIDE'), mod('FireResist', 60),
      mod('Armour', 1501, 'OVERRIDE'), mod('ArmourESRecoveryCap', true), mod('Evasion', 501, 'OVERRIDE'),
      mod('EvasionESRecoveryCap', true), mod('SpellBlockChance', 75), mod('EsRecoverOnBlockPctArmour', 1)];
    const { defence } = run(build, mods, ({ db }) => db.setCondition('LowEnergyShield', true));
    expect(defence.energyShield).toBe(2500);
    expect(defence.mitigationBreakdown!.pools.esBefore).toBe(501);
    expect(defence.maxFireHitTaken).toBe(502);
    expect(defence.effectiveHitPool).toBe(3246);
    expect(defence.effectiveHitPool).toBe(run(build, [...mods.slice(0, -1), mod('EnergyShieldOnBlock', 16)]).defence.effectiveHitPool);
    expect(defence.effectiveHitPool).toBeGreaterThan(run(build, [...mods.slice(0, -1), mod('EnergyShieldOnBlock', 15)]).defence.effectiveHitPool);

    const lowEs = run(build, [mod('EnergyShield', 1000, 'OVERRIDE')], ({ db }) => db.setCondition('LowEnergyShield', true));
    expect(lowEs.defence.mitigationBreakdown!.pools.esBefore).toBe(500);
  });

  it('disables hit recovery when exactly one unblocked hit depletes the pools', () => {
    const build = testBuild({ enemyPhysicalDamage: 0, enemyFireDamage: 501 });
    const mods = [mod('ChaosInoculation', true), mod('EnergyShield', 500, 'OVERRIDE'), mod('FireResist', 60), mod('SpellBlockChance', 50)];
    const baseline = run(build, mods).defence;
    const aegis = run(build, [...mods, mod('Armour', 100_000, 'OVERRIDE'), mod('EsRecoverOnBlockPctArmour', 2)]).defence;
    expect(baseline.mitigationBreakdown!.pools.lifeRemaining).toBe(0);
    expect(aegis.effectiveHitPool).toBe(baseline.effectiveHitPool);
  });

  it('counts tagged Ivory Tower ES and keeps one usable life at full reservation', () => {
    const build = testBuild({ enemyPhysicalDamage: 0, enemyChaosDamage: 50 });
    const armour = item('The Ivory Tower', 'Body Armour', ['{variant:1}{tags:resource}+30 to maximum Energy Shield per 100 Reserved Life']);
    build.items = { armour };
    build.equipped = { 'Body Armour': 'armour' };
    const { defence, db } = run(build, [mod('Life', 1000, 'OVERRIDE'), mod('ExtraLifeReserved', 100),
      mod('Mana', 500, 'OVERRIDE'), mod('ChaosResist', 60), mod('ChaosDamageTakenFromManaBeforeLife', 100)]);
    expect(db.calcStat('EnergyShield').sources.find(source => source.source === 'The Ivory Tower (Reserved Life)')?.value).toBe(300);
    expect(defence.lifeUnreserved).toBe(0);
    expect(defence.mitigationBreakdown!.pools.lifeBefore).toBe(1);
    expect(defence.maxChaosHitTaken).toBe(501);
  });

  it('lets Dissolution replace the low-life cap with life available after uncancellable reservation', () => {
    const build = testBuild();
    build.config.conditionLowLife = true;
    const { defence } = run(build, [mod('Life', 1000, 'OVERRIDE'), mod('ExtraLifeReserved', 20),
      mod('DamageInsteadReservesLife', true), mod('LifeLossBelowHalfPrevented', 20)], ({ auraEval }) => {
      auraEval.lifeReservations.push({ gemId: 'test-reservation', gemName: 'Test Reservation', pool: 'Life', basePct: 60,
        baseFlat: 0, multiplier: 1, localEfficiencyPct: 0, effectivePct: 60, effectiveFlat: 0, zeroedByBlessing: false });
    });
    expect(defence.lifeUnreserved).toBe(200);
    expect(defence.mitigationBreakdown!.pools.lifeBefore).toBe(800);
    expect(defence.maxPhysHitTaken).toBe(925);
  });

  it('uses unreserved Life for Defiance of Destiny and shares the 50-iteration budget with the probe', () => {
    const build = testBuild({ enemyPhysicalDamage: 400 });
    build.config.conditionLowLife = true;
    const mods = [mod('Life', 1000, 'OVERRIDE'), mod('MissingLifeBeforeEnemyHit', 50)];
    const { defence } = run(build, mods);
    expect(defence.mitigationBreakdown!.pools.lifeBefore).toBe(500);
    // A 3,200-damage probe dies on its first iteration, leaving 49 regular hits.
    expect(defence.effectiveHitPool).toBe(19_600);
    const large = run(testBuild({ enemyPhysicalDamage: 3_000_000 }), [mod('Life', 10_000_000, 'OVERRIDE'), mods[1]!]);
    expect(large.defence.effectiveHitPool).toBe(1e12);
  });

  it('applies missing Mana recovery before damage is redirected to Mana', () => {
    const build = testBuild({ enemyPhysicalDamage: 300 });
    const mods = [mod('Life', 100, 'OVERRIDE'), mod('Mana', 1000, 'OVERRIDE'), mod('DamageTakenFromManaBeforeLife', 100)];
    expect(run(build, mods).defence.effectiveHitPool).toBe(1100);
    expect(run(build, [...mods, mod('MissingManaBeforeEnemyHit', 50)]).defence.effectiveHitPool).toBe(14_700);
  });

  it('applies body-armour defence scaling only to Ynda-converted and local body-armour Ward', () => {
    const build = testBuild();
    const armour = { ...item('Body Armour', 'Body Armour'), localStatsPrecomputed: true, armourStats: { armour: 502, evasion: 500 } };
    const belt = item("Ynda's Stand", 'Belt', ['Gain Ward instead of 60% of Armour and Evasion Rating from Equipped Body Armour']);
    build.items = { armour, belt };
    build.equipped = { 'Body Armour': 'armour', Belt: 'belt' };
    const { defence } = run(build, [mod('BodyArmourDefencesInc', 50, 'INC'), mod('Ward', 20)]);
    expect(defence.ward).toBe(921);
  });

  it.each([['Melee', 114, 710], ['Projectile', 114, 710], ['Attack', 114, 710], ['Spell', 130, 873], ['Average', 132, 750]])(
    'applies category-weighted flat hit modifiers in %s after resistance and before damage taken and suppression',
    (category, finalTaken, maxFireHit) => {
      const build = testBuild({ enemyDamageType: category, enemyPhysicalDamage: 0, enemyFireDamage: 400 });
      const { defence } = run(build, [mod('Life', 300, 'OVERRIDE'), mod('FireResist', 110),
        mod('DamageTaken', -8), mod('DamageTakenWhenHit', -6), mod('FireDamageTakenWhenHit', -4),
        mod('ElementalDamageTakenWhenHit', -2), mod('DamageTakenFromAttacks', -20),
        mod('FireDamageTakenFromAttacks', -30), mod('ElementalDamageTakenFromAttacks', -35),
        mod('DamageTakenFromSpells', 10), mod('FireDamageTakenFromSpells', -15), mod('ElementalDamageTakenFromSpells', 5),
        mod('ColdDamageTakenWhenHit', 99), mod('DamageTakenWhenHit', 20, 'INC'), mod('SpellSuppressionChance', 100)]);
      const byType = defence.mitigationBreakdown!.byType;
      expect(byType.find(row => row.damageType === 'Cold')!.finalTaken).toBe(0);
      expect(byType.find(row => row.damageType === 'Fire')!.finalTaken).toBeCloseTo(finalTaken, 0);
      expect(defence.maxFireHitTaken).toBe(maxFireHit);
    },
  );

  it('clamps flat physical mitigation to zero after applying physical damage reduction', () => {
    const build = testBuild({ enemyPhysicalDamage: 100 });
    const { defence } = run(build, [mod('Life', 200, 'OVERRIDE'), mod('PhysDamageReduction', 50),
      mod('PhysicalDamageTakenWhenHit', -50)]);
    expect(defence.mitigationBreakdown!.totalMitigatedDamage).toBe(0);
    expect(defence.maxPhysHitTaken).toBe(500);
  });
});
