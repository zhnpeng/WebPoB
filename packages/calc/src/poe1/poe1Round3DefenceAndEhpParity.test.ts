import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import type { Build, Mod } from '@webpob/core';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { parseModLines } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

const mod = (name: string, value: number, type: Mod['type'] = 'BASE'): Mod => ({
  name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic',
});

function importSkill(skillId = 'Fireball', name = skillId, config = '', gemAttributes = '') {
  return xmlToBuild(`<PathOfBuilding>
    <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGem${skillId}" skillId="${skillId}" nameSpec="${name}" level="20" quality="0" enabled="true" ${gemAttributes}/>
    </Skill></SkillSet></Skills>
    <Items activeItemSet="1"><ItemSet id="1"/></Items>
    <Config activeConfigSet="1"><ConfigSet id="1">
      <Input name="customMods" string="+2000 to maximum Life&#10;+1001 to Armour&#10;+501 to maximum Energy Shield"/>
      <Input name="enemyIsBoss" string="None"/>
      <Input name="enemyDamageType" string="Spell"/>
      <Input name="enemyPhysicalDamage" number="1000"/>
      <Input name="enemyCritChance" number="0"/>
      ${config}
    </ConfigSet></Config>
  </PathOfBuilding>`);
}

function evaluate(build: Build, mods: Mod[] = [], prepare?: (setup: ReturnType<typeof runCalcSetup>) => void) {
  const setup = runCalcSetup(build);
  setup.db.addMods(mods);
  prepare?.(setup);
  return runCalcDefence(build, setup).defence;
}

const expectParity = (actual: number, upstream: number) =>
  expect(Math.abs(actual - upstream)).toBeLessThanOrEqual(upstream * 0.005);

describe('PoE 1 recovery on block and suppression', () => {
  it.each([
    { name: 'Life', stat: 'Life', es: 0, mom: 0 },
    { name: 'Mana', stat: 'Mana', es: 0, mom: 40 },
    { name: 'Energy Shield', stat: 'EnergyShield', es: 1001, mom: 0 },
  ])('recovers a percentage of maximum $name on block alongside flat recovery', ({ name, stat, es, mom }) => {
    const build = importSkill();
    const base = [mod('Armour', 0, 'OVERRIDE'), mod('Life', 1001, 'OVERRIDE'), mod('Mana', 1001, 'OVERRIDE'),
      mod('EnergyShield', es, 'OVERRIDE'), mod('SpellBlockChance', 50), mod('DamageTakenFromManaBeforeLife', mom)];
    build.config.rawInputs!.enemyPhysicalDamage = 211;
    const prepare = stat === 'Mana' ? (setup: ReturnType<typeof runCalcSetup>) => {
      setup.auraEval.manaReservations.push({ gemId: 'synthetic', gemName: 'Synthetic Reservation', pool: 'Mana',
        basePct: 50, baseFlat: 0, multiplier: 1, localEfficiencyPct: 0, effectivePct: 50, effectiveFlat: 0,
        zeroedByBlessing: false });
    } : undefined;
    const parsed = parseModLines([2, 3].map(pct => `Recover ${pct}% of ${name} when you Block`), 'Synthetic shield', { game: 'poe1' });
    expect(parsed.map(mod => mod.name)).toEqual([`${stat}OnBlockPercent`, `${stat}OnBlockPercent`]);
    const flat = mod(stat + 'OnBlock', 9);
    const withPercent = evaluate(build, [...base, flat, ...parsed], prepare);
    const flatEquivalent = evaluate(build, [...base, flat, mod(stat + 'OnBlock', 52)], prepare);
    const withoutPercent = evaluate(build, [...base, flat], prepare);
    expect(withPercent.effectiveHitPool).toBe(flatEquivalent.effectiveHitPool);
    expect(withPercent.effectiveHitPool).toBeGreaterThan(withoutPercent.effectiveHitPool);
    expect(withPercent.maxPhysHitTaken).toBe(withoutPercent.maxPhysHitTaken);
  });

  it('matches LuaJIT with fractional Life and ES recovery on a Ward build', () => {
    const build = importSkill();
    build.config.customMods = '+2000 to maximum Life\n+1200 to Ward\n+40% Chance to Block Spell Damage\n' +
      'Recover 5% of Life when you Block\n+501 to maximum Energy Shield\nRecover 5% of Energy Shield when you Block';
    const defence = evaluate(build);
    expectParity(defence.effectiveHitPool!, 7790);
    expectParity(defence.maxPhysHitTaken!, 4841);
  });

  it.each([60, 100])('weights %i%% suppression by the spell half of Average hits', chance => {
    const build = importSkill();
    build.config.rawInputs!.enemyDamageType = 'Average';
    build.config.rawInputs!.enemyPhysicalDamage = 201;
    const base = [mod('Life', 1001, 'OVERRIDE'), mod('EnergyShield', 1001, 'OVERRIDE'), mod('SpellSuppressionChance', chance)];
    const percent = evaluate(build, [...base, mod('LifeOnSuppressPercent', 5), mod('EnergyShieldOnSuppressPercent', 5)]);
    const flat = evaluate(build, [...base, mod('LifeOnSuppress', 51), mod('EnergyShieldOnSuppress', 51)]);
    const summary = percent.mitigationBreakdown!;
    expect(summary.avoidanceSummary!.suppressPct).toBe(chance / 2);
    expect(summary.totalMitigatedDamage).toBeCloseTo(201 * (1 - Math.round(1001 / (1001 + 5 * 201) * 100) / 100) *
      (chance === 100 ? 0.8 : 1), 2);
    expect(percent.effectiveHitPool).toBe(flat.effectiveHitPool);
    build.config.rawInputs!.DisableEHPGainOnBlock = true;
    expect(evaluate(build, [...base, mod('LifeOnSuppressPercent', 5)]).effectiveHitPool).toBe(evaluate(build, base).effectiveHitPool);
  });
});

describe('PoE 1 defensive skill imports', () => {
  // LuaJIT oracle at PoB1 55021d3, using the same level, equipment and incoming hit.
  it.each([
    ['MoltenShell', 'Molten Shell', 185.9, 75, 4168, 5241.095890],
    ['QuickGuard', 'Steelskin', 2209, 70, 6043, 7048.192771],
    ['ArcaneCloak', 'Arcane Cloak', 378, 75, 4210, 4842.168675],
  ])('imports %s as an enabled guard and matches the LuaJIT calculation', (id, name, pool, absorb, maxHit, ehp) => {
    const build = importSkill(id, name);
    expect(build.config.activeGuardSkill).toBeUndefined();
    const guard = evaluate(build);
    expect(guard.poe1GuardPool).toBeCloseTo(pool);
    expect(guard.poe1GuardAbsorbPct).toBe(absorb);
    expectParity(guard.maxPhysHitTaken!, maxHit);
    expectParity(guard.effectiveHitPool!, ehp);
  });

  it('honors the group, gem, active weapon set and explicit guard override', () => {
    const overrides: Array<(build: Build) => void> = [
      build => { build.skills[0]!.enabled = false; },
      build => { build.skills[0]!.gems[0]!.enabled = false; },
      build => { build.skills[0]!.gems[0]!.enableGlobal1 = false; },
      build => { build.skills[0]!.weaponSets = [2]; },
      build => { build.skills[0]!.slot = 'Weapon 1 Swap'; },
      build => { build.config.activeGuardSkill = 'None'; },
    ];
    for (const disable of overrides) {
      const build = importSkill('QuickGuard', 'Steelskin');
      disable(build);
      expect(evaluate(build).poe1GuardPool).toBeUndefined();
    }
  });

  it('reads the distinct Vaal Molten Shell and regular Molten Shell toggles from Desktop XML', () => {
    const vaal = evaluate(importSkill('VaalMoltenShell', 'Vaal Molten Shell', '', 'enableGlobal1="true" enableGlobal2="false"'));
    const regular = evaluate(importSkill('VaalMoltenShell', 'Vaal Molten Shell', '', 'enableGlobal1="false" enableGlobal2="true"'));
    const disabled = evaluate(importSkill('VaalMoltenShell', 'Vaal Molten Shell', '', 'enableGlobal1="false" enableGlobal2="false"'));
    expect(vaal.poe1GuardAbsorbPct).toBe(39);
    expect(vaal.poe1GuardPool).toBeCloseTo(371.8);
    expect(regular.poe1GuardAbsorbPct).toBe(75);
    expect(regular.poe1GuardPool).toBeCloseTo(185.9);
    expect(disabled.poe1GuardPool).toBeUndefined();
  });

  it('multiplies Immortal Call physical protection by the removable-charge effect, capped at five', () => {
    const plain = evaluate(importSkill('ImmortalCall', 'Immortal Call'));
    expectParity(plain.effectiveHitPool!, 6742.354032);
    expectParity(plain.maxPhysHitTaken!, 5795);
    const charged = importSkill('ImmortalCall', 'Immortal Call', '<Input name="useEnduranceCharges" boolean="true"/>');
    const result = evaluate(charged);
    expectParity(result.effectiveHitPool!, 14229.264476);
    expectParity(result.maxPhysHitTaken!, 11716);
    expectParity(result.maxFireHitTaken!, 3918);
    const withRemovable = (count: number) => evaluate(charged, [], ({ db }) => {
      db.setMultiplier('RemovableEnduranceCharge', count);
    });
    expect(withRemovable(6).maxPhysHitTaken).toBe(withRemovable(5).maxPhysHitTaken);
    expect(withRemovable(5).maxPhysHitTaken).toBeGreaterThan(result.maxPhysHitTaken!);
    expect(withRemovable(5).maxFireHitTaken).toBe(result.maxFireHitTaken);
  });

  it.each([
    ['', 3831, 4386.746988],
    ['<Input name="frostShieldStages" number="4"/>', 7475, 8772.289157],
    ['<Input name="frostShieldStages" number="4"/><Input name="conditionEnemyInFrostGlobe" boolean="true"/>', 4743, 5586.746988],
  ])('models Frost Shield as a separate finite buffer (%s)', (config, maxHit, ehp) => {
    const defence = evaluate(importSkill('FrostShield', 'Frost Shield', config));
    expect(defence.poe1GuardPool).toBeUndefined();
    expectParity(defence.maxPhysHitTaken!, maxHit);
    expectParity(defence.effectiveHitPool!, ehp);
  });

  it.each([
    ['ArcticArmour', 'Arctic Armour', '<Input name="conditionStationary" number="1"/>', 5550.099131],
    ['FleshAndStone', 'Flesh and Stone', '<Input name="bloodSandStance" string="SAND"/>', 5409.489811],
    ['SigilOfPower', 'Sigil of Power', '<Input name="sigilOfPowerStages" number="4"/>', 5618.827160],
  ])('applies %s mitigation exactly once and only in its configured state', (id, name, config, ehp) => {
    expectParity(evaluate(importSkill(id, name)).effectiveHitPool!, 4386.746988);
    expectParity(evaluate(importSkill(id, name, config)).effectiveHitPool!, ehp);
  });

  it('uses the current Berserk gem without legacy damage reduction', () => {
    expect(evaluate(importSkill('Berserk')).effectiveHitPool).toBe(evaluate(importSkill()).effectiveHitPool);
  });
});

describe('PoE 1 incoming hit parity', () => {
  it('keeps Svalinn Lucky block on the effective attack and spell rolls', () => {
    const build = importSkill();
    build.config.customMods = '+2000 to maximum Life\n+1200 to Ward\n+20% Chance to Block Attack Damage\n' +
      '+33% Chance to Block Spell Damage\nChance to Block is Lucky';
    const spell = evaluate(build);
    expect(spell.spellBlockChance).toBe(33);
    expect(spell.mitigationBreakdown!.avoidanceSummary!.blockPct).toBeCloseTo(55.11);
    build.config.rawInputs!.enemyDamageType = 'Melee';
    const attack = evaluate(build);
    expect(attack.blockChance).toBe(20);
    expect(attack.mitigationBreakdown!.avoidanceSummary!.blockPct).toBeCloseTo(36);
  });

  it('uses the default Pinnacle hit independently of the boss skill roll and reduces crit chance through evasion', () => {
    const build = importSkill();
    build.config.enemyIsBoss = 'Pinnacle';
    build.config.enemyLevel = 84;
    build.config.rawInputs = { enemyDamageType: 'Average', enemyDamageRollRange: 10, enemyCritChance: 50, enemyCritDamage: 40 };
    const mods = [mod('Evasion', 20000, 'OVERRIDE')];
    const first = evaluate(build, mods);
    const summary = first.mitigationBreakdown!;
    const evade = summary.avoidanceSummary!.evadePct;
    expect(evade).toBeGreaterThan(0);
    expect(evade).toBe(first.evadeChance / 2);
    expect(summary.enemyCritEffect).toBeCloseTo(1 + 0.5 * 0.4 * (1 - evade / 100), 4);
    build.config.rawInputs.enemyDamageRollRange = 95;
    expect(evaluate(build, mods).effectiveHitPool).toBe(first.effectiveHitPool);
    build.config.rawInputs.enemyCritChance = 0;
    const physical = evaluate(build, mods).mitigationBreakdown!.byType.find(row => row.damageType === 'Physical');
    expect(physical?.incomingRaw).toBe(2241);
  });
});
