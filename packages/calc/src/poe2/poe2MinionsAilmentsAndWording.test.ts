import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type GameId } from '@webpob/core';
import { createEmptyBuild, findSpectreCompanionEntry, registerGemsData } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots, type AuthenticDotInput } from '../ailmentAndDotEngine.js';
import { computeMinionGroupOffence, resolvePoe2MinionProfile } from '../minionOffenceEngine.js';
import { evaluateSpiritReservations } from './spiritReservation.js';
import monsterReservations from './poe2MonsterReservations.json';

// Upstream PoB2 d6633d64: Data/Spectres.lua, Data/Minions.lua and Data/Misc.lua.
const removed = [
  'Metadata/Monsters/Goblins/Beast/FireBeastBoss/FireBeastBossMinion1',
  'Metadata/Monsters/LeagueExpeditionNew/Expedition2/Fodder/Cocoon3Expedition',
  'Metadata/Monsters/LeagueIncursionNew/Constructs/VaalBowlingPinIncursion',
  'Metadata/Monsters/LeagueIncursionNew/Garrison/VaalOverseerLivingIncursion',
  'Metadata/Monsters/LeagueIncursionNew/Smithy/ProcessionAxeThrowerIncursion',
  'Metadata/Monsters/LeagueIncursionNew/Smithy/ProcessionBannerIncursion',
  'Metadata/Monsters/LeagueIncursionNew/Smithy/ProcessionCasterIncursion',
  'Metadata/Monsters/Quadrilla/IcyQuadrillaBossMinion1',
] as const;
const updated = [
  ['Metadata/Monsters/FallenGods/FallenHooksFoundry', 55, 32.1],
  ['Metadata/Monsters/LeagueExpeditionNew/Expedition2/Fodder/TumourStatueSnakeExpedition', 71, 37.8],
  ['Metadata/Monsters/LeagueRitual/DemonFaction/PrimordialMonster3_', 62, 34.8],
  ['Metadata/Monsters/LeagueRitual/DryadFaction/HooksMonster/HooksMonster', 55, 32.1],
  ['Metadata/Monsters/ParasiteMonsters/OctopusParasite', 66, 36],
  ['Metadata/Monsters/TheCountsEliteGuardCorrupted/MeleeVariantB/CorruptedEliteBloater', 77, 40.2],
  ['Metadata/Monsters/TwilightOrderCleric/TwilightOrderCleric', 67, 36.6],
  ['Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataAxe_', 55, 32.1],
  ['Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataMace_', 55, 32.1],
] as const;
const octopus = 'Metadata/Monsters/ParasiteMonsters/OctopusParasite';
const yeti = 'Metadata/Monsters/Quadrilla/IcyQuadrillaBossMinion1';
const silverfist = 'Metadata/Monsters/Quadrilla/QuadrillaBossMinion1';
const fallback = { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 25, critMultiplier: 200 };

beforeAll(() => {
  registerGemsData('poe2', JSON.parse(fs.readFileSync(
    new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
  )));
});

function summonBuild(gemId: string, skillMinion: string) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.skills = [{ id: 'summon', label: 'Synthetic summon', enabled: true,
    gems: [{ instanceId: 'summon', gemId, skillMinion, level: 20, quality: 0, enabled: true, count: 1 }] }];
  build.mainSkillGroupId = 'summon';
  return build;
}

function dots(game: GameId, extra: Partial<AuthenticDotInput> = {}) {
  const skillDb = new ModDB();
  for (const name of ['PoisonChance', 'BleedChance', 'IgniteChance']) {
    skillDb.addMod({ name, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Synthetic' });
  }
  return computeAuthenticAilmentAndSkillDots({ game, skillDb, enemyDb: new ModDB(),
    baseDamageByType: { Physical: 100, Fire: 100 },
    preMitigationHitByType: { Physical: 100, Fire: 100 },
    flags: ModFlag.Attack | ModFlag.Hit, speed: 1, ...extra });
}

describe('PoB2 #2725 monster availability and reservations', () => {
  it('contains exactly the 609 available monsters', () => {
    expect(Object.keys(monsterReservations)).toHaveLength(609);
  });

  it.each(removed)('removes %s from the current reservation table', id => {
    expect(Object.hasOwn(monsterReservations, id)).toBe(false);
  });

  it.each(updated)('updates %s to flat %s and percent %s reservations', (id, spectre, companion) => {
    expect(monsterReservations[id]).toEqual({ spectre, companion });
  });

  it.each([
    ['poe2_summonspectre', 200, 66], ['poe2_summonbeast', 200, 72],
    ['poe2_summonspectre', 100, 66], ['poe2_summonbeast', 100, 36],
  ] as const)('reserves %s on a %s Spirit pool at cost %s, including XML round-trip', (gemId, pool, cost) => {
    const build = summonBuild(gemId, octopus);
    const xml = buildToPobXml(build);
    expect(xml).toContain(`skillMinion="${octopus}"`);
    const imported = xmlToBuild(xml);
    for (const candidate of [build, imported]) {
      expect(candidate.skills[0]!.gems[0]!.skillMinion).toBe(octopus);
      const result = evaluateSpiritReservations(candidate, new ModDB(), pool);
      expect(result.total).toBe(cost);
      expect(result.entries[0]).toMatchObject({ reserved: cost, activeInWeaponSet: true });
      if (gemId === 'poe2_summonbeast') expect(result.entries[0]!.basePercent).toBe(36);
    }
  });

  it.each(['poe2_summonspectre', 'poe2_summonbeast', 'poe2_tamebeast'])(
    '%s preserves removed selections but has no reservation or phantom actor', gemId => {
      const build = summonBuild(gemId, yeti);
      const gem = build.skills[0]!.gems[0]!;
      const before = structuredClone(gem);
      const result = evaluateSpiritReservations(build, new ModDB(), 200);
      expect(result.total).toBe(0);
      expect(result.entries[0]).toMatchObject({ reserved: 0, activeInWeaponSet: false });
      expect(resolvePoe2MinionProfile(gem, fallback)).toBeUndefined();
      // Even a stale display name and added damage cannot resurrect the removed actor.
      expect(resolvePoe2MinionProfile({ ...gem, nameSpec: 'Mighty Silverfist' }, fallback)).toBeUndefined();
      const minionDb = new ModDB();
      minionDb.addMods(parseModLine('Adds 100 to 100 Fire Damage', 'Synthetic', { game: 'poe2' }));
      const offence = computeMinionGroupOffence({ game: 'poe2', gemInst: gem, minionBase: fallback,
        minionDb, enemyDb: new ModDB(), explicitCount: 5, skillData: { FireDot: 100 } });
      expect(offence.activeCount).toBe(0);
      expect(offence.perMinion.totalDps).toBe(0);
      expect(offence.total.totalDps).toBe(0);
      expect(offence.perMinion.critChance).toBe(0);
      expect(gem).toEqual(before);
      expect(xmlToBuild(buildToPobXml(build)).skills[0]!.gems[0]!.skillMinion).toBe(yeti);
    },
  );

  it('does not recognize an Abominable Yeti name or arbitrary Mighty Silverfist substrings as Mighty Silverfist', () => {
    expect(resolvePoe2MinionProfile({ gemId: 'poe2_summonspectre', nameSpec: 'IcyQuadrillaBossMinion1' })).toBeUndefined();
    expect(resolvePoe2MinionProfile({ gemId: 'poe2_summonspectre', nameSpec: 'Not Mighty Silverfist' })).toBeUndefined();
    const octopusProfile = resolvePoe2MinionProfile({
      gemId: 'poe2_summonspectre',
      skillMinion: octopus,
      nameSpec: 'Not Mighty Silverfist',
    });
    expect(octopusProfile?.critChance).not.toBe(15);
    expect(octopusProfile?.attacksPerSecond).not.toBeCloseTo(1 / 1.995, 3);
    expect(findSpectreCompanionEntry('poe2', yeti)).toBeUndefined();
  });

  it('uses 15% Silverfist crit and the ordinary 200% crit multiplier', () => {
    const gemInst = { gemId: 'poe2_summonbeast', skillMinion: silverfist };
    expect(resolvePoe2MinionProfile(gemInst, fallback)?.critChance).toBe(15);
    const result = computeMinionGroupOffence({ game: 'poe2', gemInst, minionBase: fallback,
      minionDb: new ModDB(), enemyDb: new ModDB() });
    expect(result.perMinion.critChance).toBe(15);
    expect(result.perMinion.critMultiplier).toBe(200);
    expect(result.total.totalDps).toBeGreaterThan(0);
    const catalog = findSpectreCompanionEntry('poe2', silverfist)!;
    expect(catalog).toMatchObject({ critChance: 15, lifeMult: 2.5 });
    for (const summary of Object.values(catalog.summary)) {
      expect(summary).toContain('15%');
      expect(summary).not.toMatch(/25%|150%/);
    }
  });

  it('uses the Skeletal Brute 2.4 multiplier (1.2 times the old 2.0) before integer damage rolls', () => {
    const profile = resolvePoe2MinionProfile({ gemId: 'poe2_skeletalbrute' })!;
    // Gem 20: floor(allied monster damage) = 204; spread = 0.3.
    expect([profile.physicalMin, profile.physicalMax]).toEqual([342, 636]);
    expect(profile.damageEffectivenessPct).toBe(240);
    expect(profile.damageEffectivenessPct! / 200).toBe(1.2);
  });
});

describe('PoB2 #2725 enemy ailment defaults, isolated from PoE 1', () => {
  it.each([
    ['stationary', {}, 30],
    ['moving', { enemyMoving: true }, 60],
    ['aggravated', { enemyAggravatedBleed: true }, 60],
  ] as const)('uses %s bleed magnitude and 8s duration', (_label, enemyConfig, singleStackDps) => {
    expect(dots('poe2', { enemyConfig }).bleed).toMatchObject({ singleStackDps, effectiveDurationSec: 8 });
  });

  it('uses 20% poison for 4s and 20% ignite for 5s', () => {
    const result = dots('poe2');
    expect(result.poison).toMatchObject({ singleStackDps: 20, effectiveDurationSec: 4 });
    expect(result.ignite).toMatchObject({ singleStackDps: 20, effectiveDurationSec: 5 });
  });

  it('preserves PoE 1 bleed, poison and ignite base durations and multipliers', () => {
    const result = dots('poe1');
    expect(result.bleed).toMatchObject({ singleStackDps: 70, effectiveDurationSec: 5 });
    expect(result.poison).toMatchObject({ singleStackDps: 30, effectiveDurationSec: 2 });
    expect(result.ignite).toMatchObject({ singleStackDps: 90, effectiveDurationSec: 4 });
    expect(dots('poe1', { enemyConfig: { enemyMoving: true } }).bleed.singleStackDps).toBe(210);
  });
});

describe('PoB2 #2725 passive and timeless wording', () => {
  it.each([50, 10])('parses +%s%% Surpassing chance to Pierce a target', value => {
    expect(parseModLine(`+${value}% Surpassing chance to Pierce a target`, 'Synthetic passive', { game: 'poe2' }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'PierceChance', type: 'BASE', value })]));
  });

  it('parses Self Sacrificing negative increased reservation efficiency', () => {
    expect(parseModLine('-20% increased Spirit Reservation Efficiency', 'Synthetic timeless', { game: 'poe2' }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'SpiritReservationEfficiency', type: 'INC', value: -20 })]));
  });

  it.each(['Skills used by Overgrown Totems have:', 'nSkills used by Overgrown Totems have:'])(
    'scopes unbulleted Tawhoa children under %s without swallowing the next global modifier', header => {
      const children = ['Fissures Branch an additional time', 'Strikes deal Splash Damage',
        'Slams have 25% chance to cause an additional Aftershock'];
      // Exercise both the tree's multiline entry and independent stat-array entries.
      for (const lines of [[header, ...children], [[header, ...children].join('\n')]]) {
        const mods = parseModLines([...lines, '+20 to Strength'], 'Synthetic Tawhoa', { game: 'poe2' });
        expect(mods).toEqual([expect.objectContaining({ name: 'Str', type: 'BASE', value: 20 })]);
        expect(mods.some(mod => ['FissureBranchCount', 'MeleeSplash'].includes(mod.name))).toBe(false);
      }
    },
  );
});
