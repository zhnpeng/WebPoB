import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DAMAGE_TYPES, KeywordFlag, ModFlag, type Build, type GemDefinition, type Mod } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { resolveActiveMinionCount, resolvePoe2MinionProfile } from '../minionOffenceEngine.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';

const payload = JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
)) as CompactGemsPayload;
beforeAll(() => registerGemsData('poe2', payload));
const gem = (id: string) => getGemById('poe2', id)!;

function buildFor(id: string, ...supports: string[]): Build {
  const b = createEmptyBuild('poe2');
  b.id = 'synthetic-sync43';
  b.level = 90;
  b.tree.allocatedNodeIds = [];
  b.tree.weaponSet1NodeIds = [];
  b.tree.weaponSet2NodeIds = [];
  b.skills = [{ id: 'main', label: 'Synthetic skill', enabled: true,
    gems: [id, ...supports].map((gemId, i) => ({ gemId, instanceId: `gem-${i}`,
      level: i === 0 ? 20 : 1, quality: 0, enabled: true })) }];
  b.mainSkillGroupId = 'main';
  b.config = { ...b.config, enemyIsBoss: 'None', enemyArmour: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    customMods: 'Never deal Critical Hits', rawInputs: {} };
  return b;
}

function weapon(b: Build, mixed = true, amount = 100) {
  b.items.weapon = { id: 'weapon', name: 'Synthetic Mace', baseName: 'Synthetic Mace',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', physicalMin: amount, physicalMax: amount,
      attacksPerSecond: 1, critChance: 0, twoHanded: false, ...(mixed ? { elementalDamage: {
        Fire: [amount, amount], Cold: [amount, amount], Lightning: [amount, amount], Chaos: [amount, amount],
      } } : {}) } };
  b.equipped['Weapon 1'] = 'weapon';
}

function resolve(b: Build, def = gem(b.skills[0]!.gems[0]!.gemId)) {
  const group = b.skills[0]!;
  return resolveActiveSkillPartAndStats(def, group.gems[0]!, group, 20);
}

describe('PoE 2 sync43 Brutality and Furious Slam (#2774)', () => {
  it.each([
    ['poe2_brutalitysupport', 25], ['poe2_brutalitysupporttwo', 30],
  ])('%s gains from all five base types before the elemental penalty', (support, gain) => {
    const b = buildFor('poe2_playerdefault1hmace');
    weapon(b);
    const normal = calculateBuild(b).offence.damageByType;
    for (const type of DAMAGE_TYPES) expect(normal[type].average).toBeGreaterThan(0);
    b.skills[0]!.gems.push({ gemId: String(support), instanceId: 'brutality', level: 1, quality: 0, enabled: true });
    const supported = calculateBuild(b).offence.damageByType;
    // Equal 100-point packets: each contributes to the gain, including Chaos
    // and Physical itself; the three elemental packets are halved afterwards.
    expect(supported.Physical.average / normal.Physical.average).toBeCloseTo(1 + 5 * Number(gain) / 100, 2);
    for (const type of ['Fire', 'Cold', 'Lightning'] as const)
      expect(supported[type].average).toBeCloseTo(normal[type].average * 0.5, 2);
    expect(supported.Chaos.average).toBe(normal.Chaos.average);
  });

  it('keeps Brutality III physical-only, 30% more physical and 20% armour bypass', () => {
    const b = buildFor('poe2_playerdefault1hmace');
    weapon(b);
    const normal = calculateBuild(b).offence.damageByType.Physical.average;
    b.skills[0]!.gems.push({ gemId: 'poe2_brutalitysupportthree', instanceId: 'brutality',
      level: 1, quality: 0, enabled: true });
    const supported = calculateBuild(b).offence.damageByType;
    expect(supported.Physical.average).toBeCloseTo(normal * 1.3, 2);
    for (const type of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) expect(supported[type].average).toBe(0);
    b.config.enemyArmour = 10000;
    const hit = (mode: string) => {
      b.config.rawInputs = { ChanceToIgnoreEnemyPhysicalDamageReductionMode: mode };
      return calculateBuild(b).offence.averageHit;
    };
    const min = hit('MIN');
    const max = hit('MAX');
    expect(max).toBeGreaterThan(min);
    expect(hit('AVERAGE')).toBeCloseTo(min + (max - min) * 0.2, 1);
  });

  it.each([1, 2])('applies Furious Slam Q20 extra physical to part %i', part => {
    const b = buildFor('poe2_furiousslam');
    weapon(b);
    b.items.weapon!.weaponStats!.weaponType = 'Talisman';
    const inst = b.skills[0]!.gems[0]!;
    inst.statSetIndex = part;
    const q0 = calculateBuild(b).offence;
    expect(q0.damageByType.Physical.average).toBeGreaterThan(0);
    inst.quality = 20;
    const q20 = calculateBuild(b).offence;
    expect(q20.mainSkillQuality).toBe(20);
    expect(q20.damageByType.Physical.average / q0.damageByType.Physical.average).toBeCloseTo(2, 2);
    for (const type of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const)
      expect(q20.damageByType[type]).toEqual(q0.damageByType[type]);
    expect(resolve(b).partName).toBe(part === 1 ? 'Base' : 'Enraged');
  });
});

describe('PoE 2 removed stat sets (#2784)', () => {
  it.each([-2, 0, 2, 99])('resolves Toxic Domain saved index %i to Toxic Bloom with all stats', index => {
    const b = buildFor('poe2_toxicdomain');
    const first = resolve(b);
    b.skills[0]!.gems[0]!.statSetIndex = index;
    expect(resolve(b)).toEqual(first);
    expect(first.partIndex).toBe(1);
    expect(first.partName).toBe('Toxic Bloom');
    expect(first.attackDamageMultiplierPct).toBe(312);
    expect(first.compiledMods.length).toBeGreaterThan(0);
    expect(first.skillData.radius).toBe(30);
  });

  it('loads old Toxic Domain XML and keeps the calculation stable across export/import', () => {
    const b = buildFor('poe2_toxicdomain');
    weapon(b, false);
    b.items.weapon!.name = b.items.weapon!.baseName = 'Synthetic Bow';
    b.items.weapon!.weaponStats!.weaponType = 'Bow';
    b.items.weapon!.weaponStats!.twoHanded = true;
    const normal = calculateBuild(b).offence;
    expect(normal.averageHit).toBeGreaterThan(0);
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    const xml = buildToPobXml(b);
    expect(xml).toContain('statSetIndex="2"');
    const imported = xmlToBuild(xml);
    expect(resolve(imported).partIndex).toBe(1);
    expect(calculateBuild(imported).offence.damageByType).toEqual(normal.damageByType);
    const roundTrip = xmlToBuild(buildToPobXml(imported));
    expect(resolve(roundTrip)).toEqual(resolve(imported));
    expect(calculateBuild(roundTrip).offence.damageByType).toEqual(normal.damageByType);
  });

  it.each([-1, 0, 2, 200, 1.5, Number.NaN])('clamps a skill without parts at index %s without losing damage/mods', index => {
    const b = buildFor('poe2_spark');
    const def: GemDefinition = { ...gem('poe2_spark'), parts: [] };
    const normal = resolve(b, def);
    b.skills[0]!.gems[0]!.statSetIndex = index;
    const result = resolve(b, def);
    expect(result).toEqual(normal);
    expect(result.partIndex).toBe(1);
    expect(result.baseDamage.Lightning).toEqual([11, 216]);
    expect(result.compiledMods.length).toBeGreaterThan(0);
  });

  it('treats an invalid wrapper selection exactly like selecting part 1', () => {
    const b = buildFor('poe2_spark');
    const def: GemDefinition = { ...gem('poe2_spark'), parts: [
      { index: 1, name: 'Setup', spell: true },
      { index: 2, name: 'Hit', spell: true, baseDamage: { Lightning: [10, 20] } },
    ] };
    b.skills[0]!.gems[0]!.statSetIndex = 1;
    const normal = resolve(b, def);
    expect(normal.autoAdvancedPart).toBe(true);
    b.skills[0]!.gems[0]!.statSetIndex = 99;
    expect(resolve(b, def)).toEqual(normal);
  });

  it('preserves a declared legacy conditional skillPart without accepting stale stat sets', () => {
    const b = buildFor('poe2_spark');
    const def: GemDefinition = { ...gem('poe2_spark'), parts: undefined,
      compiledMods: [{ name: 'Damage', type: 'INC', value: 100, flags: 0, keywordFlags: 0,
        tags: [{ type: 'SkillPart', skillPart: 2 }] }] };
    const inst = b.skills[0]!.gems[0]!;
    inst.skillPart = 2;
    expect(resolve(b, def).partIndex).toBe(2);
    inst.skillPart = 99;
    expect(resolve(b, def).partIndex).toBe(1);
    delete inst.skillPart;
    inst.statSetIndex = 2;
    expect(resolve(b, def).partIndex).toBe(1);
    b.skills[0]!.skillPart = 2;
    expect(resolve(b, def).partIndex).toBe(1);
  });

  it('keeps gem and group selections independent, with the gem taking precedence', () => {
    const b = buildFor('poe2_spark');
    b.skills[0]!.statSetIndex = 99;
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    expect(resolve(b).partName).toBe('Cold-Infused');
    expect(resolve(b).baseDamage.Cold).toEqual([207, 310]);
    delete b.skills[0]!.gems[0]!.statSetIndex;
    expect(resolve(b).partIndex).toBe(1);
  });

  it('preserves Spark part 2 independently of a stale Charged Sparks selection', () => {
    const b = buildFor('poe2_spark', 'poe2_chargedsparkssupport');
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    b.skills[0]!.gems[1]!.statSetIndex = 2;
    const imported = xmlToBuild(buildToPobXml(b));
    // Hidden support-granted effects are not in the public gem catalogue.
    // Supply the one-set shape from 5fcafad9:Data/Skills/sup_int.lua through
    // the normal lookup contract, independently of Spark's two stat sets.
    const chargedDef: GemDefinition = { id: 'TriggeredEmpoweredSparkPlayer',
      name: { en: 'Charged Sparks', zh: '充能电球' }, category: 'active', game: 'poe2', color: 'blue',
      tags: ['projectile', 'duration'], skillTypes: ['Projectile', 'Duration', 'Triggered', 'SkillGrantedBySupport'],
      modFlags: ModFlag.Hit | ModFlag.Projectile, keywordFlags: 0, stats: [],
      baseDamage: { Lightning: [8, 144] }, baseCritChance: 9,
      parts: [{ index: 1, name: 'Base', projectile: true, baseDamage: { Lightning: [8, 144] } }] };
    const supportDef = { ...gem('poe2_chargedsparkssupport'), additionalGrantedEffectIds: [chargedDef.id] };
    const actives = enumerateGroupActiveSkills('poe2', imported.skills[0]!, id =>
      id === supportDef.id ? supportDef : id === chargedDef.id ? chargedDef : getGemById('poe2', id));
    const spark = actives.find(active => active.def.id === 'poe2_spark')!;
    const charged = actives.find(active => active.def.name.en === 'Charged Sparks')!;
    expect(spark).toBeDefined();
    expect(charged).toBeDefined();
    expect(resolveActiveSkillPartAndStats(spark.def, spark.inst, imported.skills[0]!, 20).partIndex).toBe(2);
    expect(resolveActiveSkillPartAndStats(charged.def, charged.inst, imported.skills[0]!, 20).partIndex).toBe(1);
    expect(imported.skills[0]!.gems[0]!.statSetIndex).toBe(2);
  });

  it('falls back for a stale Skeletal Sniper stat set while preserving its selected minion skill', () => {
    const b = buildFor('poe2_skeletalsniper');
    b.skills[0]!.gems[0]!.skillMinionSkill = 2;
    const normal = calculateBuild(b).offence;
    expect(normal.averageHit).toBeGreaterThan(0);
    b.skills[0]!.gems[0]!.statSetIndex = 99;
    const imported = xmlToBuild(buildToPobXml(b));
    expect(resolve(imported).partIndex).toBe(1);
    expect(imported.skills[0]!.gems[0]!.skillMinionSkill).toBe(2);
    expect(calculateBuild(imported).offence.damageByType).toEqual(normal.damageByType);
    const profile = resolvePoe2MinionProfile(imported.skills[0]!.gems[0], gem('poe2_skeletalsniper').minionBase)!;
    expect(profile.minionSkillTypes).toContain('Projectile');
    expect(profile.modFlags! & ModFlag.Melee).toBe(0);
  });
});

describe('PoE 2 skill flags and temporary minion limits (#2815)', () => {
  it('keeps Herald of Blood Explosion independent of weapon damage and weapon-scoped modifiers', () => {
    const b = buildFor('poe2_heraldofblood');
    weapon(b, false, 10);
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    const normal = calculateBuild(b).offence;
    expect(normal.damageByType.Physical.average).toBeGreaterThan(0);
    expect(resolve(b).area).toBe(true);
    expect(resolve(b).attack).toBe(true);
    weapon(b, true, 10000);
    b.items.weapon!.weaponStats!.twoHanded = true;
    b.config.customMods += '\n500% increased Physical Damage with Maces\n500% increased Damage with Two Handed Weapons';
    expect(calculateBuild(b).offence.damageByType).toEqual(normal.damageByType);
  });

  it.each(['50% increased Physical Damage', '50% increased Attack Damage', '50% increased Area Damage'])(
    'scales Herald Explosion with %s', line => {
      const b = buildFor('poe2_heraldofblood');
      weapon(b, false, 10);
      b.skills[0]!.gems[0]!.statSetIndex = 2;
      const normal = calculateBuild(b).offence.damageByType.Physical.average;
      expect(normal).toBeGreaterThan(0);
      b.config.customMods += `\n${line}`;
      expect(calculateBuild(b).offence.damageByType.Physical.average).toBeCloseTo(normal * 1.5, 1);
    });

  it('applies attack-scoped area of effect to Herald Explosion (upstream TestAttacks_spec)', () => {
    const b = buildFor('poe2_heraldofblood');
    weapon(b, false, 10);
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    const normal = calculateBuild(b).offence;
    expect(resolve(b).skillData.radius).toBe(15);
    b.config.customMods += '\n50% increased Area of Effect for Attacks';
    const scaled = calculateBuild(b).offence;
    expect(scaled.areaOfEffectMod).toBeCloseTo(normal.areaOfEffectMod! + 0.5);
    // Radius follows sqrt(area); the exported base radius must remain present.
    expect(15 * Math.sqrt(scaled.areaOfEffectMod!)).toBeGreaterThan(15 * Math.sqrt(normal.areaOfEffectMod!));
  });

  const profile = { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 200 };
  function count(id: string, bonus: number, spiritReserved?: number) {
    const db = new ModDB();
    db.addMods(parseModLine(`Temporary Minion Skills have +${bonus} to limit of Minions summoned`, 'Synthetic item', { game: 'poe2' }));
    return resolveActiveMinionCount({ game: 'poe2', gemInst: { gemId: id }, playerDb: db,
      minionDb: new ModDB(), minionBase: { ...profile, ...gem(id).minionBase }, spiritReserved });
  }

  it.each([
    ['poe2_ragingspirits', 10], ['poe2_unearth', 20], ['poe2_raisezombie', 10],
  ])('adds +N only to duration summon %s', (id, limit) => {
    expect(count(String(id), 0)).toBe(limit);
    expect(count(String(id), 3)).toBe(Number(limit) + 3);
  });

  it('keeps Raging Spirits temporary even when its trigger reserves Spirit', () => {
    expect(gem('poe2_ragingspirits').skillTypes).toEqual(expect.arrayContaining(['Duration', 'Persistent']));
    expect(count('poe2_ragingspirits', 3, 30)).toBe(13);
  });

  it('applies the temporary bonus once through calculateBuild', () => {
    const b = buildFor('poe2_ragingspirits');
    b.skills[0]!.includeInFullDps = true;
    const normal = calculateBuild(b).offence.fullDps!;
    expect(normal).toBeGreaterThan(0);
    b.config.customMods += '\nTemporary Minion Skills have +3 to limit of Minions summoned';
    expect(calculateBuild(b).offence.fullDps).toBeCloseTo(normal * 1.3, 1);
  });

  it('preserves permanent minion counts determined by Spirit', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Temporary Minion Skills have +3 to limit of Minions summoned', 'Synthetic item', { game: 'poe2' }));
    expect(resolveActiveMinionCount({ game: 'poe2', playerDb: db, minionDb: new ModDB(),
      gemInst: { gemId: 'poe2_skeletalsniper' }, minionBase: { ...profile, spiritPerMinion: 30 },
      spiritReserved: 90 })).toBe(3);
  });

  it('evaluates native BaseFlag:duration limit tags on the summoner without changing the shared database', () => {
    const db = new ModDB();
    db.addMod({ name: 'ActiveMinionLimit', type: 'BASE', value: 3,
      flags: 0, keywordFlags: KeywordFlag.Minion, source: 'Synthetic native modifier',
      tags: [{ type: 'BaseFlag', baseFlag: 'duration' }] });
    const context = structuredClone(db.getEvalContext());
    const activeCount = (id: string) => resolveActiveMinionCount({ game: 'poe2', playerDb: db,
      minionDb: new ModDB(), gemInst: { gemId: id }, minionBase: { ...profile, ...gem(id).minionBase } });
    expect(activeCount('poe2_ragingspirits')).toBe(13);
    expect(activeCount('poe2_unearth')).toBe(23);
    expect(activeCount('poe2_skeletalsniper')).toBe(1);
    expect(db.getEvalContext()).toEqual(context);
  });

  it.each(['poe2_skeletalwarrior', 'poe2_skeletalsniper', 'poe2_skeletalarsonist'])(
    'does not apply a temporary bonus to permanent %s or its duration command skills', id => {
      expect(gem(id).skillTypes).not.toContain('Duration');
      expect(count(id, 3)).toBe(count(id, 0));
    });

  it('does not mistake a non-duration summon without Persistent for a temporary minion', () => {
    const db = new ModDB();
    const mod: Mod = { name: 'ActiveMinionLimit', type: 'BASE', value: 3,
      flags: 0, keywordFlags: KeywordFlag.Minion, source: 'Synthetic item' };
    db.addMod(mod);
    const id = 'poe2_syntheticnondurationsummon';
    registerGemsData('poe2', { ...payload, gems: [...payload.gems, {
      id, en: 'Synthetic Summon', zh: '合成召唤', cat: 'active', color: 'blue', tags: ['minion'],
      stypes: ['Minion', 'CreatesMinion'],
    }] });
    try {
      expect(resolveActiveMinionCount({ game: 'poe2', playerDb: db, minionDb: new ModDB(),
        gemInst: { gemId: id }, minionBase: { ...profile, baseLimit: 2 } })).toBe(2);
    } finally {
      registerGemsData('poe2', payload);
    }
  });
});
