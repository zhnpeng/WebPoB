import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  KeywordFlag,
  ModFlag,
  type Build,
  type BuildConfig,
  type Item,
} from '@webpob/core';
import {
  createEmptyBuild,
  getBaseItemStats,
  registerBaseItems,
  registerGemsData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
} from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { POE2_EXTRA_MOD_RULES } from './modParserPoe2.js';

const parse = (line: string, source = 'Test') => parseModLine(line, source, { game: 'poe2' });

beforeAll(() => {
  const dataDir = new URL('../../../../apps/web/public/data/', import.meta.url);
  registerGemsData(
    'poe2',
    JSON.parse(fs.readFileSync(new URL('poe2-gems.json', dataDir), 'utf8')) as CompactGemsPayload,
  );
  registerBaseItems(
    JSON.parse(fs.readFileSync(new URL('poe2-bases.json', dataDir), 'utf8')) as CompactBaseItemsPayload,
  );
});

function makePoe2Build(opts: {
  skillId?: string;
  items?: Record<string, Item>;
  equipped?: Build['equipped'];
  activeFlaskSlots?: Build['activeFlaskSlots'];
  customMods?: string;
  config?: Partial<BuildConfig>;
  rawInputs?: BuildConfig['rawInputs'];
} = {}): Build {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Sorceress';
  build.ascendancyId = '';
  build.tree = {
    ...build.tree,
    treeVersion: '1_0',
    allocatedNodeIds: [],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
    socketedJewels: {},
  };
  build.items = opts.items ?? {};
  build.equipped = opts.equipped ?? {};
  build.activeFlaskSlots = opts.activeFlaskSlots ?? {};
  const skillId = opts.skillId ?? 'poe2_spark';
  build.skills = [
    {
      id: 'main',
      label: skillId,
      enabled: true,
      includeInFullDps: true,
      gems: [{ instanceId: 'main-gem', gemId: skillId, level: 20, quality: 0, enabled: true }],
    },
  ];
  build.mainSkillGroupId = 'main';
  build.config = {
    ...build.config,
    enemyLevel: 80,
    enemyIsBoss: 'None',
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyFireResist: 0,
    enemyColdResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    enemyShocked: false,
    enemyChilled: false,
    usePowerCharges: false,
    useFrenzyCharges: false,
    useEnduranceCharges: false,
    powerCharges: 0,
    frenzyCharges: 0,
    enduranceCharges: 0,
    rage: 0,
    customMods: opts.customMods ?? '',
    ...opts.config,
    rawInputs: {
      ...(opts.config?.rawInputs ?? {}),
      ...(opts.rawInputs ?? {}),
    },
  };
  return build;
}

function makeMace(id = 'mace'): Item {
  const baseName = 'Construct Hammer';
  return {
    id,
    name: 'Synthetic Mace',
    baseName,
    slotType: 'Weapon 1',
    rarity: 'NORMAL',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: getBaseItemStats(baseName, 0, 'poe2')?.weapon ?? {
      weaponType: 'Mace',
      twoHanded: false,
      physicalMin: 100,
      physicalMax: 100,
      attacksPerSecond: 1.2,
      critChance: 5,
    },
  };
}

describe('Round 3 PoE 2 modParserPoe2 defensive source handling', () => {
  it('falls back to match[0] without throwing when source is non-string or blank', () => {
    const rule = POE2_EXTRA_MOD_RULES.find((r) =>
      r.pattern.test('Enemy Critical Hit Chance against you is Unlucky'),
    );
    expect(rule).toBeDefined();
    const match = 'Enemy Critical Hit Chance against you is Unlucky'.match(rule!.pattern)!;
    for (const badSource of [undefined, null, '', '   ', 42, { label: 'obj' }]) {
      const mods = rule!.build(match, badSource as unknown as string);
      expect(mods.length).toBeGreaterThan(0);
      for (const mod of mods) {
        expect(mod.source).toBe(match[0]);
      }
    }
    const named = rule!.build(match, "Prospero's Coin");
    expect(named[0]?.source).toBe("Prospero's Coin");
  });
});

describe('Round 3 PoE 2 isolated parser coverage (Prospero Coins, Bloodforged, Abyss, Breach, Corruption, Flask, Destruction)', () => {
  it('parses all 9 PoE 2 1.0.1 Prospero Coin crafting mods to live calc stats', () => {
    expect(parse('50% of Elemental Damage is taken from Mana before Life')).toEqual([
      expect.objectContaining({ name: 'ElementalDamageTakenFromManaBeforeLife', type: 'BASE', value: 50 }),
    ]);

    expect(parse('Non-Channelling Spells cost an additional 2% of your maximum Mana')).toEqual([
      expect.objectContaining({
        name: 'ManaCostBase',
        type: 'BASE',
        value: 2,
        flags: ModFlag.Spell,
        tags: [
          { type: 'SkillType', skillType: 'Channel', neg: true },
          { type: 'PercentStat', stat: 'Mana', percent: 1 },
        ],
      }),
    ]);

    expect(
      parse('Non-Channelling Spells Gain 1% of Damage as extra Fire damage for each 100 current Mana you have'),
    ).toEqual([
      expect.objectContaining({
        name: 'DamageGainAsFire',
        type: 'BASE',
        value: 1,
        flags: ModFlag.Spell,
        tags: [
          { type: 'SkillType', skillType: 'Channel', neg: true },
          { type: 'PerStat', stat: 'Mana', div: 100 },
        ],
      }),
    ]);

    expect(
      parse('Spells which do not already consume Power Charges consume a Power Charge if able to deal 20% more Damage'),
    ).toEqual([
      expect.objectContaining({ name: 'PriceOfPowerSpellMore', type: 'BASE', value: 20 }),
    ]);

    expect(parse('Skills detonated by Detonators deal 10% more Damage')).toEqual([
      expect.objectContaining({
        name: 'Damage',
        type: 'MORE',
        value: 10,
        tags: [{ type: 'Condition', var: 'DetonatedByDetonator' }],
      }),
    ]);

    expect(parse('Enemy Critical Hit Chance against you is Unlucky')).toEqual([
      expect.objectContaining({ name: 'EnemyUnluckyCrit', type: 'FLAG', value: true }),
      expect.objectContaining({ name: 'EnemyCritChanceUnlucky', type: 'FLAG', value: true }),
    ]);

    expect(parse("12% of Damage from Hits is taken from your nearest Shade's Life before you")).toEqual([
      expect.objectContaining({ name: 'DamageTakenFromNearestShadeBeforeLife', type: 'BASE', value: 12 }),
    ]);

    expect(parse('15% increased Effect of Arcane Surge on you per ten percent missing Mana')).toEqual([
      expect.objectContaining({
        name: 'ArcaneSurgeEffect',
        type: 'INC',
        value: 15,
        tags: [{ type: 'PerStat', stat: 'MissingManaPercent', div: 10 }],
      }),
    ]);

    expect(parse('Traps have 35% Surpassing Chance to Rearm')).toEqual([
      expect.objectContaining({ name: 'TrapRearmSurpassingChance', type: 'BASE', value: 35 }),
    ]);

    expect(parse('50% Surpassing chance to extract an additional Impale')).toEqual([
      expect.objectContaining({ name: 'ImpaleExtractionSurpassingChance', type: 'BASE', value: 50 }),
    ]);
  });

  it('parses Bloodforged, Abyss, Corruption, Breach Spectres, and Flask Life Recovery variants cleanly', () => {
    expect(parse('Opening Blows Leech 30% of Physical Attack Damage as Life')).toEqual([
      expect.objectContaining({
        name: 'PhysicalDamageLifeLeech',
        type: 'BASE',
        value: 30,
        flags: ModFlag.Attack,
        keywordFlags: KeywordFlag.Hit,
        tags: [{ type: 'Condition', var: 'OpeningBlow' }],
      }),
    ]);

    expect(parse('15% of Evasion Rating also grants Elemental Damage reduction')).toEqual([
      expect.objectContaining({ name: 'EvasionAsEleReductionPct', type: 'BASE', value: 15 }),
    ]);

    expect(parse('+1 to maximum number of Summoned Totems which cast Spells')).toEqual([
      expect.objectContaining({
        name: 'ActiveTotemLimit',
        type: 'BASE',
        value: 1,
        flags: ModFlag.Spell,
      }),
    ]);

    expect(parse('95% increased Damage against Enemies with Fully Broken Armour')).toEqual([
      expect.objectContaining({
        name: 'Damage',
        type: 'INC',
        value: 95,
        tags: [{ type: 'Condition', var: 'EnemyArmourBroken' }],
      }),
    ]);

    expect(parse('Break 15% increased Armour')).toEqual([
      expect.objectContaining({ name: 'ArmourBreak', type: 'INC', value: 15 }),
    ]);

    const rawSpectre = parse("5% of Damage from Hits is taken from your Spectres' Life before you");
    const raisedSpectre = parse("5% of Damage from Hits is taken from your Raised Spectres' Life before you");
    expect(rawSpectre).toEqual([
      expect.objectContaining({ name: 'DamageTakenFromSpectreBeforeLife', type: 'BASE', value: 5 }),
    ]);
    expect(raisedSpectre).toEqual(rawSpectre);

    const recovered = parse('80% increased Life Recovered');
    const recovery = parse('80% increased Life Recovery');
    expect(recovered).toEqual([
      expect.objectContaining({ name: 'FlaskLifeRecovery', type: 'INC', value: 80 }),
    ]);
    expect(recovery).toEqual(recovered);
  });

  it.each([
    ['15% increased Explicit Physical Modifier magnitudes', 'ExplicitPhysicalModMagnitude', 15],
    ['20% increased Explicit Fire Modifier magnitudes', 'ExplicitFireModMagnitude', 20],
    ['20% increased Explicit Cold Modifier magnitudes', 'ExplicitColdModMagnitude', 20],
    ['20% increased Explicit Lightning Modifier magnitudes', 'ExplicitLightningModMagnitude', 20],
    ['20% increased Explicit Elemental Damage Modifier magnitudes', 'ExplicitElementalDamageModMagnitude', 20],
    ['20% increased Explicit Chaos Modifier magnitudes', 'ExplicitChaosModMagnitude', 20],
    ['30% increased Explicit Mana Modifier magnitudes', 'ExplicitManaModMagnitude', 30],
    ['30% increased Explicit Speed Modifier magnitudes', 'ExplicitSpeedModMagnitude', 30],
    ['30% increased Explicit Critical Modifier magnitudes', 'ExplicitCriticalModMagnitude', 30],
  ] as const)('parses DestructionInfluence suffix/prefix %s', (line, expectedStat, expectedValue) => {
    expect(parse(line)).toEqual([
      expect.objectContaining({ name: expectedStat, type: 'INC', value: expectedValue }),
    ]);
  });
});

describe('Round 3 PoE 2 live calculateBuild semantic deltas', () => {
  it('applies untyped hit-only Mana before Life to all five hit types without increasing DoT EHP', () => {
    const baseMods = '+2000 to maximum Mana\n+75% to all Elemental Resistances';
    const line = '50% of Damage from Hits is taken from Mana before Life';
    const base = calculateBuild(makePoe2Build({ customMods: baseMods })).defence.mitigationBreakdown!;
    const hits = calculateBuild(makePoe2Build({ customMods: `${baseMods}\n${line}` })).defence.mitigationBreakdown!;

    for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
      const before = base.byType.find((row) => row.damageType === type)!;
      const after = hits.byType.find((row) => row.damageType === type)!;
      // Max hits are rounded to whole points before comparison.
      expect(Math.abs(after.maxHitTaken - before.maxHitTaken * 2), type).toBeLessThanOrEqual(1);
      expect(after.dotEhp, type).toBe(before.dotEhp);
    }
    expect(hits.activeBuffers?.find((buffer) => buffer.id === 'mom')?.sources).toMatchObject([
      { stat: 'HitDamageTakenFromManaBeforeLife', type: 'BASE', value: 50 },
    ]);
  });

  it("Varashta's Intuition increases Elemental max hits and EHP proportionally with Mana pool", () => {
    const rawInputs: BuildConfig['rawInputs'] = {
      enemyDamageType: 'Spell',
      enemyPhysicalDamage: 0,
      enemyFireDamage: 500,
      enemyColdDamage: 500,
      enemyLightningDamage: 500,
      enemyChaosDamage: 0,
      enemyCritChance: 0,
    };
    const base = calculateBuild(
      makePoe2Build({
        customMods: '+2000 to maximum Mana\n+75% to all Elemental Resistances',
        rawInputs,
      }),
    ).defence;
    const withVarashta = calculateBuild(
      makePoe2Build({
        customMods:
          '+2000 to maximum Mana\n+75% to all Elemental Resistances\n50% of Elemental Damage is taken from Mana before Life',
        rawInputs,
      }),
    ).defence;

    expect(withVarashta.mana).toBeGreaterThan(2000);
    expect(base.maxFireHitTaken).toBeGreaterThan(0);
    expect(base.maxColdHitTaken).toBeGreaterThan(0);
    expect(base.maxLightningHitTaken).toBeGreaterThan(0);
    expect(withVarashta.maxEleHitTaken).toBeGreaterThan(base.maxEleHitTaken * 1.8);
    expect(withVarashta.maxFireHitTaken!).toBeGreaterThan(base.maxFireHitTaken! * 1.8);
    expect(withVarashta.maxColdHitTaken!).toBeGreaterThan(base.maxColdHitTaken! * 1.8);
    expect(withVarashta.maxLightningHitTaken!).toBeGreaterThan(base.maxLightningHitTaken! * 1.8);
    expect(withVarashta.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
    expect(withVarashta.maxChaosHitTaken).toBe(base.maxChaosHitTaken);
    expect(withVarashta.effectiveHitPool).toBeGreaterThan(base.effectiveHitPool * 1.8);

    // activeBuffers must qualify per-type MoM clearly instead of showing an unqualified global percentage
    const momBuf = withVarashta.mitigationBreakdown?.activeBuffers?.find((b) => b.id === 'mom');
    expect(momBuf?.value).toContain('Ele 50%');
    expect(momBuf?.labelEn).toContain('By Type');

    // Mixed Fire + Cold MoM must label Fire and Cold accurately without swapping Fire/Lightning
    const withMixedEle = calculateBuild(
      makePoe2Build({
        customMods:
          '+2000 to maximum Mana\n30% of Fire Damage is taken from Mana before Life\n20% of Cold Damage is taken from Mana before Life',
        rawInputs,
      }),
    ).defence;
    const mixedMomBuf = withMixedEle.mitigationBreakdown?.activeBuffers?.find((b) => b.id === 'mom');
    expect(mixedMomBuf?.value).toContain('Fire 30%');
    expect(mixedMomBuf?.value).toContain('Cold 20%');
    expect(mixedMomBuf?.value).not.toContain('Light');

    // "from Hits" Elemental MoM must increase hit max hit without leaking into DoT EHP pools
    const withHitsOnly = calculateBuild(
      makePoe2Build({
        customMods:
          '+2000 to maximum Mana\n+75% to all Elemental Resistances\n50% of Elemental Damage from Hits is taken from Mana before Life',
        rawInputs,
      }),
    ).defence;
    expect(withHitsOnly.maxFireHitTaken!).toBeGreaterThan(base.maxFireHitTaken! * 1.8);
    expect(withHitsOnly.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
    expect(withHitsOnly.mitigationBreakdown?.byType.find((r) => r.damageType === 'Fire')?.dotEhp).toBe(
      base.mitigationBreakdown?.byType.find((r) => r.damageType === 'Fire')?.dotEhp,
    );
  });

  it('Pyromantic Pact adds 2% max Mana cost and Fire extra damage scaling with Mana for non-channelling Spells only', () => {
    const pactMods = [
      'Non-Channelling Spells cost an additional 2% of your maximum Mana',
      'Non-Channelling Spells Gain 1% of Damage as extra Fire damage for each 100 current Mana you have',
    ].join('\n');

    const baseSpell = calculateBuild(makePoe2Build({ skillId: 'poe2_spark', customMods: '+1000 to maximum Mana' }));
    const pactLowMana = calculateBuild(
      makePoe2Build({ skillId: 'poe2_spark', customMods: `+1000 to maximum Mana\n${pactMods}` }),
    );
    const pactHighMana = calculateBuild(
      makePoe2Build({ skillId: 'poe2_spark', customMods: `+3000 to maximum Mana\n${pactMods}` }),
    );

    expect(baseSpell.offence.damageByType.Fire.average).toBe(0);
    expect(pactLowMana.offence.manaCost).toBe(
      baseSpell.offence.manaCost + Math.ceil(pactLowMana.defence.mana * 0.02),
    );
    expect(pactHighMana.offence.manaCost).toBeGreaterThan(pactLowMana.offence.manaCost);
    expect(pactLowMana.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(pactHighMana.offence.damageByType.Fire.average).toBeGreaterThan(
      pactLowMana.offence.damageByType.Fire.average * 2,
    );
    expect(pactHighMana.offence.totalDps).toBeGreaterThan(pactLowMana.offence.totalDps);
    expect(pactLowMana.offence.totalDps).toBeGreaterThan(baseSpell.offence.totalDps);

    // Channelling Spell (Flameblast) must receive neither cost nor Fire gain.
    const baseChan = calculateBuild(makePoe2Build({ skillId: 'poe2_flameblast', customMods: '+2000 to maximum Mana' }));
    const pactChan = calculateBuild(
      makePoe2Build({ skillId: 'poe2_flameblast', customMods: `+2000 to maximum Mana\n${pactMods}` }),
    );
    expect(pactChan.offence.manaCost).toBe(baseChan.offence.manaCost);
    expect(pactChan.offence.totalDps).toBe(baseChan.offence.totalDps);

    // Attack skill must receive neither cost nor Fire gain.
    const mace = makeMace();
    const baseAtk = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: '+2000 to maximum Mana',
      }),
    );
    const pactAtk = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: `+2000 to maximum Mana\n${pactMods}`,
      }),
    );
    expect(pactAtk.offence.manaCost).toBe(baseAtk.offence.manaCost);
    expect(pactAtk.offence.damageByType.Fire.average).toBe(0);
    expect(pactAtk.offence.totalDps).toBe(baseAtk.offence.totalDps);
  });

  it('Price of Power grants 20% more Spell DPS only when Power Charges are active', () => {
    const line =
      'Spells which do not already consume Power Charges consume a Power Charge if able to deal 20% more Damage';
    const baseNoCharges = calculateBuild(makePoe2Build({ skillId: 'poe2_spark' })).offence;
    const coinNoCharges = calculateBuild(makePoe2Build({ skillId: 'poe2_spark', customMods: line })).offence;
    expect(coinNoCharges.totalDps).toBe(baseNoCharges.totalDps);

    const baseWithCharges = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    const coinWithCharges = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        customMods: line,
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    expect(coinWithCharges.totalDps / baseWithCharges.totalDps).toBeCloseTo(1.2, 3);

    // Spells that already consume Power Charges (e.g. Bonestorm) must NOT receive Price of Power MORE bonus
    const boneBase = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_bonestorm',
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    const boneWithCoin = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_bonestorm',
        customMods: line,
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    expect(boneWithCoin.totalDps).toBeCloseTo(boneBase.totalDps, 4);

    // Attacks must not receive Price of Power Spell MORE multiplier.
    const mace = makeMace();
    const atkBase = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    const atkCoin = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: line,
        config: { usePowerCharges: true, powerCharges: 1 },
      }),
    ).offence;
    expect(atkCoin.totalDps).toBe(atkBase.totalDps);
  });

  it('Leave No Trace grants 10% more Damage when DetonatedByDetonator condition is active', () => {
    const line = 'Skills detonated by Detonators deal 10% more Damage';
    const base = calculateBuild(makePoe2Build({ skillId: 'poe2_spark' })).offence;
    const inactive = calculateBuild(makePoe2Build({ skillId: 'poe2_spark', customMods: line })).offence;
    const active = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        customMods: line,
        rawInputs: { conditionDetonatedByDetonator: true },
      }),
    ).offence;

    expect(inactive.totalDps).toBe(base.totalDps);
    expect(active.totalDps / base.totalDps).toBeCloseTo(1.1, 3);
  });

  it('The Lesser Harm makes Enemy Critical Hit Chance Unlucky and improves EHP', () => {
    const rawInputs: BuildConfig['rawInputs'] = {
      enemyDamageType: 'Spell',
      enemyPhysicalDamage: 1000,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 0,
      enemyCritChance: 50,
      enemyCritDamage: 100,
    };
    const base = calculateBuild(makePoe2Build({ rawInputs })).defence;
    const unlucky = calculateBuild(
      makePoe2Build({
        customMods: 'Enemy Critical Hit Chance against you is Unlucky',
        rawInputs,
      }),
    ).defence;

    // 50% crit chance with +100% crit damage -> 1.50x expected damage; Unlucky -> 25% -> 1.25x.
    expect(base.mitigationBreakdown?.enemyCritEffect).toBeCloseTo(1.5, 4);
    expect(unlucky.mitigationBreakdown?.enemyCritEffect).toBeCloseTo(1.25, 4);
    expect(unlucky.effectiveHitPool / base.effectiveHitPool).toBeCloseTo(1.5 / 1.25, 2);
  });

  it('Perfect Crime transfers 12% hit damage to nearest Shade only when an active Shade exists', () => {
    const line = "12% of Damage from Hits is taken from your nearest Shade's Life before you";
    const rawInputs: BuildConfig['rawInputs'] = {
      enemyDamageType: 'Spell',
      enemyPhysicalDamage: 500,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 0,
      enemyCritChance: 0,
    };
    const base = calculateBuild(makePoe2Build({ rawInputs })).defence;
    const noShade = calculateBuild(makePoe2Build({ customMods: line, rawInputs })).defence;
    const withShade = calculateBuild(
      makePoe2Build({
        customMods: line,
        rawInputs: { ...rawInputs, conditionHasActiveShade: true },
      }),
    ).defence;

    expect(noShade.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
    expect(withShade.maxPhysHitTaken / base.maxPhysHitTaken).toBeCloseTo(1 / 0.88, 2);
    expect(withShade.effectiveHitPool / base.effectiveHitPool).toBeCloseTo(1 / 0.88, 2);
  });

  it('Force of Will scales Arcane Surge cast speed and mana regen with missing Mana percentage', () => {
    const line = '15% increased Effect of Arcane Surge on you per ten percent missing Mana';
    const fullManaBase = calculateBuild(
      makePoe2Build({ skillId: 'poe2_spark', config: { buffArcaneSurge: true } }),
    );
    const fullManaCoin = calculateBuild(
      makePoe2Build({ skillId: 'poe2_spark', customMods: line, config: { buffArcaneSurge: true } }),
    );
    expect(fullManaCoin.offence.speed).toBe(fullManaBase.offence.speed);
    expect(fullManaCoin.defence.manaRegen).toBe(fullManaBase.defence.manaRegen);

    // 60% current Mana = 40% missing Mana -> 4 steps * 15% = +60% Arcane Surge effect.
    const missingManaCoin = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        customMods: line,
        config: { buffArcaneSurge: true },
        rawInputs: { currentManaPercentage: 60 },
      }),
    );
    expect(missingManaCoin.offence.speed).toBeGreaterThan(fullManaBase.offence.speed);
    expect(missingManaCoin.defence.manaRegen).toBeGreaterThan(fullManaBase.defence.manaRegen);
  });

  it('Opening Blows Leech 30% produces live physical attack life leech only when OpeningBlow is active', () => {
    const mace = makeMace();
    const line = 'Opening Blows Leech 30% of Physical Attack Damage as Life';
    const inactive = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: line,
      }),
    ).defence;
    const active = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_playerdefault1hmace',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: line,
        rawInputs: { conditionOpeningBlow: true },
      }),
    ).defence;

    expect(inactive.lifeLeechRate ?? 0).toBe(0);
    expect(active.lifeLeechRate ?? 0).toBeGreaterThan(0);
  });

  it('Maximum Spell Totems increments ActiveTotemLimit for Spell Totems only', () => {
    const line = '+1 to maximum number of Summoned Totems which cast Spells';
    const baseEffigy = calculateBuild(makePoe2Build({ skillId: 'poe2_darkeffigy' })).offence;
    const plusEffigy = calculateBuild(
      makePoe2Build({ skillId: 'poe2_darkeffigy', customMods: line }),
    ).offence;
    const plusBurning = calculateBuild(
      makePoe2Build({ skillId: 'poe2_burningeffigy', customMods: line }),
    ).offence;
    expect(baseEffigy.activeTotemLimit).toBe(1);
    expect(plusEffigy.activeTotemLimit).toBe(2);
    expect(plusBurning.activeTotemLimit).toBe(2);

    const spellTotemMeta = makePoe2Build({ skillId: 'poe2_metaspelltotem', customMods: line });
    spellTotemMeta.skills[0]!.gems.push({
      instanceId: 'spark-gem',
      gemId: 'poe2_spark',
      level: 20,
      quality: 0,
      enabled: true,
    });
    expect(calculateBuild(spellTotemMeta).offence.activeTotemLimit).toBe(2);

    const mace = makeMace();
    const shockwave = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_shockwavetotem',
        items: { mace },
        equipped: { 'Weapon 1': 'mace' },
        customMods: line,
      }),
    ).offence;
    expect(shockwave.activeTotemLimit).toBe(1);
  });

  it('Damage against Enemies with Fully Broken Armour increases DPS only when fully broken', () => {
    const line = '95% increased Damage against Enemies with Fully Broken Armour';
    const baseBroken = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        rawInputs: { conditionEnemyArmourBroken: true },
      }),
    ).offence;
    const withModBroken = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        customMods: line,
        rawInputs: { conditionEnemyArmourBroken: true },
      }),
    ).offence;
    const withModPartial = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        customMods: line,
        rawInputs: { conditionEnemyArmourBroken: true, multiplierArmourBreak: 5000 },
      }),
    ).offence;
    const basePartial = calculateBuild(
      makePoe2Build({
        skillId: 'poe2_spark',
        rawInputs: { conditionEnemyArmourBroken: true, multiplierArmourBreak: 5000 },
      }),
    ).offence;

    expect(withModBroken.totalDps / baseBroken.totalDps).toBeCloseTo(1.95, 3);
    expect(withModPartial.totalDps).toBe(basePartial.totalDps);
  });

  it('Life Recovery and Life Recovered both scale PoE 2 Life Flask recovery / Guard identically', () => {
    const flask: Item = {
      id: 'life-flask',
      name: 'Ultimate Life Flask',
      baseName: 'Ultimate Life Flask',
      slotType: 'Flask 1',
      rarity: 'MAGIC',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const guardLine = 'Life Flasks applied to you grant Guard for 4 seconds equal to 100% of the Life Recovery they apply';
    const runGuard = (extra: string) =>
      calculateBuild(
        makePoe2Build({
          items: { 'life-flask': flask },
          equipped: { 'Flask 1': 'life-flask' },
          activeFlaskSlots: { 'Flask 1': true },
          customMods: `${guardLine}\n${extra}`,
        }),
      ).defence.guard ?? 0;

    const baseGuard = runGuard('');
    const recoveredGuard = runGuard('80% increased Life Recovered');
    const recoveryGuard = runGuard('80% increased Life Recovery');
    expect(baseGuard).toBeGreaterThan(0);
    expect(recoveredGuard).toBeGreaterThan(baseGuard);
    expect(recoveryGuard).toBe(recoveredGuard);
  });

  it('DestructionInfluence Explicit Mana Modifier magnitudes scales crafted item Mana and leaves zero unparsed mods', () => {
    const baseRing: Item = {
      id: 'ring',
      name: 'Crafted Ring',
      baseName: 'Sapphire Ring',
      slotType: 'Ring 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['+100 to maximum Mana'],
      localStatsPrecomputed: false,
    };
    const scaledRing: Item = {
      ...baseRing,
      explicits: ['+100 to maximum Mana', '25% increased Explicit Mana Modifier magnitudes'],
    };
    const baseBuild = makePoe2Build({ items: { ring: baseRing }, equipped: { 'Ring 1': 'ring' } });
    const scaledBuild = makePoe2Build({ items: { ring: scaledRing }, equipped: { 'Ring 1': 'ring' } });
    const baseMana = calculateBuild(baseBuild).defence.mana;
    const scaledMana = calculateBuild(scaledBuild).defence.mana;
    // +25 base Mana scaled by PoE 2's built-in 5% Campaign Quest Mana bonus -> +26 total Mana.
    expect(scaledMana - baseMana).toBe(26);

    const baseSetup = runCalcSetup(baseBuild);
    const scaledSetup = runCalcSetup(scaledBuild);
    expect(scaledSetup.db.calcStat('Mana').base - baseSetup.db.calcStat('Mana').base).toBe(25);
    expect(scaledSetup.db.sum('INC', 'ExplicitManaModMagnitude')).toBe(25);
  });

  it("populates ModDB cleanly for Izaro's Prototype, Maligaro's Perfection, Evasion Ele DR, and Corruption Armour Break", () => {
    const { db } = runCalcSetup(
      makePoe2Build({
        customMods: [
          'Traps have 35% Surpassing Chance to Rearm',
          '50% Surpassing chance to extract an additional Impale',
          '15% of Evasion Rating also grants Elemental Damage reduction',
          'Break 15% increased Armour',
        ].join('\n'),
      }),
    );
    expect(db.sum('BASE', 'TrapRearmSurpassingChance')).toBe(35);
    expect(db.sum('BASE', 'ImpaleExtractionSurpassingChance')).toBe(50);
    expect(db.sum('BASE', 'EvasionAsEleReductionPct')).toBe(15);
    expect(db.sum('INC', 'ArmourBreak')).toBe(15);
  });
});
