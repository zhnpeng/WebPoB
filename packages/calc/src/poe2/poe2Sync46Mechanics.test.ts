import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type GemInstance, type Item, type SkillGroup } from '@webpob/core';
import {
  createEmptyBuild,
  getGemById,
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
    it('grants +1% Attack, Cast, and Warcry Speed per stack on PoE 2 (10 stacks -> +10%, capped at 45)', () => {
      const db10 = new ModDB();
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

      // Verify cap at 45 stacks (60 -> 45)
      const db60 = new ModDB();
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
      expect(db60.sum('INC', 'Speed', ModFlag.Attack)).toBe(45);
      expect(db60.sum('INC', 'Speed', ModFlag.Spell)).toBe(45);
      expect(db60.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Warcry)).toBe(45);

      // Verify end-to-end spell cast speed scales by exactly +10% with 10 stacks
      const spellBase = makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] }],
      });
      const spellWithSe = makePoe2Build({
        mainSkillGroupId: 'main',
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [makeGemInst('sync46_spell_payload')] }],
        config: { ...spellBase.config, rawInputs: { multiplierSoulEater: 10 } },
      });
      const baseSpeed = calculateBuild(spellBase).offence.speed;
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
