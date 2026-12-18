import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getTreeForGame } from '@webpob/data';
import { registerOracleData } from '../oracleTestFixtures.js';
import { parseModLine } from '../modParser.js';
import { calculateBuild, computeNodePower } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';

beforeAll(registerOracleData);

function makeSword(overrides: Partial<Item> = {}): Item {
  return {
    id: 'sword_1',
    name: 'Test Sword',
    baseName: 'Broad Sword',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: {
      weaponType: 'Sword',
      twoHanded: false,
      physicalMin: 100,
      physicalMax: 100,
      attacksPerSecond: 1.5,
      critChance: 5,
    },
    ...overrides,
  };
}

function makeMace(overrides: Partial<Item> = {}): Item {
  return {
    id: 'mace_1',
    name: 'Test Mace',
    baseName: 'Totemic Greatclub',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: {
      weaponType: 'Mace',
      twoHanded: true,
      physicalMin: 100,
      physicalMax: 100,
      attacksPerSecond: 1.2,
      critChance: 5,
    },
    ...overrides,
  };
}

function makeBow(overrides: Partial<Item> = {}): Item {
  return {
    id: 'bow_1',
    name: 'Test Bow',
    baseName: 'Shortbow',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: {
      weaponType: 'Bow',
      twoHanded: true,
      physicalMin: 100,
      physicalMax: 100,
      attacksPerSecond: 1.5,
      critChance: 5,
    },
    ...overrides,
  };
}

function makeGroup(id: string, gemIds: string[]): SkillGroup {
  return {
    id,
    label: id,
    enabled: true,
    mainActiveSkillIndex: 1,
    gems: gemIds.map((gemId, idx) => ({
      instanceId: `${id}_g${idx}`,
      gemId,
      level: 20,
      quality: 0,
      enabled: true,
    })),
  };
}

function makeEviscerateBuild(opts: {
  extraGroups?: SkillGroup[];
  extraMainSupports?: string[];
  rawInputs?: Record<string, boolean | number | string>;
  customMods?: string;
  enemyIntimidated?: boolean;
  enemyIsBoss?: Build['config']['enemyIsBoss'];
  enemyColdResist?: number;
  weapon?: Item;
} = {}): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Warrior';
  b.ascendancyId = '';
  const weapon = opts.weapon ?? makeSword();
  b.items = { [weapon.id]: weapon };
  b.equipped = { 'Weapon 1': weapon.id };
  b.tree = {
    ...b.tree,
    treeVersion: '1_0',
    allocatedNodeIds: [47175],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
    socketedJewels: {},
  };
  b.skills = [
    makeGroup('main', ['poe2_eviscerate', ...(opts.extraMainSupports ?? [])]),
    ...(opts.extraGroups ?? []),
  ];
  b.mainSkillGroupId = 'main';
  b.config = {
    ...b.config,
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyColdResist: opts.enemyColdResist ?? 0,
    enemyFireResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    enemyIsBoss: opts.enemyIsBoss ?? 'None',
    enemyIntimidated: Boolean(opts.enemyIntimidated),
    enemyShocked: false,
    shockValue: 0,
    customMods: ['Your Hits can\'t be Evaded', 'Never deal Critical Hits', opts.customMods ?? ''].filter(Boolean).join('\n'),
    rawInputs: { ...(opts.rawInputs ?? {}) },
  };
  return b;
}

/**
 * Attaches an isolated build whose allocated tree contains an adjacent zeroed anchor
 * next to `targetNodeId` so `computeNodePower(build, targetNodeId)` evaluates ONLY
 * `targetNodeId`'s real PoE 2 1.0 passive tree stats without intermediate path noise.
 */
function buildForIsolatedNodePower(baseBuild: Build, targetNodeId: number): Build {
  const tree = getTreeForGame('poe2', '1_0');
  const node = tree.nodes[targetNodeId];
  expect(node, `PoE 2 1.0 node ${targetNodeId} must exist`).toBeDefined();
  const neighborId = node!.adjacent.find((id) => id !== targetNodeId && tree.nodes[id]);
  expect(neighborId, `Node ${targetNodeId} must have a valid neighbor`).toBeDefined();
  return {
    ...baseBuild,
    tree: {
      ...baseBuild.tree,
      treeVersion: '1_0',
      allocatedNodeIds: [neighborId!],
      nodeOverrides: {
        [neighborId!]: { stats: [] },
      },
    },
  };
}

describe('PoE 2 1.0 Boosted Skills & Empowered Attacks (Issues #37 & #38)', () => {
  describe('modParserPoe2 rules & compositional non-leak', () => {
    it('parses Boosted Skills and Empowered Attacks modifiers with strict condition tags', () => {
      expect(parseModLine('30% increased effect of Intimidate inflicted by Boosted Skills', 'Tree:16981', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'IntimidateEffect', type: 'INC', value: 30, tags: [{ type: 'Condition', var: 'Boosted' }] }),
      ]);
      expect(parseModLine('Gain Onslaught for 8 seconds on Killing Blow with Boosted Skills', 'Tree:44424', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:CanGainOnslaught', type: 'FLAG', value: true, tags: [{ type: 'Condition', var: 'Boosted' }] }),
        expect.objectContaining({
          name: 'Condition:Onslaught',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'Boosted' }, { type: 'Condition', var: 'KilledRecently' }],
        }),
      ]);
      expect(parseModLine('Skills gain 1 Glory when you use a Boosted Skill', 'Tree:47490', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:CanGainGlory', type: 'FLAG', value: true, tags: [{ type: 'Condition', var: 'Boosted' }] }),
      ]);
      expect(parseModLine('Hits with Empowered Attacks Impale', 'Tree:8478', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ImpaleChance', type: 'BASE', value: 100, flags: ModFlag.Attack, tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }),
      ]);
      expect(parseModLine('Empowered Attacks have 50% increased Stun Buildup', 'Tree:14777', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'StunBuildup', type: 'INC', value: 50, flags: ModFlag.Attack, tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }),
      ]);
      expect(parseModLine('20% increased Freeze Buildup with Empowered Attacks', 'Tree:52501', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'FreezeBuildup', type: 'INC', value: 20, flags: ModFlag.Attack, tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }),
      ]);
    });

    it('parses all 5 PoE 2 1.0 Boost source rules with accurate SkillType / Condition tags', () => {
      expect(parseModLine('Supported Skills are Vampirically Boosted', "Support: Silas' Hunger", { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:VampiricallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'MaxVampiricBoostUptime', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Your Strikes are Vampirically Boosted once every 6 seconds', 'Tree:46444', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:VampiricallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'VampiricBoostCooldown', type: 'BASE', value: 6, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Supported Skills are Vampirically Boosted once every 6 seconds', 'Support: Vampirism', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:VampiricallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'VampiricBoostCooldown', type: 'BASE', value: 6, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Your next Strike Skill is Vampirically Boosted after using a Life Flask', 'Tree:22247', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:HasVampiricBoostSource', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Supported Strikes are Ancestrally Boosted', "Support: Ahuana's Aid", { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:AncestrallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'MaxBoostedUptimeRatio', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Every second Strike Skill you use while Shapeshifted is Ancestrally Boosted', 'Unique: Surge of the Tide', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AncestralEmpowerment', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }, { type: 'Condition', var: 'Shapeshifted' }] }),
        expect.objectContaining({ name: 'Condition:AncestrallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }, { type: 'Condition', var: 'Shapeshifted' }] }),
      ]);
      expect(parseModLine('Strikes are Ancestrally Boosted, no more than once every 4 seconds', 'Base: Seaglass Spear', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:AncestrallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'AncestralCallCooldown', type: 'BASE', value: 4, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Buried Blades are Ancestrally Boosted', 'Base: Chieftain Sword', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:AncestrallyBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'BuriedBlade' }] }),
      ]);
      expect(parseModLine('The next Fire Spell you cast yourself after using a Warcry is Ancestrally Boosted', 'Tree:3663', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Condition:AncestrallyBoosted',
          type: 'FLAG',
          value: true,
          tags: [
            { type: 'SkillType', skillType: 'Fire' },
            { type: 'SkillType', skillType: 'Spell' },
            { type: 'Condition', var: 'UsedWarcryRecently' },
          ],
        }),
      ]);
      expect(parseModLine('Your Strikes are Holyflame Boosted once every 5 seconds', 'Base: Lumen Mace', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:HolyflameBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
        expect.objectContaining({ name: 'HolyflameBoostCooldown', type: 'BASE', value: 5, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
      expect(parseModLine('Ambushing Strikes are Lunaris Boosted', 'Base: Moon Dagger', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:LunarisBoosted', type: 'FLAG', value: true, tags: [{ type: 'SkillType', skillType: 'Strike' }] }),
      ]);
    });

    it('gates compositional fallback for Empowered / Ancestrally Boosted Attacks without affecting PoE 1 Exerted Attacks', () => {
      const empFallback = parseModLine('Empowered Attacks have 25% increased Area of Effect', 'Synthetic', { game: 'poe2' });
      expect(empFallback).toEqual([
        expect.objectContaining({ name: 'AreaOfEffect', type: 'INC', value: 25, flags: ModFlag.Attack, tags: [{ type: 'Condition', var: 'EmpoweredAttack' }] }),
      ]);
      const ancFallback = parseModLine('Ancestrally Boosted Attacks have 25% increased Area of Effect', 'Synthetic', { game: 'poe2' });
      expect(ancFallback).toEqual([
        expect.objectContaining({ name: 'AreaOfEffect', type: 'INC', value: 25, flags: ModFlag.Attack, tags: [{ type: 'Condition', var: 'AncestrallyBoosted' }] }),
      ]);
      const poe1Exerted = parseModLine('Exerted Attacks have 25% increased Area of Effect', 'Synthetic', { game: 'poe1' });
      expect(poe1Exerted[0]?.tags ?? []).toEqual([]);
    });
  });

  describe('Boosted -> Empowered -> EmpoweredAttack propagation across all 5 Boost types', () => {
    it.each([
      ['AncestrallyBoosted', 'conditionAncestrallyBoosted'],
      ['VampiricallyBoosted', 'conditionVampiricallyBoosted'],
      ['HolyflameBoosted', 'conditionHolyflameBoosted'],
      ['LunarisBoosted', 'conditionLunarisBoosted'],
      ['RunicallyBoosted', 'conditionRunicallyBoosted'],
    ] as const)('%s propagates to Boosted, Empowered, and EmpoweredAttack', (_label, configKey) => {
      const unboosted = calculateBuild(
        makeEviscerateBuild({
          customMods: [
            'Boosted Skills deal 15% increased Damage',
            'Empowered Attacks deal 35% increased Damage',
            'Empowered Attacks Gain 16% of Damage as Extra Cold Damage',
          ].join('\n'),
        }),
      );
      const plain = calculateBuild(makeEviscerateBuild());
      // Nothing leaks when unboosted!
      expect(unboosted.offence.averageHit).toBeCloseTo(plain.offence.averageHit, 4);

      const boosted = calculateBuild(
        makeEviscerateBuild({
          rawInputs: { [configKey]: true },
          customMods: [
            'Boosted Skills deal 15% increased Damage',
            'Empowered Attacks deal 35% increased Damage',
            'Empowered Attacks Gain 16% of Damage as Extra Cold Damage',
          ].join('\n'),
        }),
      );
      const boostedNoMods = calculateBuild(makeEviscerateBuild({ rawInputs: { [configKey]: true } }));
      // 15% + 35% = 50% INC Damage AND 16% Extra Cold Damage.
      // For VampiricallyBoosted, innate 30% MORE Physical scales only the Physical packet (PoE 2 isolated gains):
      // (100 * 1.5 * 1.3 + 16 * 1.5) / (100 * 1.3) = 219 / 130.
      const expectedRatio = configKey === 'conditionVampiricallyBoosted' ? 219 / 130 : 1.5 * 1.16;
      expect(boosted.offence.damageByType.Cold.average).toBeGreaterThan(0);
      expect(boosted.offence.averageHit / boostedNoMods.offence.averageHit).toBeCloseTo(expectedRatio, 2);
    });

    it('Empowered alone does NOT activate Boosted Skills modifiers', () => {
      const base = calculateBuild(makeEviscerateBuild({ rawInputs: { conditionEmpowered: true } }));
      const withBoostedOnlyMod = calculateBuild(
        makeEviscerateBuild({
          rawInputs: { conditionEmpowered: true },
          customMods: 'Boosted Skills deal 15% increased Damage',
        }),
      );
      const withEmpoweredMod = calculateBuild(
        makeEviscerateBuild({
          rawInputs: { conditionEmpowered: true },
          customMods: 'Empowered Attacks deal 35% increased Damage\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage',
        }),
      );
      expect(withBoostedOnlyMod.offence.averageHit).toBeCloseTo(base.offence.averageHit, 4);
      expect(withEmpoweredMod.offence.averageHit / base.offence.averageHit).toBeCloseTo(1.35 * 1.16, 2);
    });

    it('Fist Of Kalguur support Runically Boosts Slams and adds 20% Damage as Extra Physical', () => {
      const slamBase = makeEviscerateBuild({
        weapon: makeMace(),
        customMods: 'Boosted Skills deal 15% increased Damage\nEmpowered Attacks deal 35% increased Damage',
      });
      slamBase.skills = [makeGroup('main', ['poe2_earthshatter'])];
      const withoutSupport = calculateBuild(slamBase);

      const slamKalguur = {
        ...slamBase,
        skills: [makeGroup('main', ['poe2_earthshatter', 'poe2_fistofkalguursupport'])],
      };
      const withSupport = calculateBuild(slamKalguur);
      // 1.2x (20% DamageGainAsPhysical) * 1.5x (15% Boosted + 35% Empowered) = 1.8x
      expect(withSupport.offence.averageHit / withoutSupport.offence.averageHit).toBeCloseTo(1.8, 2);
    });
  });

  describe('conditionBoosted: true on Eviscerate (剔骨) + computeNodePower hover DPS preview', () => {
    it('activates Boosted & Empowered passive tree nodes and returns dpsDelta > 0 via computeNodePower', () => {
      const boostedBase = makeEviscerateBuild({
        rawInputs: { conditionBoosted: true, conditionKilledRecently: true },
        enemyIntimidated: true,
      });
      const unboostedBase = makeEviscerateBuild({
        rawInputs: { conditionKilledRecently: true },
        enemyIntimidated: true,
      });

      const dpsNodes: ReadonlyArray<[number, string]> = [
        [37739, 'Boosted Skill Damage (+15%)'],
        [40321, 'Boosted Skill Damage (+15%)'],
        [53739, 'Boosted Skill Damage (+15%)'],
        [16981, 'For Justice (+30% Intimidate Effect)'],
        [44424, 'For Battle (Onslaught on Killing Blow with Boosted Skills)'],
        [7668, 'Crushing Fear (+35% Empowered Attack Damage)'],
        [44974, 'Hail (+16% Extra Cold)'],
        [20511, 'Cremating Cries (+15% Phys as Extra Fire)'],
        [3988, 'Empowered Attack Damage (+16%)'],
      ];

      for (const [nodeId, label] of dpsNodes) {
        const boostedPower = computeNodePower(buildForIsolatedNodePower(boostedBase, nodeId), nodeId);
        expect(boostedPower.dpsDelta, `Expected dpsDelta > 0 for ${label} (${nodeId}) when conditionBoosted=true`).toBeGreaterThan(0);

        // Verify unboosted baseline does NOT leak Empowered/Boosted damage
        if (nodeId !== 7668) {
          // Crushing Fear also has unconditional +10% Intimidate Effect when enemyIntimidated=true
          const unboostedPower = computeNodePower(buildForIsolatedNodePower(unboostedBase, nodeId), nodeId);
          expect(unboostedPower.dpsDelta, `Expected dpsDelta === 0 for ${label} (${nodeId}) when unboosted`).toBe(0);
        }
      }
    });

    it('activates Weapon Mastery: Malice Impale, Rakiata\'s Flow resistance inversion, and Unerring Power under conditionBoosted', () => {
      // Weapon Mastery: Malice (8478) -> ImpaleChance BASE 100 gated on EmpoweredAttack.
      // Note: PoE 2 intentionally zeroes legacy impaleDps (calcOffence.ts) because PoE 2 Impale
      // requires a separate non-impaling hit to extract; verify the mod tag + end-to-end EmpoweredAttack
      // activation via Hail / Rakiata's Flow / Unerring Power below.
      const maliceMods = parseModLine('Hits with Empowered Attacks Impale', 'Tree:8478', { game: 'poe2' });
      expect(maliceMods).toEqual([
        expect.objectContaining({
          name: 'ImpaleChance',
          type: 'BASE',
          value: 100,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'EmpoweredAttack' }],
        }),
      ]);
      const bMaliceUnboosted = makeEviscerateBuild({ customMods: 'Hits with Empowered Attacks Impale' });
      const bMaliceBoosted = makeEviscerateBuild({
        rawInputs: { conditionBoosted: true },
        customMods: 'Hits with Empowered Attacks Impale\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage',
      });
      const setupUnboosted = runCalcSetup(bMaliceUnboosted);
      expect(setupUnboosted.db.sum('BASE', 'ImpaleChance', ModFlag.Attack)).toBe(0);
      const maliceUnboostedOut = calculateBuild(bMaliceUnboosted);
      const maliceBoostedOut = calculateBuild(bMaliceBoosted);
      // End-to-end EmpoweredAttack propagation from conditionBoosted inside calculateBuild (no manual setCondition)
      expect(maliceBoostedOut.offence.averageHit / maliceUnboostedOut.offence.averageHit).toBeCloseTo(1.16, 2);

      // Rakiata's Flow resistance inversion (50% Cold Res -> -50% -> 3.0x Cold hit multiplier)
      const rakiataUnboosted = calculateBuild(
        makeEviscerateBuild({
          extraMainSupports: ['poe2_rakiatasflowsupport'],
          enemyColdResist: 50,
          customMods: '100% of Physical Damage Converted to Cold Damage',
        }),
      );
      const rakiataBoosted = calculateBuild(
        makeEviscerateBuild({
          extraMainSupports: ['poe2_rakiatasflowsupport'],
          rawInputs: { conditionBoosted: true },
          enemyColdResist: 50,
          customMods: '100% of Physical Damage Converted to Cold Damage',
        }),
      );
      expect(rakiataBoosted.offence.averageHit / rakiataUnboosted.offence.averageHit).toBeCloseTo(3.0, 2);

      // Unerring Power (+30% more Accuracy Rating & 30% less Cost when Empowered)
      const unerringUnboostedBuild = makeEviscerateBuild({ extraMainSupports: ['poe2_unerringpowersupport'] });
      unerringUnboostedBuild.config.customMods = 'Never deal Critical Hits';
      const unerringBoostedBuild = makeEviscerateBuild({
        extraMainSupports: ['poe2_unerringpowersupport'],
        rawInputs: { conditionBoosted: true },
      });
      unerringBoostedBuild.config.customMods = 'Never deal Critical Hits';
      const unerringUnboosted = calculateBuild(unerringUnboostedBuild);
      const unerringBoosted = calculateBuild(unerringBoostedBuild);
      expect(unerringBoosted.offence.manaCost).toBeLessThan(unerringUnboosted.offence.manaCost);
      expect((unerringBoosted.offence.accuracyRating ?? 0) / (unerringUnboosted.offence.accuracyRating ?? 1)).toBeCloseTo(1.3, 2);
    });
  });

  describe('Intimidate warcry, Vampiric Boost sources, Non-melee Empowered Attacks & Infernal Cry fix', () => {
    it('Intimidate warcry empowers Eviscerate in MAX and Boss AVERAGE modes without activating Boosted-only nodes', () => {
      for (const mode of ['MAX', 'AVERAGE'] as const) {
        const base = makeEviscerateBuild({
          extraGroups: [makeGroup('warcry', ['poe2_intimidate'])],
          enemyIsBoss: 'Pinnacle',
          rawInputs: mode === 'MAX' ? { warcryMode: 'MAX' } : {},
        });
        const crushingFear = computeNodePower(buildForIsolatedNodePower(base, 7668), 7668);
        const hail = computeNodePower(buildForIsolatedNodePower(base, 44974), 44974);
        const boostedOnly = computeNodePower(buildForIsolatedNodePower(base, 40321), 40321);
        expect(crushingFear.dpsDelta, `Crushing Fear should increase DPS in ${mode} mode`).toBeGreaterThan(0);
        expect(hail.dpsDelta, `Hail should increase DPS in ${mode} mode`).toBeGreaterThan(0);
        expect(boostedOnly.dpsDelta, `Boosted-only node 40321 must NOT activate from Intimidate warcry (${mode})`).toBe(0);
      }
    });

    it("Silas' Hunger and periodic Vampiric Boost (Determination / Vampirism) grant innate 30% more Physical + Boosted/Empowered scaling", () => {
      const plain = calculateBuild(makeEviscerateBuild());
      const silas = calculateBuild(makeEviscerateBuild({ extraMainSupports: ['poe2_silashungersupport'] }));
      // Innate Vampiric Boost: 30% more Physical hit damage
      expect(silas.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.3, 2);

      const silasWithNodes = calculateBuild(
        makeEviscerateBuild({
          extraMainSupports: ['poe2_silashungersupport'],
          customMods: 'Boosted Skills deal 15% increased Damage\nEmpowered Attacks deal 35% increased Damage',
        }),
      );
      expect(silasWithNodes.offence.averageHit / silas.offence.averageHit).toBeCloseTo(1.5, 2);

      // Periodic 6s Vampiric Boost (Weapon Mastery: Determination 46444 / Vampirism / Gothic Sword)
      const periodicAvg = calculateBuild(
        makeEviscerateBuild({
          customMods: 'Your Strikes are Vampirically Boosted once every 6 seconds',
        }),
      );
      const periodicMax = calculateBuild(
        makeEviscerateBuild({
          rawInputs: { warcryMode: 'MAX' },
          customMods: 'Your Strikes are Vampirically Boosted once every 6 seconds',
        }),
      );
      expect(periodicAvg.offence.averageHit).toBeGreaterThan(plain.offence.averageHit);
      expect(periodicAvg.offence.averageHit).toBeLessThan(periodicMax.offence.averageHit);
      expect(periodicMax.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.3, 2);

      // Periodic 6s Vampiric Boost must scale Empowered-gated Hail & Boosted-gated Damage INC by uptime in AVERAGE mode (not leak 100%)
      const periodicHailAvg = calculateBuild(
        makeEviscerateBuild({
          customMods:
            'Your Strikes are Vampirically Boosted once every 6 seconds\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage\nBoosted Skills deal 15% increased Damage',
        }),
      );
      const periodicHailMax = calculateBuild(
        makeEviscerateBuild({
          rawInputs: { warcryMode: 'MAX' },
          customMods:
            'Your Strikes are Vampirically Boosted once every 6 seconds\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage\nBoosted Skills deal 15% increased Damage',
        }),
      );
      expect(periodicHailAvg.offence.averageHit).toBeGreaterThan(periodicAvg.offence.averageHit);
      expect(periodicHailAvg.offence.averageHit).toBeLessThan(periodicHailMax.offence.averageHit);
      // Full MAX hit: Physical (1.30x Vampiric) + Extra Cold (0.16x Hail), both scaled by 1.15x Boosted INC = 1.15 * 1.46 = 1.679x
      expect(periodicHailMax.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.15 * (1.3 + 0.16), 2);
    });

    it('grants exact +20% Cast Speed (not +40%) on a Boosted Spell with For Battle + KilledRecently', () => {
      const spellBase = makeEviscerateBuild({
        rawInputs: { conditionBoosted: true, conditionKilledRecently: true },
        customMods: 'Never deal Critical Hits',
      });
      spellBase.skills = [makeGroup('main', ['poe2_fireball'])];
      const withoutForBattle = calculateBuild(spellBase);
      const withForBattle = calculateBuild({
        ...spellBase,
        config: {
          ...spellBase.config,
          customMods: `${spellBase.config.customMods}\nGain Onslaught for 4 seconds on Killing Blow with Boosted Skills`,
        },
      });
      expect(withForBattle.offence.speed / withoutForBattle.offence.speed).toBeCloseTo(1.2, 2);
    });

    it('scales periodic Fist of War I and Ancestral Empowerment (50% uptime) properly between AVERAGE and MAX modes', () => {
      const makeSlamBuild = (opts: { extraMainSupports?: string[]; customMods?: string; rawInputs?: Record<string, string | number | boolean> } = {}) => {
        const b = makeEviscerateBuild({
          weapon: makeMace(),
          extraMainSupports: opts.extraMainSupports,
          customMods: opts.customMods,
          rawInputs: opts.rawInputs,
        });
        b.skills = [makeGroup('main', ['poe2_earthshatter', ...(opts.extraMainSupports ?? [])])];
        return b;
      };

      const slamPlain = calculateBuild(makeSlamBuild());
      const fowAvg = calculateBuild(
        makeSlamBuild({
          extraMainSupports: ['poe2_fistofwarsupport'],
          customMods: 'Empowered Attacks Gain 16% of Damage as Extra Cold Damage\nBoosted Skills deal 15% increased Damage',
        }),
      );
      const fowMax = calculateBuild(
        makeSlamBuild({
          extraMainSupports: ['poe2_fistofwarsupport'],
          rawInputs: { warcryMode: 'MAX' },
          customMods: 'Empowered Attacks Gain 16% of Damage as Extra Cold Damage\nBoosted Skills deal 15% increased Damage',
        }),
      );
      expect(fowAvg.offence.averageHit).toBeGreaterThan(slamPlain.offence.averageHit);
      expect(fowAvg.offence.averageHit).toBeLessThan(fowMax.offence.averageHit);

      // Ancestral Empowerment (every second Slam is Ancestrally Boosted -> 50% uptime in AVERAGE, 100% + 30% MORE in MAX)
      const ancEmpAvg = calculateBuild(
        makeSlamBuild({
          customMods: 'Every second Slam Skill you use yourself is Ancestrally Boosted\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage',
        }),
      );
      const ancEmpMax = calculateBuild(
        makeSlamBuild({
          rawInputs: { warcryMode: 'MAX' },
          customMods: 'Every second Slam Skill you use yourself is Ancestrally Boosted\nEmpowered Attacks Gain 16% of Damage as Extra Cold Damage',
        }),
      );
      expect(ancEmpAvg.offence.averageHit / slamPlain.offence.averageHit).toBeCloseTo(1.08, 2);
      expect(ancEmpMax.offence.averageHit / slamPlain.offence.averageHit).toBeCloseTo(1.16 * 1.3, 2);
    });

    it('applies Empowered Attacks deal X% increased Damage to non-melee Bow Attacks with The Empty Roar', () => {
      const bowBase = makeEviscerateBuild({
        weapon: makeBow(),
        customMods: 'All Attacks count as Empowered Attacks',
      });
      bowBase.skills = [makeGroup('main', ['poe2_lightningarrow'])];
      const baseOut = calculateBuild(bowBase);
      const withEmpInc = calculateBuild({
        ...bowBase,
        config: {
          ...bowBase.config,
          customMods: `${bowBase.config.customMods}\nEmpowered Attacks deal 35% increased Damage`,
        },
      });
      const withBoostedOnly = calculateBuild({
        ...bowBase,
        config: {
          ...bowBase.config,
          customMods: `${bowBase.config.customMods}\nBoosted Skills deal 15% increased Damage`,
        },
      });
      expect(withEmpInc.offence.averageHit / baseOut.offence.averageHit).toBeCloseTo(1.35, 2);
      expect(withBoostedOnly.offence.averageHit).toBeCloseTo(baseOut.offence.averageHit, 4);
    });

    it('applies Empowered Attacks deal X% increased Damage from Infernal Cry alone (L1186 fix)', () => {
      for (const mode of ['MAX', 'AVERAGE'] as const) {
        const icBase = makeEviscerateBuild({
          extraGroups: [makeGroup('ic', ['poe2_infernallcry'])],
          enemyIsBoss: 'Pinnacle',
          rawInputs: mode === 'MAX' ? { warcryMode: 'MAX' } : {},
        });
        const before = calculateBuild(icBase);
        const after = calculateBuild({
          ...icBase,
          config: {
            ...icBase.config,
            customMods: `${icBase.config.customMods}\nEmpowered Attacks deal 35% increased Damage`,
          },
        });
        expect(after.offence.averageHit, `Infernal Cry alone must activate EmpoweredIncrease (${mode})`).toBeGreaterThan(before.offence.averageHit);
        if (mode === 'MAX') {
          expect(after.offence.averageHit / before.offence.averageHit).toBeCloseTo(1.35, 2);
        }
      }
    });
  });
});
