import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type GameId, type GemInstance, type Mod } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';
import { resolveGroupActiveCandidates } from './activeSkillResolver.js';
import { evaluateAurasAndWatchersEye } from './reservationRuntime.js';
import { injectCompiledGemMods } from './actorBusRuntime.js';
import { grantSourceId, subtractInjectedEnemyMods } from './grantedEffects.js';
import { ModDB } from './modDb.js';

beforeAll(registerOracleData);
const gem = (gemId: string, slots: Record<number, boolean> = {}, instanceId = gemId): GemInstance =>
  ({ gemId, instanceId, enabled: true, level: 20, quality: 0, enableGlobalSlots: slots });

function setup(game: GameId, ...groups: GemInstance[][]) {
  const build = createEmptyBuild(game);
  build.skills = groups.map((gems, i) => ({ id: String(i), enabled: true, label: '', gems }));
  build.mainSkillGroupId = '0';
  return build;
}

describe('runtime slots', () => {
  it.each([
    ['poe1_vaalarc', false, false, ['Arc']],
    ['poe1_vaalarc', true, false, ['VaalArc', 'Arc']],
    ['poe1_vaalhaste', false, false, []],
    ['poe1_vaalhaste', true, false, ['VaalHaste']],
    ['poe1_vaalhaste', false, true, ['Haste']],
    ['poe1_vaalreapaltx', false, false, ['ReapAltX']],
  ] as const)('enumerates %s with switches %s and %s', (id, first, second, expected) => {
    const build = setup('poe1', [gem(id, { 1: first, 2: second })]);
    const result = resolveGroupActiveCandidates(build, build.skills[0]!);
    expect(result.activeCandidates.map(a => a.grant?.effectId)).toEqual(expected);
    if (id === 'poe1_vaalhaste') {
      const aura = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), maxMana: 1000 });
      expect(aura.totalManaReservedPct).toBe(second ? 50 : 0);
      expect(aura.playerDb.sum('INC', 'Speed', ModFlag.Attack) > 0).toBe(first || second);
    }
  });

  it('does not create an extra socket index for the Black Cane support', () => {
    const build = setup('poe1', [gem('poe1_supportsummonphantasm'), gem('poe1_summonragingspirit'), gem('poe1_flamedash')]);
    const result = resolveGroupActiveCandidates(build, build.skills[0]!);
    expect(result.activeCandidates.map(a => a.grant?.effectId)).toEqual(['SummonRagingSpirit', 'FlameDash']);
  });

  it('resolves an aliased item variant in display order', () => {
    const build = setup('poe2', [{ ...gem('poe2_stormcaster'), skillIdAttr: 'ByrnabasTornadoLightningPlayer' }]);
    const result = resolveGroupActiveCandidates(build, build.skills[0]!);
    expect(result.activeCandidates.map(a => a.grant?.effectId)).toEqual(['ByrnabasTornadoLightningPlayer', 'ByrnabasLightningPlayer']);
  });

  it('follows upstream XML defaults for a support with a second global effect', () => {
    const xml = snapshots.find(s => s.id === 'poe2_sync46_corrupting_cry_seismic')!.xml.replace(/ enableGlobal2="(?:true|false)"/g, '');
    for (const value of ['', 'false', 'true']) {
      const build = xmlToBuild(value ? xml.replace('skillId="SupportCorruptingCryPlayer"', `enableGlobal2="${value}" skillId="SupportCorruptingCryPlayer"`) : xml);
      const result = resolveGroupActiveCandidates(build, build.skills[0]!);
      expect(result.primary?.grant?.effectId).toBe(value === 'true' ? 'TriggeredCorruptingCryPlayer' : 'SeismicCryPlayer');
    }
  });

  it.each([true, false])('charges Savage Fury once with its buff set to %s', enabled => {
    const build = setup('poe2', [gem('poe2_savagefury', { 1: false, 2: enabled })]);
    const unarmed = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(unarmed.totalSpiritReserved).toBe(30);
    expect(unarmed.playerDb.more('Damage')).toBe(1);
    build.items.talisman = { id: 'talisman', name: 'Talisman', baseName: 'Changeling Talisman', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [] };
    build.equipped['Weapon 1'] = 'talisman';
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(result.totalSpiritReserved).toBe(30);
    expect(result.playerDb.more('Damage')).toBe(enabled ? 1.29 : 1);
  });
});

describe('recipient-specific conditions', () => {
  it.each([
    ['poe1_vaalsmite', true, 330], ['poe1_vaalsmite', false, 220], ['poe1_smite', true, 220],
  ] as const)('applies only one Smite aura for %s with first slot %s', (id, first, damage) => {
    const build = setup('poe1', [gem(id, { 1: first, 2: true })]);
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    for (const db of [result.playerDb, result.minionDb]) {
      expect(Boolean(db.getEvalContext().conditions.AffectedByVaalSmite)).toBe(damage === 330);
      expect(db.sum('BASE', 'LightningMax')).toBe(damage);
      expect(db.sum('BASE', 'ShockChance')).toBe(19);
    }
  });

  it('charges both socketed Haste instances but applies only one buff per recipient', () => {
    const build = setup('poe1', [gem('poe1_haste', {}, 'a')], [gem('poe1_haste', {}, 'b'), gem('poe1_supportgenerosity')]);
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), maxMana: 1000 });
    expect(result.totalManaReservedPct).toBe(100);
    const speed = (db: ModDB) => db.calcStat('Speed', ModFlag.Attack).sources;
    expect(speed(result.playerDb).map(s => s.sourceId)).toEqual([grantSourceId(build.skills[0]!.gems[0]!)]);
    expect(speed(result.minionDb).map(s => s.sourceId)).toEqual([grantSourceId(build.skills[1]!.gems[0]!)]);
  });

  it('compares quality-adjusted level stats before choosing a winner', () => {
    const higherLevel = { ...gem('poe1_purityoffire', {}, 'level'), level: 21 };
    const higherQuality = { ...gem('poe1_purityoffire', {}, 'quality'), quality: 20 };
    for (const groups of [[[higherLevel], [higherQuality]], [[higherQuality], [higherLevel]]]) {
      const build = setup('poe1', ...groups);
      const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), maxMana: 1000 });
      expect(result.playerDb.sum('BASE', 'FireResist')).toBe(51);
      expect(result.totalManaReservedPct).toBe(70);
    }
  });

  it('keeps player and Generosity minion winners separate', () => {
    const build = setup('poe1', [gem('poe1_smite')], [gem('poe1_vaalsmite'), gem('poe1_supportgenerosity')]);
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(result.playerDb.sum('BASE', 'LightningMax')).toBe(220);
    expect(result.minionDb.sum('BASE', 'LightningMax')).toBeGreaterThan(330);
  });

  it.each(['poe1_supportsummonphantasm', 'poe1_triggeredsummonghostonkill'])('publishes the scaled Phantasmal Might buff once for %s', id => {
    const build = setup('poe1', [gem(id)]);
    const playerDb = new ModDB();
    const mod = { flags: 0, keywordFlags: 0, source: 'item' };
    playerDb.addMod({ ...mod, name: 'PhantasmalMight', type: 'FLAG', value: true });
    playerDb.addMod({ ...mod, name: 'ActivePhantasmLimit', type: 'BASE', value: 1 });
    playerDb.addMod({ ...mod, name: 'BuffEffectOnSelf', type: 'INC', value: 50 });
    const { enemyDb, minionDb } = evaluateAurasAndWatchersEye({ build, playerDb });
    expect(playerDb.getEvalContext().conditions.PhantasmalMight).toBe(true);
    expect(playerDb.getEvalContext().stats.ActivePhantasmLimit).toBe(11);
    injectCompiledGemMods(playerDb, enemyDb, minionDb, getGemById('poe1', id)!.compiledMods!, 'skill', { game: 'poe1' });
    expect(playerDb.sum('BASE', 'PhysicalMin', ModFlag.Spell)).toBe(693);
    expect(playerDb.sum('BASE', 'PhysicalMin', ModFlag.Attack)).toBe(0);
    const inactive = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(inactive.playerDb.getEvalContext().conditions.PhantasmalMight).toBeFalsy();
  });
});

it('subtracts scaled lines one at a time by grant identity across DB clones', () => {
  const db = new ModDB();
  const id = grantSourceId(gem('arc'));
  const mod = { name: 'ShockEffect', type: 'INC', value: 10, flags: 0, keywordFlags: 0, target: 'enemy' } as const;
  for (const sourceId of [id, grantSourceId(gem('arc'), 2), grantSourceId(gem('arc', {}, 'copy'))]) {
    injectCompiledGemMods(new ModDB(), db, new ModDB(), [mod], '技能', { sourceId, effectMultiplier: 2 });
  }
  const clone = db.clone();
  clone.addMod({ ...mod, source: 'Aura/Buff: Vaal Arc' });
  const existing = clone.entriesByPrefix('').flatMap(([, mods]) => mods);
  const other = { ...mod, target: 'player' as const };
  expect(subtractInjectedEnemyMods([mod, mod, other], id, existing)).toEqual([mod, other]);
  expect(db.calcStat('ShockEffect').sources[0]).toMatchObject({ actor: 'enemy', sourceId: id });
});

it('scopes local omni group numbers by fallback source and collapses three siblings', () => {
  const db = new ModDB();
  const names = ['Str', 'Dex', 'Int'];
  for (const source of ['Ring 1', 'Ring 2']) for (const name of names) {
    const mod: Mod = { name, type: 'MORE', value: 10, omniDiv: 3, omniGroupId: 1, flags: 0, keywordFlags: 0, source };
    db.addMod(mod);
  }
  expect(db.moreOmni(names)).toBe(1.21);
});

it.each([0, 1, 2, 5, 60])('deduplicates raw Stormblast lines at %i active mines', mineCount => {
  const build = setup('poe1', [gem('poe1_stormblastmine')]);
  build.config.enemyShocked = false;
  build.skills[0]!.gems[0]!.mineCount = mineCount;
  const { enemyDb } = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
  const expected = Math.min(150, mineCount * 3);
  expect(enemyDb.sum('INC', 'DamageTaken')).toBe(expected);
  const source = grantSourceId(build.skills[0]!.gems[0]!);
  const lines = enemyDb.clone().entriesByPrefix('DamageTaken').flatMap(([, mods]) => mods);
  expect(lines.filter(m => m.sourceId === source)).toHaveLength(1);
  const hit = calculateBuild(build).offence.averageHit;
  build.skills[0]!.gems[0]!.mineCount = 0;
  expect(hit / calculateBuild(build).offence.averageHit).toBeCloseTo(1 + expected / 100, 4);
});

it('uses the third grant for the raging spirits after Vaal Arc', () => {
  const build = setup('poe1', [gem('poe1_vaalarc'), gem('poe1_summonragingspirit')]);
  Object.assign(build.skills[0]!, { includeInFullDps: true, mainActiveSkillIndex: 3 });
  const result = calculateBuild(build);
  expect(result.offence.fullDps).toBe(8366.58);
  expect(result.alliesFullDps).toBe(result.offence.fullDps);
});

it.each([true, false])('round trips newly created Corrupting Cry with support first = %s', first => {
  const gems = [gem('poe2_seismiccry'), gem('poe2_corruptingcrysupport')];
  for (const g of gems) delete g.enableGlobalSlots;
  const b = setup('poe2', first ? gems.reverse() : gems);
  b.skills[0]!.mainActiveSkillIndex = 2;
  for (const build of [b, xmlToBuild(buildToPobXml(b))]) {
    expect(resolveGroupActiveCandidates(build, build.skills[0]!).primary?.grant?.effectId).toBe('TriggeredCorruptingCryPlayer');
  }
});

it.each([true, false])('projects Living Bolt independently of order, support first = %s', first => {
  const gems = [gem('poe2_spark'), gem('poe2_livinglightningsupporttwo')];
  const b = setup('poe2', first ? gems.reverse() : gems);
  Object.assign(b.skills[0]!, { includeInFullDps: true, mainActiveSkillIndex: first ? 2 : 1 });
  for (const build of [b, xmlToBuild(buildToPobXml(b))]) {
    const { offence } = calculateBuild(build);
    expect(offence.fullDps).toBe(347.93);
    expect(offence.fullDpsBreakdown?.map(row => row.dps).sort()).toEqual([148.46, 199.47]);
  }
});

it('tracks both mine instances and shares the 150 percent cap', () => {
  const id = 'poe1_stormblastmine';
  const build = setup('poe1', [{ ...gem(id, {}, 'first'), mineCount: 49 }], [{ ...gem(id, {}, 'second'), mineCount: 5 }]);
  const { enemyDb } = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
  const mods = enemyDb.clone().entriesByPrefix('DamageTaken').flatMap(([, mods]) => mods);
  expect(mods.map(mod => mod.sourceId)).toEqual(build.skills.map(group => grantSourceId(group.gems[0]!)));
  expect(enemyDb.sum('INC', 'DamageTaken')).toBe(150);
  const first = calculateBuild(build);
  build.mainSkillGroupId = '1';
  expect(calculateBuild(build).offence.averageHit).toBe(first.offence.averageHit);
});
