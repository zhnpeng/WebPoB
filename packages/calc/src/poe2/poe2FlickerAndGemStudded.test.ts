import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GemInstance, type Item, type PassiveNode } from '@webpob/core';
import {
  createSamplePoe2Build,
  registerBaseItems,
  registerGemsData,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { computeGroupOffence } from '../calcOffence.js';
import { applyPreStatAscendancyMechanics } from '../ascendancyMods.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';

const DATA_DIR = path.resolve(__dirname, '../../../../apps/web/public/data');

function gem(instanceId: string, gemId: string, extra: Partial<GemInstance> = {}): GemInstance {
  return { instanceId, gemId, level: 1, quality: 0, enabled: true, ...extra };
}

function supportGroup(id: string, activeGem: string, supports: string[] = []) {
  return {
    id,
    label: id,
    enabled: true,
    includeInFullDps: true,
    gems: [gem(id + '-active', activeGem), ...supports.map((supportId, i) => gem(supportId + '-' + i, supportId))],
  };
}

function flickerBuild(powerCharges: number): Build {
  const build = createSamplePoe2Build();
  const weapon: Item = {
    id: 'staff',
    name: 'Synthetic Quarterstaff',
    baseName: 'Quarterstaff',
    rarity: 'NORMAL',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.25, critChance: 5 },
  };
  build.items = { staff: weapon };
  build.equipped = { 'Weapon 1': 'staff' };
  build.skills = [supportGroup('flicker', 'poe2_flickerstrike')];
  build.mainSkillGroupId = 'flicker';
  build.tree = { ...build.tree, allocatedNodeIds: [], treeVersion: '1_0' };
  build.config = {
    ...build.config,
    enemyIsBoss: 'None',
    enemyLevel: 1,
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyFireResist: 0,
    enemyColdResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    customMods: 'Hits cant be Evaded',
    usePowerCharges: powerCharges > 0,
    powerCharges,
  };
  return build;
}

function node(name: string): PassiveNode {
  return { id: 30996, name: { en: name, zh: name }, stats: [], kind: 'notable', adjacent: [], x: 0, y: 0 };
}

beforeAll(() => {
  registerGemsData('poe2', JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8')));
  registerBaseItems(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-bases.json'), 'utf8')));
});

describe('PoE 2 Flicker Strike and Gem Studded sync regressions', () => {
  it('parses Gem Studded as three tied-most conditions', () => {
    const mods = parseModLines([
      'For each colour of Socketed Support Gem that is most numerous:',
      '• Red: Hits against you have no Critical Damage Bonus',
      '• Blue: Skills have 30% less cost',
      '• Green: 40% less Movement Speed Penalty from using Skills while Moving',
    ], 'Tree: 30996', { game: 'poe2' });
    expect(mods).toHaveLength(4);
    expect(mods.map((m) => m.name)).toEqual(['NoExtraDamageFromCrits', 'ReduceCritExtraDamage', 'Cost', 'MovementSpeedPenalty']);
    expect(mods.every((m) => m.tags?.some((tag) => tag.type === 'Condition' && tag.var.startsWith('MostNumerous')))).toBe(true);
  });

  it('does not enable Gem Studded conditions with zero supports and enables all tied colors', () => {
    const db = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe2', db, allocatedNodes: [node('Gem Studded')], allEnabledSupportColors: { red: 0, green: 0, blue: 0 } });
    expect(db.flag('NoExtraDamageFromCrits')).toBe(false);
    expect(db.more('Cost')).toBe(1);

    const tied = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe2', db: tied, allocatedNodes: [node('Gem Studded')], allEnabledSupportColors: { red: 1, green: 1, blue: 1 } });
    tied.setCondition('MostNumerousRedSocketedSupports', true);
    tied.setCondition('MostNumerousGreenSocketedSupports', true);
    tied.setCondition('MostNumerousBlueSocketedSupports', true);
    expect(tied.flag('NoExtraDamageFromCrits')).toBe(true);
    expect(tied.sum('BASE', 'ReduceCritExtraDamage')).toBe(100);
    expect(tied.more('Cost')).toBeCloseTo(0.7);
    expect(tied.more('MovementSpeedPenalty')).toBeCloseTo(0.6);
  });

  it('uses the Flicker charge sequence ratio without changing single-hit damage', () => {
    const sequence = (charges: number) => {
      const build = flickerBuild(charges);
      const setup = runCalcSetup(build);
      const { defence } = runCalcDefence(build, setup);
      const result = computeGroupOffence(build, {
        playerDb: setup.db, enemyDb: setup.auraEnemyDb, minionDb: setup.auraMinionDb,
      }, defence, build.skills[0], setup.uniqueGearResult, setup.activePower);
      // The sheet rounds speed to two decimals. Trigger rates retain the exact cadence.
      return { speed: result.triggerSourceRates!.useRate, averageHit: result.offence.averageHit };
    };
    const zero = sequence(0);
    const one = sequence(1);
    const two = sequence(2);
    expect(zero.speed).toBeCloseTo(1.25 * 0.5, 8);
    expect(zero.averageHit).toBeGreaterThan(0);
    expect(one.speed / zero.speed).toBeCloseTo(3 / (1 + 2 / 2.85), 8);
    expect(two.speed / zero.speed).toBeCloseTo(5 / (1 + 4 / 2.85), 8);
    expect(one.averageHit).toBeCloseTo(zero.averageHit, 8);
    expect(two.averageHit).toBeCloseTo(zero.averageHit, 8);
  });

  it('parses and applies all six Ryslatha\'s Coil 1.0 modifiers', () => {
    const unique = (JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-uniques.json'), 'utf8')) as { uniques: Array<{ en: string; i?: string[]; e?: string[] }> }).uniques
      .find((item) => item.en === "Ryslatha's Coil");
    expect(unique).toBeDefined();
    const lines = [...(unique!.i ?? []), ...(unique!.e ?? [])];
    expect(lines).toEqual(expect.arrayContaining([
      'Has 2 Charm Slot',
      '12% reduced Charm Charges used',
      '+90 to maximum Life',
      '40% increased Flask Life Recovery rate',
      '35% more maximum Physical Attack Damage',
      '30% less minimum Physical Attack Damage',
    ]));
    const db = new ModDB();
    db.addMods(parseModLines(lines, "Unique: Ryslatha's Coil", { game: 'poe2' }));
    expect(db.sum('BASE', 'CharmSlots')).toBe(2);
    expect(db.sum('BASE', 'Life')).toBe(90);
    expect(db.sum('INC', 'FlaskLifeRecoveryRate')).toBe(40);
    expect(db.more('PhysicalMaxDamage', ModFlag.Attack)).toBeCloseTo(1.35);
    expect(db.more('PhysicalMinDamage', ModFlag.Attack)).toBeCloseTo(0.7);

    const baseline = calculateBuild(flickerBuild(0)).offence.damageByType.Physical;
    const equipped = flickerBuild(0);
    equipped.items.coil = {
      id: 'coil',
      name: "Ryslatha's Coil",
      baseName: 'Ornate Belt',
      rarity: 'UNIQUE',
      slotType: 'Belt',
      quality: 0,
      implicits: unique!.i ?? [],
      explicits: unique!.e ?? [],
      sockets: '',
    };
    equipped.equipped.Belt = 'coil';
    const scaled = calculateBuild(equipped).offence.damageByType.Physical;
    expect(scaled.max / baseline.max).toBeCloseTo(1.35, 2);
    expect(scaled.min / baseline.min).toBeCloseTo(0.7, 2);
  });
});
