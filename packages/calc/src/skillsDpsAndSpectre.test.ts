import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import {
  createEmptyBuild,
  getGemsForGame,
  getSpectreCompanionCatalog,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './engine.js';
import { rankSupportGemsForGroup } from './supportOptimizer.js';

const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

beforeAll(() => {
  registerTreeData(hydrateCompactTree(readJson('poe1-tree-3_30.json')));
  registerTreeData(hydrateCompactTree(readJson('poe2-tree-0_5.json')));
  registerGemsData('poe1', readJson('poe1-gems.json'));
  registerGemsData('poe2', readJson('poe2-gems.json'));
  registerBaseItems(readJson('poe1-bases.json'));
  registerBaseItems(readJson('poe2-bases.json'));
});

function makeBaseBuild(game: 'poe1' | 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.level = 90;
  build.classId = game === 'poe1' ? 'Witch' : 'Sorceress';
  build.ascendancyId = 'None';
  return build;
}

describe('Support Gem DPS Ranking (PoE 1 & PoE 2) + Replace Mode + Cost Deltas', () => {
  it('ranks PoE 1 normal (Lv.20) and Awakened (Lv.5) supports in descending DPS order and supports Replace mode', () => {
    const build = makeBaseBuild('poe1');
    const arc = getGemsForGame('poe1').find((g) => g.id === 'poe1_arc')!;
    const addedLight = getGemsForGame('poe1').find(
      (g) => g.id === 'poe1_supportaddedlightningdamage',
    )!;
    const awkAddedLight = getGemsForGame('poe1').find(
      (g) => g.id === 'poe1_supportawakenedaddedlightningdamage',
    )!;
    expect(arc).toBeDefined();
    expect(addedLight).toBeDefined();
    expect(awkAddedLight).toBeDefined();

    build.skills = [
      {
        id: 'sg_main',
        label: 'Main Arc',
        enabled: true,
        slot: 'Body Armour',
        gems: [
          { instanceId: 'g_arc', gemId: arc.id, level: 20, quality: 0, enabled: true },
          { instanceId: 'g_sup1', gemId: addedLight.id, level: 20, quality: 0, enabled: true },
        ],
      },
    ];
    build.mainSkillGroupId = 'sg_main';

    // Add mode: sorted descending, excludes already-linked Added Lightning family (both normal & Awakened)
    const addRanked = rankSupportGemsForGroup(build, 'sg_main', 20);
    expect(addRanked.length).toBeGreaterThan(5);
    for (let i = 1; i < addRanked.length; i++) {
      expect(addRanked[i - 1]!.dpsDelta).toBeGreaterThanOrEqual(addRanked[i]!.dpsDelta);
    }
    expect(addRanked.some((r) => r.gem.id === addedLight.id)).toBe(false);
    expect(addRanked.some((r) => r.gem.id === awkAddedLight.id)).toBe(false);
    // Incompatible melee/bow-only supports must not appear for Arc
    expect(addRanked.some((r) => /melee physical|mirage archer/i.test(r.gem.name.en))).toBe(false);
    // At least one ranked PoE 1 support increases mana cost
    expect(addRanked.some((r) => r.manaCostDelta > 0)).toBe(true);

    // Replace mode on g_sup1 (Added Lightning Damage): Awakened Added Lightning Damage (Lv.5) IS eligible and upgrades DPS!
    const replaceRanked = rankSupportGemsForGroup(build, 'sg_main', 50, {
      replaceInstanceId: 'g_sup1',
    });
    const awkUpgrade = replaceRanked.find((r) => r.gem.id === awkAddedLight.id);
    expect(awkUpgrade).toBeDefined();
    expect(awkUpgrade!.simulatedLevel).toBe(5);
    expect(awkUpgrade!.dpsDelta).toBeGreaterThan(0);
    expect(awkUpgrade!.dpsDeltaPct).toBeGreaterThan(0);
  });

  it('ranks PoE 2 supports (including compiledMods-only & Spirit supports) with exact Spirit cost deltas', { timeout: 60_000 }, () => {
    const build = makeBaseBuild('poe2');
    const spark = getGemsForGame('poe2').find((g) => g.name.en === 'Spark' && g.category === 'active')!;
    const herald = getGemsForGame('poe2').find((g) => g.name.en === 'Herald of Ice' && g.category === 'active')!;
    expect(spark).toBeDefined();
    expect(herald).toBeDefined();

    build.skills = [
      {
        id: 'sg_spark',
        label: 'Spark',
        enabled: true,
        weaponSets: [1, 2],
        gems: [{ instanceId: 'g_spark', gemId: spark.id, level: 20, quality: 0, enabled: true }],
      },
      {
        id: 'sg_herald',
        label: 'Herald of Ice',
        enabled: true,
        weaponSets: [1, 2],
        statSetIndex: 2,
        gems: [
          {
            instanceId: 'g_hoi',
            gemId: herald.id,
            level: 20,
            quality: 0,
            enabled: true,
            statSetIndex: 2,
          },
        ],
      },
    ];
    build.mainSkillGroupId = 'sg_spark';

    const sparkRanked = rankSupportGemsForGroup(build, 'sg_spark', 20);
    expect(sparkRanked.length).toBeGreaterThan(5);
    expect(sparkRanked[0]!.dpsDelta).toBeGreaterThan(0);
    expect(sparkRanked[0]!.simulatedLevel).toBe(1);
    for (let i = 1; i < sparkRanked.length; i++) {
      expect(sparkRanked[i - 1]!.dpsDelta).toBeGreaterThanOrEqual(sparkRanked[i]!.dpsDelta);
    }

    // Ranking supports on a PoE 2 Bound Spectre (Vaal Guard, 50 Spirit) surfaces Hulking Minions (+20% MORE Gigantic damage, +15 Spirit)!
    const spectreBuild = makeBaseBuild('poe2');
    spectreBuild.config.customMods = '+200 to Spirit';
    spectreBuild.skills = [
      {
        id: 'sg_spec',
        label: 'Vaal Guard',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_vg',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
          },
        ],
      },
    ];
    spectreBuild.mainSkillGroupId = 'sg_spec';

    const spectreRanked = rankSupportGemsForGroup(spectreBuild, 'sg_spec', 100);
    expect(spectreRanked.length).toBeGreaterThan(5);
    const hulking = spectreRanked.find((r) => /hulking minions/i.test(r.gem.name.en));
    expect(hulking).toBeDefined();
    expect(hulking!.dpsDelta).toBeGreaterThan(0);
    // PoB2 #3133: Vaal Guard Bind Spectre base cost is 32 Spirit -> +30% Hulking Minions adds +10 Spirit (42 - 32).
    expect(hulking!.spiritCostDelta).toBe(10);

    // Also verify PoE 2 Persistent Spirit Buff group (Ghost Dance) with Direstrike I/II (+20 / +40 flat Spirit)
    const ghostDance = getGemsForGame('poe2').find((g) => g.id === 'poe2_ghostdance')!;
    const iceShot = getGemsForGame('poe2').find((g) => g.id === 'poe2_iceshot')!;
    const bowBuild = makeBaseBuild('poe2');
    bowBuild.config.conditionLowLife = true;
    bowBuild.items = {
      w1: {
        id: 'w1',
        name: 'Test Bow',
        baseName: 'Expert Dualstring Bow',
        rarity: 'NORMAL',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: {
          physicalMin: 80,
          physicalMax: 150,
          attacksPerSecond: 1.3,
          critChance: 7,
          weaponType: 'Bow',
          twoHanded: true,
        },
        implicits: [],
        explicits: [],
      },
    };
    bowBuild.equipped = { 'Weapon 1': 'w1' };
    bowBuild.skills = [
      {
        id: 'sg_bow',
        label: 'Ice Shot',
        enabled: true,
        weaponSets: [1, 2],
        gems: [{ instanceId: 'g_is', gemId: iceShot.id, level: 20, quality: 0, enabled: true }],
      },
      {
        id: 'sg_buff',
        label: 'Ghost Dance',
        enabled: true,
        weaponSets: [1, 2],
        gems: [{ instanceId: 'g_gd', gemId: ghostDance.id, level: 20, quality: 0, enabled: true }],
      },
    ];
    bowBuild.mainSkillGroupId = 'sg_bow';
    const buffRanked = rankSupportGemsForGroup(bowBuild, 'sg_buff', 30);
    const direstrike = buffRanked.find((r) => /^Direstrike/i.test(r.gem.name.en));
    expect(direstrike).toBeDefined();
    expect(direstrike!.dpsDelta).toBeGreaterThan(0);
    expect(direstrike!.spiritCostDelta).toBeGreaterThanOrEqual(20);
  });
});

describe('PoE 1 Raise Spectre & PoE 2 Spectre / Companion Catalog, Calc & XML Round-Trip', () => {
  it('calculates distinct PoE 1 Spectre offence profiles, support auras/debuffs, and round-trips XML cleanly', () => {
    const catalog = getSpectreCompanionCatalog('poe1');
    expect(catalog.length).toBeGreaterThanOrEqual(12);
    // All curated entries have full trilingual names & summaries
    for (const entry of catalog) {
      expect(entry.name.en.length).toBeGreaterThan(0);
      expect(entry.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.name.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.summary.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.summary.zhTw).toMatch(/[\u4e00-\u9fff]/);
    }

    const mkSpectreBuild = (monsterId: string): Build => {
      const b = makeBaseBuild('poe1');
      b.skills = [
        {
          id: 'sg_spec',
          label: 'Spectres',
          enabled: true,
          slot: 'Body Armour',
          gems: [
            {
              instanceId: 'g_rs',
              gemId: 'poe1_raisespectre',
              level: 20,
              quality: 0,
              enabled: true,
              skillMinion: monsterId,
            },
          ],
        },
      ];
      b.mainSkillGroupId = 'sg_spec';
      return b;
    };

    const frostbearer = calculateBuild(
      mkSpectreBuild('Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac'),
    );
    const defiler = calculateBuild(
      mkSpectreBuild('Metadata/Monsters/T17/Necropolis/NecropolisCasters/NecropolisCaster1'),
    );
    const operative = calculateBuild(
      mkSpectreBuild('Metadata/Monsters/LeagueBetrayal/BetrayalSecretPolice2'),
    );

    expect(frostbearer.offence.totalDps).toBeGreaterThan(0);
    expect(frostbearer.offence.damageByType.Cold.average).toBeGreaterThan(0);
    expect(defiler.offence.totalDps).toBeGreaterThan(0);
    expect(defiler.offence.damageByType.Lightning.average).toBeGreaterThan(0);
    expect(operative.offence.totalDps).toBeGreaterThan(0);
    expect(operative.offence.damageByType.Physical.average).toBeGreaterThan(0);
    expect(frostbearer.offence.totalDps).not.toBe(defiler.offence.totalDps);
    expect(defiler.offence.totalDps).not.toBe(operative.offence.totalDps);

    // Support Spectres measurably boost player Arc DPS even when selected solely via gem.skillMinion
    const baseArc = makeBaseBuild('poe1');
    baseArc.skills = [
      {
        id: 'sg_arc',
        label: 'Arc',
        enabled: true,
        slot: 'Body Armour',
        gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
      },
      {
        id: 'sg_rs',
        label: 'Support Spectre',
        enabled: true,
        slot: 'Helmet',
        gems: [{ instanceId: 'g_rs', gemId: 'poe1_raisespectre', level: 20, quality: 0, enabled: true }],
      },
    ];
    baseArc.mainSkillGroupId = 'sg_arc';
    const arcNoSpectre = calculateBuild(baseArc).offence.totalDps;

    const withPaleSeraphim: Build = {
      ...baseArc,
      skills: baseArc.skills.map((g) =>
        g.id === 'sg_rs'
          ? {
              ...g,
              gems: g.gems.map((gm) => ({
                ...gm,
                skillMinion: 'Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1',
              })),
            }
          : g,
      ),
    };
    const arcPaleDps = calculateBuild(withPaleSeraphim).offence.totalDps;
    expect(arcPaleDps).toBeGreaterThan(arcNoSpectre * 1.1);

    // XML Round-trip preserves both <Gem skillMinion="..."/> and <Build><Spectre id="..."/></Build>
    const xml = buildToPobXml(withPaleSeraphim);
    expect(xml).toContain('skillMinion="Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1"');
    expect(xml).toContain('<Spectre id="Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1" />');
    const decoded = xmlToBuild(xml);
    expect(decoded.skills[1]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1',
    );
    const decodedDps = calculateBuild(decoded).offence.totalDps;
    const decodedNoSpectre = calculateBuild({
      ...decoded,
      skills: decoded.skills.map((g, i) => (i === 1 ? { ...g, enabled: false } : g)),
    }).offence.totalDps;
    expect(decodedDps).toBeGreaterThan(decodedNoSpectre * 1.1);
    expect(calculateBuild(xmlToBuild(buildToPobXml(decoded))).offence.totalDps).toBe(decodedDps);
  });

  it('calculates PoE 2 Bound Spectre & Tamed Beast Companion offence, Spirit reservation, ally auras & XML round-trip', () => {
    const catalog = getSpectreCompanionCatalog('poe2');
    expect(catalog.length).toBeGreaterThanOrEqual(10);
    for (const entry of catalog) {
      expect(entry.name.en.length).toBeGreaterThan(0);
      expect(entry.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.name.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.poe2SpectreSpirit).toBeGreaterThan(0);
      expect(entry.poe2CompanionSpiritPct).toBeGreaterThan(0);
    }

    // 1. PoE 2 Bound Spectre (`poe2_summonspectre`): Vaal Guard (50 Spirit) vs Frozen Mandibles (38 Spirit)
    const mkPoe2SpectreBuild = (monsterId: string): Build => {
      const b = makeBaseBuild('poe2');
      b.config.customMods = '+200 to Spirit';
      b.skills = [
        {
          id: 'sg_spec2',
          label: 'Spectre',
          enabled: true,
          weaponSets: [1, 2],
          gems: [
            {
              instanceId: 'g_s2',
              gemId: 'poe2_summonspectre',
              level: 20,
              quality: 0,
              enabled: true,
              skillMinion: monsterId,
              nameSpec: 'Spectre: Selected',
            },
          ],
        },
      ];
      b.mainSkillGroupId = 'sg_spec2';
      return b;
    };

    const vaalGuard = calculateBuild(
      mkPoe2SpectreBuild('Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving'),
    );
    const frozenMandibles = calculateBuild(
      mkPoe2SpectreBuild('Metadata/Monsters/NettleAnt/NettleAntSummoned'),
    );

    expect(vaalGuard.offence.totalDps).toBeGreaterThan(0);
    expect(vaalGuard.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(frozenMandibles.offence.totalDps).toBeGreaterThan(0);
    expect(frozenMandibles.offence.damageByType.Cold.average).toBeGreaterThan(0);
    expect(vaalGuard.offence.totalDps).not.toBe(frozenMandibles.offence.totalDps);
    expect(vaalGuard.defence.spiritReserved).toBe(32);
    expect(frozenMandibles.defence.spiritReserved).toBe(24);

    // 2. PoE 2 Tame Beast / Tamed Companion (`poe2_tamebeast` & `poe2_summonbeast`):
    // Switching between Bramble Rhoa (Haste Aura, 34.2% Spirit) and Terracotta Guardian (Resist Aura, 31.2% Spirit)
    const spark = getGemsForGame('poe2').find((g) => g.name.en === 'Spark' && g.category === 'active')!;
    const mkCompanionBuild = (gemId: 'poe2_tamebeast' | 'poe2_summonbeast', monsterId?: string): Build => {
      const b = makeBaseBuild('poe2');
      b.config.customMods = '+100 to Spirit';
      b.skills = [
        {
          id: 'sg_spark',
          label: 'Spark',
          enabled: true,
          weaponSets: [1, 2],
          gems: [{ instanceId: 'g_sp', gemId: spark.id, level: 20, quality: 0, enabled: true }],
        },
        {
          id: 'sg_comp',
          label: 'Companion',
          enabled: true,
          weaponSets: [1, 2],
          gems: [
            {
              instanceId: 'g_cb',
              gemId,
              level: 20,
              quality: 0,
              enabled: true,
              ...(monsterId ? { skillMinion: monsterId } : {}),
            },
          ],
        },
      ];
      b.mainSkillGroupId = 'sg_spark';
      return b;
    };

    const baseSpark = calculateBuild(mkCompanionBuild('poe2_tamebeast'));
    const rhoaBuild = mkCompanionBuild(
      'poe2_tamebeast',
      'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    );
    const rhoaOut = calculateBuild(rhoaBuild);
    // Upstream PoB2 does not grant fabricated innate player aura buffs by monster species:
    expect(rhoaOut.offence.totalDps).toBe(baseSpark.offence.totalDps);
    expect(rhoaOut.defence.movementSpeedPct).toBe(baseSpark.defence.movementSpeedPct);
    // 200 Spirit * 34.2% = ceil(68.4) = 69 Spirit reserved
    expect(rhoaOut.defence.spiritReserved).toBe(69);

    // Non-Beast Construct (`Terracotta Guardian`) is rejected on Companion gems (0 Spirit, no buffs)
    const terracottaBuild = mkCompanionBuild(
      'poe2_summonbeast',
      'Metadata/Monsters/TerracottaGuardians/TerracottaGuardianSceptre',
    );
    const terracottaOut = calculateBuild(terracottaBuild);
    expect(terracottaOut.defence.fireResist).toBe(baseSpark.defence.fireResist);
    expect(terracottaOut.defence.spiritReserved).toBe(0);

    // XML Round-trip for PoE 2 Tame Beast -> exports upstream SummonBeastPlayer so upstream PoB2 reserves Spirit
    const rhoaXml = buildToPobXml(rhoaBuild);
    expect(rhoaXml).toContain('<BeastCompanion id="Metadata/Monsters/StonebackRhoa/BrambleRhoa" />');
    expect(rhoaXml).toContain('skillId="SummonBeastPlayer"');
    const rhoaDecoded = xmlToBuild(rhoaXml);
    expect(rhoaDecoded.skills[1]!.gems[0]!.gemId).toBe('poe2_summonbeast');
    expect(rhoaDecoded.skills[1]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    );
    expect(calculateBuild(rhoaDecoded).offence.totalDps).toBe(rhoaOut.offence.totalDps);
    expect(calculateBuild(rhoaDecoded).defence.spiritReserved).toBe(69);
  });
});
