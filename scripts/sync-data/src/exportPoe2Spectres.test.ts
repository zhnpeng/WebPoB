import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearOfficialPoe2SpectresForTest,
  registerPoe2SpectresData,
  type Poe2SpectresPayload,
} from '../../../packages/data/src/index.js';
import {
  buildPoe2SpectresPayload,
  extractSkillData,
  parsePobAssignmentLua,
  toCleanSimplifiedZh,
  translateLocationSuffix,
} from './exportPoe2Spectres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const SPECTRES_JSON_PATH = path.join(ROOT_DIR, 'apps/web/public/data/poe2-spectres.json');
const RESERVATIONS_JSON_PATH = path.join(
  ROOT_DIR,
  'packages/calc/src/poe2/poe2MonsterReservations.json',
);
const MANIFEST_JSON_PATH = path.join(ROOT_DIR, 'apps/web/public/data/manifest.json');

const CJK_RE = /[\u4e00-\u9fff]/;
const TRADITIONAL_LEAK_RE = /[僕叢剝囓塢墳嫗嶇嶼懺擔殤殭汙淒濘皚盧禍禿穢綻緋罈肅膚芻蕪蠍謐豔贖蹣輿遼醜銹鎔鏽閘闊隊隸雛顱餓駝骯髒鬱鯊鰻癬]/;

describe('exportPoe2Spectres parser & localization helpers', () => {
  it('parses PoB2 assignment Lua tables including mod/flag calls, SkillType keys, and nested functions', () => {
    const sample = `
      return function(skills, mod, flag, skill)
      skills["TestSkill"] = {
        name = "Test Skill",
        skillTypes = { [SkillType.Spell] = true, [SkillType.Projectile] = true, },
        castTime = 1.25,
        preDamageFunc = function(activeSkill, output)
          if true then
            output.Foo = 1
          end
        end,
        levels = {
          [1] = { critChance = 7, cooldown = 2.5, levelRequirement = 0, },
        },
        statSets = {
          [1] = {
            baseEffectiveness = 2.5,
            constantStats = {
              { "active_skill_base_physical_damage_%_to_convert_to_fire", 40 },
            },
            stats = { "spell_minimum_base_fire_damage" },
          },
        },
      }
      end
    `;
    const parsed = parsePobAssignmentLua(sample, 'skills');
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.key).toBe('TestSkill');
    expect(parsed[0]!.value.name).toBe('Test Skill');
    expect(parsed[0]!.value.castTime).toBe(1.25);
    expect(parsed[0]!.value.skillTypes).toEqual({ Spell: true, Projectile: true });
    expect(parsed[0]!.value.preDamageFunc).toBeNull();
  });

  it('normalizes Traditional Chinese edge characters cleanly to Simplified Chinese', () => {
    expect(toCleanSimplifiedZh('黯光者之鰻')).toBe('黯光者之鳗');
    expect(toCleanSimplifiedZh('碎顱者．澤寇亞')).toBe('碎颅者·泽寇亚');
    expect(toCleanSimplifiedZh('骯髒的老嫗')).toBe('肮脏的老妪');
    expect(toCleanSimplifiedZh('大白鯊')).toBe('大白鲨');
    expect(toCleanSimplifiedZh('鏽斑重構者')).toBe('锈斑重构者');
  });

  it('translates PoE 2 spawn location suffixes into zh-CN and zh-TW', () => {
    expect(translateLocationSuffix('Act 3')).toEqual({ zh: '（第3章）', zhTw: '（第3章）' });
    expect(translateLocationSuffix('Map')).toEqual({ zh: '（地图）', zhTw: '（地圖）' });
    expect(translateLocationSuffix('Floor 2')).toEqual({ zh: '（第2层）', zhTw: '（第2層）' });
    expect(translateLocationSuffix('Interlude')).toEqual({ zh: '（间章）', zhTw: '（間章）' });
    expect(translateLocationSuffix('Endgame')).toEqual({ zh: '（终局）', zhTw: '（終局）' });
  });

  it('extracts spell effectiveness scaling, rolls, static flat spell damage, and dealsNoDamage flags', () => {
    const emptyMap = new Map<string, string>();

    // 1. statInterpolation == 3 with explicit effectiveness & min/max rolls
    const scaledSpell = extractSkillData(
      'TestScaledColdSpell',
      {
        name: 'Basic Spell',
        castTime: 1,
        skillTypes: { Spell: true, Hit: true, Projectile: true },
        levels: { '1': { critChance: 7 } },
        statSets: {
          '1': {
            baseEffectiveness: 2.7999999523163,
            incrementalEffectiveness: 0.10000000149012,
            damageIncrementalEffectiveness: 0.017500000074506,
            baseFlags: { spell: true, projectile: true },
            stats: ['spell_minimum_base_cold_damage', 'spell_maximum_base_cold_damage'],
            levels: {
              '1': {
                '1': 0.80000001192093,
                '2': 1.2000000476837,
                statInterpolation: [3, 3],
              },
            },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(scaledSpell).toMatchObject({
      isSpell: true,
      spellElement: 'Cold',
      spellBaseEffectiveness: 2.8,
      spellLinearEffectiveness: 0.1,
      spellDamageIncrementalEffectiveness: 0.0175,
      spellMinRoll: 0.8,
      spellMaxRoll: 1.2,
    });
    expect(scaledSpell.dealsNoDamage).toBeUndefined();

    // 2. statInterpolation == 3 with omitted baseEffectiveness defaults to 1 (PoB2 CalcTools parity)
    const defaultBaseEffSpell = extractSkillData(
      'TestDefaultBaseEffSpell',
      {
        name: 'Basic Spell',
        castTime: 1,
        skillTypes: { Spell: true, Hit: true },
        levels: { '1': {} },
        statSets: {
          '1': {
            incrementalEffectiveness: 0.054999999701977,
            baseFlags: { spell: true },
            stats: ['spell_minimum_base_fire_damage', 'spell_maximum_base_fire_damage'],
            levels: {
              '1': { '1': 0.4, '2': 0.6, statInterpolation: [3, 3] },
            },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(defaultBaseEffSpell).toMatchObject({
      spellBaseEffectiveness: 1,
      spellLinearEffectiveness: 0.055,
      spellMinRoll: 0.4,
      spellMaxRoll: 0.6,
    });

    // 3. statInterpolation == 1 static flat spell damage
    const staticSpell = extractSkillData(
      'TestStaticSpell',
      {
        name: 'Basic Spell',
        castTime: 1,
        skillTypes: { Spell: true, Hit: true },
        levels: { '1': {} },
        statSets: {
          '1': {
            baseFlags: { spell: true },
            stats: ['spell_minimum_base_chaos_damage', 'spell_maximum_base_chaos_damage'],
            levels: {
              '1': { '1': 42, '2': 84, statInterpolation: [1, 1] },
            },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(staticSpell).toMatchObject({
      spellElement: 'Chaos',
      spellStaticMin: 42,
      spellStaticMax: 84,
    });
    expect(staticSpell.spellMinRoll).toBeUndefined();
    expect(staticSpell.dealsNoDamage).toBeUndefined();

    // 4. The DealNoDamage flag applies even when a skill has spell damage rolls.
    const baseDealNoDamageSpell = extractSkillData(
      'TestBaseDealNoDamageHitSpell',
      {
        name: 'Fireball',
        castTime: 1,
        skillTypes: { Spell: true, Hit: true, Projectile: true },
        levels: { '1': {} },
        statSets: {
          '1': {
            baseEffectiveness: 2,
            baseFlags: { spell: true, projectile: true },
            stats: [
              'spell_minimum_base_fire_damage',
              'spell_maximum_base_fire_damage',
              'base_deal_no_damage',
            ],
            levels: { '1': { '1': 0.8, '2': 1.2, statInterpolation: [3, 3] } },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(baseDealNoDamageSpell.dealsNoDamage).toBe(true);
    expect(baseDealNoDamageSpell.spellDamages).toEqual({ Fire: { minRoll: 0.8, maxRoll: 1.2 } });

    // 5. pure DoT ground skill (baseFlags.hit === false, no spell hit base damage) marks dealsNoDamage: true
    const pureDotGround = extractSkillData(
      'TestPureDotGround',
      {
        name: 'Caustic Ground',
        castTime: 1,
        skillTypes: { Spell: true, Area: true, Hit: true, Duration: true },
        levels: { '1': {} },
        statSets: {
          '1': {
            baseFlags: { spell: true, area: true, duration: true, hit: false },
            stats: ['base_chaos_damage_to_deal_per_minute'],
            levels: { '1': {} },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(pureDotGround.dealsNoDamage).toBe(true);

    // 6. dealsNoDamage for pure curse/utility spell without damage stats or Damage skillType
    const pureCurse = extractSkillData(
      'TestPureCurse',
      {
        name: 'Vulnerability',
        castTime: 1.5,
        skillTypes: { Spell: true, Area: true, AppliesCurse: true, Physical: true },
        levels: { '1': {} },
        statSets: {
          '1': {
            baseFlags: { spell: true, area: true },
            stats: [],
            levels: { '1': {} },
          },
        },
      },
      emptyMap,
      emptyMap,
    );
    expect(pureCurse.dealsNoDamage).toBe(true);
  });

  it('preserves published localizations without decoded tables and uses gem names for new skills', async () => {
    const pob2DataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-spectres-'));
    const id = 'Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataArcher_';
    const published = JSON.parse(fs.readFileSync(SPECTRES_JSON_PATH, 'utf8')) as Poe2SpectresPayload;
    const prior = published.monsters.find((m) => m.id === id)!;
    const locations = [...prior.locs!].reverse();
    const locationsLua = locations.map((loc) => JSON.stringify(loc)).join(', ');
    try {
      fs.mkdirSync(path.join(pob2DataDir, 'Skills'));
      fs.writeFileSync(path.join(pob2DataDir, 'Spectres.lua'), `
        minions["${id}"] = {
          name = "Faithful Archer",
          spawnLocation = { ${locationsLua} },
          skillList = { "MPWTwilightStigmataArcherBasicArrow", "NewSnipe" },
        }
      `);
      fs.writeFileSync(path.join(pob2DataDir, 'Skills/spectre.lua'), `
        skills["MPWTwilightStigmataArcherBasicArrow"] = { name = "Basic Arrow" }
        skills["NewSnipe"] = { name = "Snipe" }
      `);
      fs.writeFileSync(path.join(pob2DataDir, 'Skills/minion.lua'), '');

      const { payload } = await buildPoe2SpectresPayload({ pob2DataDir });
      expect(payload.monsters[0]).toMatchObject({
        zh: prior.zh,
        zhTw: prior.zhTw,
        locs: locations,
        locsZh: [...prior.locsZh!].reverse(),
        locsZhTw: [...prior.locsZhTw!].reverse(),
      });
      expect(payload.skills.MPWTwilightStigmataArcherBasicArrow).toMatchObject({
        nameZh: published.skills.MPWTwilightStigmataArcherBasicArrow!.nameZh,
        nameZhTw: published.skills.MPWTwilightStigmataArcherBasicArrow!.nameZhTw,
      });
      expect(payload.skills.NewSnipe).toMatchObject({ nameZh: '狙击', nameZhTw: '狙擊' });
      await expect(
        buildPoe2SpectresPayload({
          pob2DataDir,
          gggDecodedDir: path.join(pob2DataDir, 'nonexistent-decoded-dir'),
        }),
      ).rejects.toThrow(/MonsterVarieties.*--allow-partial-locale/i);
    } finally {
      fs.rmSync(pob2DataDir, { recursive: true, force: true });
    }
  });
});

describe('generated PoE 2 spectres catalog & reservation parity', () => {
  afterEach(() => {
    clearOfficialPoe2SpectresForTest();
  });

  const payload = JSON.parse(fs.readFileSync(SPECTRES_JSON_PATH, 'utf-8')) as Poe2SpectresPayload;
  const reservations = JSON.parse(fs.readFileSync(RESERVATIONS_JSON_PATH, 'utf-8')) as Record<
    string,
    { spectre: number; companion: number }
  >;
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_JSON_PATH, 'utf-8')) as {
    games: { poe2: { spectres?: string } };
    hashes: Record<string, string>;
  };

  it('matches Poe2SpectresPayload contract and exact upstream PoB2 counts', () => {
    expect(payload.game).toBe('poe2');
    expect(payload.version).toBe('1_0');
    expect(payload.count).toBe(609);
    expect(payload.monsters).toHaveLength(609);

    // Registers cleanly with @webpob/data loader
    expect(registerPoe2SpectresData(payload)).toBe(609);

    const uniqueIds = new Set(payload.monsters.map((m) => m.id));
    expect(uniqueIds.size).toBe(609);

    const beastCount = payload.monsters.filter((m) => m.cat === 'Beast').length;
    const recSCount = payload.monsters.filter((m) => m.recS).length;
    const recBCount = payload.monsters.filter((m) => m.recB).length;
    const skillCount = Object.keys(payload.skills).length;

    expect(beastCount).toBe(188);
    expect(recSCount).toBe(36);
    expect(recBCount).toBe(38);
    expect(skillCount).toBe(261);
  });

  it('has 100% trilingual coverage, zero Metadata/ leaks, and zero unresolved skills', () => {
    for (const m of payload.monsters) {
      expect(m.en.length, m.id).toBeGreaterThan(0);
      expect(m.zh.length, m.id).toBeGreaterThan(0);
      expect(m.zhTw?.length ?? 0, m.id).toBeGreaterThan(0);
      expect(CJK_RE.test(m.zh), `monster zh CJK: ${m.id} => ${m.zh}`).toBe(true);
      expect(CJK_RE.test(m.zhTw!), `monster zhTw CJK: ${m.id} => ${m.zhTw}`).toBe(true);
      expect(TRADITIONAL_LEAK_RE.test(m.zh), `traditional char in zh: ${m.id} => ${m.zh}`).toBe(
        false,
      );
      expect(m.en.includes('Metadata/'), m.id).toBe(false);
      expect(m.zh.includes('Metadata/'), m.id).toBe(false);
      expect(m.zhTw!.includes('Metadata/'), m.id).toBe(false);
      expect(m.res).toHaveLength(4);
      if (m.cResists) {
        expect(m.cResists).toHaveLength(4);
        expect(m.cResists).not.toEqual(m.res);
      }
      for (const sid of m.skills) {
        expect(Object.hasOwn(payload.skills, sid), `unresolved skill ${sid} on ${m.id}`).toBe(true);
      }
      if (m.locs) {
        expect(m.locsZh).toHaveLength(m.locs.length);
        expect(m.locsZhTw).toHaveLength(m.locs.length);
        for (const locZh of m.locsZh ?? []) {
          expect(CJK_RE.test(locZh), `locZh CJK: ${locZh}`).toBe(true);
          expect(TRADITIONAL_LEAK_RE.test(locZh), `traditional char in locZh: ${locZh}`).toBe(
            false,
          );
        }
        for (const locTw of m.locsZhTw ?? []) {
          expect(CJK_RE.test(locTw), `locZhTw CJK: ${locTw}`).toBe(true);
        }
      }
    }

    for (const [sid, sk] of Object.entries(payload.skills)) {
      expect(sk.id).toBe(sid);
      expect(sk.name.length, sid).toBeGreaterThan(0);
      expect(sk.name.includes('Metadata/'), sid).toBe(false);
      expect(sk.nameZh && CJK_RE.test(sk.nameZh), `skill nameZh: ${sid} => ${sk.nameZh}`).toBe(
        true,
      );
      expect(
        sk.nameZhTw && CJK_RE.test(sk.nameZhTw),
        `skill nameZhTw: ${sid} => ${sk.nameZhTw}`,
      ).toBe(true);
    }
  });

  it('maintains 100% ID and reservation parity with poe2MonsterReservations.json', () => {
    const resKeys = Object.keys(reservations);
    expect(resKeys).toHaveLength(payload.monsters.length);
    for (const m of payload.monsters) {
      expect(reservations[m.id], m.id).toEqual({
        spectre: m.sRes,
        companion: m.cRes,
      });
    }
  });

  it('registers poe2-spectres.json in manifest.json with a matching SHA-256 content hash', () => {
    expect(manifest.games.poe2.spectres).toBe('poe2-spectres.json');
    const actualHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(SPECTRES_JSON_PATH))
      .digest('hex')
      .slice(0, 10);
    expect(manifest.hashes['poe2-spectres.json']).toBe(actualHash);
  });

  it('spot-checks key PoE 2 monsters and skills', () => {
    const byId = new Map(payload.monsters.map((m) => [m.id, m]));
    const vaalGuard = byId.get('Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving');
    expect(vaalGuard).toMatchObject({
      en: 'Vaal Guard',
      zh: '瓦尔守卫',
      zhTw: '瓦爾守衛',
      cat: 'Humanoid',
      sRes: 32,
      cRes: 30,
      recS: true,
    });
    expect(vaalGuard?.skills).toEqual([
      'MeleeAtAnimationSpeed',
      'MMSVaalGuardGrenade',
      'MMSVaalGuardOilTrap',
    ]);

    const bloater = byId.get('Metadata/Monsters/Cenobite/CenobiteBloater/CenobiteBloater');
    expect(bloater).toMatchObject({
      en: 'Filthy First-born',
      recS: true,
      sRes: 99,
      cRes: 47.4,
    });

    const melee = payload.skills['MeleeAtAnimationSpeed'];
    expect(melee).toMatchObject({
      name: 'Default Attack',
      nameZh: '普通攻击',
      nameZhTw: '普通攻擊',
      isAttack: true,
      isMelee: true,
    });

    const grenade = payload.skills['MMSVaalGuardGrenade'];
    expect(grenade).toMatchObject({
      name: 'Explosive Grenade',
      isAttack: true,
      isProjectile: true,
      isArea: true,
      baseMultiplier: 4.4,
      cooldown: 2,
      conversions: { PhysicalToFire: 20 },
    });

    // H2: Frost Wraith cold spell scaling & rolls
    const frostWraith = byId.get('Metadata/Monsters/Wraith/WraithSpookyColdSpectre');
    expect(frostWraith?.skills).toContain('SpookyWraithProjectileExplosionCold');
    expect(payload.skills['SpookyWraithProjectileExplosionCold']).toMatchObject({
      isSpell: true,
      spellElement: 'Cold',
      spellBaseEffectiveness: 2.8,
      spellLinearEffectiveness: 0.1,
      spellDamageIncrementalEffectiveness: 0.0175,
      spellMinRoll: 0.8,
      spellMaxRoll: 1.2,
    });
    expect(payload.skills['SpookyWraithProjectileExplosionCold']?.dealsNoDamage).toBeUndefined();

    // Curses, dash skills, and spells with the DealNoDamage flag cannot deal hit damage.
    const canopyRibrattle = byId.get(
      'Metadata/Monsters/PitifulFabrications/Canopy/PitifulFabrication02',
    );
    expect(canopyRibrattle?.skills).toContain('AzmeriFabricationEnfeeble');
    expect(payload.skills['AzmeriFabricationEnfeeble']?.dealsNoDamage).toBe(true);
    expect(payload.skills['AzmeriFabricationDespair']?.dealsNoDamage).toBe(true);
    expect(payload.skills['AzmeriFabricationTemporalChains']?.dealsNoDamage).toBe(true);
    expect(payload.skills['SerpentClanCurse']?.dealsNoDamage).toBe(true);
    expect(payload.skills['CGEStarFishSpitCausticGround']?.dealsNoDamage).toBe(true);
    expect(payload.skills['DTTMantisRatLeap']?.dealsNoDamage).toBe(true);
    expect(payload.skills['DTTParasiteSwarmLeap']?.dealsNoDamage).toBe(true);
    expect(payload.skills['MPSAbyssPaleEliteFireball']?.dealsNoDamage).toBe(true);
    expect(payload.skills['MPSAbyssCocoon3BallSpit']?.dealsNoDamage).toBe(true);
    expect(payload.skills['MPSSkeletonMancerBasicProj']).toMatchObject({
      spellBaseEffectiveness: 1,
      spellLinearEffectiveness: 0.055,
      spellMinRoll: 0.4,
      spellMaxRoll: 0.6,
    });
    expect(payload.skills['MPSSkeletonMancerBasicProj']?.spellDamageIncrementalEffectiveness).toBeUndefined();

    // H1: baseMods cooldown extraction, baseFlags spell/attack disambiguation, multi-element spellDamages,
    // multi-tier levels, attackSpeedMultiplier, extended conversions/gainAs, speed/damage mods, atkSpdDmg & mMods
    expect(payload.skills['MutewindBanditWomanLeap']?.cooldown).toBe(10);
    expect(payload.skills['GSVaalZealotLightningBlast']?.cooldown).toBe(10.5);
    expect(payload.skills['TBVaalPyramidBeam']?.isSpell).toBe(true);
    expect(payload.skills['TBVaalPyramidBeam']?.isAttack).toBeUndefined();
    expect(payload.skills['VaalBloodPriestDetonateDead']?.isSpell).toBe(true);
    expect(payload.skills['VaalBloodPriestDetonateDead']?.isAttack).toBeUndefined();
    expect(payload.skills['MPSMercurialCasterEnrage']?.spellDamages).toEqual({
      Fire: { minRoll: 0.4, maxRoll: 0.6 },
      Cold: { minRoll: 0.4, maxRoll: 0.6 },
    });
    expect(payload.skills['RisenArbalestSnipe']).toMatchObject({
      attackSpeedMultiplier: -25,
      baseMultiplier: 2.65,
      cooldown: 8,
      levels: [
        { req: 0, bm: 2.65, cd: 8, aspd: -25 },
        { req: 0, bm: 1, cd: 8, aspd: -25 },
        { req: 0, bm: 1, cd: 8, aspd: -25 },
        { req: 0, bm: 1, cd: 8, aspd: -25 },
      ],
    });
    expect(payload.skills['CultistBeastSunder']?.attackSpeedMultiplier).toBe(-25);
    expect(payload.skills['MPSExpeditionBoneCultistProjectiles']?.conversions).toEqual({
      ColdToChaos: 40,
    });
    // Upstream PoB2 `SkillStatMap.lua` does not map `non_skill_base_physical_damage_%_to_gain_as_fire`
    expect(payload.skills['MPSBoneRabbleBurningArrow']?.gainAs).toBeUndefined();
    // `baseMods` `skill("cooldown", 12)` overrides `levels[1].cooldown = 5.5`
    expect(payload.skills['GATwilightOfficerSmite']?.cooldown).toBe(12);
    expect(payload.skills['VaalHumanoidShockRifle']).toMatchObject({
      damageMorePct: 50,
      speedMorePct: -12,
    });
    expect(payload.skills['MMSHellscapeDemonEliteTripleMortar']?.speedIncPct).toBe(-10);

    const plagueWheel = byId.get('Metadata/Monsters/CorpseWheel/PlagueCorpseWheel');
    expect(plagueWheel?.atkSpdDmg).toBe(true);

    const chaosOwl = byId.get('Metadata/Monsters/ChaosGodOwlBoss/ChaosGodOwlBossMinion');
    expect(chaosOwl?.mMods).toContainEqual({
      n: 'DamageGainAsLightning',
      t: 'BASE',
      v: 50,
    });
  });
});
