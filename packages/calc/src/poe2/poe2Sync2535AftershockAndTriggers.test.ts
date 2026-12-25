import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { type GemInstance } from '@webpob/core';
import * as ailments from '../ailmentAndDotEngine.js';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);
const gem = (id: string): GemInstance => ({
  gemId: 'poe2_' + id, instanceId: id, enabled: true, level: 20, quality: 0,
});

function setup(ids: string[], customMods = '', index = 1) {
  const b = createEmptyBuild('poe2');
  b.skills = [{ id: 'main', label: 'Main', enabled: true, includeInFullDps: true,
    mainActiveSkillIndex: index, gems: ids.map(gem) }];
  b.mainSkillGroupId = 'main';
  b.config = { ...b.config, customMods, enemyIsBoss: 'None', enemyEvasion: 0, enemyArmour: 0, enemyChaosResist: 0 };
  return b;
}

function slam(id: string, part: number, mods = '', quality = 0, support?: string) {
  const b = setup([id, ...(support ? [support] : [])], '300% increased Attack Speed\n' + mods);
  Object.assign(b.skills[0]!.gems[0]!, { skillPart: part, quality });
  b.items.club = { id: 'club', name: 'Club', baseName: 'Wooden Club', rarity: 'NORMAL',
    quality: 0, slotType: 'Weapon 1', implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', twoHanded: false, attacksPerSecond: 1.45,
      physicalMin: 100, physicalMax: 100, critChance: 5 } };
  b.equipped['Weapon 1'] = 'club';
  const o = calculateBuild(b).offence;
  return o;
}

describe('PoB2 #2535 Slam aftershocks', () => {
  const chance = '25% Surpassing chance for Slam Skills you use yourself to cause an Aftershock';
  it('caps only the Aftershock at four patches per four seconds', () => {
    const impact = slam('earthquake', 1);
    expect(impact.speed).toBe(4.5);
    expect(impact.hitDps / impact.averageHit).toBeCloseTo(4.496124, 4);
    expect(slam('earthquake', 1, chance).hitDps).toBe(impact.hitDps);
    const base = slam('earthquake', 2);
    expect(base.hitDps).toBeGreaterThan(0);
    expect(base.hitDps).toBeCloseTo(base.averageHit, 1);
    const extra = slam('earthquake', 2, chance);
    expect(extra.speed).toBe(impact.speed);
    expect(extra.averageHit).toBe(base.averageHit);
    expect(extra.totalDps).toBeCloseTo(base.hitDps * 1.25, 1);
  });

  it('uses quality, SkillLimit and Detonation Time independently of cooldown uses and duration', () => {
    const base = slam('earthquake', 2).hitDps;
    expect(slam('earthquake', 2, 'Skills have +1 to Limit').hitDps).toBeCloseTo(base * 1.25, 1);
    expect(slam('earthquake', 2, '+1 Cooldown Use').hitDps).toBe(base);
    expect(slam('earthquake', 2, '50% reduced Skill Effect Duration', 20).hitDps).toBeCloseTo(base * 1.5, 1);
    expect(slam('earthquake', 2, '', 0, 'shortfusesupport').hitDps).toBeCloseTo(base / 0.6, 1);
    expect(slam('earthquake', 2, '', 0, 'increaselimitsupport').hitDps).toBeCloseTo(base * 1.25, 1);
  });

  it('stacks Hrimnor and Aftershock II beyond 100% without increasing hit size', () => {
    const base = slam('leapslam', 1);
    const added = slam('leapslam', 1, 'Slam Skills you use yourself cause an additional Aftershock', 0, 'aftershockchancesupporttwo');
    expect(base.hitDps).toBeGreaterThan(0);
    expect(added.hitDps).toBeCloseTo(base.hitDps * 2.35, 1);
    expect(added.averageHit).toBe(base.averageHit);
    expect(slam('leapslam', 1, chance).hitDps).toBeCloseTo(base.hitDps * 1.25, 1);
    const other = slam('perfectstrike', 1);
    expect(slam('perfectstrike', 1, chance).hitDps).toBe(other.hitDps);
    expect(slam('leapslam', 1, '50% Surpassing chance for Empowered Slams to cause an Aftershock').hitDps).toBe(base.hitDps);
  });
});

describe('PoB2 #2923 Curse triggers', () => {
  it.each(['Skills have +1 to Limit', '+1 to Limit for Elemental Skills', 'Storm Skills have +1 to Limit',
    'Fissure Skills have +1 to Limit'])('separates %s from cooldown uses', line => {
    expect(parseModLine(line, 'Item', { game: 'poe2' }).map(m => m.name)).toEqual(['SkillLimit']);
    expect(parseModLine('+1 Cooldown Use', 'Item', { game: 'poe2' }).map(m => m.name)).toEqual(['AdditionalCooldownUses']);
  });

  function doom(mode = 'expiration', mods = '', supports: string[] = [], overlaps = 1) {
    const b = setup(['despair', 'imminentdoomsupport', ...supports], mods, 2);
    b.config.rawInputs = { doomBlastSource: mode, curseOverlaps: overlaps };
    if (mode === 'hexblast') b.skills.push({ id: 'hex', label: 'Hexblast', enabled: true, gems: [gem('hexblast')] });
    const o = calculateBuild(b).offence;
    return o;
  }
  it('rounds Despair duration and Hexblast application delay up to 33ms ticks', () => {
    const base = doom();
    expect(base.triggerRate).toBeCloseTo(1 / 3.63, 9);
    expect(base.hitDps).toBeGreaterThan(0);
    expect(base.fullDps).toBeCloseTo(base.hitDps, 1);
    expect(doom('expiration', '50% reduced Skill Effect Duration').fullDps).toBeGreaterThan(base.fullDps!);
    expect(doom('hexblast').triggerRate).toBeCloseTo(1 / (0.7 + 1.518), 9);
  });
  it('uses cast speed and overlaps for replacement, with one removal per ground cast', () => {
    expect(doom('replacement', '', [], 3).triggerRate).toBeCloseTo(3 / 0.7, 9);
    const faster = doom('replacement', '100% increased Cast Speed');
    expect(faster.triggerRate).toBeCloseTo(2 / 0.7, 9);
    expect(faster.fullDps).toBeCloseTo(doom('replacement').fullDps! * 2, 1);
    expect(doom('replacement', '', ['cursedgroundsupport', 'spellcascadesupport'], 3).triggerRate).toBeCloseTo(1 / 0.7, 9);
  });
  it('spawns one frog per active ground every 250ms', () => {
    const b = setup(['despair', 'doedresundoingsupport'], '', 2);
    const o = calculateBuild(b).offence;
    expect(o.triggerRate).toBe(8);
    expect(o.hitDps).toBeGreaterThan(0);
    b.config.customMods = 'Skills have +1 to Limit';
    expect(calculateBuild(b).offence.triggerRate).toBe(12);
    b.config.customMods = '90% reduced Skill Effect Duration';
    expect(calculateBuild(b).offence.triggerRate).toBeCloseTo(0.924 / 0.7 / 0.25, 9);
    b.skills[0]!.gems.push(gem('spellcascadesupport'));
    expect(calculateBuild(b).offence.triggerRate).toBe(8);
    b.skills[0]!.gems[0] = gem('spark');
    expect(calculateBuild(b).offence.hitDps).toBe(0);
  });
});

it('PoB2 #2863 uses 3–4 flat physical damage per full five combined Shield Armour and Evasion', () => {
  const parry = (armour: number, evasion: number, baseName = 'Soaring Targe') => {
    const b = setup(['parry']);
    b.items.shield = { id: 'shield', name: 'Shield', baseName, rarity: 'NORMAL', quality: 0,
      slotType: 'Weapon 2', implicits: [], explicits: [], armourStats: { armour, evasion, blockChance: 25 } };
    b.equipped['Weapon 2'] = 'shield';
    const o = calculateBuild(b).offence;
    return o.averageHit;
  };
  const base = parry(20, 20);
  expect(base).toBeGreaterThan(0);
  expect(parry(22, 22)).toBe(base);
  expect(parry(22, 23)).toBeGreaterThan(base);
  // Each endpoint rounds separately after applying the attack multiplier.
  expect(Math.abs(parry(100, 100) - base * 5)).toBeLessThan(2);
  expect(parry(100, 100, 'Desert Buckler')).toBe(parry(100, 100));
});

it.each([[192, 318.5], [292, 486.5]])('uses %i local Evasion for Desert Buckler Parry', (evasion, dps) => {
  const b = setup(['parry']);
  b.config.enemyShocked = false;
  b.items.shield = { id: 'shield', name: 'Desert Buckler', baseName: 'Desert Buckler', rarity: 'NORMAL',
    quality: 0, slotType: 'Weapon 2', implicits: [], explicits: [], armourStats: { evasion, blockChance: 20 } };
  b.equipped['Weapon 2'] = 'shield';
  expect(calculateBuild(b).offence.hitDps).toBe(dps);
});

it('PoB2 #2861 applies one Ignite per 2.5s Flameblast channel', () => {
  const b = setup(['flameblast'], 'Hits always Ignite');
  b.skills[0]!.gems[0]!.stageCount = 10;
  const spy = vi.spyOn(ailments, 'computeAuthenticAilmentAndSkillDots');
  try {
    const o = calculateBuild(b).offence;
    const input = spy.mock.calls[0]![0];
    const ignite = spy.mock.results[0]!.value.ignite;
    expect(o.speed).toBe(4);
    expect(input.speed).toBeCloseTo(0.4, 9);
    expect(ignite.effectiveDurationSec).toBe(5);
    expect(ignite.effectiveChancePct).toBe(100);
    const igniteStackPotential = input.speed * (input.hitChancePct ?? 100) / 100 * (input.hitsPerUse ?? 1) *
      ignite.effectiveDurationSec * ignite.effectiveChancePct / 100;
    expect(igniteStackPotential).toBeCloseTo(ignite.effectiveDurationSec / 2.5, 9);
    // Below one stack, the uncapped potential is directly observable in the engine result.
    spy.mockClear();
    b.config.customMods += '\n80% reduced Ignite Duration';
    calculateBuild(b);
    const short = spy.mock.results[0]!.value.ignite;
    expect(short.effectiveDurationSec).toBe(1);
    expect(short.effectiveStacks).toBeCloseTo(short.effectiveDurationSec / 2.5, 9);
  } finally {
    spy.mockRestore();
  }
});
