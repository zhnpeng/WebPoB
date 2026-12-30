import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeywordFlag, ModFlag } from '@webpob/core';
import {
  clearOfficialPoe2SpectresForTest,
  getOfficialPoe2SpectresPayload,
  getPoe2MonsterSkillById,
  getPoe2SpectreMonsterData,
  hasOfficialPoe2SpectresLoaded,
  loadOfficialPoe2Spectres,
  registerPoe2SpectresData,
  type Poe2SpectreMonsterData,
  type Poe2SpectreSkillData,
  type Poe2SpectresPayload,
} from './poe2Spectres.js';
import {
  findSpectreCompanionEntry,
  getSpectreCompanionCatalog,
  POE2_SPECTRE_COMPANION_CATALOG,
} from '../spectreCatalog.js';
import {
  registerDataManifest,
  resetDataCdnState,
  type DataManifest,
} from '../manifestResolver.js';

const SYNTHETIC_SKILLS: Record<string, Poe2SpectreSkillData> = {
  MeleeAtAnimationSpeed: {
    id: 'MeleeAtAnimationSpeed',
    name: 'Default Attack',
    nameZh: '默认攻击',
    nameZhTw: '預設攻擊',
    castTime: 1,
    isAttack: true,
    isMelee: true,
    skillTypes: ['Attack', 'Melee', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
  },
  VaalGuardOilGrenade: {
    id: 'VaalGuardOilGrenade',
    name: 'Explosive Oil Grenade',
    nameZh: '爆炸燃油弹',
    nameZhTw: '爆炸燃油彈',
    castTime: 1.2,
    isAttack: true,
    isProjectile: true,
    isArea: true,
    critChance: 6,
    conversions: { PhysicalToFire: 80 },
    skillTypes: ['Attack', 'Projectile', 'Area', 'Grenade', 'Fire', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
  },
  SyntheticStormBeam: {
    id: 'SyntheticStormBeam',
    name: 'Tempest Beam',
    nameZh: '风暴射线',
    nameZhTw: '風暴射線',
    castTime: 1.1,
    isSpell: true,
    isProjectile: true,
    critChance: 9,
    spellBaseEffectiveness: 2.2,
    spellIncrementalEffectiveness: 0.04,
    spellElement: 'Lightning',
    dpsMultiplier: 2,
    skillTypes: ['Spell', 'Projectile', 'Lightning', 'Damage'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
  },
  SyntheticHasteAura: {
    id: 'SyntheticHasteAura',
    name: 'Pack Haste Aura',
    nameZh: '兽群迅捷光环',
    nameZhTw: '獸群迅捷光環',
    castTime: 0.5,
    isAura: true,
    skillTypes: ['Aura'],
    modFlags: 0,
    keywordFlags: KeywordFlag.Aura,
  },
};

const SYNTHETIC_MONSTERS: Poe2SpectreMonsterData[] = [
  {
    // Matches curated entry Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving
    id: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
    en: 'Vaal Guard',
    zh: '瓦尔守卫',
    zhTw: '瓦爾守衛',
    cat: 'Humanoid',
    sRes: 50,
    cRes: 30,
    recS: true,
    life: 1.5,
    dmg: 1.65,
    atkTime: 1.35,
    crit: 6,
    res: [30, 0, 0, 0],
    cResists: [20, 0, 0, 0],
    skills: ['MeleeAtAnimationSpeed', 'VaalGuardOilGrenade'],
    locs: ['Utzaal', 'Aggorat'],
    locsZh: ['奥扎尔', '阿戈拉'],
    locsZhTw: ['奧扎爾', '阿戈拉'],
    mods: ['20% increased Fire Damage'],
  },
  {
    // Matches curated aura entry Bramble Rhoa
    id: 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    en: 'Bramble Rhoa',
    zh: '荆棘恐喙鸟',
    zhTw: '荊棘恐喙鳥',
    cat: 'Beast',
    sRes: 60,
    cRes: 34.2,
    recB: true,
    life: 2.0,
    dmg: 2.1,
    atkTime: 1.35,
    crit: 8,
    res: [0, 0, 0, 0],
    cResists: [15, 15, 15, 0],
    skills: ['MeleeAtAnimationSpeed', 'SyntheticHasteAura'],
    locs: ['The Clearfell'],
    locsZh: ['明澈林地'],
    locsZhTw: ['明澈林地'],
    grantsPlayerBuff: true,
  },
  {
    // Brand-new non-curated monster with full metadata
    id: 'Metadata/Monsters/Constructs/ArcaneSentinelTest',
    en: 'Arcane Sentinel',
    zh: '奥术哨兵',
    zhTw: '奧術哨兵',
    cat: 'Construct',
    sRes: 72,
    cRes: 38.5,
    recS: true,
    recB: true,
    life: 2.3,
    dmg: 1.95,
    dmgSpread: 0.2,
    atkTime: 1.15,
    crit: 9,
    armour: 1.4,
    evasion: 0.8,
    es: 1.6,
    res: [10, 20, 45, 0],
    cResists: [25, 25, 45, 10],
    skills: ['MeleeAtAnimationSpeed', 'SyntheticStormBeam'],
    locs: ['The Black Chambers', 'Vault of Kamasa'],
    locsZh: ['漆黑密室', '卡马萨密库'],
    locsZhTw: ['漆黑密室', '卡馬薩密庫'],
    mods: ['Always Shocks on Critical Strike'],
  },
];

function makePayload(overrides?: Partial<Poe2SpectresPayload>): Poe2SpectresPayload {
  return {
    game: 'poe2',
    version: '1.0.0-test',
    count: SYNTHETIC_MONSTERS.length,
    monsters: SYNTHETIC_MONSTERS,
    skills: SYNTHETIC_SKILLS,
    ...overrides,
  };
}

function makeManifest(): DataManifest {
  return {
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    source: 'synthetic-test',
    games: {
      poe1: {
        latestTreeVersion: '3_30',
        trees: { '3_30': 'poe1-tree-3_30.json' },
        classes: 'poe1-classes.json',
        gems: 'poe1-gems.json',
        bases: 'poe1-bases.json',
        uniques: 'poe1-uniques.json',
      },
      poe2: {
        latestTreeVersion: '1_0',
        trees: { '1_0': 'poe2-tree-1_0.json' },
        classes: 'poe2-classes.json',
        gems: 'poe2-gems.json',
        bases: 'poe2-bases.json',
        uniques: 'poe2-uniques.json',
        spectres: 'poe2-spectres.json',
      },
    },
    hashes: {
      'poe2-spectres.json': 'deadbeef01',
    },
  };
}

describe('PoE 2 Spectres & Companions data loader and catalog hydration', () => {
  beforeEach(() => {
    clearOfficialPoe2SpectresForTest();
    registerDataManifest(null);
    resetDataCdnState();
  });

  afterEach(() => {
    clearOfficialPoe2SpectresForTest();
    registerDataManifest(null);
    resetDataCdnState();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('registers valid payloads, indexes monsters & skills, and rejects invalid payloads', () => {
    expect(hasOfficialPoe2SpectresLoaded()).toBe(false);
    expect(getOfficialPoe2SpectresPayload()).toBeNull();
    expect(getPoe2MonsterSkillById('SyntheticStormBeam')).toBeUndefined();
    expect(getPoe2SpectreMonsterData('ArcaneSentinelTest')).toBeUndefined();

    // Invalid payloads must throw and leave state clean
    expect(() => registerPoe2SpectresData(null as unknown as Poe2SpectresPayload)).toThrow(
      /Invalid PoE 2 spectres payload/i,
    );
    expect(() =>
      registerPoe2SpectresData({ ...makePayload(), game: 'poe1' as 'poe2' }),
    ).toThrow(/Invalid PoE 2 spectres payload/i);
    expect(() =>
      registerPoe2SpectresData({ ...makePayload(), monsters: [] }),
    ).toThrow(/no valid monster entries/i);
    expect(() =>
      registerPoe2SpectresData({
        ...makePayload(),
        monsters: [{ id: '', en: 'Broken' } as unknown as Poe2SpectreMonsterData],
      }),
    ).toThrow(/no valid monster entries/i);
    expect(() =>
      registerPoe2SpectresData(makePayload({ count: 999 })),
    ).toThrow(/count mismatch/i);
    expect(() =>
      registerPoe2SpectresData(makePayload({ skills: {} })),
    ).toThrow(/no skill definitions/i);
    // M2: referential integrity rejects missing or null skill entries referenced by monsters
    const skillsMissingMelee = { ...SYNTHETIC_SKILLS };
    delete skillsMissingMelee.MeleeAtAnimationSpeed;
    expect(() =>
      registerPoe2SpectresData(makePayload({ skills: skillsMissingMelee })),
    ).toThrow(/missing skill definitions.*MeleeAtAnimationSpeed/i);
    expect(() =>
      registerPoe2SpectresData(
        makePayload({
          skills: {
            ...SYNTHETIC_SKILLS,
            MeleeAtAnimationSpeed: null as unknown as Poe2SpectreSkillData,
          },
        }),
      ),
    ).toThrow(/missing skill definitions.*MeleeAtAnimationSpeed/i);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(false);

    // Valid registration filters out malformed rows while keeping valid ones
    const count = registerPoe2SpectresData(
      makePayload({
        monsters: [
          ...SYNTHETIC_MONSTERS,
          { id: 'Metadata/Monsters/Broken', en: '' } as unknown as Poe2SpectreMonsterData,
        ],
      }),
    );
    expect(count).toBe(3);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(true);
    expect(getOfficialPoe2SpectresPayload()?.count).toBe(3);

    // Monster lookup by full ID (case-insensitive) and tail, while unknown full Metadata/Monsters path never falls back to tail (M3)
    expect(
      getPoe2SpectreMonsterData('  metadata/monsters/constructs/arcanesentineltest  ')?.en,
    ).toBe('Arcane Sentinel');
    expect(getPoe2SpectreMonsterData('ArcaneSentinelTest')?.sRes).toBe(72);
    expect(
      getPoe2SpectreMonsterData('Metadata/Monsters/OtherFolder/ArcaneSentinelTest'),
    ).toBeUndefined();
    expect(getPoe2SpectreMonsterData('   ')).toBeUndefined();
    expect(getPoe2SpectreMonsterData(undefined)).toBeUndefined();

    // Skill lookup
    expect(getPoe2MonsterSkillById('SyntheticStormBeam')).toMatchObject({
      id: 'SyntheticStormBeam',
      isSpell: true,
      spellElement: 'Lightning',
      dpsMultiplier: 2,
    });
    expect(getPoe2MonsterSkillById('NonExistentSkill')).toBeUndefined();
    expect(getPoe2MonsterSkillById(null)).toBeUndefined();
  });

  it('falls back to 12 curated built-in PoE 2 entries before registration and merges full catalog after registration', () => {
    const before = getSpectreCompanionCatalog('poe2');
    expect(before).toBe(POE2_SPECTRE_COMPANION_CATALOG);
    expect(before).toHaveLength(12);

    registerPoe2SpectresData(makePayload());
    const after = getSpectreCompanionCatalog('poe2');
    // 3 monsters from payload (2 overlap with curated) + 10 remaining curated fallbacks = 13
    expect(after).toHaveLength(13);

    // Curated Vaal Guard preserves curated summary & aliases while gaining official metadata
    const vaalGuard = after.find(
      (e) => e.id === 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
    );
    expect(vaalGuard).toBeDefined();
    expect(vaalGuard?.summary).toEqual(POE2_SPECTRE_COMPANION_CATALOG[0]!.summary);
    expect(vaalGuard?.aliases).toEqual(POE2_SPECTRE_COMPANION_CATALOG[0]!.aliases);
    expect(vaalGuard?.monsterCategory).toBe('Humanoid');
    expect(vaalGuard?.recommendedSpectre).toBe(true);
    expect(vaalGuard?.spawnLocations).toEqual({
      en: ['Utzaal', 'Aggorat'],
      zh: ['奥扎尔', '阿戈拉'],
      zhTw: ['奧扎爾', '阿戈拉'],
    });
    expect(vaalGuard?.resistances).toEqual([30, 0, 0, 0]);
    expect(vaalGuard?.companionResistances).toEqual([20, 0, 0, 0]);
    expect(vaalGuard?.skills?.map((s) => s.id)).toEqual([
      'MeleeAtAnimationSpeed',
      'VaalGuardOilGrenade',
    ]);

    // Curated Bramble Rhoa preserves damage role (L1), summary, aliases & payload grantsPlayerBuff
    const brambleRhoa = after.find(
      (e) => e.id === 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    );
    const curatedRhoa = POE2_SPECTRE_COMPANION_CATALOG.find(
      (e) => e.id === 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    );
    expect(brambleRhoa?.role).toBe('damage');
    expect(brambleRhoa?.grantsPlayerBuff).toBe(true);
    expect(brambleRhoa?.summary).toEqual(curatedRhoa?.summary);
    expect(brambleRhoa?.aliases).toEqual(curatedRhoa?.aliases);
    expect(brambleRhoa?.recommendedBeast).toBe(true);

    // New non-curated monster has full hydrated fields
    const sentinel = after.find(
      (e) => e.id === 'Metadata/Monsters/Constructs/ArcaneSentinelTest',
    );
    expect(sentinel).toMatchObject({
      id: 'Metadata/Monsters/Constructs/ArcaneSentinelTest',
      game: 'poe2',
      name: { en: 'Arcane Sentinel', zh: '奥术哨兵', zhTw: '奧術哨兵' },
      role: 'damage',
      isSpell: true,
      spellElement: 'Lightning',
      dpsMultiplier: 2,
      poe2SpectreSpirit: 72,
      poe2CompanionSpiritPct: 38.5,
      monsterCategory: 'Construct',
      recommendedSpectre: true,
      recommendedBeast: true,
      resistances: [10, 20, 45, 0],
      companionResistances: [25, 25, 45, 10],
      armourMult: 1.4,
      evasionMult: 0.8,
      energyShieldMult: 1.6,
      damageSpread: 0.2,
      spawnLocations: {
        en: ['The Black Chambers', 'Vault of Kamasa'],
        zh: ['漆黑密室', '卡马萨密库'],
        zhTw: ['漆黑密室', '卡馬薩密庫'],
      },
      monsterMods: ['Always Shocks on Critical Strike'],
    });
    expect(sentinel?.skills?.map((s) => s.id)).toEqual([
      'MeleeAtAnimationSpeed',
      'SyntheticStormBeam',
    ]);

    // Cache invalidation on clear returns to 12 built-ins
    clearOfficialPoe2SpectresForTest();
    expect(getSpectreCompanionCatalog('poe2')).toHaveLength(12);
  });

  it('stamps accurate monsterCategory on all 12 built-in PoE 2 entries (M2)', () => {
    expect(POE2_SPECTRE_COMPANION_CATALOG).toHaveLength(12);
    for (const entry of POE2_SPECTRE_COMPANION_CATALOG) {
      expect(entry.monsterCategory, entry.id).toBeTruthy();
    }
    const byId = new Map(POE2_SPECTRE_COMPANION_CATALOG.map((e) => [e.id, e.monsterCategory]));
    expect(byId.get('Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving')).toBe('Humanoid');
    expect(byId.get('Metadata/Monsters/NettleAnt/NettleAntSummoned')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/Quadrilla/QuadrillaBossMinion1')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/Quadrilla/Quadrilla')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/VaalMonsters/Zealots/VaalZealotDaggersLightning')).toBe('Humanoid');
    expect(byId.get('Metadata/Monsters/PlagueBringer/PlagueBringer')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/StonebackRhoa/BrambleRhoa')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/BloodFeverKarui/BloodFeverBoar')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/Werewolves/WerewolfProwler1')).toBe('Beast');
    expect(byId.get('Metadata/Monsters/TerracottaGuardians/TerracottaGuardianSceptre')).toBe('Construct');
    expect(byId.get('Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre')).toBe('Demon');
    expect(byId.get('Metadata/Monsters/Wraith/WraithSpookyColdSpectre')).toBe('Undead');
  });

  it('keeps built-in reservations and imported monster skill indices aligned with the 1.0 catalog', () => {
    const payload = JSON.parse(readFileSync(
      new URL('../../../../apps/web/public/data/poe2-spectres.json', import.meta.url), 'utf8',
    )) as Poe2SpectresPayload;
    registerPoe2SpectresData(payload);

    for (const builtin of POE2_SPECTRE_COMPANION_CATALOG) {
      const monster = getPoe2SpectreMonsterData(builtin.id);
      expect(builtin.poe2SpectreSpirit, builtin.id).toBe(monster?.sRes);
      expect(builtin.poe2CompanionSpiritPct, builtin.id).toBe(monster?.cRes);
    }

    const cases = [
      ['Lightless Moray', 65, 37.8, [
        'MeleeAtAnimationSpeed', 'EDSAbyssMorayClanFlamethrower', 'MPSAbyssPaleEliteFireball',
      ]],
      ['Faithful Archer', 37, 31.2, [
        'MPWTwilightStigmataArcherBasicArrow', 'GATwilightStigmataArcherRainArrowExplode',
      ]],
      ['Cultist Archer', 48, 34.2, [
        'MeleeAtAnimationSpeedBow', 'AzmeriPictBowRainOfSpores', 'MPWAzmeriPictBowSnipe',
      ]],
      ['Surgical Experimentalist', 84, 42.3, [
        'MeleeAtAnimationSpeed', 'VaalStormcallerBallLightning', 'MPSVaalStormcallerBouncingLightning',
      ]],
    ] as const;
    for (const [name, spectre, companion, skills] of cases) {
      const entry = findSpectreCompanionEntry('poe2', name);
      expect(entry?.poe2SpectreSpirit, name).toBe(spectre);
      expect(entry?.poe2CompanionSpiritPct, name).toBe(companion);
      expect(entry?.skills?.map((skill) => skill.id), name).toEqual(skills);
    }

    expect(getPoe2MonsterSkillById('GATwilightStigmataArcherRainArrowExplode')?.cooldown).toBe(12);
    expect(getPoe2MonsterSkillById('MPWAzmeriPictBowSnipe')?.cooldown).toBe(6);
    expect(getPoe2MonsterSkillById('VaalStormcallerBallLightning')).toMatchObject({
      castTime: 1, cooldown: 1.5, hitTimeOverride: 0.2,
    });
    expect(getPoe2MonsterSkillById('MPSVaalStormcallerBouncingLightning')?.cooldown).toBe(10);
  });

  it('prevents colliding non-curated names from overwriting curated aliases and enforces exact full-path Metadata/Monsters matching (M3)', () => {
    const collidingMonsters: Poe2SpectreMonsterData[] = [
      ...SYNTHETIC_MONSTERS,
      {
        // Later monster sharing display name "Vaal Guard" with higher Spirit reservation
        id: 'Metadata/Monsters/LeagueIncursionNew/Thaumaturge/VaalThaumaturgeSpear',
        en: 'Vaal Guard',
        zh: '瓦尔守卫',
        zhTw: '瓦爾守衛',
        cat: 'Humanoid',
        sRes: 62,
        cRes: 34.8,
        life: 1.8,
        dmg: 1.9,
        atkTime: 1.4,
        crit: 5,
        res: [0, 0, 0, 0],
        skills: ['MeleeAtAnimationSpeed'],
      },
    ];
    registerPoe2SpectresData(
      makePayload({ count: collidingMonsters.length, monsters: collidingMonsters }),
    );

    // Display name & alias MUST keep resolving to curated VaalGuardMortarLiving (50 Spirit)
    const byName = findSpectreCompanionEntry('poe2', 'Vaal Guard');
    expect(byName?.id).toBe('Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving');
    expect(byName?.poe2SpectreSpirit).toBe(50);

    const byZhName = findSpectreCompanionEntry('poe2', '瓦尔守卫');
    expect(byZhName?.id).toBe('Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving');
    expect(byZhName?.poe2SpectreSpirit).toBe(50);

    // Exact full ID still resolves to the distinct Incursion Thaumaturge variant (62 Spirit)
    const byFullId = findSpectreCompanionEntry(
      'poe2',
      'Metadata/Monsters/LeagueIncursionNew/Thaumaturge/VaalThaumaturgeSpear',
    );
    expect(byFullId?.id).toBe(
      'Metadata/Monsters/LeagueIncursionNew/Thaumaturge/VaalThaumaturgeSpear',
    );
    expect(byFullId?.poe2SpectreSpirit).toBe(62);

    // Unknown full Metadata/Monsters path MUST NOT falsely fall back to a colliding tail or nameSpec (M3)
    expect(
      findSpectreCompanionEntry('poe2', 'Metadata/Monsters/RemovedDir/VaalGuardMortarLiving'),
    ).toBeUndefined();
    expect(
      findSpectreCompanionEntry('poe2', 'Metadata/Monsters/Removed/Quadrilla', 'Spectre: Quadrilla'),
    ).toBeUndefined();
    expect(
      findSpectreCompanionEntry('poe2', undefined, 'Spectre: Metadata/Monsters/Removed/Quadrilla'),
    ).toBeUndefined();
  });

  it('passes through atkSpdDmg and structured mMods when hydrating PoE 2 entries (H1)', () => {
    const combatModMonsters: Poe2SpectreMonsterData[] = [
      ...SYNTHETIC_MONSTERS,
      {
        id: 'Metadata/Monsters/CorpseWheel/PlagueCorpseWheel',
        en: 'Plague Corpse Wheel',
        zh: '瘟疫尸轮',
        zhTw: '瘟疫屍輪',
        cat: 'Undead',
        sRes: 50,
        cRes: 30,
        life: 1.5,
        dmg: 1.2,
        atkTime: 1.2,
        crit: 5,
        res: [0, 0, 0, 0],
        skills: ['MeleeAtAnimationSpeed'],
        atkSpdDmg: true,
        mMods: [
          { n: 'DamageGainAsLightning', t: 'BASE', v: 50 },
          { n: 'Speed', t: 'MORE', v: -10, f: 1 },
        ],
      },
    ];
    registerPoe2SpectresData(
      makePayload({ count: combatModMonsters.length, monsters: combatModMonsters }),
    );
    const wheel = findSpectreCompanionEntry('poe2', 'Metadata/Monsters/CorpseWheel/PlagueCorpseWheel');
    expect(wheel?.atkSpdDmg).toBe(true);
    expect(wheel?.mMods).toEqual([
      { n: 'DamageGainAsLightning', t: 'BASE', v: 50 },
      { n: 'Speed', t: 'MORE', v: -10, f: 1 },
    ]);
  });

  it('keeps curated BloodFeverBoar, WerewolfProwler1, and BrambleRhoa free of fabricated player aura buffs (L1)', () => {
    const auraFabricationRe = /aura|haste|onslaught|光环|光環|迅捷|猛攻|玩家增益/i;
    for (const id of [
      'Metadata/Monsters/BloodFeverKarui/BloodFeverBoar',
      'Metadata/Monsters/Werewolves/WerewolfProwler1',
      'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    ]) {
      const entry = POE2_SPECTRE_COMPANION_CATALOG.find((e) => e.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.role, id).toBe('damage');
      expect(entry?.grantsPlayerBuff, id).toBeFalsy();
      expect(auraFabricationRe.test(entry!.summary.en), `${id} summary.en`).toBe(false);
      expect(auraFabricationRe.test(entry!.summary.zh), `${id} summary.zh`).toBe(false);
      expect(auraFabricationRe.test(entry!.summary.zhTw ?? ''), `${id} summary.zhTw`).toBe(false);
    }
  });

  it('localizes zh/zhTw summaries for skill-less PoE 2 monsters without leaking English Attack/Spell (L1)', () => {
    const skillLessMonsters: Poe2SpectreMonsterData[] = [
      ...SYNTHETIC_MONSTERS,
      {
        id: 'Metadata/Monsters/Breach/SkillLessDemonTest',
        en: 'It That Hates',
        zh: '仇恨之魔',
        zhTw: '仇恨之魔',
        cat: 'Demon',
        sRes: 70,
        cRes: 37.5,
        life: 2.0,
        dmg: 1.8,
        atkTime: 1.5,
        crit: 5,
        res: [0, 0, 0, 0],
        skills: [],
      },
    ];
    registerPoe2SpectresData(
      makePayload({ count: skillLessMonsters.length, monsters: skillLessMonsters }),
    );

    const demon = getSpectreCompanionCatalog('poe2').find(
      (e) => e.id === 'Metadata/Monsters/Breach/SkillLessDemonTest',
    );
    expect(demon).toBeDefined();
    expect(demon?.summary.en).toBe('Demon · Attack');
    expect(demon?.summary.zh).toBe('恶魔 · 攻击');
    expect(demon?.summary.zhTw).toBe('惡魔 · 攻擊');
    expect(demon?.summary.zh).not.toMatch(/Attack|Spell/);
    expect(demon?.summary.zhTw).not.toMatch(/Attack|Spell/);
  });

  it('matches PoE 2 spectres/companions by full ID, tail, EN, ZH-CN, ZH-TW, and Spectre/Companion/localized prefixes', () => {
    registerPoe2SpectresData(makePayload());

    const expectedId = 'Metadata/Monsters/Constructs/ArcaneSentinelTest';
    for (const query of [
      expectedId,
      expectedId.toLowerCase(),
      'ArcaneSentinelTest',
      'Arcane Sentinel',
      '奥术哨兵',
      '奧術哨兵',
      'Spectre: Arcane Sentinel',
      'Companion: Arcane Sentinel',
      '灵体：奥术哨兵',
      '靈體：奧術哨兵',
      '盟友：奥术哨兵',
      '伴侣：奥术哨兵',
      '幽魂：奧術哨兵',
    ]) {
      expect(findSpectreCompanionEntry('poe2', query)?.id, query).toBe(expectedId);
    }

    // Matches via secondary nameSpec parameter when skillMinion is missing/none
    expect(findSpectreCompanionEntry('poe2', 'None', 'Companion: Bramble Rhoa')?.id).toBe(
      'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    );
    expect(findSpectreCompanionEntry('poe2', 'None', 'Spectre: Vaal Guard')?.id).toBe(
      'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
    );
  });

  it('deduplicates concurrent loadOfficialPoe2Spectres fetches and allows retry after failure', async () => {
    registerDataManifest(makeManifest());
    const payload = makePayload();

    // 1. Concurrent deduplication
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const p1 = loadOfficialPoe2Spectres('/data');
    const p2 = loadOfficialPoe2Spectres('/data');
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith('/data/poe2-spectres.json?v=deadbeef01');

    resolveFetch(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(3);
    expect(r2).toBe(3);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(true);

    // Subsequent call after success uses cached payload without re-fetching
    const r3 = await loadOfficialPoe2Spectres('/data');
    expect(r3).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Retry after failure (HTTP 503 / network error)
    clearOfficialPoe2SpectresForTest();
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockRejectedValueOnce(new Error('network reset'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', retryFetch);

    expect(await loadOfficialPoe2Spectres('/data')).toBe(0);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(false);

    expect(await loadOfficialPoe2Spectres('/data')).toBe(0);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(false);

    expect(await loadOfficialPoe2Spectres('/data')).toBe(3);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(true);
    expect(retryFetch).toHaveBeenCalledTimes(3);
  });

  it('rejects malformed empty skill objects in payload.skills (R3-M3)', () => {
    clearOfficialPoe2SpectresForTest();
    const malformedPayload = makePayload({
      skills: {
        ...SYNTHETIC_SKILLS,
        MeleeAtAnimationSpeed: {} as unknown as Poe2SpectreSkillData,
      },
    });
    expect(() => registerPoe2SpectresData(malformedPayload)).toThrow(/missing skill definitions/i);
    expect(hasOfficialPoe2SpectresLoaded()).toBe(false);
  });
});
