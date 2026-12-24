import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '@webpob/codec';
import { getGemById, registerLocaleOverlay, registerUniques } from '@webpob/data';
import { calculateBuild, ModDB, resolveActiveMinionCount, runCalcSetup } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

function makePoe1Build(overrides: Partial<Build> = {}): Build {
  return {
    id: 'test-poe1-ally',
    notes: '',
    game: 'poe1',
    name: 'Synthetic PoE 1 Ally Build',
    level: 90,
    classId: 'Witch',
    ascendancyId: 'Necromancer',
    activeWeaponSet: 1,
    tree: {
      title: 'Default',
      treeVersion: '3_28',
      allocatedNodeIds: [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    },
    items: {
      sword: {
        id: 'sword',
        name: 'Synthetic Sword',
        baseName: 'Corsair Sword',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: [],
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 80,
          physicalMax: 150,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      },
    },
    equipped: { 'Weapon 1': 'sword' },
    skills: [
      {
        id: 'main_atk',
        label: 'Cyclone',
        enabled: true,
        gems: [{ instanceId: 'g_cyc', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
      },
    ],
    mainSkillGroupId: 'main_atk',
    config: {
      enemyLevel: 84,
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

describe('Ally Presence & CalcOutput.allies (PoE 1 & Shared Rules)', () => {
  beforeAll(() => {
    registerOracleData();
  });

  it('resolves an English-only Fang in both Chinese locales and keeps one spider across a share round trip', () => {
    const read = (file: string) => JSON.parse(readFileSync(
      new URL(`../../../apps/web/public/data/poe1-${file}.json`, import.meta.url), 'utf8'));
    registerUniques(read('uniques'));
    registerLocaleOverlay('poe1', 'zh-TW', read('i18n-zh-TW'));
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe1_arakaali_squire_raise_spiders')!.xml);
    const gem = build.skills.find(g => g.id === build.mainSkillGroupId)!.gems[0]!;
    const full = calculateBuild(build);
    // Reorder before export to exercise item ID remapping in the Skill source.
    build.items = Object.fromEntries(Object.entries(build.items).reverse());
    expect(full.allies![0]!.sourceLabel).toEqual({
      en: "Arakaali's Fang", zh: '阿拉卡力之牙', zhTw: '艾爾卡莉之牙',
    });
    expect(full.offence.fullDps).toBeGreaterThan(0);
    for (const count of [3, 1, 25]) {
      gem.count = count;
      const actual = Math.min(count, 20);
      const out = calculateBuild(importBuildFromCode(encodeBuildToPobCode(build)).build);
      expect(out.allies).toMatchObject([{ activeCount: actual, maxCount: 20 }]);
      expect(out.allyPresence?.autoDetectedAllyCount).toBe(actual);
      expect(out.offence.fullDpsBreakdown?.[0]?.count).toBe(actual);
      expect(out.offence.fullDps).toBeCloseTo(full.offence.fullDps! * actual / 20, 1);
    }
  });

  it.each([1, 2])('includes only selected PoE 1 summon %i in a shared Full DPS group', mainActiveSkillIndex => {
    const group = {
      id: 'army', enabled: true, label: 'Army', includeInFullDps: true, mainActiveSkillIndex,
      gems: ['poe1_raisezombie', 'poe1_summonskeletons'].map(gemId =>
        ({ gemId, instanceId: gemId, level: 20, quality: 0, enabled: true })),
    };
    const out = calculateBuild(makePoe1Build({ skills: [group], mainSkillGroupId: group.id }));
    const selected = out.allies![mainActiveSkillIndex - 1]!;
    expect(out.allies?.filter(a => a.includeInFullDps)).toEqual([selected]);
    expect(selected.isMainSkill).toBe(true);
    expect(out.offence.fullDpsBreakdown).toMatchObject([{ skillName: selected.name }]);
    expect(out.offence.fullDps).toBeCloseTo(selected.totalDps, 1);
  });

  it('uses resolved limits plus one party member for automatic Presence and player damage', () => {
    const build = makePoe1Build({ items: {}, equipped: {}, mainSkillGroupId: 'poe1_spark' });
    build.skills = ['poe1_spark', 'poe1_raisezombie'].map(gemId => ({
      id: gemId, label: gemId, enabled: true,
      gems: [{ gemId, instanceId: gemId, level: 20, quality: 0, enabled: true }],
    }));
    const base = { flags: 0, keywordFlags: 0, source: 'Party' };
    build.config.importedPartyMods = [
      { ...base, name: 'ActiveZombieLimit', type: 'BASE', value: 2 },
      { ...base, name: 'Damage', type: 'INC', value: 20, tags: [{ type: 'Multiplier', var: 'NearbyAlly' }] },
    ];
    const auto = calculateBuild(build);
    expect(auto.allies).toMatchObject([{ activeCount: 8 }]);
    expect(auto.allyPresence).toMatchObject({ autoDetectedAllyCount: 9, effectiveNearbyAllies: 9 });
    build.config.rawInputs = { multiplierNearbyAlly: 9 };
    expect(calculateBuild(build).offence.totalDps).toBe(auto.offence.totalDps);
    build.config.rawInputs = { multiplierNearbyAlly: 0 };
    const off = calculateBuild(build);
    expect(off.allyPresence).toMatchObject({ autoDetectedAllyCount: 9, effectiveNearbyAllies: 0 });
    expect(off.offence.totalDps).toBeLessThan(auto.offence.totalDps);
  });

  it('applies automatic Rallying Cry exertions to melee attacks only', () => {
    const build = makePoe1Build();
    build.skills = ['poe1_cleave', 'poe1_rallyingcry', 'poe1_infernalcry', 'poe1_raisezombie'].map(gemId => ({
      id: gemId, label: gemId, enabled: true,
      gems: [{ gemId, instanceId: gemId, level: 20, quality: 0, enabled: true }],
    }));
    build.config.rawInputs = { warcryMode: 'MAX' };
    const hits = (id: string) => {
      build.mainSkillGroupId = id;
      const auto = calculateBuild(build).offence.averageHit;
      const off = calculateBuild({ ...build, config: { ...build.config,
        rawInputs: { warcryMode: 'MAX', multiplierNearbyAlly: 0 } } }).offence.averageHit;
      return auto / off;
    };
    expect(hits('poe1_cleave')).toBeCloseTo(1.25, 2);
    expect(hits('poe1_infernalcry')).toBe(1);
  });

  it('applies fixed limits to explicit counts and includes additional Sentinels of Purity', () => {
    const minionDb = new ModDB();
    const minionBase = getGemById('poe1', 'poe1_heraldofpurity')!.minionBase!;
    const playerDb = new ModDB();
    const count = (gemId: string, explicitCount = 99) => resolveActiveMinionCount({
      game: gemId.startsWith('poe2') ? 'poe2' : 'poe1', minionBase, minionDb, playerDb,
      gemInst: { gemId }, explicitCount,
    });
    for (const id of ['poe1_animateguardian', 'poe1_animateguardianaltx', 'poe1_heraldofagony',
      'poe2_rhoamount', 'poe2_tamebeast', 'poe2_summonbeast']) expect(count(id), id).toBe(1);
    expect(count('poe1_summonskitterbots')).toBe(2);
    expect(count('poe1_manifestdancingdervishes')).toBe(2);
    expect(count('poe1_heraldofpurity', 1)).toBe(1);
    expect(count('poe1_heraldofpurity')).toBe(4);
    playerDb.addMod({ name: 'ActiveSentinelOfPurityLimit', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Passive' });
    expect(count('poe1_heraldofpurity')).toBe(5);
  });

  it("discovers unmounted Arakaali's Fang Raise Spiders in calc.allies (maxCount 20) and auto-enables NearbyAlly / HaveNearbyAlly", () => {
    const arakaali: Item = {
      id: 'arakaali',
      name: "Arakaali's Fang",
      nameZh: '阿拉卡力之牙',
      baseName: 'Fiend Dagger',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 20,
      implicits: [],
      explicits: ['100% chance to Trigger Level 1 Raise Spiders on Kill'],
      weaponStats: {
        weaponType: 'Dagger',
        twoHanded: false,
        physicalMin: 60,
        physicalMax: 140,
        attacksPerSecond: 1.4,
        critChance: 6.5,
      },
    };
    const build = makePoe1Build({
      items: { arakaali },
      equipped: { 'Weapon 1': 'arakaali' },
    });

    const out = calculateBuild(build);
    expect(out.allyPresence).toMatchObject({
      allyInPresence: true,
      isAutoDefault: true,
      effectiveNearbyAllies: 20,
      autoDetectedAllyCount: 20,
    });
    expect(runCalcSetup(build).db.getEvalContext().conditions.HaveNearbyAlly).toBe(true);

    expect(out.allies).toHaveLength(1);
    const spiders = out.allies![0]!;
    expect(spiders.groupId).toBeUndefined();
    expect(spiders).toMatchObject({
      gemId: 'poe1_raisespiders',
      kind: 'itemMinion',
      sourceKind: 'item',
      slot: 'Weapon 1',
      activeCount: 20,
      maxCount: 20,
    });
    expect(spiders.sourceLabel?.en).toBe("Arakaali's Fang");
    expect(spiders.sourceLabel?.zh).toBe('阿拉卡力之牙');
    expect(spiders.life).toBeGreaterThan(0);
    expect(spiders.totalDps).toBeCloseTo(spiders.perUnitDps * spiders.activeCount, 1);

    // Explicit multiplierNearbyAlly = 0 overrides both NearbyAlly and HaveNearbyAlly to OFF
    const disabled = {
      ...build,
      config: { ...build.config, rawInputs: { multiplierNearbyAlly: 0 } },
    };
    expect(calculateBuild(disabled).allyPresence).toMatchObject({
      allyInPresence: false,
      effectiveNearbyAllies: 0,
      isAutoDefault: false,
    });
    expect(runCalcSetup(disabled).db.getEvalContext().conditions.HaveNearbyAlly).toBeFalsy();
  });

  it('excludes non-summon offerings, marks, corpse, and command utility skills from allies and allyPresence', () => {
    const poe1Utility = makePoe1Build({
      skills: [
        ...makePoe1Build().skills,
        {
          id: 'utils',
          label: 'Utilities',
          enabled: true,
          gems: [
            { instanceId: 'u1', gemId: 'poe1_fleshoffering', level: 20, quality: 0, enabled: true },
            { instanceId: 'u2', gemId: 'poe1_boneoffering', level: 20, quality: 0, enabled: true },
            { instanceId: 'u3', gemId: 'poe1_spiritoffering', level: 20, quality: 0, enabled: true },
            { instanceId: 'u4', gemId: 'poe1_convocation', level: 20, quality: 0, enabled: true },
            { instanceId: 'u5', gemId: 'poe1_desecrate', level: 20, quality: 0, enabled: true },
            { instanceId: 'u6', gemId: 'poe1_signalprey', level: 20, quality: 0, enabled: true },
            { instanceId: 'u7', gemId: 'poe1_penancemark', level: 20, quality: 0, enabled: true },
          ],
        },
      ],
    });
    const out1 = calculateBuild(poe1Utility);
    expect(out1.allies).toEqual([]);
    expect(out1.allyPresence).toMatchObject({
      allyInPresence: false,
      effectiveNearbyAllies: 0,
      autoDetectedAllyCount: 0,
    });

    const poe2Utility: Build = {
      ...makePoe1Build(),
      game: 'poe2',
      classId: 'Witch',
      ascendancyId: 'Infernalist',
      tree: {
        title: 'Default',
        treeVersion: '1_0',
        allocatedNodeIds: [],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
      skills: [
        {
          id: 'u_poe2',
          label: 'Utilities',
          enabled: true,
          gems: [
            { instanceId: 'p1', gemId: 'poe2_painoffering', level: 20, quality: 0, enabled: true },
            { instanceId: 'p2', gemId: 'poe2_boneoffering', level: 20, quality: 0, enabled: true },
            { instanceId: 'p3', gemId: 'poe2_wolfpounce', level: 20, quality: 0, enabled: true },
          ],
        },
      ],
      mainSkillGroupId: 'u_poe2',
    };
    const out2 = calculateBuild(poe2Utility);
    expect(out2.allies).toEqual([]);
    expect(out2.allyPresence?.allyInPresence).toBe(false);
  });

  it('auto-defaults allyInPresence from importedPartyMods and explicit multiplierSummonedMinion config', () => {
    const withParty = makePoe1Build({
      config: {
        ...makePoe1Build().config,
        importedPartyMods: [
          {
            name: 'FireResist',
            type: 'BASE',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Party (Aura): Purity of Fire',
          },
        ],
      },
    });
    const partyOut = calculateBuild(withParty);
    expect(partyOut.allyPresence).toMatchObject({
      allyInPresence: true,
      isAutoDefault: true,
      autoDetectedAllyCount: 1,
    });
    expect(partyOut.allyPresence?.autoSources).toContainEqual({
      en: 'Party Member',
      zh: '队伍成员',
      zhTw: '隊伍成員',
    });

    const withCfgMinions = makePoe1Build({
      config: {
        ...makePoe1Build().config,
        rawInputs: { multiplierSummonedMinion: 3 },
      },
    });
    const cfgOut = calculateBuild(withCfgMinions);
    expect(cfgOut.allyPresence).toMatchObject({
      allyInPresence: true,
      isAutoDefault: true,
      effectiveNearbyAllies: 3,
      autoDetectedAllyCount: 3,
    });
    expect(cfgOut.allyPresence?.autoSources).toContainEqual({
      en: 'Summoned Minions',
      zh: '召唤生物',
      zhTw: '召喚物',
    });
  });
});
