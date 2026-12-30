import { computeAuthenticAilmentAndSkillDots } from '../ailmentAndDotEngine.js';
import { injectCompiledGemMods } from '../actorBusRuntime.js';
import { applyPoe2PartTiming } from './skillPartTiming.js';
import { estimatePoe2EnergySource } from './poe2MetaTriggers.js';
import { runCalcSetup } from '../calcSetup.js';
import { computeNodePowerWithRunner } from '../calcBreakdown.js';
import { isSingleLevelSkill } from '../gemBonus.js';
import { matchesPoe2WeaponType, parsePoe2WeaponRequirements, resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { applyPoe2LightRadiusToArea } from './uniqueMechanicsPoe2.js';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type EquipmentSlotId, type GemInstance, type Item, type SkillGroup } from '@webpob/core';
import {
  createEmptyBuild,
  getGemById,
  getBaseItemStats,
  registerGemsData,
  type CompactGemsPayload,
} from '@webpob/data';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData, rootDir } from '../oracleTestFixtures.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { computeSkillCadence } from '../trapMineTotemOffence.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';

let rawPoe2Gems: CompactGemsPayload;

beforeAll(() => {
  registerOracleData();
  rawPoe2Gems = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'apps/web/public/data/poe2-gems.json'), 'utf8'),
  ) as CompactGemsPayload;

  const syntheticGems: CompactGemsPayload['gems'] = [
    {
      id: 'sync46_disabled_parry', en: 'Parry', cat: 'active', color: 'green',
      tags: ['attack'], stypes: ['Attack', 'Hit'], ct: 1,
      cmods: [{ n: 'CannotParry', t: 'FLAG', v: true }],
    },
    {
      id: 'sync46_wyvern_flame_breath',
      en: 'Flame Breath (Synthetic)',
      cat: 'active',
      color: 'red',
      tags: ['area', 'attack', 'channelling', 'fire', 'shapeshift', 'wyvern'],
      stypes: ['Area', 'Attack', 'Channel', 'Cooldown', 'Fire', 'Hit', 'Shapeshift', 'Sustained', 'Wyvern'],
      ct: 1,
      cd: 6,
      asm: 8,
      am: 109,
      cmods: [
        { n: 'SkillPhysicalDamageConvertToFire', t: 'BASE', v: 100 },
        { n: 'CooldownDoesNotLimitSkillSpeed', t: 'FLAG', v: true },
      ],
      sdata: {
        BaseMultiplier: 1.09,
        attackSpeedMultiplier: 700,
        cooldown: 6,
        minChannelTime: 3,
        storedUses: 1,
      },
    },
    {
      id: 'sync46_cooldown_capped_attack',
      en: 'Cooldown Capped Attack (Synthetic)',
      cat: 'active',
      color: 'red',
      tags: ['area', 'attack', 'fire'],
      stypes: ['Area', 'Attack', 'Cooldown', 'Fire', 'Hit'],
      ct: 1,
      cd: 6,
      asm: 8,
      am: 109,
      cmods: [{ n: 'SkillPhysicalDamageConvertToFire', t: 'BASE', v: 100 }],
      sdata: {
        BaseMultiplier: 1.09,
        attackSpeedMultiplier: 700,
        cooldown: 6,
        storedUses: 1,
      },
    },
    {
      id: 'sync46_enfeeble',
      en: 'Enfeeble',
      cat: 'active',
      color: 'blue',
      tags: ['spell', 'curse', 'area', 'duration'],
      stypes: ['Spell', 'Area', 'Duration', 'AppliesCurse'],
      ct: 0.7,
      cmods: [
        { n: 'Damage', t: 'MORE', v: -29, tg: 'enemy' },
      ],
      qmods: [{ n: 'CurseEffect', t: 'INC', v: 0.5 }],
    },
    {
      id: 'sync46_spell_payload',
      en: 'Synthetic Spell',
      cat: 'active',
      color: 'blue',
      tags: ['spell', 'fire'],
      stypes: ['Spell', 'Damage', 'Hit'],
      ct: 1,
      cc: 0,
      bd: { Fire: [100, 100] },
    },
    {
      id: 'sync46_from_item_support',
      en: 'Synthetic Scaling Support',
      cat: 'support',
      color: 'blue',
      tags: ['support', 'spell'],
      reqTypes: ['Spell'],
      cmods: [{ n: 'Damage', t: 'MORE', v: 20 }],
      qmods: [{ n: 'Damage', t: 'INC', v: 1 }],
      ls: {
        10: { cmods: [{ n: 'Damage', t: 'MORE', v: 10 }] },
        12: { cmods: [{ n: 'Damage', t: 'MORE', v: 12 }] },
        15: { cmods: [{ n: 'Damage', t: 'MORE', v: 15 }] },
        20: { cmods: [{ n: 'Damage', t: 'MORE', v: 20 }] },
      },
    },
  ];

  registerGemsData('poe2', {
    ...rawPoe2Gems,
    count: rawPoe2Gems.gems.length + syntheticGems.length,
    gems: [...rawPoe2Gems.gems, ...syntheticGems],
  });
});

afterAll(() => {
  registerGemsData('poe2', rawPoe2Gems);
});

function makePoe2Build(overrides: Partial<Build> = {}): Build {
  const base = createEmptyBuild('poe2');
  return {
    ...base,
    level: 90,
    tree: { ...base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    items: {},
    equipped: {},
    skills: [],
    config: {
      ...base.config,
      enemyLevel: 82,
      enemyIsBoss: 'None',
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 0,
      enemyEvasion: 0,
      enemyShocked: false,
      shockValue: 0,
      customMods: '',
      rawInputs: {},
    },
    ...overrides,
  };
}

const makeGemInst = (gemId: string, extra: Partial<GemInstance> = {}): GemInstance => ({
  instanceId: `${gemId}_${extra.fromItem ? 'item' : 'sock'}`,
  gemId,
  level: 20,
  quality: 0,
  enabled: true,
  ...extra,
});

describe('PoB2 Sync #46 runtime mechanics (3d6df1a6..bad4982d)', () => {
  describe('1. Soul Eater (#2851)', () => {
    it('grants 1% Attack, Cast, Warcry, and Totem Placement Speed per stack when CanHaveSoulEater is active, capped at 50', () => {
      const db10 = new ModDB();
      db10.addMod({ name: 'Condition:CanHaveSoulEater', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Test' });
      const build10 = makePoe2Build({
        config: {
          ...makePoe2Build().config,
          rawInputs: { multiplierSoulEater: 10 },
        },
      });
      evaluateAurasAndWatchersEye({
        build: build10,
        playerDb: db10,
        maxMana: 1000,
      });
      expect(db10.sum('INC', 'Speed', ModFlag.Attack)).toBe(10);
      expect(db10.sum('INC', 'Speed', ModFlag.Spell)).toBe(10);
      expect(db10.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Warcry)).toBe(10);
      expect(db10.sum('INC', 'TotemPlacementSpeed')).toBe(10);

      const db60 = new ModDB();
      db60.addMod({ name: 'Condition:CanHaveSoulEater', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Test' });
      const build60 = makePoe2Build({
        config: {
          ...makePoe2Build().config,
          rawInputs: { multiplierSoulEater: 60 },
        },
      });
      evaluateAurasAndWatchersEye({
        build: build60,
        playerDb: db60,
        maxMana: 1000,
      });
      expect(db60.sum('INC', 'Speed', ModFlag.Attack)).toBe(50);
      expect(db60.sum('INC', 'Speed', ModFlag.Spell)).toBe(50);
      expect(db60.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Warcry)).toBe(50);
      expect(db60.sum('INC', 'TotemPlacementSpeed')).toBe(50);

      // Verify end-to-end spell cast speed scales by exactly +10% with 10 stacks only when a Soul Eater source is active
      const spellBase = makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] }],
      });
      const spellWithoutSource = makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] }],
        config: { ...spellBase.config, rawInputs: { multiplierSoulEater: 10 } },
      });
      const spellWithSe = makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] }],
        config: { ...spellBase.config, customMods: 'Soul Eater', rawInputs: { multiplierSoulEater: 10 } },
      });
      const baseSpeed = calculateBuild(spellBase).offence.speed;
      expect(calculateBuild(spellWithoutSource).offence.speed).toBeCloseTo(baseSpeed, 4);
      const seSpeed = calculateBuild(spellWithSe).offence.speed;
      expect(seSpeed).toBeCloseTo(baseSpeed * 1.1, 4);
    });
  });

  describe('2. Flame Breath CooldownDoesNotLimitSkillSpeed (#2827)', () => {
    const testWeapon: Item = {
      id: 'w1',
      name: 'Synthetic Talisman',
      baseName: 'Test Talisman',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
      weaponStats: {
        weaponType: 'Talisman',
        twoHanded: true,
        physicalMin: 50,
        physicalMax: 100,
        attacksPerSecond: 1.0,
        critChance: 5,
      },
    };

    it('does not cap attack speed by 6s cooldown while still reporting the real 6s cooldown', () => {
      const cappedBuild = makePoe2Build({
        items: { w1: testWeapon },
        equipped: { 'Weapon 1': 'w1' },
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Capped', enabled: true, gems: [makeGemInst('sync46_cooldown_capped_attack')] }],
      });
      const cappedRes = calculateBuild(cappedBuild);
      expect(cappedRes.offence.speed).toBeCloseTo(1 / 6, 2);
      const cappedSpeedRow = cappedRes.breakdowns.find((r) => r.unit === '/s');
      expect(cappedSpeedRow?.sources.some((s) => s.source === 'Cooldown Cap')).toBe(true);

      const flameBreathBase = makePoe2Build({
        items: { w1: testWeapon },
        equipped: { 'Weapon 1': 'w1' },
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Flame Breath', enabled: true, gems: [makeGemInst('sync46_wyvern_flame_breath')] }],
      });
      const fbBaseRes = calculateBuild(flameBreathBase);
      const fbBaseOut = fbBaseRes.offence;
      // Weapon 1.0 APS * 8x attackSpeedMultiplier = 8.0 hits/sec (NOT capped to 1/6 = 0.167!)
      expect(fbBaseOut.speed).toBeCloseTo(8, 2);
      const fbBaseSpeedRow = fbBaseRes.breakdowns.find((r) => r.unit === '/s');
      expect(fbBaseSpeedRow?.sources.some((s) => s.source === 'Cooldown Cap')).toBe(false);

      // Verify directly via computeSkillCadence that effCooldown remains 6s while isCooldownCapped is false
      const fbDef = getGemById('poe2', 'sync46_wyvern_flame_breath')!;
      const fbSkillDb = new ModDB();
      fbSkillDb.addMod({
        name: 'CooldownDoesNotLimitSkillSpeed',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: 'Skill: Flame Breath',
      });
      const cadenceBase = computeSkillCadence({
        effectiveSkillTypeSet: new Set((fbDef.skillTypes ?? []).map((t) => t.toLowerCase())),
        activeDef: fbDef,
        isNonWeaponAttack: false,
        build: flameBreathBase,
        isUnarmedConcoction: false,
        forceMainHand: false,
        mainWeaponStats: testWeapon.weaponStats,
        isDualWield: false,
        offWeaponStats: undefined,
        skillDb: fbSkillDb,
        flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Area,
        kwFlags: KeywordFlag.Attack | KeywordFlag.Fire,
        weaponStats: testWeapon.weaponStats,
        activeSkillData: fbDef.skillData,
        offHandAttackTimeMs: undefined,
        isShieldOffHandAttack: false,
        usePartOverride: false,
        resolvedPartStats: undefined,
        activeWeapons: { main: testWeapon },
        offSlotLabel: 'Weapon 2',
        isAttack: true,
        expandPoe2LocalRunes: undefined,
        mainSlotLabel: 'Weapon 1',
        compatibleSupportNames: new Set(),
        postUniqueRes: undefined,
        specialSkillDmg: {
          canHit: true,
          bypassCooldown: false,
          hitRateIncPct: 0,
          hitRateMoreMult: 1,
          flatAddedDamage: {},
        } as unknown as Parameters<typeof computeSkillCadence>[0]['specialSkillDmg'],
        activeNameLower: 'flame breath (synthetic)',
        proxyKwFlags: 0,
        mainGroup: flameBreathBase.skills[0]!,
        linkedSnipe: undefined,
        linkedSnipeStages: 0,
        activeCandidates: [],
        baseBuses: { playerDb: new ModDB(), enemyDb: new ModDB(), minionDb: new ModDB() },
        _defence: calculateBuild(flameBreathBase).defence,
        uniqueGearResult: undefined,
        activePowerCharges: 0,
        squireBridgedSupports: [],
        preUniqueRes: undefined,
        poe2MetaResolution: null,
        groupEnemyDb: new ModDB(),
        computeGroupOffence: (() => {
          throw new Error('Unexpected recursive computeGroupOffence call');
        }) as Parameters<typeof computeSkillCadence>[0]['computeGroupOffence'],
      } as unknown as Parameters<typeof computeSkillCadence>[0]);
      expect(cadenceBase.effCooldown).toBe(6);
      expect(cadenceBase.speedBreakdownMeta.effCooldown).toBe(6);
      expect(cadenceBase.speedBreakdownMeta.isCooldownCapped).toBe(false);
      expect(cadenceBase.speedExact).toBeCloseTo(8, 2);

      // Increasing Attack Speed scales hits/sec linearly while real 6s cooldown remains untouched
      const flameBreathFast = makePoe2Build({
        ...flameBreathBase,
        config: {
          ...flameBreathBase.config,
          customMods: '50% increased Attack Speed',
        },
      });
      const fbFastRes = calculateBuild(flameBreathFast);
      const fbFastOut = fbFastRes.offence;
      expect(fbFastOut.speed).toBeCloseTo(12, 2);
      expect(fbFastOut.speed / fbBaseOut.speed).toBeCloseTo(1.5, 4);
      const fbFastSpeedRow = fbFastRes.breakdowns.find((r) => r.unit === '/s');
      expect(fbFastSpeedRow?.sources.some((s) => s.source === 'Cooldown Cap')).toBe(false);
    });
  });

  describe('3. Corrupting Cry CorruptedBloodAmount (#2849)', () => {
    const lookup = (id: string) => getGemById('poe2', id);

    it.each([
      ['poe2_corruptingcrysupport', 'TriggeredCorruptingCryPlayer', 1458],
      ['poe2_corruptingcrysupporttwo', 'TriggeredCorruptingCryTwoPlayer', 1458],
      ['poe2_corruptingcrysupportthree', 'TriggeredCorruptingCryThreePlayer', 2372],
    ] as const)(
      'derives %s -> %s inheriting Lv.20 from Seismic Cry with exact upstream amount (%d) in both socket orders',
      (supportId, expectedEffectId, expectedAmount) => {
        const supportDef = lookup(supportId);
        expect(supportDef).toBeDefined();
        const granted = resolvePoe2SupportGrantedEffects(supportDef!, lookup);
        expect(granted).toHaveLength(1);
        expect(granted[0]!.altIds).toContain(expectedEffectId);
        expect(Object.keys(granted[0]!.levelScaling!)).toHaveLength(40);
        expect(granted[0]!.levelScaling![20]!.skillData?.CorruptedBloodAmount).toBe(expectedAmount);

        const warcryFirst: SkillGroup = {
          id: 'main',
          label: 'Warcry First',
          enabled: true,
          mainActiveSkillIndex: 2,
          gems: [
            makeGemInst('poe2_seismiccry', { instanceId: 'cry', level: 20, quality: 0 }),
            makeGemInst(supportId, { instanceId: 'sup', level: 1, quality: 0 }),
          ],
        };
        const supportFirst: SkillGroup = {
          id: 'main',
          label: 'Support First',
          enabled: true,
          mainActiveSkillIndex: 2,
          gems: [
            makeGemInst(supportId, { instanceId: 'sup', level: 1, quality: 0 }),
            makeGemInst('poe2_seismiccry', { instanceId: 'cry', level: 20, quality: 0 }),
          ],
        };

        for (const group of [warcryFirst, supportFirst]) {
          const enumerated = enumerateGroupActiveSkills('poe2', group, lookup);
          expect(enumerated).toHaveLength(2);
          expect(enumerated[1]!.def.altIds).toContain(expectedEffectId);
          expect(enumerated[1]!.inst.level).toBe(20);

          const build = makePoe2Build({
            mainSkillGroupId: 'main',
            skills: [group],
          });
          const out = calculateBuild(build).offence;
          expect(enumerated[1]!.def.levelScaling![20]!.skillData?.CorruptedBloodAmount).toBe(expectedAmount);
          expect(out.totalDps).toBe(0);
          expect(out.hitDps).toBe(0);
        }
      },
    );

    it('preserves existing PoE 2 Corrupted Blood mod parser behavior', () => {
      const mods = parseModLine('20% reduced additional Life Loss from Corrupted Blood', 'Tree: Synthetic', {
        game: 'poe2',
      });
      expect(mods).toEqual([
        expect.objectContaining({ name: 'CorruptedBloodLifeLoss', type: 'INC', value: -20 }),
      ]);
    });
  });

  describe('4. Enfeeble Consumer Audit (#2853)', () => {
    function buildForEnfeeble(opts: {
      enemyIsBoss: 'None' | 'Pinnacle';
      withEnfeeble: boolean;
      customMods?: string;
    }): Build {
      return makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [
          { id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] },
          ...(opts.withEnfeeble
            ? [{ id: 'curse', label: 'Enfeeble', enabled: true, gems: [makeGemInst('sync46_enfeeble', { level: 20, quality: 0 })] }]
            : []),
        ],
        config: {
          ...makePoe2Build().config,
          enemyIsBoss: opts.enemyIsBoss,
          customMods: ['+1000 to maximum Life', ...(opts.customMods ? [opts.customMods] : [])].join('\n'),
          rawInputs: {
            enemyPhysicalDamage: 100,
            enemyFireDamage: 0,
            enemyColdDamage: 0,
            enemyLightningDamage: 0,
            enemyChaosDamage: 0,
            enemyCritChance: 0,
          },
        },
      });
    }

    it('reduces enemy damage and increases EHP for both Normal (-29%) and Pinnacle (-15%) enemies', () => {
      const normalBase = calculateBuild(buildForEnfeeble({ enemyIsBoss: 'None', withEnfeeble: false })).defence;
      const normalEnfeeble = calculateBuild(buildForEnfeeble({ enemyIsBoss: 'None', withEnfeeble: true })).defence;
      expect(normalEnfeeble.effectiveHitPool).toBeGreaterThan(normalBase.effectiveHitPool);
      // 29% less enemy damage -> 1 / 0.71x EHP and max hit taken
      expect(normalEnfeeble.effectiveHitPool / normalBase.effectiveHitPool).toBeCloseTo(1 / 0.71, 2);
      expect(normalEnfeeble.maxPhysHitTaken / normalBase.maxPhysHitTaken).toBeCloseTo(1 / 0.71, 2);

      const pinnacleBase = calculateBuild(buildForEnfeeble({ enemyIsBoss: 'Pinnacle', withEnfeeble: false })).defence;
      const pinnacleEnfeeble = calculateBuild(buildForEnfeeble({ enemyIsBoss: 'Pinnacle', withEnfeeble: true })).defence;
      expect(pinnacleEnfeeble.effectiveHitPool).toBeGreaterThan(pinnacleBase.effectiveHitPool);
      // PoE 2 Boss 50% curse penalty: math.floor(-29 * 0.5) = -15% -> 1 / 0.85x EHP & max hit (matches LuaJIT Oracle)
      expect(pinnacleEnfeeble.effectiveHitPool / pinnacleBase.effectiveHitPool).toBeCloseTo(1 / 0.85, 2);
      expect(pinnacleEnfeeble.maxPhysHitTaken / pinnacleBase.maxPhysHitTaken).toBeCloseTo(1 / 0.85, 2);
      expect(pinnacleEnfeeble.effectiveHitPool).toBeLessThan(normalEnfeeble.effectiveHitPool);
    });

    it('yields zero reduction when Curse Effect is 0% (reduced or less)', () => {
      const base = calculateBuild(buildForEnfeeble({ enemyIsBoss: 'None', withEnfeeble: false })).defence;
      const zeroInc = calculateBuild(
        buildForEnfeeble({
          enemyIsBoss: 'None',
          withEnfeeble: true,
          customMods: '100% reduced Effect of your Curses',
        }),
      ).defence;
      const zeroMore = calculateBuild(
        buildForEnfeeble({
          enemyIsBoss: 'None',
          withEnfeeble: true,
          customMods: '100% less Curse Effect',
        }),
      ).defence;
      expect(zeroInc.effectiveHitPool).toBe(base.effectiveHitPool);
      expect(zeroMore.effectiveHitPool).toBe(base.effectiveHitPool);
      expect(zeroInc.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
      expect(zeroMore.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
    });
  });

  describe('5. FromItem Support Isolation Audit (#2856)', () => {
    it('does not leak fromItem state when switching the same support between item-granted and socketed gems', () => {
      const build = makePoe2Build({
        mainSkillGroupId: 'main',
      });
      const basePlayerDb = new ModDB();
      basePlayerDb.addMod({
        name: 'GemLevelSup:all',
        type: 'BASE',
        value: 2,
        flags: 0,
        keywordFlags: 0,
        source: 'Synthetic +2 Support Gems',
      });
      const baseBuses = {
        playerDb: basePlayerDb,
        enemyDb: new ModDB(),
        minionDb: new ModDB(),
      };
      const emptyDefence = calculateBuild(build).defence;

      const resolveWithSupport = (supports: GemInstance[]) => {
        const group: SkillGroup = {
          id: 'main',
          label: 'Main',
          enabled: true,
          gems: [makeGemInst('sync46_spell_payload', { instanceId: 'act' }), ...supports],
        };
        return resolveActiveSkill({
          baseBuses,
          build: { ...build, skills: [group] },
          mainGroup: group,
          squireBridgedSupports: [],
          uniqueGearResult: undefined,
          _defence: emptyDefence,
        });
      };

      // Step 1: Item-granted support (fromItem: true, level 10, quality 20 ignored -> eff level 10, quality 0)
      const step1 = resolveWithSupport([
        makeGemInst('sync46_from_item_support', { instanceId: 'sup-item', level: 10, quality: 20, fromItem: true }),
      ]);
      expect(step1.supportEffectiveLevels.get('sync46_from_item_support')).toBe(10);
      expect(step1.skillDb.more('Damage')).toBeCloseTo(1.1, 4);
      expect(step1.skillDb.sum('INC', 'Damage')).toBe(0);
      // Shared catalog GemDefinition must never be mutated with fromItem
      expect('fromItem' in (getGemById('poe2', 'sync46_from_item_support') ?? {})).toBe(false);

      // Step 2: Same support switched to a real socketed gem (fromItem: false -> receives +2 level => Lv.12 & 20% quality)
      const step2 = resolveWithSupport([
        makeGemInst('sync46_from_item_support', { instanceId: 'sup-sock', level: 10, quality: 20, fromItem: false }),
      ]);
      expect(step2.supportEffectiveLevels.get('sync46_from_item_support')).toBe(12);
      expect(step2.skillDb.more('Damage')).toBeCloseTo(1.12, 4);
      expect(step2.skillDb.sum('INC', 'Damage')).toBe(20);

      // Step 3: Switched back to item-granted (fromItem: true -> back to fixed Lv.10, 0 quality)
      const step3 = resolveWithSupport([
        makeGemInst('sync46_from_item_support', { instanceId: 'sup-item-2', level: 10, quality: 20, fromItem: true }),
      ]);
      expect(step3.supportEffectiveLevels.get('sync46_from_item_support')).toBe(10);
      expect(step3.skillDb.more('Damage')).toBeCloseTo(1.1, 4);
      expect(step3.skillDb.sum('INC', 'Damage')).toBe(0);

      // Step 4: Both item-granted (Lv.15) and socketed (Lv.10 + 2 = 12) present -> deduplicated by id, higher level wins
      const step4 = resolveWithSupport([
        makeGemInst('sync46_from_item_support', { instanceId: 'sup-item-3', level: 15, quality: 0, fromItem: true }),
        makeGemInst('sync46_from_item_support', { instanceId: 'sup-sock-3', level: 10, quality: 20, fromItem: false }),
      ]);
      expect(step4.supportEffectiveLevels.get('sync46_from_item_support')).toBe(15);
      expect(step4.skillDb.more('Damage')).toBeCloseTo(1.15, 4);
      expect(step4.skillDb.sum('INC', 'Damage')).toBe(0);
    });
  });
});

// PoB2 v0.28.0
const gem = (id: string) => getGemById('poe2', 'poe2_' + id)!;
function group(...ids: string[]): SkillGroup {
  return { id: ids[0]!, enabled: true, label: ids[0]!, includeInFullDps: true,
    gems: ids.map(id => ({ instanceId: id, gemId: 'poe2_' + id, enabled: true, level: 20, quality: 0 })) };
}
function build(...ids: string[]): Build {
  const b = createEmptyBuild('poe2');
  b.classId = 'Ranger';
  b.level = 95;
  b.items = {};
  b.equipped = {};
  b.skills = ids.length ? [group(...ids)] : [];
  b.mainSkillGroupId = ids[0] ?? '';
  b.tree = { ...b.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  b.config = { ...b.config, enemyArmour: 0, enemyEvasion: 0, enemyIsBoss: 'None', enemyShocked: false, enemyChilled: false,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0, rawInputs: {}, customMods: '' };
  return b;
}
function equip(b: Build, slot: EquipmentSlotId, baseName: string, ...explicits: string[]) {
  const base = getBaseItemStats(baseName, 0, 'poe2');
  b.items[slot] = { id: slot, name: baseName, baseName, rarity: 'RARE', slotType: slot, quality: 0,
    weaponStats: base?.weapon, armourStats: base?.armour, implicits: [], explicits };
  b.equipped[slot] = slot;
}
const offence = (b: Build) => calculateBuild(b).offence;
const parse = (line: string) => parseModLine(line, 'Synthetic', { game: 'poe2' });

describe('PoE 2 Chaos Inoculation threshold bases and breakdowns (#2993)', () => {
  const pooled = ['+101 to maximum Energy Shield', ...['Stun', 'Ailment'].flatMap(type =>
    [8, 12].map(pct => `Add ${pct}% of maximum Energy Shield to your ${type} Threshold`))];
  function thresholds(mods: string[], level = 1) {
    const b = build('spark');
    b.classId = 'Sorceress';
    b.level = level;
    // Connected Sorceress path used for the level 90 LuaJIT comparison (111 ES).
    b.tree.allocatedNodeIds = level === 1 ? [56349] : [
      54447, 44871, 56216, 9485, 60685, 42736, 4203, 49046, 8569, 46034, 41029, 25557, 4059, 10382, 48736, 61403, 56349,
    ];
    b.config.customMods = mods.join('\n');
    const { defence, breakdowns } = calculateBuild(b);
    const stun = breakdowns.find(row => row.label === 'Stun Threshold')!;
    const ailment = breakdowns.find(row => row.label === 'Elemental Ailment Threshold')!;
    expect(stun.total).toBe(defence.stunThreshold);
    expect(ailment.total).toBe(defence.ailmentThreshold);
    return { defence, stun, ailment };
  }

  it('clamps pre-CI Life to one before halving or adding the pooled contribution', () => {
    const zeroLife = '100% less maximum Life';
    expect(thresholds([zeroLife]).defence).toMatchObject({ life: 1, stunThreshold: 1, ailmentThreshold: 1 });
    expect(thresholds(pooled, 90).defence).toMatchObject({
      life: 1, energyShield: 111, stunThreshold: 1209, ailmentThreshold: 616,
    });
    const { defence, stun, ailment } = thresholds([...pooled, zeroLife], 90);
    expect(defence).toMatchObject({ life: 1, energyShield: 111, stunThreshold: 23, ailmentThreshold: 23 });
    for (const row of [stun, ailment]) {
      expect(row.formulaSteps?.map(s => s.value)).toEqual(['1', '22', '1', '1', '23']);
    }
  });

  it('attributes both ES percentages and floors their combined contribution once', () => {
    const { stun, ailment } = thresholds(pooled);
    for (const [row, base, total] of [[stun, 65, 85], [ailment, 33, 53]] as const) {
      expect(row).toMatchObject({ section: 'def_ailments_stun', total });
      expect(row.sources).toMatchObject([
        { source: 'Base (Life)', value: base },
        { source: 'Custom Modifiers', value: '8%' }, { source: 'Custom Modifiers', value: '12%' },
        { source: 'Base (Energy Shield)', value: 20 },
      ]);
      expect(row.formulaSteps).toMatchObject([
        { id: 'base', value: String(base) }, { id: 'pool', op: '+', label: 'Maximum Energy Shield ⌊101 × 20%⌋', value: '20' },
        { id: 'inc', op: '×', value: '1' }, { id: 'more', op: '×', value: '1' }, { id: 'total', op: '=', value: String(total) },
      ]);
      expect([row, ...row.formulaSteps!].every(s => s.labelZh && s.labelZhTw)).toBe(true);
    }
  });

  it('starts from scaled Life before CI and rounds half Life up before applying increases', () => {
    const { stun, ailment } = thresholds(['+100 to maximum Life', '50% increased maximum Life',
      '+1000 to maximum Energy Shield', 'Add 20% of maximum Energy Shield to your Ailment Threshold',
      '100% increased Ailment Threshold']);
    expect(stun.formulaSteps?.[0]).toMatchObject({ label: 'Life before Chaos Inoculation', value: '251' });
    expect(stun.total).toBe(251);
    expect(ailment).toMatchObject({ base: 326, incPct: 100, total: 652 });
    expect(ailment.formulaSteps?.map(s => s.value)).toEqual(['126', '200', '2', '1', '652']);
  });

  it('substitutes Mana only for pooled modifiers and retains flat, PercentStat, INC and MORE sources', () => {
    const { stun, ailment } = thresholds([...pooled, 'Indomitable Will', '+7 to Stun and Ailment Threshold',
      'Gain additional Stun Threshold equal to 10% of maximum Energy Shield',
      'Gain additional Ailment Threshold equal to 10% of maximum Energy Shield',
      '20% increased Stun and Ailment Threshold', '50% more Stun Threshold', '50% more Ailment Threshold']);
    for (const [row, initial, total] of [[stun, 65, 173], [ailment, 33, 115]] as const) {
      expect(row.sources.map(s => s.value)).toEqual(expect.arrayContaining([7, 11, '8%', '12%', 20, 50]));
      expect(row.sources).toContainEqual({ source: 'Base (Mana)', type: 'BASE', value: 13 });
      expect(row.formulaSteps?.find(s => s.id === 'pool')?.label).toBe('Maximum Mana ⌊67 × 20%⌋');
      expect(row.formulaSteps?.map(s => s.value)).toEqual([String(initial), '18', '13', '1.2', '1.5', String(total)]);
      expect(row).toMatchObject({ base: initial + 31, incPct: 20, moreMultiplier: 1.5, total });
    }
  });
});

describe('PoE 2 hit and cost rules', () => {
  it('keeps Engage local, disables Parry globally and lets Pin independently prevent evasion', () => {
    const b = build('swordslash');
    equip(b, 'Weapon 1', 'Shortsword');
    b.skills.push(group('engage'), group('parry'));
    b.config.enemyEvasion = 10000;
    expect(offence(b).hitChance).toBeLessThan(100);
    b.config.rawInputs = { parryActive: true };
    expect(offence(b).hitChance).toBe(100);
    const parry = b.skills[2]!.gems[0]!;
    parry.gemId = 'sync46_disabled_parry';
    expect(offence(b).hitChance).toBeLessThan(100);
    parry.gemId = 'poe2_parry';
    b.config.customMods = 'Cannot Parry';
    expect(offence(b).hitChance).toBeLessThan(100);
    b.config.rawInputs = { conditionEnemyPinned: true };
    expect(offence(b).hitChance).toBe(100);
  });
  it('scales item grants by their level progression and actual skill tags', () => {
    const b = build('triggeredelementaldischargeonconsumeigniteplayer');
    equip(b, 'Weapon 1', 'Razor Quarterstaff', 'Grants Skill: Level 19 Elemental Discharge');
    const g = b.skills[0]!;
    g.slot = 'Weapon 1';
    g.source = 'Item:Weapon 1';
    Object.assign(g.gems[0]!, { level: 19, fromItem: true, gemId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer' });
    b.config.customMods = '+3 to Level of all Spell Skills\n+1 to Level of all Cold Skills';
    expect(offence(b).mainSkillLevel).toBe(22);
    b.skills.push(group('archmage'));
    b.config.customMods += '\n+100 to Spirit\n+3000 to maximum Mana';
    expect(offence(b)).toMatchObject({ mainSkillLevel: 22, manaCost: 0 });
    expect(isSingleLevelSkill({ ...gem('spark'), levelScaling: {}, maxLevel: 1 })).toBe(true);
    expect(isSingleLevelSkill({ ...gem('spark'), levelScaling: {}, maxLevel: 20, internalOnly: true })).toBe(false);
  });
  it.each(['Weapon 1', 'Weapon 2'] as const)('scales multi-level item spells and attacks on %s only when eligible', slot => {
    const b = build('spark');
    equip(b, 'Weapon 1', 'Kopis');
    equip(b, 'Weapon 2', 'Shortsword');
    const g = b.skills[0]!;
    g.slot = slot;
    g.source = 'Item:' + slot;
    const skill = g.gems[0]!;
    skill.fromItem = true;
    b.config.customMods = '+3 to Level of all Spell Skills\n+4 to Level of all Attack Skills';
    expect(offence(b).mainSkillLevel).toBe(23);
    skill.gemId = 'poe2_swordslash';
    expect(offence(b)).toMatchObject({ mainSkillLevel: 24, manaCost: 0 });
    skill.gemId = 'sync46_spell_payload';
    skill.level = 1;
    expect(offence(b).mainSkillLevel).toBe(1);
  });
  it('preserves the real cost table under Archmage while granting its extra damage to Geyser', () => {
    const b = build('geyser');
    b.level = 90;
    b.classId = 'Sorceress';
    b.config.customMods = '+100 to Spirit\n+3000 to maximum Mana';
    const baseline = offence(b);
    b.skills.push(group('archmage'));
    const geyser = offence(b);
    expect(geyser.manaCost).toBe(0);
    expect(geyser.damageByType.Lightning.average).toBeGreaterThan(baseline.damageByType.Lightning.average);
    b.skills[0] = group('spark');
    b.mainSkillGroupId = 'spark';
    expect(offence(b).manaCost).toBe(276);
    b.skills[0] = group('spark', 'livinglightningsupporttwo');
    b.skills[0]!.mainActiveSkillIndex = 2;
    expect(offence(b)).toMatchObject({ mainSkillName: { en: 'Living Bolt (Spell)' }, manaCost: 0 });
    b.skills[0] = group('swordslash');
    b.mainSkillGroupId = 'swordslash';
    equip(b, 'Weapon 1', 'Kopis');
    expect(offence(b)).toMatchObject({ mainSkillName: { en: 'Sword Slash' }, manaCost: 0 });
    b.skills[0] = group('spark');
    b.mainSkillGroupId = 'spark';
    b.skills.pop();
    expect(offence(b).manaCost).toBe(56);
  });
  it.each([['highvelocityrounds', 53], ['fragmentationrounds', 42], ['permafrostbolts', 44]] as const)(
    'keeps the cost of %s with either crossbow', (id, cost) => {
      const b = build(id);
      equip(b, 'Weapon 1', 'Makeshift Crossbow');
      equip(b, 'Weapon 1 Swap', 'Makeshift Crossbow');
      for (const set of [1, 2] as const) {
        b.activeWeaponSet = set;
        const out = offence(b);
        expect(out.manaCost).toBe(cost);
        expect(out.manaPerSecond).toBe(Math.round(cost * out.speed * 10) / 10);
      }
    });
  it('uses the explicit Poisoned condition even at zero configured stacks', () => {
    const b = build('bonestorm');
    b.config.rawInputs = { conditionEnemyPoisoned: true, multiplierPoisonOnEnemy: 0 };
    b.config.customMods = '50% chance to Poison on Hit against Enemies that are not Poisoned';
    const { db, auraEnemyDb } = runCalcSetup(b);
    expect(auraEnemyDb.getEvalContext().conditions.Poisoned).toBe(true);
    expect(db.sum('BASE', 'PoisonChance')).toBe(0);
  });
});

describe('Living Lightning', () => {
  const bolts = (b: Build) => offence(b).fullDpsBreakdown?.filter(row => row.skillName.en.startsWith('Living Bolt')) ?? [];
  it.each([['fireball', 'Spell', 'livinglightningsupporttwo'], ['windblast', 'Attack', 'livinglightningisupport']] as const)(
    'requires a linked %s lightning hit', (id, context, support) => {
      const b = build(id, support);
      if (context === 'Attack') equip(b, 'Weapon 1', 'Wrapped Quarterstaff');
      b.skills.push(group('spark'));
      expect(bolts(b)).toEqual([]);
      b.config.customMods = 'Adds 10 to 20 Lightning Damage to ' + context + 's';
      expect(bolts(b).map(row => row.skillName.en)).toEqual(['Living Bolt (' + context + ')']);
      b.skills[0]!.mainActiveSkillIndex = 2;
      expect(offence(b).speed).toBeCloseTo(1 / 0.14, 2);
    });
  it('uses one highest-tier bolt, with exact spell damage and the proxy action time', () => {
    const b = build('spark', 'livinglightningisupport', 'livinglightningsupporttwo');
    const entries = enumerateGroupActiveSkills('poe2', b.skills[0]!, id => getGemById('poe2', id));
    expect(entries.map(e => e.def.name.en)).toEqual(['Spark', 'Living Bolt (Spell)']);
    expect(entries[1]!.def.id).toMatch(/spelltwo$/);
    expect(entries[1]!.def.levelScaling?.[20]?.baseDamage?.Lightning).toEqual([3, 58]);
    expect(bolts(b)).toHaveLength(1);
  });
  it('requires a nonzero trigger rate from a meta skill', () => {
    const b = build('fireball');
    b.skills[0]!.includeInFullDps = false;
    b.skills.push(group('castoncriticalstrike', 'spark', 'livinglightningsupporttwo'));
    b.skills[1]!.mainActiveSkillIndex = 2;
    b.mainSkillGroupId = b.skills[1]!.id;
    b.config.customMods = '+100 to Spirit';
    expect(bolts(b)).toHaveLength(1);
    b.config.customMods += '\nNever deal Critical Hits';
    expect(bolts(b)).toEqual([]);
    expect(offence(b).fullDps).toBe(0);
  });
});

describe('Pathfinder concoctions', () => {
  it.each(['explosive', 'bleeding', 'shattering', 'fulminating', 'poisonous'])(
    '%s ignores Unarmed modifiers and accepts generic attacks', name => {
      const b = build('ascendancy' + name + 'concoction');
      const baseline = offence(b);
      expect(baseline.speed).toBeCloseTo(0.85 / 0.714, 2);
      expect(baseline.averageHit).toBeGreaterThan(0);
      b.config.customMods = 'Adds 100 to 200 Physical Damage to Unarmed Attacks\n100% increased Attack Speed with Unarmed Attacks';
      expect(offence(b).averageHit).toBe(baseline.averageHit);
      expect(offence(b).speed).toBe(baseline.speed);
      b.config.customMods = 'Adds 100 to 200 Physical Damage to Attacks\n100% increased Attack Speed';
      expect(offence(b).averageHit).toBeGreaterThan(baseline.averageHit);
      expect(offence(b).speed).toBeCloseTo(2 * baseline.speed, 1);
    });
  it('applies quality radius only to the Acidic flask', () => {
    const b = build('ascendancypoisonousconcoction');
    const g = b.skills[0]!;
    g.gems[0]!.quality = 20;
    expect(offence(b)).toMatchObject({ areaOfEffectRadius: 22 });
    g.skillPart = 2;
    expect(offence(b)).toMatchObject({ areaOfEffectRadius: 15 });
  });
  it('scales Acidic Gas Cloud damage and area once per converted poison', () => {
    const b = build('ascendancypoisonousconcoction');
    b.skills[0]!.skillPart = 2;
    const base = offence(b);
    b.config.rawInputs = { multiplierPoisonsConverted: 2 };
    const cloud = offence(b);
    expect(cloud.poisonDps / base.poisonDps).toBeCloseTo(1.6, 2);
    expect(cloud.areaOfEffectMod! / base.areaOfEffectMod!).toBeCloseTo(1.6, 2);
  });
  it('uses the Mini Flasks stat set and prevents ignite', () => {
    const b = build('ascendancyexplosiveconcoction');
    expect(offence(b).igniteDps).toBeGreaterThan(0);
    b.skills[0]!.skillPart = 2;
    const mini = offence(b);
    expect(mini.hitDps).toBeGreaterThan(0);
    expect(mini.igniteDps).toBe(0);
    const g = b.skills[0]!;
    expect(resolveActiveSkillPartAndStats(gem('ascendancyexplosiveconcoction'), g.gems[0]!, g, 20)
      .attackDamageMultiplierPct).toBeCloseTo(327);
  });
  it('aggravates only the bleeding flask', () => {
    const b = build('ascendancybleedingconcoction');
    const normal = offence(b).bleedDps;
    expect(normal).toBeGreaterThan(0);
    b.config.rawInputs = { conditionBleedAggravated: true };
    expect(offence(b).bleedDps).toBe(normal);
    b.skills.push(group('ascendancypoisonousconcoction'));
    b.mainSkillGroupId = 'ascendancypoisonousconcoction';
    b.config.customMods = '100% chance to Bleed on Hit';
    const aggravated = offence(b).bleedDps;
    b.config.rawInputs = {};
    expect(aggravated).toBeGreaterThan(0);
    expect(aggravated / offence(b).bleedDps).toBeCloseTo(2, 2);
  });
});

describe('PoE 2 item and self curses', () => {
  it.each([
    ['Despair', 'ChaosResist', -30], ['Elemental Weakness', 'ElementalResist', -30],
    ['Enfeeble', 'Damage', -20], ['Temporal Chains', 'TemporalChainsActionSpeed', -26],
    ['Vulnerability', 'Armour', -191],
  ] as const)('uses the unlevelled %s item default on block', (curse, stat, value) => {
    const b = build('spark');
    equip(b, 'Ring 1', 'Iron Ring', 'Curse Enemies with ' + curse + ' on Block');
    const { auraEnemyDb, db } = runCalcSetup(b);
    expect(db.getEvalContext().multipliers.CurseOnEnemy).toBe(1);
    expect(auraEnemyDb.calcStat(stat).sources.map(source => source.value)).toContain(value);
  });
  it('uses gem levels for explicit level grants, scaling effect before the unique penalty', () => {
    const b = build('spark');
    equip(b, 'Ring 1', 'Iron Ring', 'Curse Enemies with Level 1 Elemental Weakness on Hit, with 50% increased Effect');
    expect(runCalcSetup(b).auraEnemyDb.sum('BASE', 'ElementalResist')).toBe(-60);
    b.config.enemyIsBoss = 'Pinnacle';
    expect(runCalcSetup(b).auraEnemyDb.sum('BASE', 'ElementalResist')).toBe(-30);
    b.skills.push(group('despair'));
    expect(runCalcSetup(b).auraEnemyDb.sum('BASE', 'ElementalResist')).toBe(0);
    b.config.customMods = 'You can apply an additional Curse';
    expect(runCalcSetup(b).auraEnemyDb.sum('BASE', 'ElementalResist')).toBe(-30);
  });
  it.each([['None', 0.8], ['Pinnacle', 0.9]] as const)(
    'applies item Enfeeble to incoming damage once for %s', (boss, multiplier) => {
      const b = build('spark');
      b.config.enemyIsBoss = boss;
      const base = calculateBuild(b).defence;
      equip(b, 'Ring 1', 'Iron Ring', 'Curse Enemies with Enfeeble on Hit');
      const cursed = calculateBuild(b).defence;
      expect(cursed.maxPhysHitTaken / base.maxPhysHitTaken).toBeCloseTo(1 / multiplier, 2);
      expect(cursed.effectiveHitPool / base.effectiveHitPool).toBeCloseTo(1 / multiplier, 2);
    });
  it('applies unlevelled Elemental Weakness to each player resistance', () => {
    const b = build('spark');
    const base = calculateBuild(b).defence;
    b.config.customMods = 'You are Cursed with Elemental Weakness';
    const cursed = calculateBuild(b).defence;
    for (const stat of ['fireResist', 'coldResist', 'lightningResist'] as const) {
      expect(cursed[stat]).toBe(base[stat] - 30);
    }
  });
  it('applies self curses to the player with their own effect and immunity rules', () => {
    const b = build('spark');
    const raw = 'You are Cursed with Level 1 Despair, with 50% increased Effect';
    const base = runCalcSetup(b).db.sum('BASE', 'ChaosResist');
    b.config.customMods = raw + '\n50% reduced Effect of Curses on you';
    const { db } = runCalcSetup(b);
    expect(db.getEvalContext().conditions.Cursed).toBe(true);
    expect(db.getEvalContext().multipliers.CurseOnSelf).toBe(1);
    expect(db.sum('BASE', 'ChaosResist')).toBe(base - 35);
    for (const immunity of ['Immune to Curses', 'You are Unaffected by Curses']) {
      b.config.customMods = raw + '\n' + immunity;
      expect(runCalcSetup(b).db.sum('BASE', 'ChaosResist')).toBe(base);
    }
  });
});

describe('PoE 2 ailments and scope', () => {
  it('keeps Light Radius MORE out of the two additive conversions', () => {
    const db = new ModDB();
    for (const line of ['30% increased Light Radius', '10% reduced Light Radius',
      'Increases and Reductions to Light Radius also apply to Ignite Magnitude',
      'Increases and Reductions to Light Radius also apply to Area of Effect at 50% of their value']) db.addMods(parse(line));
    db.addMod({ name: 'LightRadius', type: 'MORE', value: 50, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    applyPoe2LightRadiusToArea(db);
    expect(db.sum('INC', 'AreaOfEffect')).toBe(10);
    expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Ignite)).toBe(20);
    expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Poison)).toBe(0);
    expect(parse('Grants up to your maximum Rage on use')).toMatchObject([{ name: 'Condition:CanGainRage' }]);
  });
  it('enables Rage gain only while the charm is active', () => {
    const b = build('spark');
    equip(b, 'Charm 1', 'Stone Charm', 'Grants up to your maximum Rage on use');
    for (const active of [true, false]) {
      b.activeFlaskSlots = { 'Charm 1': active };
      expect(runCalcSetup(b).db.flag('Condition:CanGainRage')).toBe(active);
    }
  });
  it('scales the Unbound Avatar passive with buff effect', () => {
    const b = build('comet');
    b.tree.allocatedNodeIds = [64031];
    b.config.rawInputs = { Unbound: true };
    b.config.customMods = '20% increased Effect of Buffs on you';
    const { db } = runCalcSetup(b);
    expect(db.getEvalContext().conditions.Unbound).toBe(true);
    expect(db.flag('Condition:Unbound')).toBe(true);
    expect(db.more('ElementalDamage')).toBeCloseTo(1.6);
  });
  it('Radiance is a non-critical fake hit whose only DPS is ignite, including Blackflame and Wither', () => {
    const b = build('radiance');
    b.config.customMods = ['30% increased Light Radius', '10% reduced Light Radius', '50% more Light Radius',
      'Increases and Reductions to Light Radius also apply to Ignite Magnitude', '20% increased Area of Effect'].join('\n');
    const out = offence(b);
    expect(out.averageHit).toBe(0);
    expect(out.igniteDps).toBeGreaterThan(0);
    expect(out.totalDps).toBe(out.igniteDps);
    expect(out.areaOfEffectMod).toBeCloseTo(1.4);
    b.config.customMods += '\nIgnite you inflict deals Chaos Damage instead of Fire Damage';
    b.config.enemyChaosResist = 50;
    expect(offence(b).igniteDps / out.igniteDps).toBeCloseTo(0.5, 2);
    b.config.witheredStacks = 10;
    expect(offence(b).igniteDps / out.igniteDps).toBeCloseTo(0.75, 2);
  });
  it('Unbound Avatar enables elemental ailments from cold damage until Elemental Focus prevents them', () => {
    const b = build('comet');
    const normal = offence(b);
    b.config.rawInputs = { Unbound: true };
    expect(offence(b).averageHit).toBe(normal.averageHit);
    b.skills.push(group('ascendancyunboundavatar'));
    const unbound = offence(b);
    expect(unbound.averageHit / normal.averageHit).toBeCloseTo(1.5, 2);
    expect(unbound.igniteDps).toBeGreaterThan(0);
    const db = runCalcSetup(b).db;
    const energy = () => estimatePoe2EnergySource({ db, def: gem('comet'), offence: unbound, enemyLevel: 83 });
    expect(energy().shockChance).toBeGreaterThan(0);
    const fire = build('fireball');
    const chill = () => estimatePoe2EnergySource({ db, def: gem('fireball'), offence: offence(fire),
      enemyLevel: 83, ailmentThreshold: 100 }).chillChance;
    expect(chill()).toBe(100);
    injectCompiledGemMods(db, new ModDB(), new ModDB(), gem('elementalfocussupport').compiledMods!, 'Elemental Focus', { game: 'poe2' });
    expect(energy().shockChance).toBe(0);
    expect(energy().freezeRate).toBe(0);
    expect(chill()).toBe(0);
    b.skills[0] = group('comet', 'elementalfocussupport');
    expect(offence(b).igniteDps).toBe(0);
    expect(offence(b).averageHit).toBeGreaterThan(unbound.averageHit);
  });
  it('adds the quality and base Shock MORE modifiers before multiplying', () => {
    const b = build('ascendancyfulminatingconcoction');
    b.config.shockValue = 0;
    const baseline = offence(b);
    b.config.enemyShocked = true;
    expect(offence(b).averageHit / baseline.averageHit).toBeCloseTo(1.3, 2);
    b.skills[0]!.gems[0]!.quality = 20;
    expect(offence(b).averageHit / baseline.averageHit).toBeCloseTo(1.36, 2);
  });
  it('scales Shattering Concoction Cold Exposure with quality', () => {
    const b = build('ascendancyshatteringconcoction');
    b.config.enemyColdExposure = true;
    b.skills[0]!.gems[0]!.quality = 20;
    const enemy = runCalcSetup(b).auraEnemyDb;
    expect(enemy.getEvalContext().conditions.ColdExposure).toBe(true);
    expect(enemy.max('ColdExposureEffect:Config')).toBe(30);
  });
});

describe('PoE 2 weapons and passive previews', () => {
  it.each([['Buckler', 'Leather Buckler'], ['Targe', 'Soaring Targe'], ['Crest Shield', 'Blazon Crest Shield'],
    ['Tower Shield', 'Splintered Tower Shield']])('validates %s against the off hand only', (type, baseName) => {
      const offHandBase = getBaseItemStats(baseName, 0, 'poe2');
      const opts = { offHandBase, weaponStats: getBaseItemStats('Kopis', 0, 'poe2')?.weapon };
      expect(parsePoe2WeaponRequirements(type)).toEqual([type]);
      expect(matchesPoe2WeaponType(type, opts)).toBe(true);
      expect(matchesPoe2WeaponType('Shield', opts)).toBe(true);
      expect(matchesPoe2WeaponType('Armoured Shield', opts)).toBe(type !== 'Buckler');
      expect(matchesPoe2WeaponType('One Hand Sword', opts)).toBe(true);
      expect(matchesPoe2WeaponType(type === 'Targe' ? 'Buckler' : 'Targe', opts)).toBe(false);
    });
  it.each([['parry', 'Leather Buckler'], ['shieldthrow', 'Soaring Targe']])(
    'keeps %s and the main weapon active', (skill, shield) => {
      const b = build(skill);
      equip(b, 'Weapon 1', 'Kopis');
      equip(b, 'Weapon 2', shield);
      expect(offence(b).hitDps).toBeGreaterThan(0);
      if (skill === 'shieldthrow') {
        equip(b, 'Weapon 2', 'Blazon Crest Shield');
        expect(offence(b).hitDps).toBe(0);
      }
      b.skills.push(group('swordslash'));
      b.mainSkillGroupId = 'swordslash';
      expect(offence(b).hitDps).toBeGreaterThan(0);
    });
  it('uses both swords for burst damage and is independent of hand order', () => {
    const b = build('eviscerate');
    b.config.useFrenzyCharges = true;
    b.config.frenzyCharges = 3;
    b.config.enemyEvasion = 3000;
    equip(b, 'Weapon 1', 'Kopis', '+1000 to Accuracy Rating');
    equip(b, 'Weapon 2', 'Shortsword');
    const first = offence(b);
    expect(first.averageBurstHits).toBe(18);
    expect(first.averageBurstDamage).not.toBeCloseTo(first.averageHit * first.hitChance / 100 * 18, 1);
    expect(first.averageBurstDamage).toBeGreaterThan(0);
    b.equipped = { 'Weapon 1': 'Weapon 2', 'Weapon 2': 'Weapon 1' };
    expect(offence(b).averageBurstDamage).toBeCloseTo(first.averageBurstDamage!, 4);
    expect(offence(b).hitDps).toBeCloseTo(first.hitDps, 2);
  });
  it('uses Full DPS as the baseline and candidate metric for allocated notable previews', () => {
    const b = build('spark');
    b.tree.allocatedNodeIds = [42959];
    const base = calculateBuild(b);
    expect(runCalcSetup(b).db.getEvalContext().multipliers.AllocatedNotable).toBe(1);
    const result = computeNodePowerWithRunner(b, 42959, () => ({
      ...base, offence: { ...base.offence, totalDps: 10, fullDps: 110 },
    }), { ...base, offence: { ...base.offence, totalDps: 20, fullDps: 100 } });
    expect(result).toMatchObject({ dpsDelta: 10, dpsDeltaPct: 10 });
  });
});

describe('PoE 2 skill timing and breakdowns', () => {
  it.each([
    ['batwingbrume', 'Glass Shank', 1, 0.33], ['worldcutter', 'Bastard Sword', 3, 0.15],
    ['voltaicbarrier', 'Kopis', 1, 0.25], ['sandofthedunes', 'Kopis', 1, 0.15],
    ['thunderstorm', '', 1, 0.5],
  ] as const)('uses the periodic hit rate of %s even with a cooldown', (id, weapon, part, time) => {
    const b = build(id);
    if (weapon) equip(b, 'Weapon 1', weapon);
    b.skills[0]!.skillPart = part;
    b.config.customMods = 'Never deal Critical Hits';
    const out = offence(b);
    expect(out.hitDps).toBeGreaterThan(0);
    expect(out.showAverage).toBeFalsy();
    expect(out.hitDps / out.averageHit).toBeCloseTo(1 / time, 1);
  });
  it('preserves existing hit intervals and upgrades Blade Pillar without a timing field', () => {
    const def = { ...gem('spark'), id: 'poe2_triggeredbladepillarplayer' };
    const data = { showAverage: true };
    applyPoe2PartTiming(def, 'Blade Pillar', data, []);
    expect(data).toMatchObject({ showAverage: false, hitTimeOverride: 0.8 });
    const existing = { hitTimeOverride: 0.55 };
    applyPoe2PartTiming(def, 'Blade Pillar', existing, []);
    expect(existing.hitTimeOverride).toBe(0.55);
  });
  it('uses the display stat for dual hits and removes the obsolete flag from alternating attacks', () => {
    for (const id of ['earthshatter', 'volcanicfissure', 'eviscerate', 'cyclone', 'arcticcyclone', 'bladeconduit',
      'gladiatorsprowess', 'guillotine', 'sandblast', 'swordslash', 'forgeofthemoltenone',
      'tempestofthesnowypeaks', 'haemorrhage', 'perforate']) {
      const def = gem(id);
      const data = { ...def.skillData };
      applyPoe2PartTiming(def, def.name.en, data, []);
      expect(data.doubleHitsWhenDualWielding, id).toBe(!['forgeofthemoltenone',
        'tempestofthesnowypeaks', 'haemorrhage', 'perforate'].includes(id));
    }
  });
  it.each([['swiftafflictionsupport', 0.8], ['swiftafflictionsupporttwo', 0.9], ['acuteafflictionsupport', 0.7]] as const)(
    '%s applies each duration penalty once', (support, multiplier) => {
      const skillDb = new ModDB();
      const enemyDb = new ModDB();
      injectCompiledGemMods(skillDb, enemyDb, new ModDB(), gem(support).compiledMods!, support, { game: 'poe2' });
      skillDb.addMods(parse('50% reduced Skill Effect Duration'));
      for (const id of ['poisonburstarrow', 'gasarrow']) {
        const g = group(id);
        g.skillPart = 2;
        const { skillData } = resolveActiveSkillPartAndStats(gem(id), g.gems[0]!, g, 20);
        const result = computeAuthenticAilmentAndSkillDots({ game: 'poe2', skillDb, enemyDb, flags: ModFlag.Attack | ModFlag.Hit,
          speed: 1, baseDamageByType: { Physical: 100 }, preMitigationHitByType: { Physical: 100 }, skillData });
        const expected = 4 * multiplier * (id === 'poisonburstarrow' ? 0.5 * multiplier : 1);
        expect(result.poison.effectiveDurationSec).toBeCloseTo(expected, 5);
      }
      const b = build('cyclone', support);
      equip(b, 'Weapon 1', 'Bastard Sword');
      b.skills[0]!.skillPart = 2;
      b.config.customMods = '50% reduced Skill Effect Duration';
      const out = offence(b);
      expect(out.hitDps / out.averageHit).toBeCloseTo(1.2 * 0.5 * multiplier / (0.333 * 0.15), 1);
    });
  it('displays raw resistance and omits penetration when ignored or prohibited', () => {
    const b = build('spark');
    b.config.enemyLightningResist = 90;
    b.config.rawInputs = { conditionEnemyFrozen: true };
    b.config.customMods = 'Hits ignore non-negative Elemental Resistances of Frozen Enemies\nDamage Penetrates 20% Lightning Resistance';
    const row = () => calculateBuild(b).breakdowns.find(r => r.label === 'Lightning Penetration & Enemy Res')!;
    expect(row().formulaSteps).toHaveLength(2);
    expect(JSON.stringify(row().formulaSteps)).toContain('90%');
    expect(row().note).toContain('Ignored');
    b.config.customMods += '\nYour Hits cannot Penetrate or Ignore Elemental Resistances';
    expect(row().formulaSteps).toHaveLength(2);
    expect(row().note).toContain('75%');
    b.config.enemyLightningResist = -20;
    expect(row().note).toContain('-20%');
  });
});
