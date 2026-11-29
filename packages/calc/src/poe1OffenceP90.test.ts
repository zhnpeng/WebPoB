import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type CompiledGemMod } from '@webpob/core';
import { createSamplePoe1Build, getGemById, registerGemsData } from '@webpob/data';
import { calculateBuild, parseModLine } from './index.js';
import { xmlToBuild } from '@webpob/codec';
import { evaluateActiveFlasks } from './equipmentAndFlasks.js';

const spell = (id: string, mods: CompiledGemMod[] = [], extra = {}) => ({
  id, en: id, cat: 'active' as const, color: 'blue' as const,
  tags: ['spell'], stypes: ['Spell', 'Damage'], ct: 1, cc: 0,
  bd: { Physical: [100, 100] as [number, number] },
  cmods: mods.map(mod => ({ n: mod.name, t: mod.type, v: mod.value, f: mod.flags, tags: mod.tags })), ...extra,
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
    expect(parseModLine("Nearby Enemies' Chaos Resistance is -20%", 'Synthetic modifier')).toEqual([
      expect.objectContaining({ name: 'EnemyChaosResist', type: 'OVERRIDE', value: -20 }),
    ]);
  });

  it('hydrates the upstream Lifetap cost multiplier and base life cost modifier', () => {
    expect(getGemById('poe1', 'poe1_supportlifetap')?.skillData?.supportCostMultiplier).toBe(3);
    const mods = parseModLine('Spells Cost +8% of Life', 'Synthetic modifier');
    expect(mods).toEqual([expect.objectContaining({ name: 'LifeCostBase', type: 'BASE', value: 0.08,
      flags: ModFlag.Spell, tags: [{ type: 'PerStat', stat: 'Life', div: 1 }] })]);
  });

  it('keeps chain damage available to projectile ailments', () => {
    const [mod] = parseModLine('Projectiles deal 20% increased Damage with Hits and Ailments for each time they have Chained', 'Synthetic mastery');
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
    expect(parseModLine('Attacks have 150% Arcane Might', 'Synthetic modifier')).toEqual([
      expect.objectContaining({ name: 'SpellDamageAppliesToAttacks', type: 'FLAG', value: true }),
      expect.objectContaining({ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 150 }),
    ]);
  });
  it('keeps Herald hit damage and generic shock caps semantic', () => {
    expect(parseModLine('100% more Damage with Hits from Herald Skills', 'Synthetic modifier'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Damage', type: 'MORE', value: 100 })]));
    expect(parseModLine('Your Shocks can increase Damage taken by up to a maximum of 65%', 'Synthetic modifier'))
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

});
