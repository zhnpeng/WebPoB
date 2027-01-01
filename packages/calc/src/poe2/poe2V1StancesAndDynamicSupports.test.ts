import { beforeEach, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GameId, type ModTag } from '@webpob/core';
import { createEmptyBuild, getGemById, registerGemsData } from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { resolveDynamicSupportModFlags, resolveImpaleMaxStacks } from '../calcOffence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';

beforeEach(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(game, { game, count: 4, gems: [
      { id: 'stance_attack', en: 'Synthetic Stance Attack', cat: 'active', color: 'red',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee', 'Damage', 'Hit'], am: 100 },
      { id: 'stance_spell', en: 'Synthetic Stance Spell', cat: 'active', color: 'blue',
        tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 0, bd: { Physical: [100, 100] } },
      { id: 'stance_compiled', en: 'Synthetic Compiled Support', cat: 'support', color: 'red', tags: ['support'],
        cmods: [{ n: 'Damage', t: 'MORE', v: 25, f: ModFlag.Attack | ModFlag.Spell, tg: 'skill' }] },
      { id: 'stance_parsed', en: 'Synthetic Parsed Support', cat: 'support', color: 'blue', tags: ['support'],
        st: ['25% more Spell Damage'] },
    ] });
  }
});

function buildFor(game: GameId = 'poe2', active = 'stance_spell'): Build {
  const build = createEmptyBuild(game);
  build.tree = { ...build.tree, treeVersion: game === 'poe2' ? '1_0' : build.tree.treeVersion,
    allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  build.items = { weapon: { id: 'weapon', name: 'Synthetic Mace', baseName: 'Mace', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } } };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.activeWeaponSet = 1;
  build.skills = [{ id: 'main', label: 'Synthetic Main', enabled: true,
    gems: [{ instanceId: 'active', gemId: active, enabled: true, level: 1, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyLevel: 1, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0, rage: 0,
    enemyShocked: false, shockValue: 0, customMods: '', rawInputs: {} };
  return build;
}

function roundTrip(build: Build): Build {
  return importBuildFromCode(encodeBuildToPobCode(build)).build;
}

describe('PoE 2 dynamic support damage-tag inheritance', () => {
  it.each(['Attack', 'Spell'] as const)('specializes dual flags to %s without changing other scope or mutating data', branch => {
    const mod = { name: 'Damage', flags: ModFlag.Attack | ModFlag.Spell | ModFlag.Hit };
    const result = resolveDynamicSupportModFlags(mod, branch === 'Attack', branch === 'Spell');
    expect(result.flags).toBe(ModFlag[branch] | ModFlag.Hit);
    expect(mod.flags).toBe(ModFlag.Attack | ModFlag.Spell | ModFlag.Hit);
  });

  it.each(['DynamicDamageTag', 'InheritDamageTag'])('consumes %s metadata while preserving other tags', marker => {
    const tags: ModTag[] = [{ type: 'SkillType', skillType: marker }, { type: 'Condition', var: 'Surrounded' }];
    const mod = { name: 'FireDamage', flags: ModFlag.Spell, tags };
    const result = resolveDynamicSupportModFlags(mod, true, false);
    expect(result.flags).toBe(ModFlag.Attack);
    expect(result.tags).toEqual([{ type: 'Condition', var: 'Surrounded' }]);
    expect(mod.tags).toBe(tags);
    expect(mod.tags).toHaveLength(2);
  });

  it('leaves a non-inheriting modifier and unrelated resource modifiers unchanged', () => {
    const normal = { name: 'Damage', flags: ModFlag.Spell };
    expect(resolveDynamicSupportModFlags(normal, true, false, { tags: ['support'] })).toBe(normal);
    const resource = { name: 'ManaCost', flags: 0 };
    expect(resolveDynamicSupportModFlags(resource, true, false, { inheritMainSkillDamageTag: true, tags: [] })).toBe(resource);
    const dual = { name: 'Damage', flags: ModFlag.Attack | ModFlag.Spell };
    expect(resolveDynamicSupportModFlags(dual, true, true)).toBe(dual);
  });

  it.each(['stance_attack', 'stance_spell'])('injects dual compiled support modifiers for %s', active => {
    const build = buildFor('poe2', active);
    const before = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'stance_compiled', enabled: true, level: 1, quality: 0 });
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(active === 'stance_attack' ? 1.2456 : 8.5 / 7, 3);
  });

  it.each(['inheritMainSkillDamageTag', 'tags', 'skillTypes'] as const)('uses support %s metadata in compiled and parsed injection', metadata => {
    for (const support of ['stance_compiled', 'stance_parsed']) {
      for (const active of ['stance_attack', 'stance_spell']) {
        const build = buildFor('poe2', active);
        const def = getGemById('poe2', support)!;
        if (metadata === 'inheritMainSkillDamageTag') def.inheritMainSkillDamageTag = true;
        else if (metadata === 'tags') def.tags = ['support', 'DynamicDamageTag'];
        else def.skillTypes = ['Support', 'InheritDamageTag'];
        if (def.compiledMods) def.compiledMods = def.compiledMods.map(mod => ({ ...mod, flags: ModFlag.Spell }));
        const before = calculateBuild(build).offence.averageHit;
        build.skills[0]!.gems.push({ instanceId: 'support', gemId: support, enabled: true, level: 1, quality: 0 });
        expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(active === 'stance_attack' ? 1.2456 : 8.5 / 7, 3);
      }
    }
  });

  it('keeps non-inheriting spell supports from affecting attacks', () => {
    const build = buildFor('poe2', 'stance_attack');
    const before = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'stance_parsed', enabled: true, level: 1, quality: 0 });
    expect(calculateBuild(build).offence.averageHit).toBe(before);
  });

  it('preserves PoE 1 support flag behavior even with inheritance metadata', () => {
    const build = buildFor('poe1', 'stance_attack');
    getGemById('poe1', 'stance_parsed')!.inheritMainSkillDamageTag = true;
    const before = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'stance_parsed', enabled: true, level: 1, quality: 0 });
    expect(calculateBuild(build).offence.averageHit).toBe(before);
  });
});

describe('PoE 2 stances and combat resources', () => {
  it.each(['Ready', 'Blood', 'Sand', 'None'] as const)('calculates and round-trips the %s stance', stance => {
    const build = buildFor();
    build.config.stance = stance;
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = ['Ready', 'Blood', 'Sand'].map(name =>
      `40% increased Damage while in ${name} Stance`).join('\n');
    for (const candidate of [build, roundTrip(build)]) {
      expect(candidate.config.stance).toBe(stance);
      const ctx = runCalcSetup(candidate).db.getEvalContext();
      for (const name of ['Ready', 'Blood', 'Sand']) expect(ctx.conditions[`${name}Stance`]).toBe(name === stance);
      expect(calculateBuild(candidate).offence.averageHit / baseline).toBeCloseTo(stance === 'None' ? 1 : 9.5 / 7, 4);
    }
  });

  it.each([
    ['conditionSurrounded', 'Surrounded', 'while Surrounded'],
    ['conditionInStealth', 'InStealth', 'while in Stealth'],
  ] as const)('calculates and round-trips %s with enabled and disabled states', (key, condition, suffix) => {
    const build = buildFor();
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = `40% increased Damage ${suffix}`;
    for (const enabled of [true, false]) {
      build.config[key] = enabled;
      for (const candidate of [build, roundTrip(build)]) {
        expect(candidate.config[key]).toBe(enabled);
        expect(Boolean(runCalcSetup(candidate).db.getEvalContext().conditions[condition])).toBe(enabled);
        expect(calculateBuild(candidate).offence.averageHit / baseline).toBeCloseTo(enabled ? 9.5 / 7 : 1, 4);
      }
    }
  });

  it.each(['valour', 'glory', 'darkness'] as const)('calculates %s per-point, per-ten, and presence modifiers after round-trip', field => {
    const name = field[0]!.toUpperCase() + field.slice(1);
    const build = buildFor();
    const baseline = calculateBuild(build).offence.averageHit;
    build.config[field] = 20;
    build.config.customMods = [`2% increased Damage per ${name}`, `10% increased Damage per 10 ${name}`,
      `15% increased Damage while you have ${name}`].join('\n');
    for (const candidate of [build, roundTrip(build)]) {
      expect(candidate.config[field]).toBe(20);
      const ctx = runCalcSetup(candidate).db.getEvalContext();
      expect(ctx.multipliers[name]).toBe(20);
      expect(ctx.multipliers[`${name}Stacks`]).toBe(20);
      expect(ctx.stats[name]).toBe(20);
      expect(ctx.conditions[`Has${name}`]).toBe(true);
      expect(calculateBuild(candidate).offence.averageHit / baseline).toBeCloseTo(12 / 7, 4);
    }
  });

  it('turns resource presence off at zero and clamps negative or non-finite counts', () => {
    const build = buildFor();
    build.config = { ...build.config, valour: -5, glory: 0, darkness: Infinity };
    build.config.customMods = '40% increased Damage while you have Valour';
    const ctx = runCalcSetup(build).db.getEvalContext();
    for (const name of ['Valour', 'Glory', 'Darkness']) {
      expect(ctx.multipliers[name]).toBe(0);
      expect(ctx.conditions[`Has${name}`]).toBe(false);
    }
  });

  it('lets typed None, false, and zero controls override stale imported XML inputs', () => {
    const build = buildFor();
    build.config = { ...build.config, stance: 'None', conditionSurrounded: false, conditionInStealth: false,
      valour: 0, glory: 0, darkness: 0, rawInputs: { bloodSandStance: 'SAND', stance: 'READY',
        conditionSurrounded: true, conditionInStealth: true, multiplierValour: 20, multiplierGlory: 10, multiplierDarkness: 150 } };
    const decoded = roundTrip(build);
    for (const candidate of [build, decoded]) {
      const ctx = runCalcSetup(candidate).db.getEvalContext();
      for (const name of ['ReadyStance', 'BloodStance', 'SandStance', 'Surrounded', 'InStealth']) {
        expect(ctx.conditions[name]).toBe(false);
      }
      for (const name of ['Valour', 'Glory', 'Darkness']) expect(ctx.multipliers[name]).toBe(0);
    }
    const xml = buildToPobXml(build);
    expect(xml.match(/name="bloodSandStance"/g)).toHaveLength(1);
    expect(xml).not.toContain('name="stance"');
  });

  it('honors legacy raw stance and resource inputs when typed controls are absent', () => {
    const build = buildFor();
    build.config.rawInputs = { bloodSandStance: 'READY', conditionInStealth: true,
      conditionSurrounded: true, multiplierValour: 3, multiplierGlory: 4, multiplierDarkness: 5 };
    for (const candidate of [build, roundTrip(build)]) {
      const ctx = runCalcSetup(candidate).db.getEvalContext();
      expect(ctx.conditions.ReadyStance).toBe(true);
      expect(ctx.conditions.InStealth).toBe(true);
      expect(ctx.conditions.Surrounded).toBe(true);
      expect(ctx.multipliers.ValourStacks).toBe(3);
      expect(ctx.multipliers.GloryStacks).toBe(4);
      expect(ctx.multipliers.DarknessStacks).toBe(5);
    }
  });

  it.each([0, 10, 30, 40])('evaluates Rage III below/at maximum with %s Rage through XML round-trip', rage => {
    const build = buildFor('poe2', 'stance_attack');
    build.config.rage = rage;
    const baseline = calculateBuild(build).offence.speed;
    build.config.customMods = '15% more Attack Speed while not at Maximum Rage';
    for (const candidate of [build, roundTrip(build)]) {
      const ctx = runCalcSetup(candidate).db.getEvalContext();
      expect(ctx.conditions.HaveMaximumRage).toBe(rage >= 30);
      expect(ctx.multipliers.RageMax).toBe(30);
      expect(calculateBuild(candidate).offence.speed / baseline).toBeCloseTo(rage < 30 ? 1.15 : 1, 2);
    }
  });

  it('uses modified maximum Rage rather than the default when evaluating negated conditions', () => {
    const build = buildFor('poe2', 'stance_attack');
    build.config.rage = 30;
    build.config.customMods = '+10 to Maximum Rage\n15% more Attack Speed while not at Maximum Rage';
    expect(runCalcSetup(build).db.getEvalContext().conditions.HaveMaximumRage).toBe(false);
    build.config.rage = 40;
    expect(runCalcSetup(build).db.getEvalContext().conditions.HaveMaximumRage).toBe(true);
  });

  it.each(['Ready', 'Blood', 'Sand'] as const)('parses %s stance prefixes and suffixes', stance => {
    for (const line of [`While in ${stance} Stance, 40% increased Damage`, `40% increased Damage while in ${stance} Stance`]) {
      expect(parseModLine(line, 'Synthetic', { game: 'poe2' })[0]?.tags)
        .toEqual([{ type: 'Condition', var: `${stance}Stance` }]);
    }
  });

  it.each([
    ['While not Surrounded, 40% increased Damage', 'Surrounded', true],
    ['40% increased Damage while not Surrounded', 'Surrounded', true],
    ['While Surrounded, 40% increased Damage', 'Surrounded', undefined],
    ['While in Stealth, 40% increased Damage', 'InStealth', undefined],
    ['40% increased Damage from Stealth', 'InStealth', undefined],
    ['While not at Maximum Rage, 15% more Attack Speed', 'HaveMaximumRage', true],
    ['While at Maximum Rage, 15% more Attack Speed', 'HaveMaximumRage', undefined],
    ['While you have Glory, 40% increased Damage', 'HasGlory', undefined],
  ] as const)('parses combat condition: %s', (line, condition, neg) => {
    expect(parseModLine(line, 'Synthetic', { game: 'poe2' })[0]?.tags)
      .toEqual([{ type: 'Condition', var: condition, ...(neg ? { neg } : {}) }]);
  });

  it('preserves PoE 1 default Blood stance and banner Valour unless explicitly configured', () => {
    const build = buildFor('poe1');
    build.config.rawInputs = { bannerPlanted: true, bannerValour: 15 };
    const before = runCalcSetup(build).db.getEvalContext();
    expect(before.conditions.BloodStance).toBe(true);
    expect(before.multipliers.ValourStacks).toBe(15);
    expect(before.multipliers.Glory).toBeUndefined();
    build.config.stance = 'Sand';
    const after = runCalcSetup(build).db.getEvalContext();
    expect(after.conditions.SandStance).toBe(true);
    expect(after.conditions.BloodStance).toBe(false);
  });
});

describe('PoE 2 1.0 Impale stack cap', () => {
  it.each([['poe2', 20], ['poe1', 5]] as const)('uses %s base cap %s and supports stack modifiers/config limits', (game, base) => {
    expect(resolveImpaleMaxStacks(game, 0)).toBe(base);
    expect(resolveImpaleMaxStacks(game, 3)).toBe(base + 3);
    expect(resolveImpaleMaxStacks(game, 3, 1, 60)).toBe(base + 3);
    expect(resolveImpaleMaxStacks(game, 3, 1, 2)).toBe(2);
    expect(resolveImpaleMaxStacks(game, 0, 2)).toBe(base * 2);
  });

  it('preserves PoE 1 five-hit Impale DPS and PoE 2 extraction semantics', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const build = buildFor(game, 'stance_attack');
      build.config.customMods = '100% chance to Impale Enemies on Hit with Attacks';
      const result = calculateBuild(build).offence;
      expect(result.hitDps).toBeGreaterThan(0);
      if (game === 'poe1') expect(result.impaleDps! / result.hitDps).toBeCloseTo(0.5, 2);
      else expect(result.impaleDps ?? 0).toBe(0);
    }
  });
});
