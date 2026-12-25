import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { ModFlag, type Item } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { computeAuthenticAilmentAndSkillDots } from '../ailmentAndDotEngine.js';
import { calculateBuild } from '../engine.js';
import { computeJewelEffectScale } from '../jewelAndTreeSetup.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

const parse = (line: string) => parseModLine(line, 'Item', { game: 'poe2' });
const fixture = (id: string) => xmlToBuild(snapshots.find(s => s.id === id)!.xml);
const ring = (...lines: string[]) => parseItemText([
  'Rarity: RARE', 'Test Ring', 'Gold Ring', ...lines,
].join('\n'), 'ring', 'poe2')!;

describe('Cultivated Vaal modifiers (#64)', () => {
  it.each(['', ' of your'])('evaluates minion damage and crit per 100%s maximum Life on the summon', wording => {
    const build = fixture('poe2_cultivated_adorned_rathpith');
    const focus = build.items[build.equipped['Weapon 2']!]!;
    focus.explicits = focus.explicits.map(line => line.replace('100 maximum', '100' + wording + ' maximum'));
    // LuaJIT f5cddbd1, level 20 Skeletal Sniper. The player has 1187 Life.
    const result = calculateBuild(build);
    expect(result.allies?.[0]?.life).toBe(1369);
    expect(result.offence.critChance).toBeCloseTo(5 * (1 + 13 * 0.02));
    build.config.customMods = '+1000 to maximum Life';
    const playerLife = calculateBuild(build);
    expect(playerLife.defence.life).toBeGreaterThan(2000);
    expect(playerLife.offence.totalDps).toBe(result.offence.totalDps);
    build.config.customMods = 'Minions have 20% increased maximum Life';
    const minionLife = calculateBuild(build);
    expect(minionLife.allies?.[0]?.life).toBe(1643);
    expect(minionLife.offence.critChance).toBeCloseTo(5 * (1 + 16 * 0.02));
    expect(minionLife.offence.totalDps).toBeGreaterThan(result.offence.totalDps);
  });

  it('scales Essence Drain DoT and inflicted Decay independently', () => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.skills = [{ id: 'ed', label: 'Essence Drain', enabled: true, mainActiveSkillIndex: 1, skillPart: 2,
      gems: [{ instanceId: 'gem', gemId: 'poe2_essencedrain', level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'ed';
    const base = calculateBuild(build);
    const steps = Math.floor(base.defence.life / 100);
    build.config.customMods = '7% increased Damage over Time per 100 of your maximum Life';
    const dot = calculateBuild(build).offence;
    expect(dot.totalDps).toBeGreaterThan(base.offence.totalDps);
    expect(dot.decayInflictedTotal).toBe(base.offence.decayInflictedTotal);
    build.config.customMods += '\n3% increased Decay inflicted per 100 of your maximum Life';
    const decay = calculateBuild(build).offence;
    expect(decay.decayInflictedTotal).toBeCloseTo(base.offence.decayInflictedTotal! * (1 + steps * 0.03));
  });

  it('scales existing bleed chance and gates poison duration on recent Frenzy consumption', () => {
    const db = new ModDB();
    db.addMods(parseModLines([
      '20% chance to inflict Bleeding on Hit', '50% increased chance to inflict Bleeding',
      '100% chance to Poison on Hit', "35% increased Duration of Poisons you inflict when you've consumed a Frenzy Charge Recently",
    ], 'Item', { game: 'poe2' }));
    const ailments = () => computeAuthenticAilmentAndSkillDots({
      game: 'poe2', skillDb: db, enemyDb: new ModDB(), flags: ModFlag.Attack | ModFlag.Hit,
      baseDamageByType: { Physical: 100 }, speed: 1,
    });
    expect(ailments().bleed.chancePct).toBe(30);
    expect(ailments().poison.effectiveDurationSec).toBe(4);
    db.setCondition('ConsumedFrenzyChargeRecently', true);
    expect(ailments().poison.effectiveDurationSec).toBeCloseTo(5.4);
  });

  it('floors Light Radius changes separately at the 50% roll recognized by CalcOffence.lua', () => {
    const line = 'Increases and Reductions to Light Radius also apply to Area of Effect at 50% of their value';
    const build = fixture('poe2_alloy_ward_resistance');
    build.config.customMods = ['15% increased Light Radius', '3% reduced Light Radius', line].join('\n');
    expect(calculateBuild(build).offence.areaOfEffectMod).toBe(1.05); // floor(7.5) + floor(-1.5)
    expect(parse(line.replace('50%', '38%'))).toEqual([]);
  });

  it('keeps gain as extra Chaos attack-only and preserves the unaffected flags', () => {
    for (const line of ['Attacks Gain 15% of Damage as Extra Chaos Damage', 'Attacks gain 15% of Damage as extra Chaos Damage']) {
      expect(parse(line)).toMatchObject([{ name: 'DamageGainAsChaos', type: 'BASE', value: 15, flags: ModFlag.Attack }]);
    }
    for (const ailment of ['Poison', 'Bleeding']) {
      expect(parse('You are Unaffected by ' + ailment)).toContainEqual(
        expect.objectContaining({ name: 'UnaffectedBy' + ailment, type: 'FLAG', value: true }));
    }
  });

  it.each([' ', '\n{mutated}'])('applies The Adorned only to corrupted jewels of the selected rarity (%j)', join => {
    const build = fixture('poe2_cultivated_adorned_rathpith');
    const source = build.items[build.tree.socketedJewels![25970]!]!;
    const jewel = build.items[build.tree.socketedJewels![60028]!]!;
    const scale = (rarity: Item['rarity'], corrupted = true) => {
      const target = { ...jewel, rarity, corrupted, rawText: undefined };
      return computeJewelEffectScale(target, [source, target], 'poe2').globalScale;
    };
    const lines = (rarity: string) => ('{mutated}25% increased Effect of Jewel Socket Passive Skills' +
      join + 'containing Corrupted ' + rarity + ' Jewels').split('\n');
    source.explicits = lines('Rare');
    expect(scale('RARE')).toBe(1.25);
    expect(scale('MAGIC')).toBe(1);
    expect(scale('UNIQUE')).toBe(1);
    expect(scale('RARE', false)).toBe(1);
    expect(calculateBuild(build).defence.coldResist).toBe(-35);
    source.explicits = lines('Magic');
    expect(scale('MAGIC')).toBe(1.25);
    expect(scale('RARE')).toBe(1);
    expect(calculateBuild(build).defence.coldResist).toBe(-38);
  });

  it("grants the Helmet bonus from a Socketed Soul Core on Atziri's Splendour", () => {
    const build = createEmptyBuild('poe2');
    const body = parseItemText([
      'Rarity: UNIQUE', "Atziri's Splendour", 'Full Plate', 'Sockets: S', 'Rune: Soul Core of Tzamoto',
      'Implicits: 0', '{mutated}This item gains bonuses from Socketed Soul Cores as though it was also a Helmet', 'Corrupted',
    ].join('\n'), 'body', 'poe2')!;
    build.items[body.id] = body;
    build.equipped['Body Armour'] = body.id;
    expect(calculateBuild(build).defence.coldMaxResist).toBe(77);
    body.explicits = [];
    expect(calculateBuild(build).defence.coldMaxResist).toBe(75);
  });
});

describe('Verisium Alloy and Essence equipment (#65)', () => {
  it('grants global ring attack speed and Ward, then activates the gloves only with missing Ward', () => {
    const build = fixture('poe2_alloy_ward_resistance');
    const inputs = build.config.rawInputs!;
    inputs.conditionMissingRunicWard = false;
    const ringId = build.equipped['Ring 1']!;
    delete build.equipped['Ring 1'];
    const base = calculateBuild(build);
    build.equipped['Ring 1'] = ringId;
    const equipped = calculateBuild(build);
    expect(equipped.defence.ward).toBe(49);
    expect(equipped.offence.speed).toBeCloseTo(base.offence.speed * 1.09);
    expect(equipped.offence.totalDps).toBeGreaterThan(base.offence.totalDps);
    for (const condition of ['conditionMissingWard', 'conditionMissingRunicWard', 'conditionLowRunicWard', 'conditionNoRunicWard']) {
      inputs[condition] = true;
      const active = calculateBuild(build);
      expect(active.offence.speed).toBeCloseTo(base.offence.speed * 1.24);
      expect(active.offence.totalDps).toBeGreaterThan(equipped.offence.totalDps);
      inputs[condition] = false;
    }
  });

  it('leaves probabilistic Chain unparsed as in PoB2 f5cddbd1', () => {
    expect(parse('Projectile Attacks have 12% chance to Chain')).toEqual([]);
  });

  const magnitude = '30% increased Explicit Resistance Modifier magnitudes';
  it('keeps a flat workbench item without raw text at its supplied values', () => {
    const item: Item = { id: 'workbench', name: 'Crafted Gold Ring', baseName: 'Gold Ring',
      rarity: 'RARE', slotType: 'Ring 1', quality: 0, implicits: [], localStatsPrecomputed: false,
      explicits: [magnitude, '+34% to Fire Resistance'] };
    expect(resolveItemEffectiveStats(item, 'poe2').globalExplicits).toEqual(item.explicits);
  });

  it.each([magnitude, '30% increased Magnitude of Explicit Resistance Modifiers'])('combines Catalyst quality with %s before truncating', line => {
    expect(parse(line)).toMatchObject([{ name: 'ExplicitResistanceModMagnitude', value: 30 }]);
    const item = ring("Catalyst: Xoph's", 'CatalystQuality: 20', 'Implicits: 1',
      '{tags:resistance,fire}+10% to Fire Resistance', line,
      '{range:0.5}{tags:resistance,fire}+(21-25)% to Fire Resistance',
      '{tags:resistance,fire}-23% to Fire Resistance', '{tags:resistance,cold}+23% to Cold Resistance',
      '{unscalable}{tags:resistance,fire}+15% to Fire Resistance', '+30 to maximum Life');
    const resolved = resolveItemEffectiveStats(item, 'poe2');
    expect(item.explicits[1]).toBe('+27% to Fire Resistance');
    expect(resolved.globalImplicits).toEqual(['+12% to Fire Resistance']);
    expect(resolved.globalExplicits.slice(1)).toEqual([
      '+34% to Fire Resistance', '-34% to Fire Resistance', '+29% to Cold Resistance',
      '+15% to Fire Resistance', '+30 to maximum Life',
    ]);
    expect(resolveItemEffectiveStats(item, 'poe2')).toEqual(resolved);
  });

  it('scales positive and negative resistance stats and tagged maxima without scaling penetration', () => {
    const item = ring('Crafted: true', 'Implicits: 0', magnitude, '+21% to Fire and Cold Resistances',
      '+21% to Lightning Resistance', '-21% to Chaos Resistance', '+21% to all Elemental Resistances',
      '+21% to all Resistances', '{tags:resistance}+4% to Maximum Fire Resistance',
      'Damage Penetrates 21% Fire Resistance');
    expect(resolveItemEffectiveStats(item, 'poe2').globalExplicits.slice(1)).toEqual([
      '+27% to Fire and Cold Resistances', '+27% to Lightning Resistance', '-27% to Chaos Resistance',
      '+27% to all Elemental Resistances', '+27% to all Resistances', '+5% to Maximum Fire Resistance',
      'Damage Penetrates 21% Fire Resistance',
    ]);
  });

  it.each([
    ['{crafted}+23% to Fire Resistance', '+29% to Fire Resistance'],
    ['{mutated}+23% to Fire Resistance', '+29% to Fire Resistance'],
    ['{corruptedRange:1.2}+23% to Fire Resistance', '+36% to Fire Resistance'],
    ['{ Suffix Modifier "of the Dragon" (Tier: 1) — Fire, Resistance }\n+23(21-25)% to Fire Resistance', '+29% to Fire Resistance'],
    ['+29% to Fire Resistance', '+29% to Fire Resistance'],
  ])('uses provenance to avoid scaling flat copies twice (%s)', (raw, expected) => {
    const item = ring('Implicits: 0', magnitude, raw);
    expect(resolveItemEffectiveStats(item, 'poe2').globalExplicits[1]).toBe(expected);
  });
});
