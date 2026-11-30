import { describe, expect, it } from 'vitest';
import { DAMAGE_TYPES, KeywordFlag, ModFlag, type CompiledGemMod, type DamageType, type GameId, type GemDefinition } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { computeAuthenticAilmentAndSkillDots, computeMinionGroupOffence, injectCompiledGemMods } from './skillActorRuntime.js';
import { buildPoe2ConversionMatrix, convertDamage, DMG_BIT, type DamageConversionInput, type DamagePackets } from './damageConversion.js';

const amounts = (type: DamageType, amount = 100) => ({ Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0, [type]: amount });
const sumStats = (stats: Record<string, number>) => (names: string | string[]) =>
  (typeof names === 'string' ? [names] : names).reduce((sum, name) => sum + (stats[name] ?? 0), 0);
function run(game: GameId, stats: Record<string, number>, from: DamageType = 'Physical', options: Partial<DamageConversionInput> = {}) {
  return convertDamage({ game, baseMin: amounts(from), baseMax: amounts(from, 200), sum: sumStats(stats), ...options });
}
const total = (packets: DamagePackets, type: DamageType) => [...packets[type].values()].reduce((sum, [min]) => sum + min, 0);
const totals = (packets: DamagePackets) => Object.fromEntries(DAMAGE_TYPES.map(type => [type, total(packets, type)]));

describe('per-game conversion kernel (upstream two-step matrix)', () => {
  it('does not chain global PoE 2 conversions', () => {
    expect(totals(run('poe2', { PhysicalDamageConvertToLightning: 50, LightningDamageConvertToCold: 100 }).packets))
      .toEqual({ Physical: 50, Lightning: 50, Cold: 0, Fire: 0, Chaos: 0 });
  });
  it('composes skill conversion with exactly one global conversion', () => {
    expect(totals(run('poe2', { SkillPhysicalDamageConvertToLightning: 50, LightningDamageConvertToCold: 100 }).packets))
      .toEqual({ Physical: 50, Lightning: 0, Cold: 50, Fire: 0, Chaos: 0 });
  });
  it('accumulates overlapping destinations independently of PoB hash iteration order', () => {
    expect(totals(run('poe2', { SkillPhysicalDamageConvertToLightning: 80,
      PhysicalDamageConvertToLightning: 100, LightningDamageConvertToCold: 100 }).packets))
      .toEqual({ Physical: 0, Lightning: 20, Cold: 80, Fire: 0, Chaos: 0 });
  });
  it('queries broad PoE 1 conversion buckets and rounds each destination to whole percent', () => {
    expect(total(run('poe1', { ElementalDamageConvertToChaos: 100 }, 'Fire').packets, 'Chaos')).toBe(100);
    expect(total(run('poe1', { NonChaosDamageConvertToCold: 100 }).packets, 'Cold')).toBe(100);
    const rounded = run('poe1', { PhysicalDamageConvertToLightning: 33.33,
      PhysicalDamageConvertToCold: 33.33, PhysicalDamageConvertToFire: 33.33 }).packets;
    expect(total(rounded, 'Physical')).toBeCloseTo(1, 12);
    expect(total(rounded, 'Lightning')).toBe(33); expect(total(rounded, 'Cold')).toBe(33); expect(total(rounded, 'Fire')).toBe(33);
  });
  it('never feeds elemental gains back into their own destination', () => {
    const result = run('poe1', { ElementalDamageGainAsFire: 100 }, 'Lightning');
    expect(total(result.packets, 'Lightning')).toBe(100);
    expect(total(result.packets, 'Fire')).toBe(100);
  });
  it('applies non-chaos gains at every PoE 1 stage without requiring Cast on Crit', () => {
    const result = run('poe1', { ElementalDamageGainAsFire: 50, NonChaosDamageGainAsChaos: 20 }, 'Lightning', { castOnCrit: false });
    expect(total(result.packets, 'Fire')).toBe(50);
    expect(total(result.packets, 'Chaos')).toBe(30);
  });
  it('takes backwards elemental gains from a frozen post-chain snapshot', () => {
    const result = run('poe1', { ElementalDamageGainAsLightning: 100, ElementalDamageGainAsCold: 100 }, 'Fire');
    expect(totals(result.packets)).toEqual({ Physical: 0, Lightning: 100, Cold: 100, Fire: 100, Chaos: 0 });
  });
  it('preserves PoE 1 chaining and all source history bits', () => {
    const { packets } = run('poe1', { PhysicalDamageConvertToLightning: 50, LightningDamageConvertToCold: 100 });
    expect(total(packets, 'Physical')).toBe(50);
    expect(total(packets, 'Cold')).toBe(50);
    expect([...packets.Cold.keys()]).toEqual([DMG_BIT.Physical | DMG_BIT.Lightning | DMG_BIT.Cold]);
  });
  it.each(DAMAGE_TYPES.flatMap(from => DAMAGE_TYPES.filter(to => to !== from).map(to => [from, to] as const)))
  ('allows any PoE 2 direction %s -> %s without retaining the source mask', (from, to) => {
    const { packets } = run('poe2', { [`${from}DamageConvertTo${to}`]: 60 }, from);
    expect(total(packets, from)).toBe(40);
    expect(total(packets, to)).toBe(60);
    expect([...packets[to].keys()]).toEqual([DMG_BIT[to]]);
  });
  it('scales each stage independently above 100%', () => {
    const row = buildPoe2ConversionMatrix(sumStats({ SkillPhysicalDamageConvertToLightning: 70,
      SkillPhysicalDamageConvertToCold: 70, LightningDamageConvertToFire: 70, LightningDamageConvertToChaos: 70 })).Physical;
    expect(row).toEqual({ Physical: 0, Lightning: 0, Cold: 0.5, Fire: 0.25, Chaos: 0.25, mult: 0 });
    expect(buildPoe2ConversionMatrix(sumStats({ PhysicalDamageConvertToFire: 70, PhysicalDamageConvertToCold: 70 })).Physical)
      .toEqual({ Physical: 0, Lightning: 0, Cold: 0.5, Fire: 0.5, Chaos: 0, mult: 0 });
  });
  it('rounds destinations half up to whole percent and recomputes remainder', () => {
    const row = buildPoe2ConversionMatrix(sumStats({ PhysicalDamageConvertToLightning: 33.33,
      PhysicalDamageConvertToCold: 33.33, PhysicalDamageConvertToFire: 33.33 })).Physical;
    expect(row.Lightning).toBe(0.33); expect(row.Cold).toBe(0.33); expect(row.Fire).toBe(0.33);
    expect(row.mult).toBeCloseTo(0.01);
    expect(buildPoe2ConversionMatrix(sumStats({ PhysicalDamageConvertToCold: 33.5 })).Physical.Cold).toBe(0.34);
  });
  it('applies generic, elemental and non-chaos conversion buckets to eligible source types', () => {
    const matrix = buildPoe2ConversionMatrix(sumStats({ DamageConvertToCold: 10,
      ElementalDamageConvertToChaos: 20, NonChaosDamageConvertToFire: 30 }));
    expect(matrix.Physical).toMatchObject({ Cold: 0.1, Fire: 0.3, Chaos: 0, mult: 0.6 });
    expect(matrix.Lightning).toMatchObject({ Cold: 0.1, Fire: 0.3, Chaos: 0.2, mult: 0.4 });
    expect(matrix.Chaos).toMatchObject({ Cold: 0.1, Fire: 0, mult: 0.9 });
  });
  it('converts a frozen skill snapshot simultaneously even when converted destinations overlap', () => {
    const result = run('poe2', { SkillPhysicalDamageConvertToCold: 50, PhysicalDamageConvertToCold: 100, ColdDamageConvertToFire: 100 });
    expect(totals(result.packets)).toEqual({ Physical: 0, Lightning: 0, Cold: 50, Fire: 50, Chaos: 0 });
  });
  it('supports skill generic conversion and conversion returning to the original type', () => {
    expect(total(run('poe2', { SkillDamageConvertToLightning: 50, LightningDamageConvertToPhysical: 100 }).packets, 'Physical')).toBe(100);
  });
  it('never converts or re-gains post-conversion gains', () => {
    const result = run('poe2', { PhysicalDamageConvertToLightning: 100, LightningDamageGainAsCold: 50,
      ColdDamageConvertToFire: 100, ColdDamageGainAsChaos: 100 });
    expect(total(result.packets, 'Lightning')).toBe(100);
    expect(totals(result.poe2GainPackets)).toEqual({ Physical: 0, Lightning: 0, Cold: 50, Fire: 0, Chaos: 0 });
  });
  it('uses post-conversion types for elemental/non-chaos/skill gains and DamageAs aliases', () => {
    const result = run('poe2', { ElementalDamageConvertToChaos: 50, ElementalDamageGainAsCold: 20,
      NonChaosDamageGainAsCold: 30, SkillElementalDamageGainAsCold: 10, SkillNonChaosDamageGainAsCold: 10,
      DamageGainAsCold: 10, SkillDamageGainAsCold: 10, FireDamageAsCold: 10, ChaosDamageAsCold: 20 }, 'Fire');
    // Fire 50 * 100%; Chaos 50 * (10% generic + 10% skill generic + 20% chaos alias).
    expect(total(result.poe2GainPackets, 'Cold')).toBe(70);
    expect([...result.poe2GainPackets.Cold.keys()]).toEqual([DMG_BIT.Cold]);
  });
  it('clamps global and skill gain sums separately and redirects all Embitter gains to Cold', () => {
    const result = run('poe2', { DamageGainAsFire: -20, SkillDamageGainAsFire: 30,
      DamageGainAsChaos: 10, DamageGainAsCold: 5 }, 'Physical', { damageGainIsOnlyCold: true });
    expect(totals(result.poe2GainPackets)).toEqual({ Physical: 0, Lightning: 0, Cold: 45, Fire: 0, Chaos: 0 });
  });
  it('preserves PoE 1 skill priority and Cast on Crit extra chaos', () => {
    const result = run('poe1', { SkillPhysicalDamageConvertToCold: 75, PhysicalDamageConvertToLightning: 100,
      NonChaosDamageGainAsChaos: 10 }, 'Physical', { castOnCrit: true });
    expect(total(result.packets, 'Lightning')).toBe(25);
    expect(total(result.packets, 'Cold')).toBe(75);
    expect(total(result.packets, 'Chaos')).toBe(20);
  });
  it('keeps PoE 1 gains in the directional chain and supports Embitter', () => {
    const result = run('poe1', { PhysicalDamageGainAsLightning: 50, LightningDamageConvertToCold: 100 });
    expect(total(result.packets, 'Cold')).toBe(50);
    expect(total(run('poe1', { PhysicalDamageGainAsFire: 50 }, 'Physical', { damageGainIsOnlyCold: true }).packets, 'Cold')).toBe(50);
  });
  it('does not mutate base ranges and returns independent maps', () => {
    const baseMin = amounts('Physical'); const baseMax = amounts('Physical', 200);
    const input = { game: 'poe2' as const, baseMin, baseMax, sum: sumStats({ PhysicalDamageConvertToCold: 50 }) };
    const first = convertDamage(input); first.packets.Cold.clear();
    expect(total(convertDamage(input).packets, 'Cold')).toBe(50);
    expect(baseMin.Physical).toBe(100); expect(baseMax.Physical).toBe(200);
    expect(convertDamage(input).packets.Cold.get(DMG_BIT.Cold)).toEqual([50, 100]);
  });
});

function spell(game: GameId, from: DamageType, mods: CompiledGemMod[] = []) {
  const original = getGemsForGame(game);
  const gem: GemDefinition = { id: `${game}_conversion_probe`, name: { en: 'Conversion Probe', zh: '转换测试' },
    game, category: 'active', color: 'white', tags: ['Spell', 'Hit'], modFlags: ModFlag.Spell, keywordFlags: 0,
    baseDamage: { [from]: [100, 100] }, castTime: 1, baseCritChance: 0, stats: [], qualityStats: [], compiledMods: mods };
  setRegisteredGems(game, [...original, gem]);
  try {
    const build = createEmptyBuild(game); build.level = 1; build.ascendancyId = 'None';
    build.config = { ...build.config, enemyIsBoss: 'None', enemyFireResist: 0, enemyColdResist: 0,
      enemyLightningResist: 0, enemyChaosResist: 0, enemyArmour: 0, enemyEvasion: 0, enemyShocked: false };
    build.skills = [{ id: 'main', label: '', enabled: true, gems: [{ instanceId: 'probe', gemId: gem.id, enabled: true, level: 20, quality: 0 }] }];
    build.mainSkillGroupId = 'main';
    return calculateBuild(build).offence.damageByType;
  } finally { setRegisteredGems(game, original); }
}
const mod = (name: string, value: number, type: 'BASE' | 'INC' = 'BASE'): CompiledGemMod => ({ name, value, type, flags: 0, keywordFlags: 0 });

describe('calculateBuild conversion integration', () => {
  it('globally converts once in PoE 2 but chains in PoE 1', () => {
    const mods = [mod('PhysicalDamageConvertToLightning', 50), mod('LightningDamageConvertToCold', 100)];
    const poe2 = spell('poe2', 'Physical', mods), poe1 = spell('poe1', 'Physical', mods);
    expect(poe2.Physical.average).toBe(50); expect(poe2.Lightning.average).toBe(50); expect(poe2.Cold.average).toBe(0);
    expect(poe1.Physical.average).toBe(50); expect(poe1.Lightning.average).toBe(0); expect(poe1.Cold.average).toBe(50);
  });
  it('composes skill then global conversion in PoE 2', () => {
    const result = spell('poe2', 'Physical', [mod('SkillPhysicalDamageConvertToLightning', 50), mod('LightningDamageConvertToCold', 100)]);
    expect(result.Physical.average).toBe(50); expect(result.Cold.average).toBe(50); expect(result.Lightning.average).toBe(0);
  });
  it('applies increases only to the final PoE 2 damage type on reverse conversion', () => {
    const result = spell('poe2', 'Fire', [mod('FireDamageConvertToCold', 60), mod('FireDamage', 100, 'INC'), mod('ColdDamage', 200, 'INC')]);
    expect(result.Fire.average).toBe(80); expect(result.Cold.average).toBe(180);
  });
  it('applies each inherited PoE 1 increase once to a chained packet', () => {
    const result = spell('poe1', 'Physical', [mod('PhysicalDamageConvertToLightning', 100), mod('LightningDamageConvertToCold', 100),
      mod('PhysicalDamage', 100, 'INC'), mod('LightningDamage', 100, 'INC'), mod('ColdDamage', 100, 'INC')]);
    expect(result.Cold.average).toBe(400);
  });
  it('isolates PoE 2 post-conversion gains from further conversion and gain', () => {
    const result = spell('poe2', 'Physical', [mod('PhysicalDamageConvertToLightning', 100), mod('LightningDamageGainAsCold', 50),
      mod('ColdDamageConvertToFire', 100), mod('ColdDamageGainAsChaos', 100)]);
    expect(result.Lightning.average).toBe(100); expect(result.Cold.average).toBe(50);
    expect(result.Fire.average).toBe(0); expect(result.Chaos.average).toBe(0);
  });
  it('applies PoE 2 Avatar of Fire once, then suppresses non-fire damage', () => {
    const result = spell('poe2', 'Chaos', [mod('ChaosDamageConvertToFire', 75),
      { name: 'DealNoNonFire', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 }]);
    expect(result.Fire.average).toBe(75); expect(result.Chaos.average).toBe(0);
  });
});

describe('canonical compiled modifiers and dependent actor readers', () => {
  const minion = (stats: Record<string, number>, from: DamageType = 'Physical', conversions = {}) => {
    const minionDb = new ModDB();
    for (const [name, value] of Object.entries(stats)) minionDb.addMod({ ...mod(name, value), source: 'Minion conversion regression' });
    return computeMinionGroupOffence({ game: 'poe2', minionDb, enemyDb: new ModDB(),
      minionBase: { physicalMin: from === 'Physical' ? 100 : 0, physicalMax: from === 'Physical' ? 100 : 0,
        baseDamage: from === 'Physical' ? {} : { [from]: [100, 100] }, conversions,
        attacksPerSecond: 1, critChance: 0, critMultiplier: 130, baseLimit: 1 },
      enemyConfig: { enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0, enemyLightningResist: 0, enemyColdResist: 0, enemyChaosResist: 0 },
    }).perMinion.damageByType;
  };
  it('does not chain PoE 2 minion global conversion', () => {
    const result = minion({ PhysicalDamageConvertToLightning: 50, LightningDamageConvertToCold: 100 });
    expect(result.Physical.average).toBe(50); expect(result.Lightning.average).toBe(50); expect(result.Cold.average).toBe(0);
  });
  it('uses innate minion conversion as the skill stage', () => {
    const result = minion({ LightningDamageConvertToCold: 100 }, 'Physical', { PhysicalToLightning: 50 });
    expect(result.Physical.average).toBe(50); expect(result.Cold.average).toBe(50); expect(result.Lightning.average).toBe(0);
  });
  it('supports reverse minion conversion and isolates gains from conversion and other gains', () => {
    const result = minion({ ChaosDamageConvertToFire: 100, FireDamageGainAsCold: 50,
      ColdDamageConvertToLightning: 100, ColdDamageGainAsChaos: 100 }, 'Chaos');
    expect(result.Fire.average).toBe(100); expect(result.Cold.average).toBe(50);
    expect(result.Lightning.average).toBe(0); expect(result.Chaos.average).toBe(0);
  });
  it('preserves skill conversion priority when competing compiled skill/global mods enter the player bus', () => {
    const result = spell('poe1', 'Physical', [mod('SkillPhysicalDamageConvertToCold', 75), mod('PhysicalDamageConvertToLightning', 100)]);
    expect(result.Cold.average).toBe(75); expect(result.Lightning.average).toBe(25);
  });
  it('keeps compiled skill conversion and gain names distinct during injection', () => {
    const db = new ModDB();
    injectCompiledGemMods(db, new ModDB(), new ModDB(),
      [mod('SkillPhysicalDamageConvertToLightning', 50), mod('SkillPhysicalDamageGainAsFire', 25)], 'Synthetic support');
    expect(db.sum('BASE', 'SkillPhysicalDamageConvertToLightning')).toBe(50);
    expect(db.sum('BASE', 'PhysicalDamageConvertToLightning')).toBe(0);
    expect(db.sum('BASE', 'SkillPhysicalDamageGainAsFire')).toBe(25);
    expect(db.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(0);
  });
  it('reads compiled skill conversion and extra gains on the minion bus', () => {
    const minionDb = new ModDB();
    injectCompiledGemMods(new ModDB(), new ModDB(), minionDb,
      [mod('SkillPhysicalDamageConvertToLightning', 50), mod('SkillPhysicalDamageGainAsFire', 25),
        mod('SkillDamageGainAsCold', 20)].map(m => ({ ...m, target: 'minion' as const })), 'Synthetic support');
    const result = computeMinionGroupOffence({ game: 'poe1', minionDb, enemyDb: new ModDB(),
      minionBase: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 130, baseLimit: 1 },
      enemyConfig: { enemyArmour: 0, enemyEvasion: 0, enemyLightningResist: 0, enemyFireResist: 0, enemyColdResist: 0 } });
    expect(result.perMinion.damageByType.Physical.average).toBe(50);
    expect(result.perMinion.damageByType.Lightning.average).toBe(50);
    expect(result.perMinion.damageByType.Fire.average).toBe(25);
    expect(result.perMinion.damageByType.Cold.average).toBe(25);
  });
  it('reads skill conversion history for PoE 1 ignite ancestor scaling', () => {
    const evaluate = (prefix: string) => {
      const skillDb = new ModDB();
      for (const m of [mod(`${prefix}LightningDamageConvertToCold`, 100), mod(`${prefix}ColdDamageGainAsFire`, 50),
        mod('IgniteChance', 100), mod('LightningDamage', 100, 'INC'), mod('ColdDamage', 100, 'INC')]) {
        skillDb.addMod({ ...m, source: 'Synthetic ignite' });
      }
      return computeAuthenticAilmentAndSkillDots({ game: 'poe1', skillDb, enemyDb: new ModDB(),
        baseDamageByType: { Fire: 100 }, flags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Lightning,
        speed: 1, hitChancePct: 100, enemyConfig: { enemyFireResist: 0 } }).ignite.singleStackDps;
    };
    expect(evaluate('Skill')).toBeGreaterThan(0);
    expect(evaluate('Skill')).toBe(evaluate(''));
  });
});
