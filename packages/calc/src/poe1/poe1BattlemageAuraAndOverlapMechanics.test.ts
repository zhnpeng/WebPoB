// Originally wave9Worker4Poe1Batch2.test.ts.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Build, GemDefinition, Item } from '@webpob/core';
import { createSamplePoe1Build, getGemsForGame, registerGemsData, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { ModDB } from '../modDb.js';

const gemsPayload = JSON.parse(fs.readFileSync(new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url), 'utf8'));

beforeEach(() => registerGemsData('poe1', gemsPayload));

function makeBuild(name: string, customMods = ''): Build {
  const gem = getGemsForGame('poe1').find((def) => def.name.en === name)!;
  const sample = createSamplePoe1Build();
  const weapon: Item = { id: 'weapon', name: 'Synthetic Wand', baseName: 'Driftwood Wand',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } };
  return { ...sample, level: 90, ascendancyId: '', bandit: 'None',
    items: { weapon }, equipped: { 'Weapon 1': 'weapon' }, activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} },
    skills: [{ id: 'main', label: 'Synthetic mechanism', enabled: true,
      gems: [{ instanceId: 'active', gemId: gem.id, level: 20, quality: 20, enabled: true }] }],
    mainSkillGroupId: 'main',
    config: { ...sample.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
      enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
      usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
      onslaught: false, enemyShocked: false, shockValue: 0, enemyChilled: false,
      customMods, rawInputs: {} },
  };
}

describe('Wave 2 Worker 4 — spell conversion, aura count and projectile overlap', () => {
  it('Battlemage adds resolved main-hand weapon damage to spells exactly once', () => {
    const build = makeBuild('Arc', 'Battlemage');
    const offence = calculateBuild(build).offence;
    const addedFlat = calculateBuild(makeBuild('Arc', 'Adds 100 to 100 Physical Damage to Spells')).offence;
    expect(offence.damageByType.Physical.average).toBe(addedFlat.damageByType.Physical.average);
    const ordinary = calculateBuild(makeBuild('Arc')).offence;
    expect(ordinary.damageByType.Physical.average).toBe(0);
  });

  it('cached local damage on an unresolved virtual weapon does not leak globally to spells', () => {
    const build = makeBuild('Arc');
    const base = calculateBuild(build).offence;
    build.items.weapon = { ...build.items.weapon!, name: 'Synthetic Virtual Weapon',
      baseName: 'Energy Blade One Handed', weaponStats: undefined,
      implicits: ['Adds 700 to 14000 Lightning Damage'] };
    const cached = calculateBuild(build).offence;
    expect(cached.damageByType.Lightning).toEqual(base.damageByType.Lightning);
    build.items.weapon!.explicits = ['Adds 100 to 100 Fire Damage to Spells'];
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBeGreaterThan(0);
  });

  it('Beidat adds its empowered chains once and shares the same effect with its damage bonus', () => {
    const build = makeBuild('Arc of Oscillating');
    const plain = calculateBuild(build).offence;
    const pact = getGemsForGame('poe1').find((def) => def.name.en === 'Pact of Beidat')!;
    build.skills.push({ id: 'pact', label: 'Pact', enabled: true,
      gems: [{ instanceId: 'pact', gemId: pact.id, level: 20, quality: 20, enabled: true }] });
    build.config.rawInputs = { pactMode: 'MAX' };
    const empowered = calculateBuild(build).offence;
    // L20/Q20 Arc of Oscillating: 7 chains ->11; 50% MORE per remaining chain.
    expect(empowered.averageHit / plain.averageHit).toBeCloseTo(1.35 * 6.5 / 4.5, 2);
  });

  it('Greater Spell Echo repeats retain Pact empowerment and reduce the empowered use rate', () => {
    const evaluate = (echo: boolean) => {
      const build = makeBuild('Arc of Oscillating');
      const pact = getGemsForGame('poe1').find((def) => def.name.en === 'Pact of Beidat')!;
      if (echo) {
        const def = getGemsForGame('poe1').find((gem) => gem.name.en === 'Greater Spell Echo')!;
        build.skills[0]!.gems.push({ instanceId: 'echo', gemId: def.id, level: 20, quality: 0, enabled: true });
      }
      build.skills.push({ id: 'pact', label: 'Pact', enabled: true,
        gems: [{ instanceId: 'pact', gemId: pact.id, level: 20, quality: 20, enabled: true }] });
      const db = new ModDB();
      db.addMod({ name: 'Speed', type: 'INC', value: 1000, flags: 0, keywordFlags: 0, source: 'Test cast speed' });
      evaluateAurasAndWatchersEye({ build, playerDb: db, maxMana: 1000 });
      return db.sum('BASE', 'BeidatPactEffect');
    };
    const ordinary = evaluate(false);
    const repeated = evaluate(true);
    expect(ordinary).toBeGreaterThan(0);
    expect(repeated).toBeGreaterThan(ordinary);
    // Greater Spell Echo has 2 additional repeats and 62% MORE cast speed at L20.
    expect(repeated / ordinary).toBeCloseTo(3 / 1.62, 3);
  });

  it('Kinetic Blast converts spell damage increases at its compiled 150% value', () => {
    const base = calculateBuild(makeBuild('Kinetic Blast')).offence.averageHit;
    const spell = calculateBuild(makeBuild('Kinetic Blast', '100% increased Spell Damage')).offence.averageHit;
    const attack = calculateBuild(makeBuild('Kinetic Blast', '100% increased Attack Damage')).offence.averageHit;
    expect((spell - base) / (attack - base)).toBeCloseTo(1.5, 3);
  });

  it('uses the largest MAX spell conversion modifier without adding the sources', () => {
    const defs = getGemsForGame('poe1');
    const kineticBlast = defs.find((def) => def.name.en === 'Kinetic Blast')!;
    const improved: GemDefinition = { ...kineticBlast,
      compiledMods: [...(kineticBlast.compiledMods ?? []),
        { name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 200, flags: 0, keywordFlags: 0 },
        { name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 300, flags: 0, keywordFlags: 0 }],
      levelScaling: undefined,
      parts: undefined,
    };
    setRegisteredGems('poe1', defs.map((def) => def.id === improved.id ? improved : def));
    const base = calculateBuild(makeBuild('Kinetic Blast')).offence.averageHit;
    const spell = calculateBuild(makeBuild('Kinetic Blast', '100% increased Spell Damage')).offence.averageHit;
    const attack = calculateBuild(makeBuild('Kinetic Blast', '100% increased Attack Damage')).offence.averageHit;
    expect((spell - base) / (attack - base)).toBeCloseTo(3, 3);
  });

  it('counts Aura skill types once per base skill, retaining both Vaal and base buffs', () => {
    const build = makeBuild('Arc');
    build.skills = [{ id: 'auras', label: 'Auras and buffs', enabled: true,
      gems: ['Tempest Shield', 'Vaal Discipline', 'Determination', 'Zealotry', 'Hatred', 'Herald of Ice'].map((name, index) => ({
        instanceId: String(index), gemId: getGemsForGame('poe1').find((gem) => gem.name.en === name)!.id,
        level: 20, quality: 0, enabled: true, enableGlobal1: true, enableGlobal2: true,
      })) }];
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), maxMana: 1000, maxLife: 1000 });
    expect(result.auraCountAffectingPlayer).toBe(4);
    expect(result.auras.filter((aura) => aura.isHerald)).toHaveLength(1);
    expect(result.auras.filter((aura) => /Discipline/.test(aura.gemName) && aura.appliesToPlayer)).toHaveLength(2);
    expect(result.auras.find((aura) => aura.gemName === 'Tempest Shield')?.appliesToPlayer).toBe(true);
  });

  it.each([undefined, 0, 2])('Spider uses explicitly configured stacks and defaults to zero (%s)', (stacks) => {
    const build = makeBuild('Aspect of the Spider');
    if (stacks !== undefined) build.config.rawInputs = { aspectOfTheSpiderWebStacks: stacks };
    const enemyDb = new ModDB();
    evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), enemyDb, maxMana: 1000 });
    expect(enemyDb.sum('INC', 'DamageTaken')).toBe((stacks ?? 0) * 5);
  });

  it.each([
    [{}, 3], [{ enemySizePreset: 'Small' }, 2], [{ enemySizePreset: 'Large' }, 5],
    [{ enemySizePreset: 'Huge' }, 11], [{ enemySizePreset: 'Huge', enemyRadius: 4 }, 4],
  ] as const)('Zenith overlap follows enemy radius configuration %j', (rawInputs, radius) => {
    const build = makeBuild('Molten Strike of the Zenith');
    build.skills[0]!.gems[0]!.skillPart = 6;
    build.config.rawInputs = { ...rawInputs };
    const offence = calculateBuild(build).offence;
    // No AoE modifiers: ball=9, minimum travel=2, maximum travel=25, 3 projectiles.
    const overlap = Math.min(1, (radius + 9 - 2) / (25 - 2));
    const weightedProjectiles = 0.8 * 3 + 0.2 * 9 * (3 + 5);
    expect(offence.hitDps / (offence.averageHit * offence.speed)).toBeCloseTo(overlap * weightedProjectiles, 2);
  });

  it('scales and floors Zenith minimum travel radius along with the other radii', () => {
    const build = makeBuild('Molten Strike of the Zenith', '20% reduced Area of Effect');
    build.skills[0]!.gems[0]!.skillPart = 6;
    const offence = calculateBuild(build).offence;
    const scale = Math.sqrt(0.8);
    const ball = Math.floor(9 * scale);
    const inner = Math.floor(2 * scale);
    const outer = Math.floor(25 * scale);
    const expected = (3 + ball - inner) / (outer - inner) * (0.8 * 3 + 0.2 * 9 * 8);
    expect(offence.hitDps / (offence.averageHit * offence.speed)).toBeCloseTo(expected, 2);
  });

  it('projectile speed scales Molten Strike travel distance around its deadzone, independently of ball AoE', () => {
    const build = makeBuild('Molten Strike of the Zenith', '100% increased Projectile Speed');
    build.skills[0]!.gems[0]!.skillPart = 6;
    const offence = calculateBuild(build).offence;
    const outer = (25 - 2) * 2 + 2;
    const expected = (3 + 9 - 2) / (outer - 2) * (0.8 * 3 + 0.2 * 9 * 8);
    expect(offence.hitDps / (offence.averageHit * offence.speed)).toBeCloseTo(expected, 2);
  });
});
