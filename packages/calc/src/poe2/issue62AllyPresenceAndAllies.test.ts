import { beforeAll, describe, expect, it } from 'vitest';
import {
  DAMAGE_TYPES,
  type Build,
  type CalcAllySummary,
  type Item,
  type SkillGroup,
} from '@webpob/core';
import { findShortestPathToNode, getTreeForGame } from '@webpob/data';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { calculateBuild, detectActiveAllyCandidates, isSkillGroupValidForActiveWeaponSet, parseModLines } from '../index.js';
import { registerOracleData } from '../oracleTestFixtures.js';

function assertFiniteAllySummary(ally: CalcAllySummary): void {
  const numericFields = [
    ally.level,
    ally.effectiveLevel,
    ally.quality,
    ally.activeCount,
    ally.perUnitDps,
    ally.totalDps,
    ally.hitDps,
    ally.dotDps,
    ally.bleedDps,
    ally.igniteDps,
    ally.poisonDps,
    ally.averageHit,
    ally.speed,
    ally.critChance,
    ally.critMultiplier,
    ally.hitChance,
    ally.life,
    ally.energyShield,
    ally.armour,
    ally.evasion,
    ally.physDamageReduction,
    ally.blockChance,
    ally.spellBlockChance,
    ally.fireResist,
    ally.fireMaxResist,
    ally.coldResist,
    ally.coldMaxResist,
    ally.lightningResist,
    ally.lightningMaxResist,
    ally.chaosResist,
    ally.chaosMaxResist,
    ally.lifeRegen,
    ally.movementSpeedPct,
    ally.effectiveHitPool,
    ...DAMAGE_TYPES.map((dt) => ally.maxHitTaken[dt]),
  ];
  for (const val of numericFields) {
    expect(Number.isFinite(val)).toBe(true);
  }
  if (ally.damageByType) {
    for (const dt of DAMAGE_TYPES) {
      const range = ally.damageByType[dt];
      expect(Number.isFinite(range.min)).toBe(true);
      expect(Number.isFinite(range.max)).toBe(true);
      expect(Number.isFinite(range.average)).toBe(true);
    }
  }
}

function makePoe2Build(overrides: Partial<Build> = {}): Build {
  const tree = getTreeForGame('poe2', '1_0');
  const startNode = tree.classStartNodeIds['Mercenary'] ?? 50986;
  return {
    id: 'test-poe2-issue62',
    notes: '',
    game: 'poe2',
    name: 'Issue 62 Synthetic PoE 2 Build',
    level: 90,
    classId: 'Mercenary',
    ascendancyId: 'Witchhunter',
    activeWeaponSet: 1,
    tree: {
      title: 'Default',
      treeVersion: '1_0',
      allocatedNodeIds: [startNode],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    },
    items: {
      xbow: {
        id: 'xbow',
        name: 'Synthetic Crossbow',
        baseName: 'Dyad Crossbow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: ['Adds 80 to 140 Physical Damage'],
        weaponStats: {
          weaponType: 'Crossbow',
          twoHanded: true,
          physicalMin: 120,
          physicalMax: 220,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      },
    },
    equipped: { 'Weapon 1': 'xbow' },
    skills: [
      {
        id: 'gas_grenade',
        label: 'Gas Grenade',
        enabled: true,
        gems: [
          {
            instanceId: 'g_gas',
            gemId: 'poe2_toxicgrenade',
            level: 20,
            quality: 20,
            enabled: true,
            skillPart: 2,
          },
        ],
      },
    ],
    mainSkillGroupId: 'gas_grenade',
    config: {
      enemyLevel: 82,
      enemyIsBoss: 'None',
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 0,
      enemyEvasion: 0,
      usePowerCharges: false,
      powerCharges: 0,
      useFrenzyCharges: false,
      frenzyCharges: 0,
      useEnduranceCharges: false,
      enduranceCharges: 0,
      onslaught: false,
      rage: 0,
      enemyShocked: false,
      shockValue: 0,
      enemyChilled: false,
      enemyIntimidated: false,
      enemyUnnerved: false,
      witheredStacks: 0,
      customMods: '',
      rawInputs: {},
    },
    ...overrides,
  };
}

describe('Issue #62 — PoE 2 Smart Auto-Default Ally in Presence & CalcOutput.allies', () => {
  beforeAll(() => {
    registerOracleData();
  });

  it('auto-enables NearbyAlly from Ravenous Swarm for #37872 Presence Present and honors multiplierNearbyAlly = 0 override', () => {
    const baseBuild = makePoe2Build();
    const tree = getTreeForGame('poe2', '1_0');
    const pathToPresencePresent =
      findShortestPathToNode(tree, new Set(baseBuild.tree.allocatedNodeIds), 37872) ?? [];
    const allocatedWithNode = [...new Set([...baseBuild.tree.allocatedNodeIds, ...pathToPresencePresent, 37872])];
    // Verify the ratio cleanly by comparing Presence Present ON vs OFF on the exact same tree
    const withNode = makePoe2Build({
      tree: {
        ...baseBuild.tree,
        allocatedNodeIds: allocatedWithNode,
      },
      skills: [
        ...baseBuild.skills,
        {
          id: 'swarm',
          label: 'Ravenous Swarm',
          enabled: true,
          gems: [{ instanceId: 'g_swarm', gemId: 'poe2_ravenousswarm', level: 20, quality: 0, enabled: true }],
        },
      ],
    });

    const autoOut = calculateBuild(withNode);
    expect(autoOut.allyPresence).toMatchObject({
      allyInPresence: true,
      effectiveNearbyAllies: 1,
      isAutoDefault: true,
      autoDetectedAllyCount: 1,
      hasCompanion: false,
      companionInPresence: false,
      isCompanionAutoDefault: false,
    });
    expect(autoOut.allyPresence?.autoSources.map((s) => s.en)).toContain('Ravenous Swarm');
    expect(autoOut.allies).toHaveLength(1);
    expect(autoOut.allies![0]).toMatchObject({
      groupId: 'swarm',
      gemInstanceId: 'g_swarm',
      gemId: 'poe2_ravenousswarm',
      kind: 'minion',
      sourceKind: 'gem',
      activeCount: 1,
    });
    expect(autoOut.allies![0]!.life).toBeGreaterThan(0);
    assertFiniteAllySummary(autoOut.allies![0]!);

    // Explicit multiplierNearbyAlly = 0 cleanly disables #37872's +35% increased Attack Damage
    const manualOff = calculateBuild({
      ...withNode,
      config: {
        ...withNode.config,
        rawInputs: { ...withNode.config.rawInputs, multiplierNearbyAlly: 0 },
      },
    });
    expect(manualOff.allyPresence).toMatchObject({
      allyInPresence: false,
      effectiveNearbyAllies: 0,
      isAutoDefault: false,
      autoDetectedAllyCount: 1,
    });
    // Compare against the exact same path without #37872 to confirm #37872's +35% Attack Damage
    const withoutNode = calculateBuild({
      ...withNode,
      tree: {
        ...withNode.tree,
        allocatedNodeIds: allocatedWithNode.filter((id) => id !== 37872),
      },
    });
    expect(autoOut.offence.poisonDps).toBeGreaterThan(manualOff.offence.poisonDps);
    expect(manualOff.offence.poisonDps).toBeCloseTo(withoutNode.offence.poisonDps, 4);

    // Disabling Ravenous Swarm (with no other allies) automatically turns allyInPresence OFF
    const swarmDisabled = calculateBuild({
      ...withNode,
      skills: withNode.skills.map((g) => (g.id === 'swarm' ? { ...g, enabled: false } : g)),
    });
    expect(swarmDisabled.allyPresence).toMatchObject({
      allyInPresence: false,
      effectiveNearbyAllies: 0,
      isAutoDefault: false,
      autoDetectedAllyCount: 0,
    });
    expect(swarmDisabled.allies).toEqual([]);
    expect(swarmDisabled.offence.poisonDps).toBeCloseTo(manualOff.offence.poisonDps, 4);
  });

  it('evaluates Stage 2 defence mods gated on "while an Ally is in your Presence" from auto-default and override', () => {
    const build = makePoe2Build({
      skills: [
        ...makePoe2Build().skills,
        {
          id: 'swarm',
          label: 'Ravenous Swarm',
          enabled: true,
          gems: [{ instanceId: 'g_swarm', gemId: 'poe2_ravenousswarm', level: 20, quality: 0, enabled: true }],
        },
      ],
      config: {
        ...makePoe2Build().config,
        customMods: [
          'Regenerate 1% of maximum Life per second while an Ally is in your Presence',
          '50% increased Mana Regeneration Rate while an Ally is in your Presence',
        ].join('\n'),
      },
    });

    const autoOn = calculateBuild(build);
    const manualOff = calculateBuild({
      ...build,
      config: { ...build.config, rawInputs: { multiplierNearbyAlly: 0 } },
    });

    expect(autoOn.defence.lifeRegen).toBeGreaterThan(manualOff.defence.lifeRegen);
    expect(autoOn.defence.manaRegen).toBeGreaterThan(manualOff.defence.manaRegen);
  });

  it('keeps Ally in Presence and Companion in Presence independently overridable for Companion builds', () => {
    const build = makePoe2Build({
      skills: [
        ...makePoe2Build().skills,
        {
          id: 'companion',
          label: 'Companion',
          enabled: true,
          gems: [
            {
              instanceId: 'g_beast',
              gemId: 'poe2_tamebeast',
              level: 20,
              quality: 0,
              enabled: true,
              nameSpec: 'Companion: Diretusk Boar',
            },
          ],
        },
      ],
      config: {
        ...makePoe2Build().config,
        customMods: [
          '50% increased Attack Damage while you have an Ally in your Presence',
          '100% increased Attack Damage while your Companion is in your Presence',
        ].join('\n'),
      },
    });

    const bothAuto = calculateBuild(build);
    expect(bothAuto.allyPresence).toMatchObject({
      allyInPresence: true,
      isAutoDefault: true,
      hasCompanion: true,
      companionInPresence: true,
      isCompanionAutoDefault: true,
    });
    expect(bothAuto.allies).toHaveLength(1);
    expect(bothAuto.allies![0]).toMatchObject({
      kind: 'companion',
      monsterPickerKind: 'beast',
      activeCount: 1,
      maxCount: 1,
    });

    // Unchecking Ally in Presence (multiplierNearbyAlly = 0) removes only the +50% Ally mod,
    // while keeping the +100% Companion mod active.
    const allyOffCompOn = calculateBuild({
      ...build,
      config: { ...build.config, rawInputs: { multiplierNearbyAlly: 0 } },
    });
    expect(allyOffCompOn.allyPresence).toMatchObject({
      allyInPresence: false,
      companionInPresence: true,
    });

    // Unchecking Companion in Presence (companionInPresence = false) removes only the +100% Companion mod,
    // while keeping the +50% Ally mod active.
    const allyOnCompOff = calculateBuild({
      ...build,
      config: { ...build.config, rawInputs: { companionInPresence: false } },
    });
    expect(allyOnCompOff.allyPresence).toMatchObject({
      allyInPresence: true,
      companionInPresence: false,
    });

    const bothOff = calculateBuild({
      ...build,
      config: {
        ...build.config,
        rawInputs: { multiplierNearbyAlly: 0, companionInPresence: false },
      },
    });
    expect(bothOff.allyPresence).toMatchObject({
      allyInPresence: false,
      companionInPresence: false,
    });

    expect(bothAuto.offence.poisonDps / bothOff.offence.poisonDps).toBeCloseTo(2.5, 2);
    expect(allyOffCompOn.offence.poisonDps / bothOff.offence.poisonDps).toBeCloseTo(2.0, 2);
    expect(allyOnCompOff.offence.poisonDps / bothOff.offence.poisonDps).toBeCloseTo(1.5, 2);
  });

  it('discovers unmounted Sceptre and Hysseg Claw item pets on active set and excludes weapon-swapped or 2H-displaced offhand grants', () => {
    const wand: Item = {
      id: 'wand1',
      name: 'Synthetic Wand',
      baseName: 'Withered Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const bow2h: Item = {
      id: 'bow2h',
      name: 'Synthetic Two-Hand Bow',
      baseName: 'Shortbow',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
      weaponStats: {
        weaponType: 'Bow',
        twoHanded: true,
        physicalMin: 50,
        physicalMax: 90,
        attacksPerSecond: 1.2,
        critChance: 5,
      },
    };
    const sceptre: Item = {
      id: 'sceptre1',
      name: 'Rattling Sceptre',
      nameZh: '响骨权杖',
      baseName: 'Rattling Sceptre',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      implicits: ['Grants Skill: Level 14 Skeletal Warrior'],
      explicits: ['+100 to Spirit'],
    };
    const claw: Item = {
      id: 'claw1',
      name: "Hysseg's Claw",
      nameZh: '希塞格之爪',
      baseName: 'Piercing Claw',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: ['Grants Skill: Level 15 Cackling Companions'],
    };

    // 1. Wand (Weapon 1) + Rattling Sceptre (Weapon 2) -> unmounted itemMinion on Weapon Set 1
    const withSceptre = makePoe2Build({
      items: { wand1: wand, sceptre1: sceptre },
      equipped: { 'Weapon 1': 'wand1', 'Weapon 2': 'sceptre1' },
    });
    const outSet1 = calculateBuild(withSceptre);
    expect(outSet1.allyPresence?.allyInPresence).toBe(true);
    expect(outSet1.allyPresence?.isAutoDefault).toBe(true);
    expect(outSet1.allies).toHaveLength(1);
    expect(outSet1.allies![0]!.groupId).toBeUndefined();
    expect(outSet1.allies![0]).toMatchObject({
      gemId: 'poe2_skeletalwarrior',
      kind: 'itemMinion',
      sourceKind: 'item',
      slot: 'Weapon 2',
      level: 14,
    });
    expect(outSet1.allies![0]!.activeCount).toBe(2);
    expect(outSet1.allyPresence?.effectiveNearbyAllies).toBe(2);
    expect(outSet1.allies![0]!.grantKey).toBeTruthy();
    expect(outSet1.allies![0]!.sourceLabel?.en).toBe('Rattling Sceptre');
    expect(outSet1.allies![0]!.sourceLabel?.zh).toBe('响骨权杖');
    assertFiniteAllySummary(outSet1.allies![0]!);

    // 2. Switching to empty Weapon Set 2 removes the Sceptre pet and turns allyInPresence OFF
    const outSet2 = calculateBuild({ ...withSceptre, activeWeaponSet: 2 });
    expect(outSet2.allies).toEqual([]);
    expect(outSet2.allyPresence?.allyInPresence).toBe(false);

    // 3. Equipping a 2H Bow in Weapon 1 with the Sceptre in Weapon 2 (without Giant's Blood)
    //    displaces the offhand Sceptre from both calc.allies and calc.allyPresence!
    const displaced = makePoe2Build({
      items: { bow2h, sceptre1: sceptre },
      equipped: { 'Weapon 1': 'bow2h', 'Weapon 2': 'sceptre1' },
    });
    const outDisplaced = calculateBuild(displaced);
    expect(outDisplaced.allies).toEqual([]);
    expect(outDisplaced.allyPresence?.allyInPresence).toBe(false);

    const mounted = detectActiveAllyCandidates(withSceptre)[0]!.group;
    mounted.includeInFullDps = true;
    withSceptre.skills.push(mounted);
    expect(calculateBuild(withSceptre).offence.fullDpsBreakdown).toMatchObject([{ count: 2 }]);
    const swapped = calculateBuild({ ...withSceptre, activeWeaponSet: 2, mainSkillGroupId: mounted.id });
    expect(swapped.allies).toEqual([]);
    expect(swapped.offence.fullDpsBreakdown ?? []).toEqual([]);
    mounted.gems[0]!.count = 1;
    const single = calculateBuild(withSceptre);
    expect(single.allies).toMatchObject([{ activeCount: 1 }]);
    expect(single.allyPresence?.effectiveNearbyAllies).toBe(1);
    expect(single.offence.fullDpsBreakdown).toMatchObject([{ count: 1 }]);
    mounted.gems[0]!.count = 3;
    displaced.skills = [
      { id: 'spark', enabled: true, label: 'Spark',
        gems: [{ gemId: 'poe2_spark', instanceId: 'spark', level: 20, quality: 0, enabled: true }] },
      mounted,
    ];
    displaced.mainSkillGroupId = mounted.id;
    for (const invalid of [displaced, importBuildFromCode(encodeBuildToPobCode(displaced)).build]) {
      expect(isSkillGroupValidForActiveWeaponSet(invalid, invalid.skills.at(-1)!)).toBe(false);
      const result = calculateBuild(invalid);
      expect(result.allies).toEqual([]);
      expect(result.allyPresence?.effectiveNearbyAllies).toBe(0);
      expect(result.offence.fullDps ?? 0).toBe(0);
      expect(result.offence.fullDpsBreakdown ?? []).toEqual([]);
      expect(result.offence.mainSkillName.en).toBe('Spark');
    }
    // Replacing the sceptre with an otherwise valid offhand also removes its grant.
    const replaced = { ...withSceptre, items: { wand1: wand, sceptre1: { ...sceptre, baseName: 'Iron Buckler', implicits: [] } } };
    expect(isSkillGroupValidForActiveWeaponSet(replaced, mounted)).toBe(false);
    expect(calculateBuild(replaced).allies).toEqual([]);

    // 4. Hysseg's Claw in Weapon 1 -> unmounted itemMinion + companion presence auto-enabled
    const withClaw = makePoe2Build({
      items: { claw1: claw },
      equipped: { 'Weapon 1': 'claw1' },
    });
    const outClaw = calculateBuild(withClaw);
    expect(outClaw.allyPresence?.allyInPresence).toBe(true);
    expect(outClaw.allyPresence?.hasCompanion).toBe(true);
    expect(outClaw.allyPresence?.companionInPresence).toBe(true);
    expect(outClaw.allies).toHaveLength(1);
    expect(outClaw.allies![0]!.groupId).toBeUndefined();
    expect(outClaw.allies![0]).toMatchObject({
      gemId: 'poe2_hyenacackle',
      kind: 'itemMinion',
      sourceKind: 'item',
      slot: 'Weapon 1',
      level: 15,
    });
    assertFiniteAllySummary(outClaw.allies![0]!);
    expect(outClaw.allies![0]!.activeCount).toBe(8);
    expect(outClaw.allyPresence?.effectiveNearbyAllies).toBe(8);
    claw.baseName = 'Familial Talisman';
    claw.explicits = ['Grants Skill: Level 10 Cackling Companions'];
    const pack = detectActiveAllyCandidates(withClaw)[0]!.group;
    pack.includeInFullDps = true;
    for (const count of [undefined, 1]) {
      const expected = count ?? 7;
      pack.gems[0]!.count = count;
      const result = calculateBuild({ ...withClaw, skills: [...withClaw.skills, pack] });
      expect(result.allies).toMatchObject([{ activeCount: expected }]);
      expect(result.allyPresence).toMatchObject({ autoDetectedAllyCount: expected, effectiveNearbyAllies: expected });
      expect(result.offence.fullDpsBreakdown).toMatchObject([{ count: expected }]);
    }
  });

  it('caps a mounted Infernal Hound at one and discards it when its granting node is removed', () => {
    const build = makePoe2Build({ classId: 'Witch', ascendancyId: 'Infernalist', items: {}, equipped: {} });
    build.tree.allocatedNodeIds = [17754];
    const group = detectActiveAllyCandidates(build)[0]!.group;
    group.includeInFullDps = true;
    build.skills.push(group);
    const single = calculateBuild(build);
    group.gems[0]!.count = 3;
    const out = calculateBuild(build);
    expect(out.allies).toMatchObject([{ activeCount: 1, maxCount: 1 }]);
    expect(out.allyPresence?.effectiveNearbyAllies).toBe(1);
    expect(out.offence.fullDps).toBeGreaterThan(0);
    expect(out.offence.fullDps).toBe(single.offence.fullDps);
    expect(out.offence.fullDps).toBe(out.allies![0]!.perUnitDps);
    expect(out.offence.fullDpsBreakdown).toMatchObject([{ count: 1 }]);
    build.tree.allocatedNodeIds = [];
    expect(isSkillGroupValidForActiveWeaponSet(build, group)).toBe(false);
    expect(calculateBuild(build).offence.fullDpsBreakdown ?? []).toEqual([]);
  });

  it('retains edited party resistances, damage and Presence through share codes', () => {
    const build = makePoe2Build({
      items: {}, equipped: {}, mainSkillGroupId: 'spark',
      skills: [{ id: 'spark', enabled: true, label: 'Spark',
        gems: [{ gemId: 'poe2_spark', instanceId: 'spark', level: 20, quality: 0, enabled: true }] }],
    });
    const baseline = calculateBuild(build);
    build.config.importedPartyMods = [
      ...parseModLines(['+30% to all Elemental Resistances', '15% increased Attack Speed'], 'Party', { game: 'poe2' }),
      { name: 'DamageTaken', type: 'INC', value: 10, flags: 0, keywordFlags: 0, source: 'Party', target: 'enemy',
        tags: [{ type: 'Condition', var: 'Frozen', neg: true }] },
    ];
    const before = calculateBuild(build);
    expect(before.defence.fireResist).toBe(baseline.defence.fireResist + 30);
    expect(before.allyPresence?.effectiveNearbyAllies).toBe(1);
    const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(restored.config.importedPartyMods).toHaveLength(5);
    const after = calculateBuild(restored);
    for (const key of ['fireResist', 'coldResist', 'lightningResist'] as const) {
      expect(after.defence[key]).toBe(before.defence[key]);
    }
    expect(before.offence.totalDps).toBeGreaterThan(baseline.offence.totalDps);
    expect(after.offence.totalDps).toBe(before.offence.totalDps);
    expect(after.allyPresence).toEqual(before.allyPresence);
  });

  it('produces complete finite CalcAllySummary entries for a multi-ally PoE 2 army', () => {
    const groups: SkillGroup[] = [
      {
        id: 'sk_war',
        label: 'Skeletal Warrior',
        enabled: true,
        gems: [
          { instanceId: 'g_war', gemId: 'poe2_skeletalwarrior', level: 20, quality: 0, enabled: true, count: 4 },
          { instanceId: 's_life', gemId: 'poe2_meatshieldsupport', level: 20, quality: 0, enabled: true },
        ],
      },
      {
        id: 'sk_ars',
        label: 'Skeletal Arsonist',
        enabled: true,
        includeInFullDps: true,
        gems: [
          { instanceId: 'g_ars', gemId: 'poe2_skeletalarsonist', level: 20, quality: 0, enabled: true, count: 3 },
        ],
      },
      {
        id: 'sk_hound',
        label: 'Infernal Hound',
        enabled: true,
        gems: [
          { instanceId: 'g_hound', gemId: 'poe2_ascendancysummoninfernalhound', level: 20, quality: 0, enabled: true },
        ],
      },
    ];

    const build = makePoe2Build({
      classId: 'Witch',
      ascendancyId: 'Infernalist',
      skills: groups,
      mainSkillGroupId: 'sk_ars',
    });

    const out = calculateBuild(build);
    expect(out.allies).toHaveLength(3);
    expect(out.allyPresence).toMatchObject({
      allyInPresence: true,
      isAutoDefault: true,
      autoDetectedAllyCount: 8,
    });

    const byGem = new Map(out.allies!.map((a) => [a.gemId, a]));
    const warrior = byGem.get('poe2_skeletalwarrior')!;
    const arsonist = byGem.get('poe2_skeletalarsonist')!;
    const hound = byGem.get('poe2_ascendancysummoninfernalhound')!;

    expect(warrior).toBeDefined();
    expect(warrior.activeCount).toBe(4);
    expect(warrior.supportGems.length).toBe(1);
    expect(warrior.life).toBeGreaterThan(1000);
    expect(warrior.isUndead).toBe(true);

    expect(arsonist).toBeDefined();
    expect(arsonist.activeCount).toBe(3);
    expect(arsonist.isMainSkill).toBe(true);
    expect(arsonist.life).toBeGreaterThan(1000);
    expect(arsonist.perUnitDps).toBe(149.13);
    expect(arsonist.igniteDps).toBe(0.03);
    // All three Arsonists hit, but only one ignite applies to the target.
    expect(arsonist.totalDps).toBeCloseTo(arsonist.hitDps * arsonist.activeCount + arsonist.igniteDps, 2);
    expect(out.offence.fullDps).toBe(447.33);
    expect(arsonist.totalDps).toBe(out.offence.fullDps);

    expect(hound).toBeDefined();
    expect(hound.kind).toBe('ascendancyMinion');
    expect(hound.activeCount).toBe(1);
    expect(hound.maxCount).toBe(1);
    expect(hound.life).toBeGreaterThan(1000);

    for (const ally of out.allies!) {
      assertFiniteAllySummary(ally);
    }
  });

  it('attributes imported Knight Summon Squire to Esteemed Mentor as an ascendancy companion without beast picker', () => {
    const build = makePoe2Build({
      classId: 'Duelist',
      ascendancyId: 'Knight',
      tree: {
        ...makePoe2Build().tree,
        treeVersion: '1_0',
        allocatedNodeIds: [52006],
      },
      skills: [
        {
          id: 'wg_squire',
          label: 'Summon Squire',
          enabled: true,
          gems: [
            {
              instanceId: 'g_squire',
              gemId: 'poe2_summonsquire',
              level: 19,
              quality: 0,
              enabled: true,
            },
          ],
        },
      ],
    });

    const out = calculateBuild(build);
    expect(out.allies).toHaveLength(1);
    const squire = out.allies![0]!;
    expect(squire).toMatchObject({
      gemId: 'poe2_summonsquire',
      kind: 'companion',
      sourceKind: 'ascendancy',
      activeCount: 1,
      actorLevel: 89,
      str: 114,
      dex: 114,
      int: 114,
      fireResist: 30,
      damageTakenModPct: -80,
    });
    expect(squire.monsterPickerKind).toBeUndefined();
    expect(squire.sourceLabel?.en).toBe('Esteemed Mentor');
    expect(squire.sourceLabel?.zh).toBe('尊崇导师');
    expect(out.allyPresence).toMatchObject({
      allyInPresence: true,
      hasCompanion: true,
      companionInPresence: true,
    });
  });

  it('keeps the Sceptre Presence aura and the selected Squire payload in both offence summaries', () => {
    const baseline = makePoe2Build();
    const build = makePoe2Build({
      classId: 'Duelist', ascendancyId: 'Knight',
      tree: { ...baseline.tree, allocatedNodeIds: [52006] },
      config: { ...baseline.config, usePowerCharges: true, powerCharges: 4 },
      items: {
        sceptre: {
          id: 'sceptre', name: 'Omen Sceptre', baseName: 'Omen Sceptre', slotType: 'Weapon 1',
          rarity: 'RARE', quality: 0, implicits: [],
          explicits: ['Allies in your Presence deal 40% increased Damage', 'Allies in your Presence Regenerate 2% of their Maximum Life per second'],
        },
        staff: {
          id: 'staff', name: 'Long Quarterstaff', baseName: 'Long Quarterstaff', slotType: 'Squire Weapon 1',
          rarity: 'RARE', quality: 0, implicits: [], explicits: [],
        },
      },
      equipped: { 'Weapon 1': 'sceptre', 'Squire Weapon 1': 'staff' },
      skills: [{
        id: 'squire', label: 'Summon Squire', enabled: true, mainActiveSkillIndex: 2,
        gems: [
          { instanceId: 'summon', gemId: 'poe2_summonsquire', level: 20, quality: 0, enabled: true },
          { instanceId: 'whirling', gemId: 'poe2_whirlingassault', level: 20, quality: 0, enabled: true },
          { instanceId: 'thunder', gemId: 'poe2_fallingthunder', level: 21, quality: 20, enabled: true, skillPart: 2 },
        ],
      }],
      mainSkillGroupId: 'squire',
    });
    const { offence, allies } = calculateBuild(build);
    const squire = allies!.find(ally => ally.gemInstanceId === 'summon')!;
    expect(offence.averageHit).toBeGreaterThan(0);
    expect(offence.offenceSummary?.dominantIncDamagePct).toBe(40);
    expect(squire).toMatchObject({
      isMainSkill: true,
      mountedSkillName: offence.mainSkillName,
      mountedSkillGemId: 'poe2_fallingthunder',
      mountedSkillGemInstanceId: 'thunder',
      mountedSkillPartIndex: 2,
      mountedSkillParts: [
        { index: 1, label: { en: 'Melee', zh: '近战', zhTw: '近戰' } },
        { index: 2, label: { en: 'Projectile', zh: '投射物', zhTw: '投射物' } },
      ],
      perUnitDps: offence.totalDps,
      totalDps: offence.totalDps,
      hitDps: offence.hitDps,
      averageHit: offence.averageHit,
      speed: offence.speed,
      critChance: offence.critChance,
      critMultiplier: offence.critMultiplier,
      damageByType: offence.damageByType,
      lifeRegen: Math.round(squire.life * 22) / 100,
    });
    build.config.rawInputs = { ...build.config.rawInputs, minionInPresence: false };
    const distant = calculateBuild(build).allies!.find(ally => ally.gemInstanceId === 'summon')!;
    expect(distant.lifeRegen).toBeCloseTo(distant.life * 0.2, 2);
  });

  it('publishes mountedSkillEffectiveLevel for Squire even when a player skill is the main skill', () => {
    const baseline = makePoe2Build();
    const build = makePoe2Build({
      classId: 'Duelist', ascendancyId: 'Knight',
      tree: { ...baseline.tree, allocatedNodeIds: [52006] },
      config: { ...baseline.config, usePowerCharges: true, powerCharges: 4 },
      items: {
        sceptre: {
          id: 'sceptre', name: 'Omen Sceptre', baseName: 'Omen Sceptre', slotType: 'Weapon 1',
          rarity: 'RARE', quality: 0, implicits: [], explicits: ['+5 to Level of all Melee Skills'],
        },
        staff: {
          id: 'staff', name: 'Long Quarterstaff', baseName: 'Long Quarterstaff', slotType: 'Squire Weapon 1',
          rarity: 'RARE', quality: 0, implicits: [], explicits: [],
        },
        squireGloves: {
          id: 'squireGloves', name: 'Squire Gloves', baseName: 'Furtive Wraps', slotType: 'Squire Gloves',
          rarity: 'RARE', quality: 0, implicits: [], explicits: ['+2 to Level of all Melee Skills'],
        },
      },
      equipped: { 'Weapon 1': 'sceptre', 'Squire Weapon 1': 'staff', 'Squire Gloves': 'squireGloves' },
      skills: [
        {
          id: 'player_main', label: 'Resonating Shield', enabled: true, mainActiveSkillIndex: 1,
          gems: [{ instanceId: 'shield', gemId: 'poe2_resonatingshield', level: 19, quality: 0, enabled: true }],
        },
        {
          id: 'squire', label: 'Summon Squire', enabled: true, mainActiveSkillIndex: 2,
          gems: [
            { instanceId: 'summon', gemId: 'poe2_summonsquire', level: 20, quality: 0, enabled: true },
            { instanceId: 'thunder', gemId: 'poe2_fallingthunder', level: 21, quality: 20, enabled: true, skillPart: 2 },
          ],
        },
      ],
      mainSkillGroupId: 'player_main',
    });

    const out = calculateBuild(build);
    const squire = out.allies!.find(ally => ally.gemInstanceId === 'summon')!;
    expect(squire.isMainSkill).toBe(false);
    expect(squire.mountedSkillGemId).toBe('poe2_fallingthunder');
    expect(squire.mountedSkillEffectiveLevel).toBe(23);
    expect(squire.mountedSkillPartIndex).toBe(2);
    expect(squire.perUnitDps).toBeGreaterThan(0);
  });

  it('applies Companion presence resistance and life modifiers to Tame Beast and Wolf Pack without leaking to non-companions', () => {
    const base = makePoe2Build({
      skills: [
        ...makePoe2Build().skills,
        {
          id: 'beast_group', label: 'Tame Beast', enabled: true,
          gems: [{ instanceId: 'g_beast', gemId: 'poe2_tamebeast', level: 20, quality: 0, enabled: true, nameSpec: 'Companion: Diretusk Boar' }],
        },
        {
          id: 'wolf_group', label: 'Wolf Pack', enabled: true,
          gems: [{ instanceId: 'g_wolf', gemId: 'poe2_wolfpack', level: 20, quality: 0, enabled: true }],
        },
        {
          id: 'cleric_group', label: 'Skeletal Cleric', enabled: true,
          gems: [{ instanceId: 'g_cleric', gemId: 'poe2_skeletalcleric', level: 20, quality: 0, enabled: true }],
        },
      ],
    });
    const buffed = makePoe2Build({
      skills: base.skills,
      config: {
        ...base.config,
        customMods: [
          'Companions in your Presence have +12% to all Elemental Resistances',
          'Allies in your Presence have +15% to all Elemental Resistances',
          'Companions have 20% increased maximum Life',
        ].join('\n'),
      },
    });
    const outOfPresence = makePoe2Build({
      skills: base.skills,
      config: {
        ...buffed.config,
        rawInputs: { minionInPresence: false },
      },
    });

    const baseAllies = calculateBuild(base).allies!;
    const buffedAllies = calculateBuild(buffed).allies!;
    const distantAllies = calculateBuild(outOfPresence).allies!;
    const byId = (list: CalcAllySummary[], id: string) => list.find(a => a.gemInstanceId === id)!;

    for (const id of ['g_beast', 'g_wolf']) {
      const b = byId(baseAllies, id);
      const on = byId(buffedAllies, id);
      const off = byId(distantAllies, id);
      expect(on.fireResist - b.fireResist).toBe(27);
      expect(on.coldResist - b.coldResist).toBe(27);
      expect(on.lightningResist - b.lightningResist).toBe(27);
      expect(on.life).toBeGreaterThan(b.life);
      // Out of presence removes both Presence-gated resistance mods while keeping unconditional Companion Life.
      expect(off.fireResist).toBe(b.fireResist);
      expect(off.coldResist).toBe(b.coldResist);
      expect(off.lightningResist).toBe(b.lightningResist);
      expect(off.life).toBe(on.life);
    }

    const baseCleric = byId(baseAllies, 'g_cleric');
    const buffedCleric = byId(buffedAllies, 'g_cleric');
    expect(buffedCleric.fireResist - baseCleric.fireResist).toBe(15);
    expect(buffedCleric.life).toBe(baseCleric.life);
  });
});
