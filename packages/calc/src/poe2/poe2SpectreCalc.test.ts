import fs from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { KeywordFlag, ModFlag, type Build, type GemDefinition } from '@webpob/core';
import {
  clearOfficialPoe2SpectresForTest,
  createEmptyBuild,
  getGemById,
  getGemsForGame,
  registerGemsData,
  registerPoe2SpectresData,
  type Poe2SpectresPayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { computeMinionGroupOffence } from '../minionOffenceEngine.js';
import {
  computePoe2MonsterSpellDamage,
  hasConfiguredPoe2Companion,
  isPoe2DisallowedNonBeastCompanion,
  resolvePoe2MinionProfile,
  resolvePoe2PersistentMinionTypes,
  resolvePoe2SpectreSkillTier,
} from './poe2SpectreOffence.js';
import { resolveCompatibleSupports } from '../supportCompatibility.js';
import { evaluateSpiritReservations } from './spiritReservation.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';

const NON_CURATED_SPECTRE_ID = 'Metadata/Monsters/SyntheticV1/EmberReaverSpectre';
const NON_CURATED_BEAST_ID = 'Metadata/Monsters/SyntheticV1/CragstalkerBeast';
const BOAR_ID = 'Metadata/Monsters/BloodFeverKarui/BloodFeverBoar';
const PROWLER_ID = 'Metadata/Monsters/Werewolves/WerewolfProwler1';
const RHOA_ID = 'Metadata/Monsters/StonebackRhoa/BrambleRhoa';
const TERRACOTTA_ID = 'Metadata/Monsters/TerracottaGuardians/TerracottaGuardianSceptre';
const MORAY_ID = 'Metadata/Monsters/LeagueAbyss/Lightless/MorayClanCasterSpectre';
const FAITHFUL_ARCHER_ID = 'Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataArcher_';
const CULTIST_ARCHER_ID = 'Metadata/Monsters/CrazedCannibalPicts/PictFemaleBow';
const SURGICAL_EXPERIMENTALIST_ID = 'Metadata/Monsters/VaalMonsters/Living/VaalStormcaller';
const OFFICIAL_PAYLOAD = JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-spectres.json', import.meta.url), 'utf8',
)) as Poe2SpectresPayload;

const SYNTHETIC_PAYLOAD: Poe2SpectresPayload = {
  game: 'poe2',
  version: '1.0-test',
  count: 2,
  monsters: [
    {
      id: NON_CURATED_SPECTRE_ID,
      en: 'Ember Reaver',
      zh: '余烬掠夺者',
      zhTw: '餘燼掠奪者',
      cat: 'Demon',
      sRes: 72,
      cRes: 38.4,
      recS: true,
      life: 2.1,
      dmg: 2.2,
      dmgSpread: 0.2,
      atkTime: 1.25,
      crit: 7,
      res: [40, 0, 0, 0],
      skills: ['EmberReaverMeleeSlash', 'EmberReaverFlameNova'],
      locs: ['The Molten Vault'],
      locsZh: ['熔岩宝库'],
    },
    {
      id: NON_CURATED_BEAST_ID,
      en: 'Cragstalker Hound',
      zh: '岩隙猎犬',
      zhTw: '岩隙獵犬',
      cat: 'Beast',
      sRes: 58,
      cRes: 33.5,
      recB: true,
      life: 1.85,
      dmg: 1.9,
      dmgSpread: 0.2,
      atkTime: 1.1,
      crit: 9,
      res: [20, 20, 20, 0],
      cResists: [30, 30, 30, 0],
      skills: ['CragstalkerRend'],
      locs: ['Jiquani Sanctum'],
    },
  ],
  skills: {
    EmberReaverMeleeSlash: {
      id: 'EmberReaverMeleeSlash',
      name: 'Melee Slash',
      nameZh: '近战劈砍',
      castTime: 1.0,
      isAttack: true,
      isMelee: true,
      baseMultiplier: 1.15,
      damageEffectiveness: 1.15,
      skillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
      modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    },
    EmberReaverFlameNova: {
      id: 'EmberReaverFlameNova',
      name: 'Flame Nova',
      nameZh: '烈焰新星',
      castTime: 1.6,
      isSpell: true,
      isArea: true,
      critChance: 11,
      spellElement: 'Fire',
      spellBaseEffectiveness: 1.8,
      spellDamages: { Fire: { minRoll: 0.8, maxRoll: 1.2 } },
      dpsMultiplier: 2,
      skillTypes: ['Spell', 'Area', 'AreaSpell', 'Fire', 'Damage', 'Multicastable'],
      modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Fire | KeywordFlag.Hit,
    },
    CragstalkerRend: {
      id: 'CragstalkerRend',
      name: 'Cragstalker Rend',
      nameZh: '裂岩撕咬',
      castTime: 1.0,
      isAttack: true,
      isMelee: true,
      conversions: { PhysicalToFire: 40 },
      skillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
      modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    },
  },
};

function makePoe2MinionBuild(
  gemId: string,
  skillMinion?: string,
  skillMinionSkill?: number,
): Build {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.config.customMods = '+200 to Spirit';
  build.skills = [
    {
      id: 'sg_minion',
      label: 'Minion',
      enabled: true,
      weaponSets: [1, 2],
      gems: [
        {
          instanceId: 'g_minion',
          gemId,
          level: 20,
          quality: 0,
          enabled: true,
          ...(skillMinion ? { skillMinion } : {}),
          ...(skillMinionSkill !== undefined ? { skillMinionSkill } : {}),
        },
      ],
    },
  ];
  build.mainSkillGroupId = 'sg_minion';
  return build;
}

function makeOracleMonsterBuild(gemId: string, monsterId: string, skillIndex?: number): Build {
  const build = makePoe2MinionBuild(gemId, monsterId, skillIndex);
  build.level = 90;
  build.config.enemyLevel = 82;
  build.config.enemyIsBoss = 'Pinnacle';
  build.config.enemyArmour = 8063;
  build.config.enemyEvasion = 1175;
  build.config.enemyFireResist = 50;
  build.config.enemyColdResist = 50;
  build.config.enemyLightningResist = 50;
  build.config.enemyChaosResist = 0;
  build.config.enemyShocked = false;
  build.config.shockValue = 0;
  return build;
}

function makePlayerWithCompanionBuild(
  companionGemId: 'poe2_summonbeast' | 'poe2_tamebeast' | 'poe2_bindspectre' | 'poe2_summonspectre',
  monsterId?: string,
): Build {
  const spark = getGemsForGame('poe2').find((g) => g.name.en === 'Spark' && g.category === 'active')!;
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.config.customMods = '+200 to Spirit';
  build.skills = [
    {
      id: 'sg_spark',
      label: 'Spark',
      enabled: true,
      weaponSets: [1, 2],
      gems: [{ instanceId: 'g_spark', gemId: spark.id, level: 20, quality: 0, enabled: true }],
    },
    {
      id: 'sg_comp',
      label: 'Companion',
      enabled: true,
      weaponSets: [1, 2],
      gems: [
        {
          instanceId: 'g_comp',
          gemId: companionGemId,
          level: 20,
          quality: 0,
          enabled: true,
          ...(monsterId ? { skillMinion: monsterId } : {}),
        },
      ],
    },
  ];
  build.mainSkillGroupId = 'sg_spark';
  return build;
}

beforeAll(() => {
  registerGemsData(
    'poe2',
    JSON.parse(
      fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
    ),
  );
});

beforeEach(() => {
  registerPoe2SpectresData(SYNTHETIC_PAYLOAD);
});

afterEach(() => {
  clearOfficialPoe2SpectresForTest();
});

describe('PoE 2 full Spectre & Companion calc alignment', () => {
  it.each(['poe2_summonspectre', 'poe2_bindspectre'] as const)(
    'computes positive DPS and exact flat Spirit reservation for non-curated Spectre on %s',
    (gemId) => {
      const build = makePoe2MinionBuild(gemId, NON_CURATED_SPECTRE_ID, 1);
      const res = calculateBuild(build);
      expect(res.offence.totalDps).toBeGreaterThan(0);
      expect(res.offence.damageByType.Physical.average).toBeGreaterThan(0);
      expect(res.defence.spiritReserved).toBe(72);

      const spiritRes = evaluateSpiritReservations(build, new ModDB(), 300);
      expect(spiritRes.total).toBe(72);
      expect(spiritRes.entries[0]).toMatchObject({
        gemId,
        baseFlat: 72,
        reserved: 72,
        activeInWeaponSet: true,
      });

      const count = resolvePoe2PersistentMinionTypes(build.skills, 1, (id) => getGemById('poe2', id));
      expect(count).toBe(1);
    },
  );

  it('switches skill profile (attack vs spell, DPS, crit, and supportCompatibility) when skillMinionSkill changes from 1 to 2', () => {
    const profile1 = resolvePoe2MinionProfile(
      { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 1 },
      undefined,
      20,
    )!;
    const profile2 = resolvePoe2MinionProfile(
      { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 2 },
      undefined,
      20,
    )!;

    expect(profile1.isSpell).toBe(false);
    expect(profile1.physicalMax).toBeGreaterThan(0);
    expect(profile1.elementalDamage).toBeUndefined();
    expect(profile1.attacksPerSecond).toBeCloseTo(1 / 1.25, 5);
    expect(profile1.critChance).toBe(7);
    expect(profile1.minionSkillTypes).toContain('Attack');
    expect(profile1.minionSkillTypes).toContain('Melee');

    expect(profile2.isSpell).toBe(true);
    expect(profile2.physicalMax).toBe(0);
    expect(profile2.elementalDamage?.Fire?.[1]).toBeGreaterThan(0);
    expect(profile2.castTime).toBe(1.6);
    expect(profile2.attacksPerSecond).toBe(0);
    expect(profile2.critChance).toBe(11);
    expect(profile2.minionSkillTypes).toContain('Spell');
    expect(profile2.minionSkillTypes).toContain('Area');
    expect(profile2.minionSkillTypes).toContain('Fire');

    const off1 = computeMinionGroupOffence({
      game: 'poe2',
      minionBase: profile1,
      minionDb: new ModDB(),
      enemyDb: new ModDB(),
      gemInst: { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 1 },
      effLevel: 20,
    });
    const off2 = computeMinionGroupOffence({
      game: 'poe2',
      minionBase: profile2,
      minionDb: new ModDB(),
      enemyDb: new ModDB(),
      gemInst: { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 2 },
      effLevel: 20,
    });
    expect(off1.perMinion.damageByType.Physical.average).toBeGreaterThan(0);
    expect(off1.perMinion.damageByType.Fire.average).toBe(0);
    expect(off2.perMinion.damageByType.Fire.average).toBeGreaterThan(0);
    expect(off2.perMinion.damageByType.Physical.average).toBe(0);
    expect(off2.perMinion.totalDps).not.toBe(off1.perMinion.totalDps);
    // Skill #2 has castTime: 1.6 (exact speed 0.625) and dpsMultiplier: 2
    expect(off2.perMinion.hitDps).toBeCloseTo(off2.perMinion.averageHit * (1 / 1.6) * 2, 1);

    // Support compatibility tracks selected skillMinionSkill's skillTypes
    const activeDef = getGemById('poe2', 'poe2_summonspectre')!;
    const meleeOnlySupport: GemDefinition = {
      id: 'poe2_test_melee_support',
      name: { en: 'Synthetic Melee Support', zh: '测试近战辅助' },
      game: 'poe2',
      category: 'support',
      color: 'red',
      tags: ['support', 'melee'],
      modFlags: 0,
      keywordFlags: 0,
      stats: [],
      requireSkillTypes: ['Melee', 'Attack', 'AND'],
    };
    const spellOnlySupport: GemDefinition = {
      id: 'poe2_test_spell_support',
      name: { en: 'Synthetic Spell Support', zh: '测试法术辅助' },
      game: 'poe2',
      category: 'support',
      color: 'blue',
      tags: ['support', 'spell'],
      modFlags: 0,
      keywordFlags: 0,
      stats: [],
      requireSkillTypes: ['Spell', 'Area', 'AND'],
    };

    const compatSkill1 = resolveCompatibleSupports(activeDef, [meleeOnlySupport, spellOnlySupport], {
      activeInstance: { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 1 },
    });
    expect(compatSkill1.compatible.map((s) => s.id)).toEqual(['poe2_test_melee_support']);

    const compatSkill2 = resolveCompatibleSupports(activeDef, [meleeOnlySupport, spellOnlySupport], {
      activeInstance: { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 2 },
    });
    expect(compatSkill2.compatible.map((s) => s.id)).toEqual(['poe2_test_spell_support']);
  });

  it('computes positive DPS, exact % Spirit reservation, and hasConfiguredPoe2Companion for non-curated Beast Companion', () => {
    const build = makePoe2MinionBuild('poe2_summonbeast', NON_CURATED_BEAST_ID);
    const res = calculateBuild(build);
    expect(res.offence.totalDps).toBeGreaterThan(0);
    expect(res.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(res.offence.damageByType.Physical.average).toBeGreaterThan(0);

    // 300 Spirit * 33.5% = ceil(100.5) = 101 Spirit reserved
    const spiritRes = evaluateSpiritReservations(build, new ModDB(), 300);
    expect(spiritRes.total).toBe(101);
    expect(spiritRes.entries[0]).toMatchObject({
      gemId: 'poe2_summonbeast',
      basePercent: 33.5,
      reserved: 101,
      activeInWeaponSet: true,
    });

    const configured = hasConfiguredPoe2Companion(build.skills, 1, (id) => getGemById('poe2', id));
    expect(configured).toBe(true);

    // Unconfigured bindspectre must not count as persistent minion or create phantom profile
    const emptyBind = makePoe2MinionBuild('poe2_bindspectre');
    expect(resolvePoe2PersistentMinionTypes(emptyBind.skills, 1, (id) => getGemById('poe2', id))).toBe(0);
    const removedBind = makePoe2MinionBuild('poe2_bindspectre', 'Metadata/Monsters/DoesNotExist/Removed999');
    expect(resolvePoe2MinionProfile(removedBind.skills[0]!.gems[0]!)).toBeUndefined();
    expect(evaluateSpiritReservations(removedBind, new ModDB(), 300).total).toBe(0);
  });

  it('defaults to skill #1 (skills[0]) when skillMinionSkill is undefined and preserves non-Beast Companion gating', () => {
    // H3: When skillMinionSkill is omitted, always select skills[0] (MeleeAtAnimationSpeed / skill #1),
    // never silently jumping to skill #2.
    const defaultProfile = resolvePoe2MinionProfile(
      { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID },
      undefined,
      20,
    )!;
    const explicit1Profile = resolvePoe2MinionProfile(
      { gemId: 'poe2_summonspectre', skillMinion: NON_CURATED_SPECTRE_ID, skillMinionSkill: 1 },
      undefined,
      20,
    )!;
    expect(defaultProfile.isSpell).toBe(false);
    expect(defaultProfile.physicalMin).toBe(explicit1Profile.physicalMin);
    expect(defaultProfile.physicalMax).toBe(explicit1Profile.physicalMax);
    expect(defaultProfile.critChance).toBe(explicit1Profile.critChance);

    // M2: Non-Beast monster (cat: 'Demon') on Companion gems must be inactive with 0 Spirit reserved
    for (const compGem of ['poe2_summonbeast', 'poe2_tamebeast'] as const) {
      const invalidComp = makePoe2MinionBuild(compGem, NON_CURATED_SPECTRE_ID);
      const spiritRes = evaluateSpiritReservations(invalidComp, new ModDB(), 300);
      expect(spiritRes.total).toBe(0);
      expect(spiritRes.entries[0]).toMatchObject({
        gemId: compGem,
        reserved: 0,
        activeInWeaponSet: false,
        inactiveReason: 'weapon_requirement',
      });
    }
  });

  it('matches upstream PoB2 Frost Wraith Cold Spell DPS, enforces 0 DPS on Canopy Ribrattle Enfeeble, and never resolves monsters for unrelated gems like Malice', () => {
    const realPayload = JSON.parse(
      fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-spectres.json', import.meta.url), 'utf8'),
    ) as Poe2SpectresPayload;
    registerPoe2SpectresData(realPayload);

    // H1: Unrelated gem `poe2_malice` with nameSpec="Malice" must NOT match monster "Malice"
    expect(
      resolvePoe2MinionProfile({ gemId: 'poe2_malice', nameSpec: 'Malice' }, undefined, 20),
    ).toBeUndefined();
    const maliceBuild = makePoe2MinionBuild('poe2_malice');
    maliceBuild.skills[0]!.gems[0]!.nameSpec = 'Malice';
    const maliceOut = calculateBuild(maliceBuild);
    expect(maliceOut.offence.totalDps).toBe(0);

    // H2: Frost Wraith Lv.20 Summon Spectre Cold Spell matches upstream PoB2:
    // - Unshocked 50% Cold Res baseline: 158.98 vs LuaJIT 159.1625 (0.115% diff)
    // - createEmptyBuild default (30% Cold Res + 20% Shock): 267.08 vs 267.393 (0.117% diff)
    const fwBuild = makePoe2MinionBuild(
      'poe2_summonspectre',
      'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
      1,
    );
    fwBuild.level = 90;
    fwBuild.config.enemyShocked = false;
    fwBuild.config.enemyColdResist = 50;
    const fwOutLv90 = calculateBuild(fwBuild);
    expect(fwOutLv90.offence.critChance).toBe(7);
    expect(fwOutLv90.offence.speed).toBe(1);
    expect(fwOutLv90.defence.spiritReserved).toBe(44);
    expect(Math.abs(fwOutLv90.offence.totalDps - 159.1625) / 159.1625).toBeLessThanOrEqual(0.005);

    const fwBuildDefault = makePoe2MinionBuild(
      'poe2_summonspectre',
      'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
      1,
    );
    const fwOutDefault = calculateBuild(fwBuildDefault);
    expect(Math.abs(fwOutDefault.offence.totalDps - 267.393) / 267.393).toBeLessThanOrEqual(0.005);

    // H2: Canopy Ribrattle Enfeeble (`dealsNoDamage: true`) must deal exact 0 DPS even with added flat damage
    const ribrattleId = 'Metadata/Monsters/PitifulFabrications/Canopy/PitifulFabrication02';
    const ribrattleBuild = makePoe2MinionBuild('poe2_summonspectre', ribrattleId, 3);
    ribrattleBuild.config.customMods = '+200 to Spirit\nMinions deal 50 to 100 additional Fire Damage';
    const ribrattleOut = calculateBuild(ribrattleBuild);
    expect(ribrattleOut.offence.totalDps).toBe(0);
    expect(ribrattleOut.offence.hitDps).toBe(0);
    expect(ribrattleOut.defence.spiritReserved).toBe(27);
  });

  it('keeps all PoE 2 Spectre and Companion gems free of fabricated species player auras (H5)', () => {
    const baseline = calculateBuild(makePlayerWithCompanionBuild('poe2_summonbeast'));

    for (const gemId of ['poe2_summonbeast', 'poe2_tamebeast', 'poe2_bindspectre', 'poe2_summonspectre'] as const) {
      for (const monsterId of [BOAR_ID, PROWLER_ID, RHOA_ID, TERRACOTTA_ID]) {
        const out = calculateBuild(makePlayerWithCompanionBuild(gemId, monsterId));
        expect(out.offence.totalDps).toBe(baseline.offence.totalDps);
        expect(out.offence.critChance).toBe(baseline.offence.critChance);
        expect(out.defence.movementSpeedPct).toBe(baseline.defence.movementSpeedPct);
        expect(out.defence.fireResist).toBe(baseline.defence.fireResist);
      }
    }
  });

  it('rejects non-Beast monsters on Companion gems in offence, companion conditions, and persistent minion count (H4 + H3)', () => {
    const realPayload = JSON.parse(
      fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-spectres.json', import.meta.url), 'utf8'),
    ) as Poe2SpectresPayload;
    registerPoe2SpectresData(realPayload);

    const lookup = (id: string) => getGemById('poe2', id);
    const frostWraithId = 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre';
    const invalidCases: Array<{ label: string; skillMinion?: string; nameSpec?: string }> = [
      { label: 'Frost Wraith by ID (Undead)', skillMinion: frostWraithId },
      { label: 'Terracotta Guardian by ID (Construct)', skillMinion: TERRACOTTA_ID },
      { label: 'Frost Wraith by nameSpec only (Undead)', nameSpec: 'Companion: Frost Wraith' },
      { label: 'Terracotta Guardian by nameSpec only (Construct)', nameSpec: 'Companion: Terracotta Guardian' },
    ];

    for (const compGem of ['poe2_summonbeast', 'poe2_tamebeast'] as const) {
      for (const c of invalidCases) {
        const build = makePoe2MinionBuild(compGem, c.skillMinion, 1);
        build.skills[0]!.gems[0]!.nameSpec = c.nameSpec;
        const gem = build.skills[0]!.gems[0]!;

        expect(isPoe2DisallowedNonBeastCompanion(gem), `${compGem} ${c.label}`).toBe(true);
        expect(resolvePoe2MinionProfile(gem, undefined, 20), `${compGem} ${c.label}`).toBeUndefined();
        expect(hasConfiguredPoe2Companion(build.skills, 1, lookup), `${compGem} ${c.label}`).toBe(false);
        expect(resolvePoe2PersistentMinionTypes(build.skills, 1, lookup), `${compGem} ${c.label}`).toBe(0);

        const out = calculateBuild(build);
        expect(out.offence.totalDps, `${compGem} ${c.label}`).toBe(0);
        expect(out.defence.spiritReserved, `${compGem} ${c.label}`).toBe(0);
      }

      // Valid Beast by nameSpec-only fallback (H3 offline Maxroll/WeGame hydration) is accepted
      const nameOnlyBeast = makePoe2MinionBuild(compGem);
      nameOnlyBeast.skills[0]!.gems[0]!.nameSpec = 'Companion: Diretusk Boar';
      expect(isPoe2DisallowedNonBeastCompanion(nameOnlyBeast.skills[0]!.gems[0]!)).toBe(false);
      expect(resolvePoe2MinionProfile(nameOnlyBeast.skills[0]!.gems[0]!, undefined, 20)).toBeDefined();
      expect(hasConfiguredPoe2Companion(nameOnlyBeast.skills, 1, lookup)).toBe(true);
      expect(resolvePoe2PersistentMinionTypes(nameOnlyBeast.skills, 1, lookup)).toBe(1);
    }

    // Same Undead monster IS valid on Spectre gems
    const validSpectre = makePoe2MinionBuild('poe2_summonspectre', frostWraithId, 1);
    expect(resolvePoe2MinionProfile(validSpectre.skills[0]!.gems[0]!, undefined, 20)).toBeDefined();
    expect(resolvePoe2PersistentMinionTypes(validSpectre.skills, 1, lookup)).toBe(1);
    expect(calculateBuild(validSpectre).offence.totalDps).toBeGreaterThan(0);
  });

  it('never invents default [0.8, 1.2] spell rolls when a spell defines no damage rolls (H1)', () => {
    const emptySpell = computePoe2MonsterSpellDamage(
      {
        id: 'SyntheticNoRollSpell',
        name: 'No Roll Spell',
        castTime: 1,
        isSpell: true,
        spellBaseEffectiveness: 2.0,
        skillTypes: ['Spell', 'Hit', 'Damage'],
        modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Hit,
        keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit,
      },
      20,
    );
    expect(emptySpell).toBeUndefined();

    // Multi-tier resolution selects highest tier with req <= actorLevel (gemLevel * 2)
    const tier = resolvePoe2SpectreSkillTier(
      {
        id: 'SyntheticTiered',
        name: 'Tiered Attack',
        castTime: 1,
        isAttack: true,
        levels: [
          { req: 0, bm: 2.65, cd: 8, aspd: -25 },
          { req: 20, bm: 1.5, cd: 8, aspd: -25 },
          { req: 50, bm: 1.0, cd: 6, aspd: -10 },
        ],
        skillTypes: ['Attack', 'Hit'],
        modFlags: ModFlag.Attack | ModFlag.Hit,
        keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
      },
      20, // actorLevel = 40 -> selects tier req=20 (bm=1.5), stops before req=50
    );
    expect(tier).toEqual({ req: 20, bm: 1.5, cd: 8, aspd: -25 });
  });

  it.each([
    ['Lightless Moray default', MORAY_ID, undefined, 65, 99.695109],
    ['Lightless Moray Flamethrower', MORAY_ID, 2, 65, 20.472860],
    ['Faithful Archer default (Basic Arrow)', FAITHFUL_ARCHER_ID, undefined, 37, 73.093368],
    ['Faithful Archer Basic Arrow', FAITHFUL_ARCHER_ID, 1, 37, 73.093368],
    ['Faithful Archer Rain of Arrows Explosion', FAITHFUL_ARCHER_ID, 2, 37, 16.742372],
    ['Cultist Archer default', CULTIST_ARCHER_ID, undefined, 48, 71.757660],
    ['Cultist Archer Snipe', CULTIST_ARCHER_ID, 3, 48, 51.006534],
    ['Surgical Experimentalist default', SURGICAL_EXPERIMENTALIST_ID, undefined, 84, 143.910821],
    ['Surgical Experimentalist Ball Lightning', SURGICAL_EXPERIMENTALIST_ID, 2, 84, 136.5],
    ['Surgical Experimentalist Bouncing Lightning', SURGICAL_EXPERIMENTALIST_ID, 3, 84, 1.694577],
  ] as const)('matches pinned LuaJIT DPS and Spirit for %s', (_name, id, index, spirit, luaDps) => {
    registerPoe2SpectresData(OFFICIAL_PAYLOAD);
    const build = makeOracleMonsterBuild('poe2_bindspectre', id, index);
    const { offence, defence } = calculateBuild(build);
    expect(defence.spiritReserved).toBe(spirit);
    expect(Math.abs(offence.totalDps - luaDps) / luaDps, `WebPoB DPS ${offence.totalDps}`)
      .toBeLessThanOrEqual(0.005);
  });

  it('matches LuaJIT zero DPS for Lightless Moray Fireball with DealNoDamage', () => {
    registerPoe2SpectresData(OFFICIAL_PAYLOAD);
    const build = makeOracleMonsterBuild('poe2_summonspectre', MORAY_ID, 3);
    build.config.customMods += '\nMinions deal 50 to 100 additional Fire Damage';
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });

  it('keeps Ball Lightning at five hits per second with a cooldown-limited cast rate', () => {
    registerPoe2SpectresData(OFFICIAL_PAYLOAD);
    const build = makeOracleMonsterBuild('poe2_summonspectre', SURGICAL_EXPERIMENTALIST_ID, 2);
    const { offence } = calculateBuild(build);
    expect(offence.speed).toBe(0.66);
    expect(offence.hitDps / offence.averageHit).toBeCloseTo(5, 3);

    build.config.customMods += '\nMinions have 50% reduced Cast Speed';
    const slowed = calculateBuild(build).offence;
    expect(slowed.speed).toBe(0.5);
    expect(slowed.hitDps).toBe(offence.hitDps);
  });

  it('round-trips selected monsters, skill indices, and their flat or percentage Spirit reservations', () => {
    registerPoe2SpectresData(OFFICIAL_PAYLOAD);
    const builds = [
      { gemId: 'poe2_bindspectre', id: FAITHFUL_ARCHER_ID, skillIndex: 2, spirit: 37 },
      { gemId: 'poe2_tamebeast', id: BOAR_ID, skillIndex: 1, spirit: 60 },
    ];
    for (const { gemId, id, skillIndex, spirit } of builds) {
      const original = makeOracleMonsterBuild(gemId, id, skillIndex);
      original.config.customMods = '+100 to Spirit';
      const restored = xmlToBuild(buildToPobXml(original));
      expect(restored.skills[0]!.gems[0]).toMatchObject({ skillMinion: id, skillMinionSkill: skillIndex });
      for (const build of [original, restored]) {
        const { defence } = calculateBuild(build);
        expect(defence.spirit).toBe(200);
        expect(defence.spiritReserved).toBe(spirit);
      }
    }
  });

  it('matches upstream PoB2 LuaJIT DPS within 0.5% across all H1 Spectre & Companion mechanics', () => {
    const realPayload = JSON.parse(
      fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-spectres.json', import.meta.url), 'utf8'),
    ) as Poe2SpectresPayload;
    registerPoe2SpectresData(realPayload);

    const runParity = (
      gemId: 'poe2_summonspectre' | 'poe2_summonbeast' | 'poe2_tamebeast',
      monsterId: string,
      skillIdx: number,
    ) => {
      return calculateBuild(makeOracleMonsterBuild(gemId, monsterId, skillIdx));
    };

    const cases: Array<{
      label: string;
      gemId: 'poe2_summonspectre' | 'poe2_summonbeast';
      monsterId: string;
      skillIdx: number;
      luaDps: number;
      expectedCrit?: number;
    }> = [
      // Multi-tier levels (RisenArbalestSnipe selects bm=1 tier, not 2.65)
      { label: 'RisenArbalestSnipe multi-tier levels', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/RisenArbalest__', skillIdx: 2, luaDps: 17.94 },
      // Multi-element spell + linear-only scaling (no expEff fallback)
      { label: 'SkeletonGolemancer #1 linear-only Phys+Fire', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/SkeletonGolemancer/SkeletonGolemancer', skillIdx: 1, luaDps: 12.75, expectedCrit: 0 },
      { label: 'SkeletonGolemancer #2 Skelenado Phys+Fire', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/SkeletonGolemancer/SkeletonGolemancer', skillIdx: 2, luaDps: 125.33, expectedCrit: 5 },
      { label: 'GiantStarfish #2 DealNoDamage', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/GiantStarfish/GiantStarfish_', skillIdx: 2, luaDps: 0, expectedCrit: 0 },
      // atkSpdDmg (!baseDamageIgnoresAttackSpeed)
      { label: 'PlagueCorpseWheel atkSpdDmg', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/CorpseWheel/PlagueCorpseWheel', skillIdx: 1, luaDps: 90.16 },
      // attackTime === 0 server tick 30.303 APS
      { label: 'FirebreatherStandalone attackTime=0 server tick', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/LeagueAncestral/StandaloneNgamahu/FirebreatherStandalone', skillIdx: 1, luaDps: 3416.32 },
      // attackSpeedMultiplier, speedMorePct, speedIncPct, damageMorePct
      { label: 'BoneCultistBeast #2 aspd -25%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/BoneCultists/BoneCultists_Beast/BoneCultistBeast', skillIdx: 2, luaDps: 261.54 },
      { label: 'DeathKnightNecropolisElite #3 speedMore -20%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Knight/DeathKnightNecropolisElite', skillIdx: 3, luaDps: 184.75 },
      { label: 'HellscapeDemonElite2 #1 speedInc -10%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/LeagueHellscape/DemonFaction/HellscapeDemonElite2_', skillIdx: 1, luaDps: 43.98 },
      { label: 'VaalHumanoidShockRifle damageMore +50% & speedMore -12%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/LeagueIncursionNew/Transcended/VaalHumanoidCannonLightningIncursion', skillIdx: 1, luaDps: 42.09 },
      // Monster mMods: DamageGainAsLightning, PhysicalDamage MORE, SkillPhysicalDamageConvertToCold
      { label: 'ChaosGodOwlBossMinion mMod GainAsLightning 50%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/ChaosGodOwlBoss/ChaosGodOwlBossMinion', skillIdx: 1, luaDps: 460.58 },
      { label: 'MutantBird2Minion1 mMod Phys MORE 30%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Bird2/MutantBird2Minion1', skillIdx: 1, luaDps: 225.77 },
      { label: 'IcyQuadrillaBossMinion2 #2 mMod PhysToCold 50%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Quadrilla/IcyQuadrillaBossMinion2', skillIdx: 2, luaDps: 924.33 },
      { label: 'SlingUrchin1 #1 aspd -24%', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Urchins/SlingUrchin1', skillIdx: 1, luaDps: 25.156177 },
      { label: 'SlingUrchin1 #2 default attack speed', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Urchins/SlingUrchin1', skillIdx: 2, luaDps: 33.100233 },
      // baseMods skill("cooldown", 12) override + unmapped gainAs ignored + calcDamage rounding
      { label: 'TwilightOrderOfficer #2 cooldown 12 override', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/TwilightOrderSoldiers/TwilightOrderOfficer_', skillIdx: 2, luaDps: 19.15 },
      { label: 'BoneRabbleEagle #2 unmapped gainAs ignored', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/Skeletons/BoneRabble/BoneRabbleEagle', skillIdx: 2, luaDps: 19.47 },
      { label: 'DrownedCrewFigurehead #1 weapon floor + calcDamage round', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/DrownedCrew/DrownedCrewFigurehead', skillIdx: 1, luaDps: 2.52 },
      { label: 'QuillCrab #2 weapon floor + calcDamage round', gemId: 'poe2_summonspectre', monsterId: 'Metadata/Monsters/QuillCrab/QuillCrab', skillIdx: 2, luaDps: 6.45 },
      // Beast Companion parity
      { label: 'WerewolfProwler1 Companion #1', gemId: 'poe2_summonbeast', monsterId: PROWLER_ID, skillIdx: 1, luaDps: 163.5763 },
    ];

    for (const c of cases) {
      const out = runParity(c.gemId, c.monsterId, c.skillIdx);
      const error = Math.abs(out.offence.totalDps - c.luaDps);
      expect(error, `${c.label}: web=${out.offence.totalDps} vs lua=${c.luaDps}`)
        .toBeLessThanOrEqual(c.luaDps * 0.005);
      if (c.expectedCrit !== undefined) {
        expect(out.offence.critChance, `${c.label} crit`).toBe(c.expectedCrit);
      }
    }

    // R3-H1: Bound poe2_tamebeast computes identical DPS to poe2_summonbeast (no DPS jump on XML export/reimport)
    const summonProwler = runParity('poe2_summonbeast', PROWLER_ID, 1);
    const tameOut = runParity('poe2_tamebeast', PROWLER_ID, 1);
    expect(tameOut.offence.totalDps).toBe(summonProwler.offence.totalDps);
    expect(Math.abs(tameOut.offence.totalDps - 163.5763) / 163.5763).toBeLessThanOrEqual(0.005);

    // R3-H2: Disabled Companion gem must NOT activate Companion Presence or conditional player damage
    const disabledCompBuild = makePlayerWithCompanionBuild('poe2_summonbeast', PROWLER_ID);
    disabledCompBuild.config.customMods =
      '+200 to Spirit\n50% increased Damage while in the Presence of your Companion';
    const enabledSpark = calculateBuild(disabledCompBuild);
    disabledCompBuild.skills[1]!.gems[0]!.enabled = false;
    const disabledSpark = calculateBuild(disabledCompBuild);
    const baseSparkNoComp = makePlayerWithCompanionBuild('poe2_summonbeast', undefined);
    baseSparkNoComp.config.customMods =
      '+200 to Spirit\n50% increased Damage while in the Presence of your Companion';
    const noCompSpark = calculateBuild(baseSparkNoComp);
    expect(enabledSpark.offence.totalDps).toBeGreaterThan(noCompSpark.offence.totalDps);
    expect(disabledSpark.offence.totalDps).toBe(noCompSpark.offence.totalDps);
    expect(disabledSpark.defence.spiritReserved).toBe(0);

    // R3-M4: PoE 2 minion attacks always hit (100% HitChance even at gem level 5 vs high-evasion enemy)
    const lv5Prowler = makePoe2MinionBuild('poe2_summonbeast', PROWLER_ID, 1);
    lv5Prowler.skills[0]!.gems[0]!.level = 5;
    lv5Prowler.config.enemyEvasion = 2500;
    const lv5Out = calculateBuild(lv5Prowler);
    expect(lv5Out.offence.hitChance).toBe(100);

    // R4: Bound poe2_bindspectre & poe2_tamebeast use resolved summon def consistently across Q20 Spirit, +Duration, and Muster
    const FROST_WRAITH_ID = 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre';
    const q20BindFrost = makePoe2MinionBuild('poe2_bindspectre', FROST_WRAITH_ID, 1);
    q20BindFrost.skills[0]!.gems[0]!.quality = 20;
    const q20SummonFrost = makePoe2MinionBuild('poe2_summonspectre', FROST_WRAITH_ID, 1);
    q20SummonFrost.skills[0]!.gems[0]!.quality = 20;
    expect(calculateBuild(q20BindFrost).defence.spiritReserved).toBe(
      calculateBuild(q20SummonFrost).defence.spiritReserved,
    );
    expect(calculateBuild(q20BindFrost).defence.spiritReserved).toBe(44);

    const q20TameProwler = makePoe2MinionBuild('poe2_tamebeast', PROWLER_ID, 1);
    q20TameProwler.skills[0]!.gems[0]!.quality = 20;
    const q20SummonProwler = makePoe2MinionBuild('poe2_summonbeast', PROWLER_ID, 1);
    q20SummonProwler.skills[0]!.gems[0]!.quality = 20;
    expect(calculateBuild(q20TameProwler).defence.spiritReserved).toBe(
      calculateBuild(q20SummonProwler).defence.spiritReserved,
    );

    // +2 to Level of all Duration Skill Gems must NOT boost bound poe2_tamebeast (SummonBeastPlayer has no Duration tag)
    const durTameProwler = makePoe2MinionBuild('poe2_tamebeast', PROWLER_ID, 1);
    durTameProwler.level = 90;
    durTameProwler.config.enemyLevel = 82;
    durTameProwler.config.enemyIsBoss = 'Pinnacle';
    durTameProwler.config.enemyArmour = 8063;
    durTameProwler.config.enemyEvasion = 1175;
    durTameProwler.config.enemyFireResist = 50;
    durTameProwler.config.enemyColdResist = 50;
    durTameProwler.config.enemyLightningResist = 50;
    durTameProwler.config.enemyChaosResist = 0;
    durTameProwler.config.enemyShocked = false;
    durTameProwler.config.shockValue = 0;
    durTameProwler.config.customMods = '+200 to Spirit\n+2 to Level of all Duration Skill Gems';
    expect(calculateBuild(durTameProwler).offence.totalDps).toBe(summonProwler.offence.totalDps);

    // Muster support counts bound poe2_bindspectre identically to poe2_summonspectre
    const musterGem = getGemsForGame('poe2').find((g) => g.name.en === 'Muster' && g.category === 'support');
    if (musterGem) {
      const bindMuster = makePoe2MinionBuild('poe2_bindspectre', FROST_WRAITH_ID, 1);
      bindMuster.skills[0]!.gems.push({
        instanceId: 'g_muster',
        gemId: musterGem.id,
        level: 20,
        quality: 0,
        enabled: true,
      });
      const summonMuster = makePoe2MinionBuild('poe2_summonspectre', FROST_WRAITH_ID, 1);
      summonMuster.skills[0]!.gems.push({
        instanceId: 'g_muster',
        gemId: musterGem.id,
        level: 20,
        quality: 0,
        enabled: true,
      });
      expect(calculateBuild(bindMuster).offence.totalDps).toBe(
        calculateBuild(summonMuster).offence.totalDps,
      );
    }

    // R5: Cleared / empty Summon Beast & Summon Spectre produce 0 DPS and 0 Spirit (never fallback actor)
    const emptySummonBeast = makePoe2MinionBuild('poe2_summonbeast', undefined);
    expect(calculateBuild(emptySummonBeast).offence.totalDps).toBe(0);
    expect(calculateBuild(emptySummonBeast).defence.spiritReserved).toBe(0);

    const emptySummonSpectre = makePoe2MinionBuild('poe2_summonspectre', undefined);
    expect(calculateBuild(emptySummonSpectre).offence.totalDps).toBe(0);
    expect(calculateBuild(emptySummonSpectre).defence.spiritReserved).toBe(0);

    // R6: An unbound/empty Summon Beast alongside a bound Frost Wraith must NOT steal mainActiveSkill (keeps ~159.16 DPS)
    const mixedGroupBuild = makePoe2MinionBuild('poe2_summonbeast', undefined);
    mixedGroupBuild.level = 90;
    mixedGroupBuild.config.enemyLevel = 82;
    mixedGroupBuild.config.enemyIsBoss = 'Pinnacle';
    mixedGroupBuild.config.enemyArmour = 8063;
    mixedGroupBuild.config.enemyEvasion = 1175;
    mixedGroupBuild.config.enemyFireResist = 50;
    mixedGroupBuild.config.enemyColdResist = 50;
    mixedGroupBuild.config.enemyLightningResist = 50;
    mixedGroupBuild.config.enemyChaosResist = 0;
    mixedGroupBuild.config.enemyShocked = false;
    mixedGroupBuild.config.shockValue = 0;
    mixedGroupBuild.skills[0]!.gems.push({
      instanceId: 'g_frost2',
      gemId: 'poe2_summonspectre',
      level: 20,
      quality: 0,
      enabled: true,
      skillMinion: FROST_WRAITH_ID,
      skillMinionSkill: 1,
    });
    const mixedOut = calculateBuild(mixedGroupBuild);
    expect(Math.abs(mixedOut.offence.totalDps - 159.1625) / 159.1625).toBeLessThanOrEqual(0.005);

    // R7: [empty Tame Beast, bound Bind Spectre (Frost Wraith), Spark] — picker enumeration, calc engine, and XML indices stay 100% aligned
    const spark = getGemsForGame('poe2').find((g) => g.name.en === 'Spark' && g.category === 'active')!;
    const threeGemBuild = makePoe2MinionBuild('poe2_tamebeast', undefined);
    threeGemBuild.level = 90;
    threeGemBuild.config.enemyLevel = 82;
    threeGemBuild.config.enemyIsBoss = 'Pinnacle';
    threeGemBuild.config.enemyArmour = 8063;
    threeGemBuild.config.enemyEvasion = 1175;
    threeGemBuild.config.enemyFireResist = 50;
    threeGemBuild.config.enemyColdResist = 50;
    threeGemBuild.config.enemyLightningResist = 50;
    threeGemBuild.config.enemyChaosResist = 0;
    threeGemBuild.config.enemyShocked = false;
    threeGemBuild.config.shockValue = 0;
    threeGemBuild.skills[0]!.gems.push(
      {
        instanceId: 'g_frost3',
        gemId: 'poe2_bindspectre',
        level: 20,
        quality: 0,
        enabled: true,
        skillMinion: FROST_WRAITH_ID,
        skillMinionSkill: 1,
      },
      {
        instanceId: 'g_spark3',
        gemId: spark.id,
        level: 20,
        quality: 0,
        enabled: true,
      },
    );
    const enumerated = enumerateGroupActiveSkills('poe2', threeGemBuild.skills[0]!, (id) =>
      getGemsForGame('poe2').find((g) => g.id === id),
    );
    expect(enumerated.map((e) => e.inst.instanceId)).toEqual(['g_frost3', 'g_spark3']);

    // Selecting #1 (Frost Wraith) calculates Frost Wraith (~159.16)
    threeGemBuild.skills[0]!.mainActiveSkillIndex = 1;
    const frostPick = calculateBuild(threeGemBuild);
    expect(Math.abs(frostPick.offence.totalDps - 159.1625) / 159.1625).toBeLessThanOrEqual(0.005);

    // Selecting #2 (Spark) calculates Spark (different from Frost Wraith)
    threeGemBuild.skills[0]!.mainActiveSkillIndex = 2;
    const sparkPick = calculateBuild(threeGemBuild);
    expect(sparkPick.offence.totalDps).toBeGreaterThan(0);
    expect(Math.abs(sparkPick.offence.totalDps - frostPick.offence.totalDps)).toBeGreaterThan(20);
  });
});
