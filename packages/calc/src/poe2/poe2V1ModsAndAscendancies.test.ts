import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerTreeData, registerStatMatcher, type CompactStatMatcherPayload } from '@webpob/data';
import type { Build, Mod, PassiveNode, PassiveTreeData } from '@webpob/core';
import { parseModLineWithProvenance } from '../modParser.js';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { applyPreStatAscendancyMechanics } from '../ascendancyMods.js';

function data<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8')) as T;
}

describe('PoE 2 1.0 modifier coverage', () => {
  it('keeps runtime unsupported occurrences below 8.5%', () => {
    registerStatMatcher(data<CompactStatMatcherPayload>('poe2-stat-matcher'));
    const lines = data<{ nodes: { st?: string[] }[] }>('poe2-tree-1_0').nodes.flatMap(n => n.st ?? []);
    const unsupported = lines.filter(line => parseModLineWithProvenance(line, 'Tree: Coverage regression', { game: 'poe2' }).status === 'unsupported');
    console.log('Coverage', unsupported.length, lines.length, unsupported.length / lines.length * 100);
    expect(unsupported.length / lines.length).toBeLessThan(0.085);
  });
});

const parse = (line: string) => {
  const result = parseModLineWithProvenance(line, 'Regression', { game: 'poe2' });
  expect(result.status, line).toBe('matched');
  return result.mods;
};

describe('PoE 2 1.0 semantic contracts', () => {
  it.each([
    ['Withered you inflict also increases Chaos Hit Damage Taken', 'WitheredAppliesToChaosHits'],
    ['You deal no Damage over Time', 'DealNoDoT'],
    ['You can use Grenade Skills with any Main Hand Martial Weapon', 'CanUseGrenadesWithAnyMartialWeapon'],
    ['Modifiers which add a percentage of maximum Energy Shield to your Stun or Ailment Threshold add a percentage of maximum Mana to your Stun or Ailment Threshold instead', 'EsThresholdUsesManaInstead'],
    ['Your Companions use your Life Flasks when reaching Low Life', 'CompanionsUseLifeFlasksOnLowLife'],
  ])('%s emits %s', (line, name) => {
    expect(parse(line)).toContainEqual(expect.objectContaining({ name, type: 'FLAG', value: true }));
  });
  it('parses the combined keystone lines without losing their restrictions', () => {
    expect(parse('Withered you inflict also increases Chaos Hit Damage Taken\nYou deal no Damage over Time').map(m => m.name)).toEqual(['WitheredAppliesToChaosHits', 'DealNoDoT']);
    expect(parse('You can use Grenade Skills with any Main Hand Martial Weapon\nGrenade Skills require consuming 10 Mana Flask charges')).toContainEqual(expect.objectContaining({ name: 'GrenadeManaFlaskCharges', type: 'BASE', value: 10 }));
  });
  it.each(['Shade', 'Totem', 'Damageable Companion'])('retains the %s damage redirection pool', pool => {
    const line = `20% of Damage from Hits is taken from your ${pool === 'Damageable Companion' ? '' : 'nearest '}${pool}'s Life before you`;
    expect(parse(line)).toContainEqual(expect.objectContaining({ name: `DamageTakenFromNearest${pool === 'Damageable Companion' ? 'Companion' : pool}BeforeLife`, type: 'BASE', value: 20 }));
  });
  it.each([
    ['Add 8% of maximum Energy Shield to your Stun Threshold', 'StunThresholdEnergyShieldPercent', 'BASE', 8],
    ['Add 12% of maximum Energy Shield to your Ailment Threshold', 'AilmentThresholdEnergyShieldPercent', 'BASE', 12],
    ['Add 15% of maximum Energy Shield to your Freeze Threshold', 'FreezeThresholdEnergyShieldPercent', 'BASE', 15],
    ['15% increased Damage with Ambushing Skills', 'Damage', 'INC', 15],
    ['Opening Blows deal 24% increased Damage', 'Damage', 'INC', 24],
    ['Boosted Skills deal 15% increased Damage', 'Damage', 'INC', 15],
    ['Fragment Skills have 10% reduced Detonation Time', 'DetonationTime', 'INC', -10],
    ['Fragment Skills have 15% increased Freeze Buildup', 'FreezeBuildup', 'INC', 15],
    ['Fragment Skills have 8% increased Area of Effect', 'AreaOfEffect', 'INC', 8],
    ['Skills which create Fissures deal 12% increased Damage', 'Damage', 'INC', 12],
    ['Skills which create Fissures have 10% increased Duration', 'Duration', 'INC', 10],
    ['Skills used while Readied have 10% increased Critical Damage Bonus', 'CritDamageBonusInc', 'INC', 10],
    ['Invocation Spells have 50% increased Critical Damage Bonus', 'CritDamageBonusInc', 'INC', 50],
    ['Shades have 15% increased maximum Life', 'ShadeLife', 'INC', 15],
    ['15% increased Shade duration', 'ShadeDuration', 'INC', 15],
    ['12% increased damage with Shades', 'ShadeDamage', 'INC', 12],
    ['17% increased Decay inflicted', 'DecayMagnitude', 'INC', 17],
    ['12% increased Impale Magnitude', 'ImpaleEffect', 'INC', 12],
    ['You can apply +2 Maximum Impales on targets', 'ImpaleStacksMax', 'BASE', 2],
    ['15% Surpassing chance to extract an additional Impale', 'ImpaleExtractionSurpassingChance', 'BASE', 15],
    ['10% Surpassing Chance to create an additional Fissure', 'FissureSurpassingChance', 'BASE', 10],
    ['12% Surpassing Chance for Fissures to Branch an additional time', 'FissureBranchSurpassingChance', 'BASE', 12],
    ['5% Surpassing chance for Slam Skills you use yourself to cause an Aftershock', 'AftershockSurpassingChance', 'BASE', 5],
    ['8% Surpassing chance for Mace Slam Skills you use yourself to cause an Aftershock', 'AftershockSurpassingChance', 'BASE', 8],
    ['15% Surpassing chance for Shapeshift Slam Skills you use yourself to cause an Aftershock', 'AftershockSurpassingChance', 'BASE', 15],
    ['10% increased Cooldown Recovery Rate for throwing Traps', 'CooldownRecovery', 'INC', 10],
    ['Traps have 5% Surpassing Chance to Rearm', 'TrapRearmSurpassingChance', 'BASE', 5],
    ['Hazards have 15% Surpassing Chance to Rearm', 'HazardRearmSurpassingChance', 'BASE', 15],
    ['Sand Disks have 20% reduced Area of Effect', 'AreaOfEffect', 'INC', -20],
    ['5% increased Sand Disk Travel Distance', 'SandDiskTravelDistance', 'INC', 5],
    ['10% increased Jagged Ground Duration', 'JaggedGroundDuration', 'INC', 10],
    ['20% increased Skill Effect Duration for Plant Skills', 'Duration', 'INC', 20],
    ['30% increased Armour while Bleeding', 'Armour', 'INC', 30],
    ["20% increased Armour if you've consumed an Endurance Charge in the past 8 seconds", 'Armour', 'INC', 20],
    ['Critical Hits Break 25% increased Armour', 'ArmourBreak', 'INC', 25],
    ['Leech Mana 10% faster', 'ManaLeechRate', 'INC', 10],
    ['10% increased effect of Intimidate', 'IntimidateEffect', 'INC', 10],
    ['10% reduced Movement Speed Penalty while Readied', 'MovementSpeedPenaltyReadied', 'INC', -10],
    ['10% reduced Movement Speed Penalty while Blocking', 'MovementSpeedPenaltyBlocking', 'INC', -10],
    ['Skills which require Glory generate 3 Glory every 2 seconds', 'GloryGeneration', 'BASE', 1.5],
    ['12% increased Mana Cost Efficiency of Skills used by Totems', 'ManaCostEfficiency', 'INC', 12],
    ['Martial Weapons have 30% reduced Attribute Requirements', 'MartialWeaponAttributeRequirements', 'INC', -30],
    ['20% reduced additional Life Loss from Corrupted Blood', 'CorruptedBloodLifeLoss', 'INC', -20],
    ['Poisons you inflict deal Damage 30% faster', 'PoisonFaster', 'INC', 30],
    ['30% increased Cooldown Recovery Rate', 'CooldownRecovery', 'INC', 30],
    ['Projectiles have 25% increased Critical Damage Bonus against Enemies further than 6m', 'CritDamageBonusInc', 'INC', 25],
    ['Projectiles have 50% increased Critical Damage Bonus against Enemies within 2m', 'CritDamageBonusInc', 'INC', 50],
  ])('captures %s', (line, name, type, value) => {
    expect(parse(line)).toContainEqual(expect.objectContaining({ name, type, value }));
  });
  it('scales piercing from PiercedCount, without granting unconditional damage', () => {
    const mods = parse('Projectiles deal 10% increased Damage for each time they have pierced');
    expect(mods[0]?.tags).toContainEqual({ type: 'PerStat', stat: 'PiercedCount', div: 1 });
  });
  it('evaluates projectile critical damage bonus distance thresholds via EnemyDistanceLe / EnemyDistanceGt', () => {
    const within = parse('Projectiles have 50% increased Critical Damage Bonus against Enemies within 2m');
    const beyond = parse('Projectiles have 25% increased Critical Damage Bonus against Enemies further than 6m');
    expect(within[0]?.tags).toContainEqual({ type: 'Condition', var: 'EnemyDistanceLe:20' });
    expect(beyond[0]?.tags).toContainEqual({ type: 'Condition', var: 'EnemyDistanceGt:60' });

    const sample = createSamplePoe2Build();
    const runAtDistance = (customMods: string, enemyDistance: number) =>
      calculateBuild({
        ...sample,
        config: { ...sample.config, customMods, rawInputs: { ...sample.config.rawInputs, enemyDistance } },
      }).offence.critMultiplier;

    const baseNear = runAtDistance('', 10);
    const baseFar = runAtDistance('', 70);
    const withinLine = 'Projectiles have 50% increased Critical Damage Bonus against Enemies within 2m';
    const beyondLine = 'Projectiles have 25% increased Critical Damage Bonus against Enemies further than 6m';

    expect(runAtDistance(withinLine, 10)).toBeGreaterThan(baseNear);
    expect(runAtDistance(withinLine, 70)).toBe(baseFar);
    expect(runAtDistance(beyondLine, 70)).toBeGreaterThan(baseFar);
    expect(runAtDistance(beyondLine, 10)).toBe(baseNear);
  });
  it('does not activate conditional or skill-specific effects globally', () => {
    const db = new ModDB();
    db.addMods(parse('30% increased Armour while Bleeding'));
    expect(db.sum('INC', 'Armour')).toBe(0);
    db.setCondition('Bleeding', true);
    expect(db.sum('INC', 'Armour')).toBe(30);
    db.addMods(parse('Fragment Skills deal 10% increased Damage'));
    expect(db.sum('INC', 'Damage')).toBe(0);
  });
  it('leaves unrelated and malformed descriptions unsupported', () => {
    for (const line of ['Shades have 15% increased maximum Mana', 'Add 8% of maximum Mana to your Unknown Threshold', 'Boosted Skills have 8% increased Unknown Property']) {
      expect(parseModLineWithProvenance(line, 'Regression', { game: 'poe2' }).status).toBe('unsupported');
    }
  });
});

type TreeNode = { id: number; en: string; asc?: string; st?: string[] };
function notableBuild(name: string): { build: Build; node: PassiveNode } {
  const raw = data<{ nodes: TreeNode[] }>('poe2-tree-1_0').nodes.find(n => n.en === name)!;
  const node: PassiveNode = { id: raw.id, kind: 'notable', name: { en: name, zh: name }, stats: raw.st ?? [], adjacent: [], x: 0, y: 0, ascendancyId: raw.asc };
  const tree: PassiveTreeData = { game: 'poe2', version: `v1-regression-${raw.id}`, nodes: { [raw.id]: node }, classStartNodeIds: {} };
  registerTreeData(tree);
  const sample = createSamplePoe2Build();
  return { node, build: { ...sample, ascendancyId: raw.asc ?? '', items: {}, equipped: {}, config: { ...sample.config, enemyIsBoss: 'Guardian' }, tree: { ...sample.tree, treeVersion: tree.version, allocatedNodeIds: [raw.id], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} } } };
}

describe('PoE 2 1.0 notable build collection', () => {
  it.each([
    ["Reaper's Touch", 'Damage', 'MORE', 15],
    ['Lethal Venom', 'PoisonFaster', 'INC', 30],
    ['Dark Fortune', 'DarknessRegen', 'BASE', 3],
    ['Expert Planning', 'CooldownRecovery', 'INC', 30],
    ['Leave No Trace', 'Damage', 'MORE', 20],
    ['Stolen Sight', 'EnemyCritChance', 'INC', -30],
    ['Perfect Crime', 'DamageTakenFromNearestShadeBeforeLife', 'BASE', 20],
    ["Target: Cadigan's Forge", 'RunicWard', 'BASE', 1],
    ['Lead the Crusade', 'GloryGeneration', 'BASE', 1.5],
    ['Honourbound', 'ValourPerGloryConsumed', 'BASE', 0.4],
    ['Righteous Bastion', 'GuardFromDamageBlocked', 'BASE', 25],
  ])('%s is collected exactly once in a calculated build', (name, stat, type, value) => {
    const { build, node } = notableBuild(name);
    const output = calculateBuild(build);
    expect(output.game).toBe('poe2');
    expect(Number.isFinite(output.defence.life)).toBe(true);
    // The same text as custom modifiers must produce the same final calculation:
    // allocating a named notable must never inject a second copy of its stats.
    const reference = calculateBuild({ ...build, tree: { ...build.tree, allocatedNodeIds: [] }, config: { ...build.config, customMods: node.stats.join('\n') } });
    expect(output.offence).toEqual(reference.offence);
    expect(output.defence).toEqual(reference.defence);
    const { db } = runCalcSetup(build);
    const matching = () => [...db.entriesByPrefix(stat)].flatMap(([key, mods]) => key === stat ? mods : []).filter(m => m.type === type && m.value === value);
    expect(matching()).toHaveLength(1);
    applyPreStatAscendancyMechanics({ game: 'poe2', db, allocatedNodes: [node], config: build.config });
    expect(matching()).toHaveLength(1);
  });
  it('keeps Expert Planning extra uses restricted to non-instant cooldown skills', () => {
    const { db } = runCalcSetup(notableBuild('Expert Planning').build);
    expect(db.sum('BASE', 'AdditionalCooldownUses')).toBe(0);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Cooldown: true } });
    expect(db.sum('BASE', 'AdditionalCooldownUses')).toBe(1);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Cooldown: true, Instant: true } });
    expect(db.sum('BASE', 'AdditionalCooldownUses')).toBe(0);
    expect(db.sum('INC', 'CooldownRecovery')).toBe(30);
  });
  it('uses local body armour defences with separate integer rounding for Cadigan', () => {
    const { db } = runCalcSetup(notableBuild("Target: Cadigan's Forge").build);
    db.setStat('BodyArmourArmour', 103);
    db.setStat('BodyArmourEvasion', 104);
    db.setStat('BodyArmourES', 109);
    expect(db.sum('BASE', 'RunicWard')).toBe(Math.floor(207 / 5) + 2 * Math.floor(109 / 5));
    db.addMod({ name: 'Armour', type: 'INC', value: 100, flags: 0, keywordFlags: 0, source: 'Regression' } satisfies Mod);
    expect(db.sum('BASE', 'RunicWard')).toBe(83);
  });
});
