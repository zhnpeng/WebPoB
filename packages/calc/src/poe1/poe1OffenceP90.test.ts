import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type CompiledGemMod, type Item, type PassiveTreeData } from '@webpob/core';
import { createSamplePoe1Build, getGemById, registerGemsData, registerClusterNotables, registerTreeData } from '@webpob/data';
import { calculateBuild, parseModLine } from '../index.js';
import { xmlToBuild } from '@webpob/codec';
import { evaluateActiveFlasks } from '../equipmentAndFlasks.js';
import { ModDB } from '../modDb.js';
import { evaluateAllocatedClusterJewels } from '../clusterAndReservation.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { applyPoolConversionsAndKeystones } from '../uniqueMechanicsRuntime.js';
import { computeTriggeredSkillRate } from '../skillActorRuntime.js';
import { evaluateRadiusAndDistanceJewels, collectAllocatedAnointNodes } from '../jewelAndTreeSetup.js';

const spell = (id: string, mods: CompiledGemMod[] = [], extra = {}) => ({
  id, en: id, cat: 'active' as const, color: 'blue' as const,
  tags: ['spell'], stypes: ['Spell', 'Damage'], ct: 1, cc: 0,
  bd: { Physical: [100, 100] as [number, number] },
  cmods: mods.map(mod => ({ n: mod.name, t: mod.type, v: mod.value, f: mod.flags, tags: mod.tags })), ...extra,
});

describe('PoE 1 branch reconciliation mechanisms', () => {
  beforeAll(() => {
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
    const gems = JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8'));
    registerGemsData('poe1', { ...gems, gems: [...gems.gems,
      spell('r4_fire', [], { bd: { Fire: [100, 100] } }),
      spell('r4_attack', [], { tags: ['attack'], stypes: ['Attack', 'Damage'], bd: {}, am: 100, de: 100 }),
    ] });
    registerClusterNotables(JSON.parse(fs.readFileSync(new URL('poe1-clusters.json', data), 'utf8')));
  });

  function fixture(gemId = 'r4_attack', customMods = ''): Build {
    const build = buildFor(gemId, customMods);
    build.ascendancyId = 'None';
    build.config.enemyShocked = false;
    build.config.shockValue = 0;
    const weapon: Item = { id: 'r4-weapon', name: 'Synthetic Sword', baseName: 'Synthetic Sword',
      rarity: 'RARE', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1,
        critChance: 0, weaponType: 'Sword', twoHanded: false } };
    build.items[weapon.id] = weapon;
    build.equipped['Weapon 1'] = weapon.id;
    return build;
  }

  it('applies custom nearby Scorch once across the shared and skill-specific enemy buses', () => {
    const plain = calculateBuild(fixture('r4_fire')).offence;
    const scorched = calculateBuild(fixture('r4_fire', 'Nearby Enemies are Scorched')).offence;
    expect(scorched.averageHit / plain.averageHit).toBeCloseTo(1.1, 4);
  });

  it('grants a unique cluster notable once when its Adds fallback also resolves', () => {
    registerTreeData({ game: 'poe1', version: 'r4-cluster', classStartNodeIds: { Witch: 1 }, nodes: {
      1: { id: 1, name: { en: 'Synthetic Socket', zh: '合成插槽' }, kind: 'jewel',
        x: 0, y: 0, group: 0, orbit: 0, stats: [], adjacent: [] },
    } });
    const plain = fixture('r4_fire');
    plain.tree.treeVersion = 'r4-cluster';
    plain.tree.allocatedNodeIds = [1];
    plain.config.rawInputs = { multiplierStationarySeconds: 3 };
    const baseline = calculateBuild(plain).offence;
    plain.items.affinity = { id: 'affinity', name: 'Natural Affinity', baseName: 'Small Cluster Jewel',
      rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: ["Adds Nature's Patience"] };
    plain.tree.socketedJewels = { 1: 'affinity' };
    expect(calculateBuild(plain).offence.averageHit / baseline.averageHit).toBeCloseTo(1.12, 4);
  });

  it('requires an enabled matching flask for imported charge-consumption configuration', () => {
    const build = fixture('r4_attack', 'If Amethyst Flask Charges are consumed, 50% of Physical Damage as Extra Chaos Damage');
    build.config.rawInputs = { conditionHaveAmethystFlask: true };
    const baseline = calculateBuild(build).offence;
    build.items.flask = { id: 'flask', name: 'Synthetic Flask', baseName: 'Amethyst Flask',
      rarity: 'MAGIC', slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    build.equipped['Flask 1'] = 'flask';
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
    build.activeFlaskSlots = { 'Flask 1': true };
    expect(calculateBuild(build).offence.averageHit / baseline.averageHit).toBeCloseTo(1.5, 4);
  });

  it('groups flask buffs by their complete global modifier list', () => {
    const build = fixture();
    for (const [id, baseName, crit] of [['diamond', 'Diamond Flask', 52], ['silver', 'Silver Flask', 49]] as const) {
      build.items[id] = { id, name: `Synthetic ${baseName}`, baseName,
        rarity: 'MAGIC', slotType: 'Flask 1', quality: 0, implicits: [],
        explicits: [`${crit}% increased Critical Strike Chance during Effect`] };
    }
    build.equipped['Flask 1'] = 'diamond';
    build.equipped['Flask 2'] = 'silver';
    build.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': true };
    expect(evaluateActiveFlasks(build).modLines).not.toContain('49% increased Critical Strike Chance');
    build.items.silver!.explicits.unshift('25% chance to gain a Flask Charge when you deal a Critical Strike');
    const lines = evaluateActiveFlasks(build).modLines;
    expect(lines).toContain('52% increased Critical Strike Chance');
    expect(lines).toContain('49% increased Critical Strike Chance');
  });

  it('requires explicit minion full life for Renewal double damage', () => {
    const jewel: Item = { id: 'renewal', name: 'Synthetic Renewal', baseName: 'Small Cluster Jewel',
      rarity: 'RARE', slotType: 'Any', quality: 0, implicits: [],
      explicits: ['Adds 2 Passive Skills', '1 Added Passive Skill is Renewal'] };
    const result = evaluateAllocatedClusterJewels([{ nodeId: 1, jewel }], [1], () => ({
      en: 'Renewal', st: ['Minions have 5% chance to deal Double Damage while they are on Full Life'],
    }));
    const db = new ModDB();
    db.addMods(result.mods);
    expect(db.sum('BASE', 'MinionDoubleDamageChance')).toBe(0);
    db.setCondition('MinionFullLife', true);
    expect(db.sum('BASE', 'MinionDoubleDamageChance')).toBe(5);
  });

  it('does not invent shock magnitude for a minion main skill', () => {
    const plain = fixture('poe1_animateguardian');
    plain.skills[0]!.gems[0]!.skillMinion = 'AnimatedArmour';
    const baseline = calculateBuild(plain).offence;
    plain.config.enemyShocked = true;
    plain.config.shockValue = 0;
    plain.config.rawInputs = { conditionEnemyShocked: true };
    expect(calculateBuild(plain).offence.totalDps).toBe(baseline.totalDps);
    plain.config.shockValue = 20;
    expect(calculateBuild(plain).offence.totalDps / baseline.totalDps).toBeCloseTo(1.2, 3);
  });

  it('applies recent-warcry Onslaught to both attack and cast increases inherited by Wilma', () => {
    const build = fixture('r4_attack', 'Increases and Reductions to Cast Speed apply to Attack Speed');
    build.config.rawInputs = { conditionUsedWarcryRecently: false };
    const baseline = calculateBuild(build).offence.speed;
    build.config.customMods += '\nWhen you Warcry, you and nearby Allies gain Onslaught for 4 seconds';
    expect(calculateBuild(build).offence.speed).toBe(baseline);
    build.config.rawInputs.conditionUsedWarcryRecently = true;
    expect(calculateBuild(build).offence.speed / baseline).toBeCloseTo(1.4, 2);
  });

  it('applies Iron Flask effect and Alchemists Genius before the flask grants Ward', () => {
    const build = fixture('r4_fire');
    build.items.effect = { id: 'effect', name: 'Synthetic Effect Helmet', baseName: 'Synthetic Helmet',
      rarity: 'RARE', slotType: 'Helmet', quality: 0, implicits: [],
      explicits: ['Iron Flasks applied to you have 25% increased Effect'] };
    build.equipped.Helmet = 'effect';
    build.items.iron = { id: 'iron', name: 'Synthetic Iron Flask', baseName: 'Iron Flask',
      rarity: 'MAGIC', slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    build.equipped['Flask 1'] = 'iron';
    build.activeFlaskSlots = { 'Flask 1': true };
    expect(calculateBuild(build).defence.ward).toBe(250);
    build.config.rawInputs = { buffAlchemistsGenius: true };
    expect(calculateBuild(build).defence.ward).toBe(250);
    build.items.effect.explicits.push("Gain Alchemist's Genius when you use a Flask");
    expect(calculateBuild(build).defence.ward).toBe(270);
  });

  it('keeps maximum ES increases global while ordinary ES increases remain local', () => {
    const item: Item = { id: 'es', name: 'Synthetic ES Helmet', baseName: 'Synthetic ES Helmet',
      rarity: 'RARE', slotType: 'Helmet', quality: 0, implicits: [],
      explicits: ['20% increased maximum Energy Shield', '50% increased Energy Shield'],
      armourStats: { energyShield: 100 }, localStatsPrecomputed: false };
    const resolved = resolveItemEffectiveStats(item, 'poe1');
    expect(resolved.armourStats?.energyShield).toBe(150);
    expect(resolved.globalExplicits).toEqual(['20% increased maximum Energy Shield']);
  });

  it('redirects ES to Ward without counting global Defences twice', () => {
    const db = new ModDB();
    for (const [name, value] of [['Ward', 30], ['Defences', 30], ['EnergyShield', 50]] as const) {
      db.addMod({ name, type: 'INC', value, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    }
    db.addMod({ name: 'Faithguard', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    applyPoolConversionsAndKeystones({ game: 'poe1', db });
    expect(db.sum('INC', 'Ward')).toBe(50);
    expect(db.sum('INC', 'EnergyShield')).toBe(0);
  });

  it('redirects chaos-resistance ES scaling to Ward through Faithguard', () => {
    const build = fixture('r4_fire', '+100 to Ward\n+100% to Chaos Resistance\nIncreases and Reductions to Maximum Energy Shield instead apply to Ward');
    const baseline = calculateBuild(build).defence.ward;
    build.config.customMods += '\nMaximum Energy Shield is increased by Chaos Resistance';
    expect(calculateBuild(build).defence.ward).toBeGreaterThan(baseline ?? 0);
  });

  it('includes mastery-scaled Strength when Omniscience converts attributes', () => {
    const build = fixture('r4_fire', '+150 to Strength\n+5 to Strength per Allocated Mastery Passive Skill');
    build.items.omni = { id: 'omni', name: 'Crystallised Omniscience', baseName: 'Onyx Amulet',
      rarity: 'UNIQUE', slotType: 'Amulet', quality: 0, implicits: [], explicits: [
        'Modifiers to Attributes instead apply to Omniscience',
        'Penetrate 1% Elemental Resistances per 15 Omniscience',
      ] };
    build.equipped.Amulet = 'omni';
    build.tree.masteryEffects = { 1: '', 2: '', 3: '' };
    const scaled = calculateBuild(build).offence.averageHit;
    build.tree.masteryEffects = {};
    build.config.customMods = '+165 to Strength';
    expect(calculateBuild(build).offence.averageHit).toBe(scaled);
  });

  it('rounds inherited and skill Damage multipliers independently', () => {
    const db = new ModDB();
    const add = (value: number) => db.addMod({ name: 'Damage', type: 'MORE', value,
      flags: 0, keywordFlags: 0, source: 'Synthetic' });
    add(16);
    db.separateInheritedDamageMultipliers();
    for (const value of [-80, -26, -21, -29]) add(value);
    expect(db.more('Damage')).toBeCloseTo(0.0928, 6);
    expect(db.calcStat('Damage').moreMultiplier).toBeCloseTo(0.0928, 6);
  });

  it('uses totem action speed instead of player action speed', () => {
    const build = fixture('poe1_causticarrow');
    build.skills[0]!.gems.push({ instanceId: 'ballista', gemId: 'poe1_supportballistatotem',
      enabled: true, level: 20, quality: 0 });
    // A bow makes the Ballista support compatible with the synthetic attack.
    build.items['r4-weapon']!.weaponStats!.weaponType = 'Bow';
    build.items['r4-weapon']!.weaponStats!.twoHanded = true;
    const baseline = calculateBuild(build).offence.speed;
    build.config.customMods = '20% increased Action Speed';
    expect(calculateBuild(build).offence.speed).toBe(baseline);
  });

  it('preserves the pre-3.26 resistance inversion mastery magnitude', () => {
    const build = fixture('r4_fire');
    build.config.enemyFireResist = 50;
    build.tree.masteryEffects = { 5348: 'Hits have 15% chance to treat Enemy Monster Elemental Resistance values as inverted' };
    build.tree.treeVersion = '3_25';
    const historical = calculateBuild(build).offence.averageHit;
    build.tree.treeVersion = '3_26';
    const modern = calculateBuild(build).offence.averageHit;
    expect(historical / modern).toBeCloseTo(0.75 / 0.65, 4);
  });

  it('applies matching socket quality to the Arcane Cloak buff', () => {
    const build = fixture('r4_fire');
    build.config.rawInputs = { arcaneCloakUsedRecentlyCheck: true };
    build.items.boots = { id: 'boots', name: 'Synthetic Boots', baseName: 'Synthetic Boots',
      rarity: 'RARE', slotType: 'Boots', quality: 0, implicits: [], explicits: [], sockets: 'G' };
    build.equipped.Boots = 'boots';
    build.skills.push({ id: 'cloak', label: 'Synthetic Cloak', enabled: true, slot: 'Boots', gems: [
      { instanceId: 'cloak', gemId: 'poe1_arcanecloak', enabled: true, level: 20, quality: 20 },
    ] });
    const mismatch = calculateBuild(build).offence.damageByType.Lightning.average;
    build.items.boots.sockets = 'B';
    expect(mismatch).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.damageByType.Lightning.average / mismatch).toBeCloseTo(1.3 / 1.2, 2);
  });

  it('does not invent shock magnitude for a weapon-triggered spell', () => {
    const build = fixture('poe1_balllightningaltx');
    build.skills[0]!.slot = 'Weapon 1';
    build.items['r4-weapon']!.explicits = [
      'Trigger a Socketed Lightning Spell on Hit, with a 0.25 second Cooldown',
    ];
    const baseline = calculateBuild(build).offence.totalDps;
    build.config.enemyShocked = true;
    expect(calculateBuild(build).offence.totalDps).toBe(baseline);
    build.config.shockValue = 20;
    expect(calculateBuild(build).offence.totalDps / baseline).toBeCloseTo(1.2, 3);
  });

  it('models missed weapon triggers as geometric waiting after tick alignment', () => {
    const result = computeTriggeredSkillRate({ cooldown: 0.25, attackAps: 5,
      attackHitChancePct: 50, simulateServerTicks: true });
    // The finite 1000-attack sample differs slightly from the infinite-run expectation.
    expect(result.syncedTriggerRate).toBeCloseTo(1 / (0.4 + 0.2), 2);
    expect(computeTriggeredSkillRate({ cooldown: 0.25, attackAps: 5,
      attackHitChancePct: 0, simulateServerTicks: true }).syncedTriggerRate).toBe(0);
  });

  it('uses secondary Bonechill magnitude for an attack without an explicit chill effect', () => {
    const build = fixture();
    build.items['r4-weapon']!.weaponStats!.physicalMin = 0;
    build.items['r4-weapon']!.weaponStats!.physicalMax = 0;
    build.items['r4-weapon']!.weaponStats!.elementalDamage = { Cold: [100, 100] };
    build.config.enemyChilled = true;
    build.config.rawInputs = { conditionEnemyChilled: true };
    const baseline = calculateBuild(build).offence;
    build.skills.push({ id: 'bonechill', label: 'Synthetic secondary chill', enabled: true, gems: [
      { instanceId: 'blink', gemId: 'poe1_frostblink', level: 20, quality: 0, enabled: true },
      { instanceId: 'support', gemId: 'poe1_supportbonechill', level: 20, quality: 0, enabled: true },
    ] });
    expect(calculateBuild(build).offence.averageHit / baseline.averageHit).toBeCloseTo(1.14, 4);
    build.config.rawInputs.conditionEnemyChilledEffect = 30;
    expect(calculateBuild(build).offence.averageHit / baseline.averageHit).toBeCloseTo(1.3, 4);
  });
});

function buildFor(gemId: string, customMods = ''): Build {
  const build = createSamplePoe1Build();
  return {
    ...build, items: {}, equipped: {},
    tree: { ...build.tree, allocatedNodeIds: [], socketedJewels: {} },
    skills: [{ id: 'main', label: 'Synthetic skill', enabled: true,
      gems: [{ instanceId: 'active', gemId, enabled: true, level: 20, quality: 0 }] }],
    mainSkillGroupId: 'main',
    config: { ...build.config, customMods, enemyIsBoss: 'None', enemyArmour: 0,
      enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0,
      enemyLightningResist: 0, enemyChaosResist: 0, rawInputs: {} },
  };
}

describe('PoE 1 offence P90 mechanism regressions', () => {
  beforeAll(() => {
    registerGemsData('poe1', { game: 'poe1', count: 12, gems: [
      spell('p90_physical'),
      spell('p90_dot', [], { tags: ['spell', 'area', 'cold'],
        stypes: ['Spell', 'Area', 'DamageOverTime'], sdata: { ColdDot: 100, dotIsSpell: true } }),
      { id: 'p90_empty_aura', en: 'Synthetic Empty Aura', cat: 'active', color: 'blue',
        tags: ['spell', 'aura'], stypes: ['Spell', 'Aura', 'Buff'], mrp: 10 },

      spell('p90_poison_crit', [{ name: 'PoisonChance', type: 'BASE', value: 100,
        flags: 0, keywordFlags: 0 }], { cc: 100, bd: { Chaos: [100, 100] }, tags: ['spell', 'chaos'] }),
      { id: 'p90_mark', en: 'Synthetic Critical Mark', cat: 'active', color: 'blue',
        tags: ['spell', 'curse', 'mark'], stypes: ['Spell', 'Curse', 'Mark'],
        cmods: [{ n: 'CritMultiplier', t: 'BASE', v: 50, tg: 'enemy' }] },
      spell('p90_spell_impale_half', [{ name: 'SpellCritInflictsImpale', type: 'FLAG', value: true,
        flags: ModFlag.Spell, keywordFlags: 0 }], { cc: 50 }),

      { id: 'p90_low_max_support', en: 'Synthetic Exceptional Support', cat: 'support', color: 'blue',
        tags: ['support', 'vaal'], baseLv: 3, reqTypes: ['Spell'], cmods: [{ n: 'Damage', t: 'MORE', v: 60 }],
        ls: { 2: { cmods: [{ n: 'Damage', t: 'MORE', v: 50 }] },
          4: { cmods: [{ n: 'Damage', t: 'MORE', v: 70 }] } } },

      spell('p90_sparse', [], { ls: { 23: { st: ['Synthetic display stat'] },
        25: { bd: { Physical: [200, 200] } } } }),
      spell('p90_poison', [{ name: 'PoisonChance', type: 'BASE', value: 100,
        flags: 0, keywordFlags: 0 }], { bd: { Chaos: [100, 100] }, tags: ['spell', 'chaos'] }),
      { id: 'p90_plague', en: 'Plague Bearer', cat: 'active', color: 'green',
        tags: ['spell', 'buff'], stypes: ['Spell', 'Buff'], ct: 1 },
      { id: 'p90_support', en: 'Synthetic Damage Support', cat: 'support', color: 'blue',
        tags: ['support'], reqTypes: ['Spell'], cmods: [{ n: 'Damage', t: 'MORE', v: 100 }] },

      spell('p90_cooldown', [], { cd: 2 }),
      spell('p90_chain', [
        { name: 'ChainCountMax', type: 'BASE', value: 2, flags: 0, keywordFlags: 0 },
        { name: 'Damage', type: 'MORE', value: 100, flags: 0, keywordFlags: 0,
          tags: [{ type: 'PerStat', stat: 'Chain', div: 1 }] },
      ]),
      spell('p90_reservation', [], { mrp: 25 }),
      { id: 'p90_offering', en: 'Synthetic Offering', cat: 'active', color: 'blue',
        tags: ['spell'], stypes: ['Spell', 'Buff'], ct: 1 },
      { id: 'poe1_viperstrikealtx', en: 'Synthetic Mamba', cat: 'active', color: 'green',
        tags: ['attack'], stypes: ['Attack', 'Damage'], cmods: [
          { n: 'Damage', t: 'MORE', v: -20, tags: [{ type: 'Condition', var: 'DualWielding' }] },
        ] },
      { id: 'poe1_supportlifetap', en: 'Lifetap', cat: 'support', color: 'red',
        tags: ['support'], cmods: [{ n: 'CostLifeInsteadOfMana', t: 'FLAG', v: true }] },
      spell('p90_life_cost', [], { mc: 10 }),
      spell('p90_fire', [], { bd: { Fire: [100, 100] as [number, number] } }),
      spell('p90_void', [], { en: 'Void Sphere of Rending', sdata: { repeatFrequency: 0.25 } }),
      spell('p90_power_siphon', [], { en: 'Power Siphon of the Archmage' }),
      spell('p90_spell_impale', [{ name: 'SpellCritInflictsImpale', type: 'FLAG', value: true,
        flags: ModFlag.Spell, keywordFlags: 0 }], { cc: 100 }),
    ] });
  });

  it('keeps non-damaging spells free of fabricated base hit damage', () => {
    expect(getGemById('poe1', 'p90_offering')?.baseDamage).toBeUndefined();
    expect(calculateBuild(buildFor('p90_offering')).offence.totalDps).toBe(0);
  });

  it('preserves combat stats on damaging reservation skills', () => {
    const definition = getGemById('poe1', 'p90_reservation')!;
    expect(definition.manaReservationPct).toBe(25);
    expect(definition.baseDamage?.Physical).toEqual([100, 100]);
    expect(calculateBuild(buildFor('p90_reservation')).offence.averageHit)
      .toBe(calculateBuild(buildFor('p90_physical')).offence.averageHit);
  });

  it('resolves a selected active skill before excluding reservation skills', () => {
    const build = buildFor('p90_reservation');
    build.skills[0]!.gems.push({ instanceId: 'second', gemId: 'p90_physical', enabled: true, level: 20, quality: 0 });
    build.skills[0]!.mainActiveSkillIndex = 2;
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('p90_physical');
  });

  it('publishes used chains to PerStat damage modifiers', () => {
    const plain = buildFor('p90_chain');
    const chained = buildFor('p90_chain');
    chained.config.rawInputs = { skillChainCount: 2 };
    expect(calculateBuild(chained).offence.averageHit / calculateBuild(plain).offence.averageHit).toBe(3);
  });

  it('includes more cooldown recovery in the maximum use rate', () => {
    const plain = calculateBuild(buildFor('p90_cooldown')).offence;
    const recovered = calculateBuild(buildFor('p90_cooldown', '100% more Cooldown Recovery Rate')).offence;
    expect(plain.speed).toBe(0.5);
    expect(recovered.speed).toBe(0.98);
  });

  it('scopes Mamba dual wield less damage to hits', () => {
    expect(getGemById('poe1', 'poe1_viperstrikealtx')!.compiledMods![0]!.flags).toBe(ModFlag.Hit);
  });

  it('parses fixed nearby resistance as an enemy override', () => {
    expect(parseModLine("Nearby Enemies' Chaos Resistance is -20%", 'Synthetic modifier', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'EnemyChaosResist', type: 'OVERRIDE', value: -20 }),
    ]);
  });

  it('hydrates the upstream Lifetap cost multiplier and base life cost modifier', () => {
    expect(getGemById('poe1', 'poe1_supportlifetap')?.skillData?.supportCostMultiplier).toBe(3);
    const mods = parseModLine('Spells Cost +8% of Life', 'Synthetic modifier', { game: 'poe1' });
    expect(mods).toEqual([expect.objectContaining({ name: 'LifeCostBase', type: 'BASE', value: 0.08,
      flags: ModFlag.Spell, tags: [{ type: 'PerStat', stat: 'Life', div: 1 }] })]);
  });

  it('keeps chain damage available to projectile ailments', () => {
    const [mod] = parseModLine('Projectiles deal 20% increased Damage with Hits and Ailments for each time they have Chained', 'Synthetic mastery', { game: 'poe1' });
    expect(mod).toMatchObject({ name: 'Damage', type: 'INC', value: 20, flags: 0 });
    expect(mod!.tags).toContainEqual({ type: 'PerStat', stat: 'Chain', div: 1 });
    expect(mod!.tags).toContainEqual({ type: 'SkillType', skillType: 'Projectile' });
  });

  it('uses the pulse interval for Void Sphere DPS', () => {
    const offence = calculateBuild(buildFor('p90_void')).offence;
    expect(offence.hitDps / offence.averageHit).toBeCloseTo(4, 4);
  });

  it('includes Power Siphon culling in combined DPS', () => {
    const offence = calculateBuild(buildFor('p90_power_siphon')).offence;
    expect(offence.totalDps / offence.hitDps).toBeCloseTo(100 / 90, 4);
  });

  it('applies overcapped fire penetration once when both modifier paths recognize it', () => {
    const plain = buildFor('p90_fire');
    plain.items.ring = { id: 'ring', name: 'Synthetic ring', baseName: 'Ruby Ring', rarity: 'RARE',
      slotType: 'Ring 1', quality: 0, implicits: [], explicits: ['+200% to Fire Resistance'] };
    plain.equipped['Ring 1'] = 'ring';
    const baseline = calculateBuild(plain);
    const penetrated = structuredClone(plain);
    penetrated.items.ring!.explicits.push('Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance, up to a maximum of 200%');
    expect(calculateBuild(penetrated).offence.averageHit / baseline.offence.averageHit)
      .toBeCloseTo(1 + Math.min(200, baseline.defence.fireResistOvercap) / 100, 3);
  });

  it('allows spell critical strikes to impale without attack flags', () => {
    const offence = calculateBuild(buildFor('p90_spell_impale')).offence;
    expect(offence.impaleDps! / offence.hitDps).toBeCloseTo(0.5, 3);
  });

  it('treats less flask duration as a local modifier', () => {
    const build = buildFor('p90_physical');
    build.items.flask = { id: 'flask', name: 'Synthetic Ruby Flask', baseName: 'Ruby Flask',
      rarity: 'MAGIC', slotType: 'Flask 1', quality: 0, implicits: ['70% increased Effect', '89% less Duration'], explicits: [] };
    build.equipped['Flask 1'] = 'flask';
    build.config.rawInputs = { conditionUsingFlask: true };
    expect(evaluateActiveFlasks(build).modLines.join('\n')).not.toMatch(/less Duration/);
  });

  it('parses Arcane Might as late spell-to-attack scaling', () => {
    expect(parseModLine('Attacks have 150% Arcane Might', 'Synthetic modifier', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'SpellDamageAppliesToAttacks', type: 'FLAG', value: true }),
      expect.objectContaining({ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 150 }),
    ]);
  });
  it('keeps Herald hit damage and generic shock caps semantic', () => {
    expect(parseModLine('100% more Damage with Hits from Herald Skills', 'Synthetic modifier', { game: 'poe1' }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Damage', type: 'MORE', value: 100 })]));
    expect(parseModLine('Your Shocks can increase Damage taken by up to a maximum of 65%', 'Synthetic modifier', { game: 'poe1' }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'ShockMax', type: 'BASE', value: 15 })]));
  });

  it('interpolates sparse exact gem levels between exported damage breakpoints', () => {
    const build = buildFor('p90_sparse');
    build.skills[0]!.gems[0]!.level = 23;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(
      calculateBuild(buildFor('p90_physical')).offence.averageHit * 1.6, 2);
  });

  it('lets an item-granted skill inherit socketed supports in its item', () => {
    const build = buildFor('p90_physical');
    build.items.weapon = { id: 'weapon', name: 'Synthetic Wand', baseName: 'Driftwood Wand', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [] };
    build.equipped['Weapon 1'] = 'weapon';
    const baseline = calculateBuild(build).offence.averageHit;
    build.skills[0]!.source = 'Item:synthetic';
    build.skills[0]!.slot = 'Weapon 1';
    build.skills[0]!.gems[0]!.fromItem = true;
    build.skills.push({ id: 'links', label: 'Socketed supports', enabled: true, slot: 'Weapon 1',
      gems: [{ instanceId: 'support', gemId: 'p90_support', enabled: true, level: 20, quality: 0 }] });
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 2, 2);
  });

  it('defaults an enabled Plague Bearer to incubation until infecting is selected', () => {
    const build = buildFor('p90_poison');
    build.skills.push({ id: 'plague', label: 'Plague Bearer', enabled: true,
      gems: [{ instanceId: 'plague', gemId: 'p90_plague', enabled: true, level: 20, quality: 0 }] });
    const incubating = calculateBuild(build).offence.poisonDps;
    build.config.rawInputs = { plagueBearerState: 'INF' };
    expect(incubating).toBeCloseTo(calculateBuild(build).offence.poisonDps * 0.8, 2);
  });

  it('applies additional poison chance once when item text and unique fallbacks both recognize it', () => {
    const build = buildFor('p90_poison');
    const baseline = calculateBuild(build).offence.poisonDps;
    build.items.ring = { id: 'ring', name: "Betrayal's Sting", baseName: 'Amethyst Ring',
      rarity: 'UNIQUE', slotType: 'Ring 1', quality: 0, implicits: [],
      explicits: ['46% chance to inflict an additional Poison on the same Target when you inflict Poison'] };
    build.equipped['Ring 1'] = 'ring';
    expect(calculateBuild(build).offence.poisonDps).toBeCloseTo(baseline * 1.46, 2);
  });

  it('scales shrine damage using shrine buff effect', () => {
    const baseline = calculateBuild(buildFor('p90_physical')).offence.averageHit;
    const build = buildFor('p90_physical',
      'You have Lesser Brutal Shrine Buff\n100% increased Effect of Shrine Buffs on you');
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.4, 2);
  });

  it('weights the stored spell impale hit by the critical strike share', () => {
    const fullBuild = buildFor('p90_spell_impale');
    const halfBuild = buildFor('p90_spell_impale_half');
    fullBuild.config.usePowerCharges = false;
    halfBuild.config.usePowerCharges = false;
    const certainCrit = calculateBuild(fullBuild).offence.impaleDps!;
    const halfCrit = calculateBuild(halfBuild).offence.impaleDps!;
    expect(halfCrit / certainCrit).toBeCloseTo(0.25, 2);
  });

  it('preserves maximum-type culling modifiers imported from party auras', () => {
    const build = xmlToBuild('<PathOfBuilding><Build className="Witch" level="90"/>' +
      '<Party destination="All"><ImportedBuffs name="Aura">extraAura\n' +
      '10|Synthetic ally|CullPercent|MAX|-|-|-</ImportedBuffs></Party></PathOfBuilding>');
    expect(build.config.importedPartyMods).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'CullPercent', type: 'MAX', value: 10 }),
    ]));
  });

  it('uses the declared base level for Vaal support snapshots', () => {
    const build = buildFor('p90_physical');
    const baseline = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push({ instanceId: 'exceptional', gemId: 'p90_low_max_support',
      enabled: true, level: 3, quality: 0 });
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.6, 2);
  });

  it('counts the enemy critical multiplier once for Perfect Agony', () => {
    const build = buildFor('p90_poison_crit', 'Perfect Agony');
    const baseline = calculateBuild(build).offence.poisonDps;
    build.skills.push({ id: 'mark', label: 'Critical mark', enabled: true,
      gems: [{ instanceId: 'mark', gemId: 'p90_mark', enabled: true, level: 20, quality: 0 }] });
    expect(calculateBuild(build).offence.poisonDps / baseline).toBeCloseTo(2 / 1.5, 2);
  });

  it('does not fabricate damage bonuses for a utility aura without display stats', () => {
    const build = buildFor('p90_physical');
    const baseline = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'utility', label: 'Utility aura', enabled: true,
      gems: [{ instanceId: 'utility', gemId: 'p90_empty_aura', enabled: true, level: 20, quality: 0 }] });
    expect(getGemById('poe1', 'p90_empty_aura')!.stats).toEqual([]);
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
  });

  it('keeps a non-area spell debuff independent of area hit damage modifiers', () => {
    const plain = calculateBuild(buildFor('p90_dot')).offence;
    const area = calculateBuild(buildFor('p90_dot', '100% more Area Damage')).offence;
    expect(area.totalDps - area.hitDps).toBeCloseTo(plain.totalDps - plain.hitDps, 2);
  });

  it('counts unlinked sockets in the equipped two-handed weapon', () => {
    const build = buildFor('p90_physical',
      '10% increased Damage for each unlinked Socket in Equipped Two Handed Weapon');
    build.items.staff = { id: 'staff', name: 'Synthetic Staff', baseName: 'Long Staff', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [], sockets: 'B-R-W-B',
      weaponStats: { physicalMin: 10, physicalMax: 10, attacksPerSecond: 1, critChance: 5,
        weaponType: 'Staff', twoHanded: true } };
    build.equipped['Weapon 1'] = 'staff';
    const linked = calculateBuild(build).offence.averageHit;
    build.items.staff.sockets = 'B-R W B';
    expect(calculateBuild(build).offence.averageHit / linked).toBeCloseTo(1.2, 2);
  });

  it.each([
    ['16% increased Damage if you have Consumed a Corpse Recently', 'ConsumedCorpseRecently'],
    ['20% increased Damage with Hits and Ailments against Marked Enemy', 'EnemyMarked'],
  ])('keeps the combat condition on %s', (line, condition) => {
    const db = new ModDB();
    db.addMods(parseModLine(line, 'Synthetic passive', { game: 'poe1' }));
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition(condition, true);
    expect(db.sum('INC', 'Damage')).toBeGreaterThan(0);
  });

  it('requires a marked enemy for Mark the Prey damage taken', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Marked Enemy takes 10% increased Damage', 'Synthetic passive', { game: 'poe1' }));
    expect(db.sum('INC', 'EnemyDamageTaken')).toBe(0);
    db.setCondition('EnemyMarked', true);
    expect(db.sum('INC', 'EnemyDamageTaken')).toBe(10);
  });

  it('activates item-granted Diamond Shrine only without a flask', () => {
    const db = new ModDB();
    db.addMods(parseModLine('You have Diamond Shrine Buff while affected by no Flasks', 'Synthetic item', { game: 'poe1' }));
    expect(db.flag('DiamondShrineCrit')).toBe(true);
    db.setCondition('UsingFlask', true);
    expect(db.flag('DiamondShrineCrit')).toBe(false);
  });

  it('gates lucky critical strike chance on low life', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Your Critical Strike Chance is Lucky while on Low Life', 'Synthetic item', { game: 'poe1' }));
    expect(db.flag('CritChanceIsLucky')).toBe(false);
    db.setCondition('LowLife', true);
    expect(db.flag('CritChanceIsLucky')).toBe(true);
  });

  it('allows Pride to extend spell impales', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Impales you inflict last 2 additional Hits while using Pride', 'Synthetic jewel', { game: 'poe1' }));
    expect(db.sum('BASE', 'ImpaleStacksMax', ModFlag.Spell)).toBe(0);
    db.setCondition('AffectedByPride', true);
    expect(db.sum('BASE', 'ImpaleStacksMax', ModFlag.Spell)).toBe(2);
  });

  it('keeps periodic physical gain conditional on its configured buff', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Every 10 seconds, gain 30% of Physical Damage as Extra Fire Damage for 4 seconds', 'Synthetic passive', { game: 'poe1' }));
    expect(db.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(0);
    db.setCondition('NgamahuFlamesAdvance', true);
    expect(db.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(30);
  });

  it('uses a weapon attack when the selected skill only supplies an aura', () => {
    const build = buildFor('p90_empty_aura');
    build.items.weapon = { id: 'weapon', name: 'Synthetic Staff', baseName: 'Long Staff', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.5,
        critChance: 0, weaponType: 'Staff', twoHanded: true } };
    build.equipped['Weapon 1'] = 'weapon';
    const offence = calculateBuild(build).offence;
    expect(offence.mainSkillName.en).toBe('Default Attack');
    expect(offence.speed).toBe(1.5);
    expect(offence.totalDps).toBeGreaterThan(0);
  });

  it('scales Grasping Vines double damage by the configured stack count', () => {
    const db = new ModDB();
    db.addMods(parseModLine('2% chance to deal Double Damage per Grasping Vine', 'Synthetic passive', { game: 'poe1' }));
    expect(db.sum('BASE', 'DoubleDamageChance')).toBe(0);
    db.setMultiplier('GraspingVinesCount', 6);
    expect(db.sum('BASE', 'DoubleDamageChance')).toBe(12);
  });

  it('recognizes a granted Solaris buff separately from ordinary modifiers', () => {
    expect(parseModLine('Grants Level 20 Aspect of Solaris Skill', 'Synthetic item', { game: 'poe1' }))
      .toEqual([expect.objectContaining({ name: 'HasAspectOfSolaris', type: 'FLAG', value: true })]);
  });

  it('applies Meek effect to small passives granted by Unnatural Instinct', () => {
    const node = (id: number, kind: 'jewel' | 'small', stats: string[]) => ({
      id, kind, name: { en: `Synthetic ${id}`, zh: `Synthetic ${id}` },
      x: id * 10, y: 0, group: 0, orbit: 0, adjacent: [], stats,
    });
    const tree: PassiveTreeData = { game: 'poe1', version: '3_30', classStartNodeIds: {},
      nodes: { 1: node(1, 'jewel', []), 2: node(2, 'jewel', []),
        3: node(3, 'small', ['10% increased Skill Effect Duration']),
        4: node(4, 'small', ['10% increased Skill Effect Duration']) } };
    const jewel = (id: string, name: string, explicits: string[]): Item => ({
      id, name, baseName: 'Crimson Jewel', rarity: 'UNIQUE', slotType: 'Any',
      quality: 0, implicits: [], explicits,
    });
    const result = evaluateRadiusAndDistanceJewels([
      { nodeId: 1, jewel: jewel('meek', 'Might of the Meek', [
        '50% increased Effect of non-Keystone Passive Skills in Radius',
        'Notable Passive Skills in Radius grant nothing']) },
      { nodeId: 2, jewel: jewel('instinct', 'Unnatural Instinct', [
        'Allocated Small Passive Skills in Radius grant nothing',
        'Grants all bonuses of Unallocated Small Passive Skills in Radius']) },
    ], tree, new Set([1, 2, 3]), 1);
    expect(result.addedStatLines.find(entry => entry.source.startsWith('Might of the Meek'))?.lines)
      .toEqual(['5% increased Skill Effect Duration']);
    expect(result.suppressedNodeIds.has(3)).toBe(true);
  });

  it('resolves the passive granted by a unique cluster jewel', () => {
    const build = buildFor('p90_physical');
    build.items.affinity = { id: 'affinity', name: 'Natural Affinity', baseName: 'Small Cluster Jewel',
      rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: ["Adds Nature's Patience"] };
    build.tree.socketedJewels = { 1: 'affinity' };
    const tree: PassiveTreeData = { game: 'poe1', version: '3_30', nodes: {}, classStartNodeIds: {} };
    expect(collectAllocatedAnointNodes(build, tree, new Set()).some(node => node.name.en === "Nature's Patience"))
      .toBe(true);
  });

  it('links amulet supports to a skill in body armour', () => {
    registerGemsData('poe1', { game: 'poe1', count: 2, gems: [spell('p90_physical'), {
      id: 'p90_bridge_support', en: 'Synthetic Bridge Support', cat: 'support', color: 'blue',
      tags: ['support'], reqTypes: ['Spell'], cmods: [{ n: 'Damage', t: 'MORE', v: 100 }],
    }] });
    const build = buildFor('p90_physical');
    build.items.amulet = { id: 'amulet', name: "Uul-Netol's Vow", baseName: 'Unset Amulet', rarity: 'UNIQUE',
      slotType: 'Amulet', quality: 0, implicits: [], explicits: [] };
    build.equipped.Amulet = 'amulet';
    build.skills[0]!.slot = 'Body Armour';
    build.skills.push({ id: 'amulet', label: 'Amulet supports', slot: 'Amulet', enabled: true,
      gems: [{ instanceId: 'bridge', gemId: 'p90_bridge_support', level: 20, quality: 0, enabled: true }] });
    const baseline = calculateBuild(build).offence.averageHit;
    expect(baseline).toBeGreaterThan(0);
    build.config.customMods = 'Socketed Support Gems can also Support Skills from Equipped Body Armour';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 2, 2);
  });

  it('uses consecutive socket positions for supports inherited from several groups', () => {
    registerGemsData('poe1', { game: 'poe1', count: 3, gems: [spell('p90_physical'),
      { id: 'p90_socket_support', en: 'Synthetic Socket Support', cat: 'support', color: 'blue',
        tags: ['support'], reqTypes: ['Spell'] },
      { id: 'p90_speed_support', en: 'Synthetic Speed Support', cat: 'support', color: 'blue',
        tags: ['support'], reqTypes: ['Spell'], qmods: [{ n: 'Speed', t: 'INC', v: 1, f: ModFlag.Cast }] },
    ] });
    const build = buildFor('p90_physical');
    const granted = build.skills[0]!;
    granted.slot = 'Weapon 1';
    granted.source = 'Item: Synthetic Staff';
    granted.gems[0]!.fromItem = true;
    build.skills = [];
    for (const [index, gemId] of ['p90_socket_support', 'p90_speed_support'].entries()) {
      build.skills.push({ id: `support-${index}`, label: 'Socketed support', slot: 'Weapon 1', enabled: true,
        gems: [{ instanceId: `support-${index}`, gemId, level: 20, quality: 0, enabled: true }] });
    }
    // Upstream CalcSetup.lua appends auto-created item-granted groups after socketed groups.
    build.skills.push(granted);
    build.mainSkillGroupId = granted.id;
    build.items.staff = { id: 'staff', name: 'Synthetic Staff', baseName: 'Long Staff', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [], sockets: 'W W' };
    build.equipped['Weapon 1'] = 'staff';
    const baseline = calculateBuild(build).offence.speed;
    expect(baseline).toBeGreaterThan(0);
    build.items.staff.sockets = 'W B';
    expect(calculateBuild(build).offence.speed / baseline).toBeCloseTo(1.1, 2);
  });

  it('applies the Vaal Blight debuff from its first active effect toggle', () => {
    registerGemsData('poe1', { game: 'poe1', count: 2, gems: [
      spell('p90_poison', [{ name: 'PoisonChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 }],
        { bd: { Chaos: [100, 100] }, tags: ['spell', 'chaos'] }),
      spell('p90_vaal_blight', [], { en: 'Vaal Blight', tags: ['spell', 'vaal'],
        stypes: ['Spell', 'DamageOverTime'], cmods: [{ n: 'ChaosDamageTaken', t: 'INC', v: 30, tg: 'enemy' }] }),
    ] });
    const build = buildFor('p90_poison');
    build.config.enemyShocked = false;
    const baseline = calculateBuild(build).offence.poisonDps;
    expect(baseline).toBeGreaterThan(0);
    build.skills.push({ id: 'blight', label: 'Vaal debuff', enabled: true,
      gems: [{ instanceId: 'blight', gemId: 'p90_vaal_blight', level: 20, quality: 0,
        enabled: true, enableGlobal1: true, enableGlobal2: false }] });
    expect(calculateBuild(build).offence.poisonDps / baseline).toBeCloseTo(1.3, 2);
    build.skills[1]!.gems[0]!.enableGlobal1 = false;
    expect(calculateBuild(build).offence.poisonDps).toBeCloseTo(baseline, 2);
  });

  it('scales Pyre hit frequency by additional burning debuffs', () => {
    registerGemsData('poe1', { game: 'poe1', count: 1, gems: [
      spell('p90_pyre', [{ name: 'DPS', type: 'MORE', value: 100, flags: 0, keywordFlags: 0,
        tags: [{ type: 'Multiplier', var: 'WitchhuntersPyreAdditionalBurningDebuff' }] }],
      { en: "Witchhunter's Pyre" }),
    ] });
    const build = buildFor('p90_pyre');
    const baseline = calculateBuild(build).offence.hitDps;
    build.config.rawInputs = { witchhuntersPyreBurningDebuffs: 10 };
    expect(calculateBuild(build).offence.hitDps).toBeCloseTo(baseline * 10, 2);
  });

  it('uses the parent cooldown and server ticks for Frozen Sweep hit frequency', () => {
    registerGemsData('poe1', { game: 'poe1', count: 2, gems: [
      spell('poe1_frozenlegion', [], { en: 'Frozen Legion', cd: 0.8,
        sdata: { cooldown: 0.8, storedUses: 6 } }),
      spell('poe1_frozensweep', [], { en: 'Frozen Sweep', tags: ['attack', 'melee'],
        stypes: ['Attack', 'Melee', 'Area'], am: 100, de: 100,
        sdata: { attackSpeedMultiplier: -30, showAverage: true } }),
    ] });
    const build = buildFor('poe1_frozenlegion');
    build.config.enemyShocked = false;
    build.skills[0]!.gems[0]!.quality = 20;
    build.items.weapon = { id: 'weapon', name: 'Synthetic Mace', baseName: 'Driftwood Club', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1,
        critChance: 0, weaponType: 'Mace', twoHanded: false } };
    build.equipped['Weapon 1'] = 'weapon';
    const offence = calculateBuild(build).offence;
    expect(offence.averageHit).toBeGreaterThan(0);
    expect(offence.hitDps / offence.averageHit).toBeCloseTo(1 / 0.693, 2);
  });

  it('preserves maximum physical damage modifiers after conversion to fire', () => {
    const conversion: CompiledGemMod = { name: 'PhysicalDamageConvertToFire', type: 'BASE',
      value: 100, flags: 0, keywordFlags: 0 };
    registerGemsData('poe1', { game: 'poe1', count: 2, gems: [
      spell('p90_converted', [conversion]),
      spell('p90_converted_max', [conversion, { name: 'MaxPhysicalDamage', type: 'MORE',
        value: 10, flags: 0, keywordFlags: 0 }]),
    ] });
    const plain = calculateBuild(buildFor('p90_converted')).offence;
    const rolled = calculateBuild(buildFor('p90_converted_max')).offence;
    expect(plain.damageByType.Fire.average).toBeGreaterThan(0);
    expect(rolled.damageByType.Fire.average / plain.damageByType.Fire.average).toBeCloseTo(1.05, 3);
  });

});
