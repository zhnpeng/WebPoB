// Originally wave13Worker4Poe1Finish.test.ts.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item } from '@webpob/core';
import { createSamplePoe1Build, getGemsForGame, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { createTreeClusterNotableLookup } from "../clusterAndReservation.js";
import { parseModLine, parseModLines } from "../modParser.js";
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

describe('Wave 6 Worker 4 — charge equality, utility effects and historical chains', () => {
  it('resolves Badge charge equality from modifier semantics for renamed variants', () => {
    const build = makeBuild('Spark', '+8 to Maximum Power Charges\nCount as having maximum number of Frenzy Charges');
    build.items.amulet = { id: 'amulet', name: 'Synthetic Renamed Unique', baseName: 'Turquoise Amulet',
      rarity: 'UNIQUE', slotType: 'Amulet', quality: 0, implicits: [],
      explicits: ['Your Maximum Frenzy Charges is equal to your Maximum Power Charges'] };
    build.equipped.Amulet = 'amulet';
    const variant = calculateBuild(build).offence;
    build.items.amulet.name = 'Badge of the Brotherhood';
    const ordinary = calculateBuild(build).offence;
    expect(variant.speed).toBe(ordinary.speed);
    expect(variant.averageHit).toBe(ordinary.averageHit);
    delete build.equipped.Amulet;
    expect(calculateBuild(build).offence.speed).toBeLessThan(variant.speed);
  });

  it('applies a flask-granted curse aura at its stated level only while active', () => {
    const build = makeBuild('Arc');
    build.items.flask = { id: 'flask', name: 'Synthetic Curse Flask', baseName: 'Stibnite Flask',
      rarity: 'UNIQUE', slotType: 'Flask 1', quality: 0, implicits: [],
      explicits: ['Grants Level 21 Vulnerability Curse Aura during Effect'] };
    build.equipped['Flask 1'] = 'flask';
    const taken = (active: boolean) => {
      build.activeFlaskSlots = { 'Flask 1': active };
      const enemyDb = new ModDB();
      evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), enemyDb, maxMana: 1000 });
      return enemyDb.sum('INC', 'PhysicalDamageTaken');
    };
    expect(taken(true)).toBe(30);
    expect(taken(false)).toBe(0);
  });

  it('routes Offering buffs to minions and scales their effect before rounding', () => {
    const build = makeBuild('Flesh Offering');
    build.skills[0]!.gems[0]!.quality = 0;
    const playerDb = new ModDB();
    const minionDb = new ModDB();
    playerDb.addMods(parseModLine('25% increased Effect of Offerings', 'Synthetic', { game: 'poe1' }));
    evaluateAurasAndWatchersEye({ build, playerDb, minionDb, maxMana: 1000 });
    expect(minionDb.sum('INC', 'Speed', ModFlag.Attack)).toBe(37);
    expect(playerDb.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
  });

  it('Feeding Frenzy requires its explicit buff configuration', () => {
    const build = makeBuild('Summon Raging Spirit');
    const support = getGemsForGame('poe1').find((gem) => gem.name.en === 'Feeding Frenzy')!;
    build.skills[0]!.gems.push({ instanceId: 'feeding', gemId: support.id, level: 20, quality: 0, enabled: true });
    const damage = (enabled: boolean) => {
      build.config.rawInputs = { buffFeedingFrenzy: enabled };
      const minionDb = new ModDB();
      evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), minionDb, maxMana: 1000 });
      return minionDb.more('Damage');
    };
    expect(damage(false)).toBe(1);
    expect(damage(true)).toBeCloseTo(1.1);
  });

  it('temporary minion main skills imply recently using a minion skill', () => {
    const minionDb = new ModDB();
    const playerDb = new ModDB();
    evaluateAurasAndWatchersEye({ build: makeBuild('Summon Raging Spirit'), playerDb, minionDb, maxMana: 1000 });
    expect(playerDb.getEvalContext().conditions.UsedMinionSkillRecently).toBe(true);
    expect(minionDb.getEvalContext().conditions.UsedMinionSkillRecently).toBe(true);
    const permanent = new ModDB();
    evaluateAurasAndWatchersEye({ build: makeBuild('Raise Zombie'), playerDb: permanent, maxMana: 1000 });
    expect(permanent.getEvalContext().conditions.UsedMinionSkillRecently).not.toBe(true);
  });

  it('Follow-Through uses historical uncapped and modern capped remaining-chain damage', () => {
    const modern = { en: 'Follow-Through', st: ['Projectiles deal 20% increased Damage with Hits and Ailments for each remaining Chain, up to a maximum of 100%'] };
    const evaluate = (version: string, flags: number) => {
      const def = createTreeClusterNotableLookup({}, () => modern, version)('Follow-Through')!;
      const db = new ModDB();
      db.setStat('ChainRemaining', 7);
      db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Projectile: true } });
      db.addMods(parseModLines(def.st, 'Synthetic', { game: 'poe1' }));
      return db.sum('INC', 'Damage', flags);
    };
    expect(evaluate('3_27', ModFlag.Hit)).toBe(105);
    expect(evaluate('3_27', ModFlag.Dot | ModFlag.Ailment)).toBe(105);
    expect(evaluate('3_30', ModFlag.Hit)).toBe(100);
    expect(evaluate('3_30', ModFlag.Dot)).toBe(0);
  });
});
