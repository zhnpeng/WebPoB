// Originally wave11Worker4Poe1FlaskCluster.test.ts.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type PassiveNode } from '@webpob/core';
import { createSamplePoe1Build, getGemsForGame, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { createTreeClusterNotableLookup, evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { evaluateActiveFlasks } from "../equipmentAndFlasks.js";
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

describe('Wave 4 Worker 4 — independent flasks and linked curses', () => {
  it('keeps independent Armour/Evasion flask multipliers through Iron Reflexes', () => {
    const build = makeBuild('Arc', 'Iron Reflexes');
    build.items.armour = { id: 'armour', name: 'Synthetic Armour', baseName: 'Synthetic Armour',
      rarity: 'NORMAL', slotType: 'Body Armour', quality: 0, implicits: [], explicits: [],
      armourStats: { armour: 1000, evasion: 1000, energyShield: 0 } };
    build.equipped['Body Armour'] = 'armour';
    for (const [index, baseName] of ['Basalt Flask', 'Stibnite Flask'].entries()) {
      const id = `flask${index}`;
      const slot = index === 0 ? 'Flask 1' : 'Flask 2';
      build.items[id] = { id, name: 'Synthetic Flask', baseName, rarity: 'NORMAL',
        slotType: slot, quality: 0, implicits: [], explicits: [] };
      build.equipped[slot] = id;
      build.activeFlaskSlots![slot] = true;
    }
    const evaluation = evaluateActiveFlasks(build, 0);
    const armourSource = evaluation.sources[evaluation.modLines.findIndex((line) => line.includes('more Armour'))];
    const evasionSource = evaluation.sources[evaluation.modLines.findIndex((line) => line.includes('more Evasion'))];
    expect(armourSource).not.toBe(evasionSource);
    const both = calculateBuild(build).defence.armour;
    build.activeFlaskSlots!['Flask 2'] = false;
    const basaltOnly = calculateBuild(build).defence.armour;
    // IR converts Evasion to Armour; the Stibnite multiplier still scales that portion.
    expect(both).toBeGreaterThan(basaltOnly);
  });

  it('applies Hextouch less curse effect independently of Frostbite level', () => {
    const build = makeBuild('Frostbite');
    const frostbite = build.skills[0]!.gems[0]!;
    frostbite.quality = 0;
    const evaluate = () => {
      const enemyDb = new ModDB();
      evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), enemyDb, maxMana: 1000 });
      return enemyDb.sum('BASE', 'ColdResist');
    };
    const ordinary = evaluate();
    const support = getGemsForGame('poe1').find((gem) => gem.name.en === 'Hextouch')!;
    build.skills[0]!.gems.push({ instanceId: 'hextouch', gemId: support.id, level: 20, quality: 0, enabled: true });
    expect(evaluate()).toBe(-Math.floor(Math.abs(ordinary) * 0.65));
  });

  it('Blood Rage receives matching green socket quality but not white or off-colour quality', () => {
    const build = makeBuild('Blood Rage');
    build.skills[0]!.slot = 'Weapon 1';
    build.skills[0]!.gems[0]!.quality = 23;
    const speed = (sockets: string) => {
      build.items.weapon!.sockets = sockets;
      const playerDb = new ModDB();
      evaluateAurasAndWatchersEye({ build, playerDb, maxMana: 1000 });
      return playerDb.sum('INC', 'Speed', ModFlag.Attack);
    };
    expect(speed('G')).toBe(speed('W') + 3);
    expect(speed('W')).toBe(speed('R'));
  });

  it('prefers active historical cluster text and retains a versioned fallback for compact trees', () => {
    const modern = { en: 'Eye to Eye', st: ['25% increased Projectile Damage',
      'Projectiles deal 35% increased Damage with Hits against Enemies within 3 metres'] };
    const historical = ['25% increased Projectile Damage',
      'Projectiles deal 35% increased Damage with Hits against nearby Enemies'];
    const node: PassiveNode = { id: 54170, name: { en: 'Eye to Eye', zh: '针锋相对' },
      kind: 'notable', x: 0, y: 0, adjacent: [], stats: historical };
    expect(createTreeClusterNotableLookup({ 54170: node }, () => modern, '3_23')('Eye to Eye')?.st).toEqual(historical);
    expect(createTreeClusterNotableLookup({}, () => modern, '3_23')('Eye to Eye')?.st).toEqual(historical);
    expect(createTreeClusterNotableLookup({}, () => modern, '3_30')('Eye to Eye')?.st).toEqual(modern.st);
    const mods = parseModLine(historical[1]!, 'Synthetic', { game: 'poe1' });
    const db = new ModDB();
    db.addMods(mods);
    expect(db.sum('INC', 'Damage', ModFlag.Projectile | ModFlag.Hit)).toBe(35);
    expect(db.sum('INC', 'Damage', ModFlag.Dot)).toBe(0);
  });

  it("General's Cry less damage applies to bleed as well as hits", () => {
    const build = makeBuild('Lacerate of Butchering', '100% chance to cause Bleeding on Hit\n1000% increased Attack Speed');
    const plain = calculateBuild(build).offence.bleedDps;
    const cry = getGemsForGame('poe1').find((gem) => gem.name.en === "General's Cry")!;
    build.skills[0]!.gems.push({ instanceId: 'cry', gemId: cry.id, level: 18, quality: 0, enabled: true });
    expect(plain).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.bleedDps / plain).toBeCloseTo(0.48, 2);
  });

  it('Scorching Skitterbot scales Scorch and ordinary Skitterbot shock with item ailment effect', () => {
    const build = makeBuild('Summon Skitterbots');
    const playerDb = new ModDB();
    playerDb.addMods(parseModLines([
      'Summon Skitterbots also summons a Scorching Skitterbot',
      '62% increased Effect of Non-Damaging Ailments inflicted by Summoned Skitterbots',
    ], 'Synthetic', { game: 'poe1' }));
    const enemyDb = new ModDB();
    evaluateAurasAndWatchersEye({ build, playerDb, enemyDb, maxMana: 1000 });
    expect(enemyDb.getEvalContext().conditions.Scorched).toBe(true);
    expect(enemyDb.sum('BASE', 'ElementalResist')).toBe(-16);
    // L20 Skitterbots add 19% Shock effect; item adds a further 62%.
    expect(playerDb.sum('BASE', 'ShockOverride')).toBe(27);
  });

  it('counted maximum Frenzy charges remain ordinary charges with gain conversion equipped', () => {
    const ordinary = makeBuild('Viper Strike', 'Count as having maximum number of Frenzy Charges');
    const converted = makeBuild('Viper Strike', [
      'Count as having maximum number of Frenzy Charges',
      'Gain Affliction Charges instead of Frenzy Charges',
    ].join('\n'));
    // No actual Frenzy generation is enabled: the conversion has nothing to convert.
    const plain = calculateBuild(ordinary).offence;
    const withConversion = calculateBuild(converted).offence;
    expect(withConversion.averageHit).toBe(plain.averageHit);
    expect(withConversion.speed).toBe(plain.speed);
    expect(withConversion.poisonDps).toBe(plain.poisonDps);
    converted.config.useFrenzyCharges = true;
    expect(calculateBuild(converted).offence.poisonDps / plain.poisonDps).toBeCloseTo(1.24, 2);
  });

  it('PoE 1 recent poison duration requires an explicit recent-poison count', () => {
    const plain = makeBuild('Viper Strike');
    const withRecent = makeBuild('Viper Strike',
      '5% increased Poison Duration for each Poison you have inflicted Recently, up to a maximum of 100%');
    const base = calculateBuild(plain).offence.poisonDps;
    expect(calculateBuild(withRecent).offence.poisonDps).toBe(base);
    withRecent.config.rawInputs = { multiplierPoisonAppliedRecently: 20 };
    expect(calculateBuild(withRecent).offence.poisonDps).toBeGreaterThan(base);
  });
});
