// Originally wave10Worker4Poe1Push.test.ts.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { KeywordFlag, type Build, type Item } from '@webpob/core';
import { createSamplePoe1Build, getGemsForGame, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { evaluatePersistentBuffAndStanceSkills } from "../multiPartAndMetaRuntime.js";
import { parseModLine } from "../modParser.js";
import { ModDB } from '../modDb.js';

const gemsPayload = JSON.parse(fs.readFileSync(new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url), 'utf8'));

beforeEach(() => registerGemsData('poe1', gemsPayload));

function makeBuild(name: string, customMods = ''): Build {
  const gem = getGemsForGame('poe1').find((def) => def.name.en === name)!;
  const sample = createSamplePoe1Build();
  const weapon: Item = { id: 'weapon', name: 'Synthetic Wand', baseName: 'Driftwood Wand',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } };
  return { ...sample, level: 90, ascendancyId: '', bandit: 'None',
    items: { weapon }, equipped: { 'Weapon 1': 'weapon' }, activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} },
    skills: [{ id: 'main', label: 'Synthetic mechanism', enabled: true,
      gems: [{ instanceId: 'active', gemId: gem.id, level: 20, quality: 20, enabled: true }] }],
    mainSkillGroupId: 'main',
    config: { ...sample.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
      enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
      usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
      onslaught: false, enemyShocked: false, shockValue: 0, enemyChilled: false,
      customMods, rawInputs: {} },
  };
}

describe('Wave 3 Worker 4 — poison states and Sacred Wisps', () => {
  const plague = (state?: string, game: 'poe1' | 'poe2' = 'poe1') => {
    const build = makeBuild('Plague Bearer');
    build.game = game;
    build.config.rawInputs = state ? { plagueBearerState: state } : {};
    const playerDb = new ModDB();
    const enemyDb = new ModDB();
    evaluateAurasAndWatchersEye({ build, playerDb, enemyDb, maxMana: 1000 });
    evaluatePersistentBuffAndStanceSkills(build.skills, build.activeWeaponSet, game,
      playerDb, enemyDb, (id) => getGemsForGame('poe1').find((def) => def.id === id));
    return playerDb;
  };

  it('Plague Bearer defaults to Incubating and removes its poison penalty while Infecting', () => {
    expect(plague('INC').more('Damage', 0, KeywordFlag.Poison)).toBeCloseTo(0.8);
    expect(plague('INF').more('Damage', 0, KeywordFlag.Poison)).toBe(1);
    expect(plague().more('Damage', 0, KeywordFlag.Poison)).toBeCloseTo(0.8, 6);
    expect(plague('INC').more('Damage')).toBe(1);
  });

  it('preserves the existing PoE 2 Plague Bearer buff', () => {
    expect(plague('INC', 'poe2').more('Damage', 0, KeywordFlag.Poison)).toBeCloseTo(1.2);
  });

  it('weights critical-strike-only poison damage independently of ordinary poison', () => {
    const evaluate = (crit: boolean, toxicDelivery: boolean) => {
      const build = makeBuild('Viper Strike', [
        crit ? '100% to Critical Strike Chance' : 'Never deal Critical Strikes',
        ...(toxicDelivery ? ['Poison you inflict with Critical Strikes deals 20% more Damage'] : []),
      ].join('\n'));
      return calculateBuild(build).offence.poisonDps;
    };
    expect(evaluate(false, true)).toBe(evaluate(false, false));
    expect(evaluate(true, true) / evaluate(true, false)).toBeCloseTo(1.2, 4);
  });

  const wispsDps = (customMods = '') => {
    const build = makeBuild('Kinetic Blast', customMods);
    const def = getGemsForGame('poe1').find((gem) => gem.name.en === 'Sacred Wisps')!;
    build.skills[0]!.gems.push({ instanceId: 'wisps', gemId: def.id, level: 21, quality: 0, enabled: true });
    build.config.enemyIsBoss = 'Pinnacle';
    return calculateBuild(build).offence;
  };

  it('adds maximum Wisps to the base two without changing the player hit damage', () => {
    const base = wispsDps();
    const extra = wispsDps('+1 to maximum number of Sacred Wisps');
    expect(extra.averageHit).toBe(base.averageHit);
    // Each Wisp has a 50% proc chance and deals 50% less damage at level 21.
    expect(extra.totalDps / base.totalDps).toBeCloseTo(1.75 / 1.5, 4);
  });

  it('additional Wisps summoned affect ramp-up, independently of the sustained maximum', () => {
    expect(parseModLine('+1 to number of Sacred Wisps Summoned', 'Synthetic', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'SacredWispsAdditionalSummonedCount', value: 1 }),
    ]);
    expect(wispsDps('+1 to number of Sacred Wisps Summoned').totalDps).toBe(wispsDps().totalDps);
  });

  it('Awakened Spell Echo averages final-repeat double damage and honors repeat mode', () => {
    const build = makeBuild('Arc');
    const echo = getGemsForGame('poe1').find((gem) => gem.name.en === 'Awakened Spell Echo')!;
    build.skills[0]!.gems.push({ instanceId: 'echo', gemId: echo.id, level: 5, quality: 0, enabled: true });
    build.config.rawInputs = { repeatMode: 'NONE' };
    const none = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { repeatMode: 'AVERAGE' };
    expect(calculateBuild(build).offence.averageHit / none).toBeCloseTo(1.1, 4);
    build.config.rawInputs = { repeatMode: 'FINAL' };
    expect(calculateBuild(build).offence.averageHit / none).toBeCloseTo(1.2, 4);
    build.config.rawInputs = { repeatMode: 'FINAL_DPS' };
    expect(calculateBuild(build).offence.averageHit / none).toBeCloseTo(1.2, 4);
  });
});

