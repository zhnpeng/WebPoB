import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModFlag, type Mod, type ModTag } from '@webpob/core';
import { parseModLine, parseModLines } from '../modParser.js';
import { applyModTagEval, createEmptyEvalContext, evaluateModTags, type ModEvalContext } from '../modTagEval.js';

type TreeNode = { id: number; en: string; st?: string[] };
const tree = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')) as { nodes: TreeNode[] };
const uniques = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8')) as {
  uniques: { en: string; e: string[] }[];
};
const source = 'Tree: Sync37';
const parse = (line: string): Mod[] => parseModLine(line, source, { game: 'poe2' });
const node = (id: number): TreeNode => {
  const found = tree.nodes.find(n => n.id === id);
  expect(found, `tree node ${id}`).toBeDefined();
  return found!;
};
const line = (id: number, index = 0): string => node(id).st![index]!;
const contract = (name: string, type: Mod['type'], value: Mod['value'], flags = 0, tags?: ModTag[]): Mod => ({
  name, type, value, flags, keywordFlags: 0, source, ...(tags ? { tags } : {}),
});
function value(mod: Mod, patch: Partial<ModEvalContext> = {}): number {
  return applyModTagEval(Number(mod.value), evaluateModTags(mod, { ...createEmptyEvalContext(), ...patch }));
}

describe('PoE 2 Sync #37 real passive wording contracts', () => {
  it.each([57379, 8800, 39190])('retains the hit and melee flags and distance gate for node %i', id => {
    const amount = id === 57379 ? 40 : 15;
    const mods = parse(line(id));
    expect(mods).toEqual([contract('Damage', 'INC', amount, ModFlag.Melee | ModFlag.Hit, [
      { type: 'MultiplierThreshold', var: 'enemyDistance', threshold: 20, upper: true },
    ])]);
    expect(value(mods[0]!, { multipliers: { enemyDistance: 20 } })).toBe(amount);
    expect(value(mods[0]!, { multipliers: { enemyDistance: 21 } })).toBe(0);
    expect(value(mods[0]!, { stats: { EnemyDistance: 21 } })).toBe(0);
  });

  it('scales Viciousness by nearby enemies only within its distance gate', () => {
    const mods = parse(line(65193));
    expect(mods).toEqual([contract('Speed', 'INC', 3, ModFlag.Attack, [
      { type: 'MultiplierThreshold', var: 'enemyDistance', threshold: 20, upper: true },
      { type: 'Multiplier', var: 'NearbyEnemies' },
    ])]);
    expect(value(mods[0]!, { multipliers: { NearbyEnemies: 4, enemyDistance: 20 } })).toBe(12);
    expect(value(mods[0]!, { multipliers: { NearbyEnemies: 4, enemyDistance: 21 } })).toBe(0);
    expect(value(mods[0]!)).toBe(0);
  });

  it('accepts different distances and singular metre wording', () => {
    expect(parse('12% increased Melee Damage with Hits on targets within 1metre')[0]?.tags)
      .toEqual([{ type: 'MultiplierThreshold', var: 'enemyDistance', threshold: 10, upper: true }]);
    expect(parse('2% increased Attack Speed per Enemy within 3 metres')[0]?.tags?.[0])
      .toEqual({ type: 'MultiplierThreshold', var: 'enemyDistance', threshold: 30, upper: true });
  });

  it('parses Sniper in wrapped, joined and split forms and preserves the legacy crit chance rule', () => {
    const expected = [contract('CritMultiplier', 'INC', 50, ModFlag.Bow, [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }])];
    expect(line(11526)).toContain('\n');
    expect(parse(line(11526))).toEqual(expected);
    expect(parse(line(11526).replace(/\s+/g, ' '))).toEqual(expected);
    expect(parseModLines(node(11526).st!, source, { game: 'poe2' })).toEqual(expected);
    expect(parseModLines(line(11526).split('\n'), source, { game: 'poe2' })).toEqual(expected);
    for (const [distance, amount] of [[35, 0], [52.5, 25], [70, 50], [90, 50]]) {
      expect(value(expected[0]!, { stats: { EnemyDistance: distance! } })).toBe(amount);
    }
    expect(parse('Arrows gain Critical Hit Chance as they travel farther, up to\n100% increased Critical Hit Chance after 7 metres'))
      .toEqual([contract('CritChance', 'INC', 100, ModFlag.Bow, [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }])]);
  });

  it('scopes totem limits to melee attacks and ballistas without weapon flags', () => {
    const melee = contract('ActiveTotemLimit', 'BASE', 1, 0, [
      { type: 'SkillType', skillType: 'Melee' }, { type: 'SkillType', skillType: 'Attack' },
    ]);
    const ballista = contract('ActiveBallistaLimit', 'BASE', 1, 0, [{ type: 'SkillType', skillType: 'TotemsAreBallistae' }]);
    expect(parse(line(26339))).toEqual([melee]);
    expect(parse(line(58817))).toEqual([ballista]);
    expect(parse('Attack Skills have +1 to maximum number of Summoned Ballista Totems')).toEqual([ballista]);
    expect(value(melee, { skillTypes: { Melee: true } })).toBe(0);
    expect(value(melee, { skillTypes: { Melee: true, Attack: true } })).toBe(1);
    expect(value(ballista)).toBe(0);
    expect(value(ballista, { skillTypes: { TotemsAreBallistae: true } })).toBe(1);
  });

  it('parses the full Crystallised Immunities node and each bullet with majority conditions', () => {
    const expected = [
      contract('IgniteImmune', 'FLAG', true, 0, [{ type: 'Condition', var: 'MajorityRedSocketedSupports' }]),
      contract('ShockImmune', 'FLAG', true, 0, [{ type: 'Condition', var: 'MajorityGreenSocketedSupports' }]),
      contract('ChillImmune', 'FLAG', true, 0, [{ type: 'Condition', var: 'MajorityBlueSocketedSupports' }]),
    ];
    expect(parse(line(5332))).toEqual(expected);
    expect(parseModLines(node(5332).st!, source, { game: 'poe2' })).toEqual(expected);
    expect(parseModLines(line(5332).split('\n'), source, { game: 'poe2' })).toEqual(expected);
    expect(parse(line(5332).split('\n')[0]!)).toEqual([]);
    for (const [index, bullet] of line(5332).split('\n').slice(1).entries()) {
      expect(parse(bullet)).toEqual([expected[index]]);
      expect(parse(bullet.replace(/^•\s*/, ''))).toEqual([expected[index]]);
      expect(evaluateModTags(expected[index]!, createEmptyEvalContext()).active).toBe(false);
      const condition = ['MajorityRedSocketedSupports', 'MajorityGreenSocketedSupports', 'MajorityBlueSocketedSupports'][index]!;
      expect(evaluateModTags(expected[index]!, { ...createEmptyEvalContext(), conditions: { [condition]: true } }).active).toBe(true);
    }
  });

  it('keeps Climate Change conditional for both targets and Enemies wording', () => {
    const expected = contract('ColdDamageGainAsFire', 'BASE', 25, 0, [{ type: 'Condition', var: 'EnemyFrozen' }]);
    expect(parse(line(4627))).toEqual([expected]);
    expect(parse(line(4627).replace('targets', 'Enemies'))).toEqual([expected]);
    expect(value(expected)).toBe(0);
    expect(value(expected, { conditions: { EnemyFrozen: true } })).toBe(25);
  });
});

describe('PoE 2 Sync #37 total scaling caps and hazard windows', () => {
  it.each([
    [27290, 'AreaOfEffect', 3, ModFlag.Sword, 'EnemyKilledRecently', 30],
    [59263, 'Speed', 2, ModFlag.Attack | ModFlag.Sword, 'EnemyKilledRecently', 20],
    [42032, 'Damage', 10, 0, 'HazardsTriggeredPast8s', 50],
    [1403, 'LifeRegen', 10, 0, 'HazardsTriggeredPast8s', 30],
  ] as const)('caps node %i at the total modifier value', (id, name, amount, flags, counter, cap) => {
    const expected = contract(name, 'INC', amount, flags, [{ type: 'Multiplier', var: counter, limit: cap, limitTotal: true }]);
    expect(parse(line(id))).toEqual([expected]);
    for (const count of [0, 1, 2, 10, 100]) {
      expect(value(expected, { multipliers: { [counter]: count } })).toBe(Math.min(amount * count, cap));
    }
  });

  it('parses Mechanical Genius mana regeneration with the same eight-second total cap', () => {
    const mod = parse(line(1403, 1))[0]!;
    expect(mod).toEqual(contract('ManaRegen', 'INC', 10, 0, [
      { type: 'Multiplier', var: 'HazardsTriggeredPast8s', limit: 30, limitTotal: true },
    ]));
    expect(value(mod, { multipliers: { HazardsTriggeredPast8s: 2 } })).toBe(20);
    expect(value(mod, { multipliers: { HazardsTriggeredPast8s: 4 } })).toBe(30);
  });

  it.each(['last', 'past'])('accepts the %s eight-second hazard wording with either scaling phrase', window => {
    for (const phrase of ['per', 'for each']) {
      expect(parse(`10% increased Damage ${phrase} Hazard triggered in the ${window} 8 seconds, up to 50%`))
        .toEqual(parse(line(42032)));
    }
  });

  it('never aliases the eight-second hazard window to either Recently counter', () => {
    const eightSeconds = parse(line(42032))[0]!;
    const recently = parse('10% increased Damage for each Hazard triggered Recently, up to 50%')[0]!;
    expect(value(eightSeconds, { multipliers: { HazardsTriggeredRecently: 5, HazardTriggeredRecently: 4 } })).toBe(0);
    expect(value(eightSeconds, { multipliers: { HazardsTriggeredPast8s: 2, HazardTriggeredRecently: 4 } })).toBe(20);
    expect(value(recently, { multipliers: { HazardsTriggeredPast8s: 5 } })).toBe(0);
    expect(value(recently, { multipliers: { HazardsTriggeredPast8s: 5, HazardTriggeredRecently: 1 } })).toBe(10);
  });

  it('caps Falcon Technique using Dexterity divided by twenty', () => {
    const expected = contract('Speed', 'INC', 1, ModFlag.Attack, [
      { type: 'PerStat', stat: 'Dex', div: 20, limit: 12, limitTotal: true },
    ]);
    expect(parse(line(31172))).toEqual([expected]);
    for (const [dex, speed] of [[0, 0], [19, 0], [20, 1], [239, 11], [240, 12], [1000, 12]]) {
      expect(value(expected, { stats: { Dex: dex! } })).toBe(speed);
    }
  });

  it('supports capped and uncapped Sword Skills have/deal clauses', () => {
    for (const verb of ['have', 'deal']) {
      for (const [stat, name, flags] of [
        ['Area of Effect', 'AreaOfEffect', ModFlag.Sword], ['Damage', 'Damage', ModFlag.Sword],
        ['Attack Speed', 'Speed', ModFlag.Sword | ModFlag.Attack],
      ] as const) {
        expect(parse(`Sword Skills ${verb} 3% increased ${stat}`)).toEqual([contract(name, 'INC', 3, flags)]);
        expect(parse(`Sword Skills ${verb} 3% increased ${stat} per Enemy killed Recently, up to 30%`)[0]?.tags)
          .toEqual([{ type: 'Multiplier', var: 'EnemyKilledRecently', limit: 30, limitTotal: true }]);
      }
    }
  });

  it('accepts Engineered Blaze with last or past eight seconds and caps its total AoE', () => {
    const mods = parse(line(2814));
    expect(mods).toEqual([contract('AreaOfEffect', 'INC', 4, ModFlag.Attack, [
      { type: 'Multiplier', var: 'EnemyIgnitedRecently', limit: 40, limitTotal: true },
    ])]);
    expect(parse(line(2814).replace('past', 'last'))).toEqual(mods);
    expect(value(mods[0]!, { multipliers: { EnemyIgnitedRecently: 20 } })).toBe(40);
  });
});

describe('PoE 2 Sync #37 movement penalties and skill AoE scopes', () => {
  it.each([16620, 21161, 58088])('uses ActiveBlock skill scope for real shield penalty node %i', id => {
    const raw = node(id).st!.find(s => s.includes('Movement Speed Penalty'))!;
    const mod = parse(raw)[0]!;
    expect(mod).toEqual(contract('MovementSpeedPenalty', 'INC', id === 58088 ? -5 : -10, 0, [{ type: 'SkillType', skillType: 'ActiveBlock' }]));
    expect(value(mod)).toBe(0);
    expect(value(mod, { skillTypes: { ActiveBlock: true } })).toBe(mod.value);
  });

  it.each([
    ['increased', 'INC', 20], ['reduced', 'INC', -20], ['more', 'MORE', 20], ['less', 'MORE', -20],
  ] as const)('preserves the sign and modifier type for %s penalties', (kind, type, amount) => {
    for (const [suffix, tags] of [
      ['while Blocking', [{ type: 'SkillType', skillType: 'ActiveBlock' }]],
      ['while Actively Blocking', [{ type: 'SkillType', skillType: 'ActiveBlock' }]],
      ['while Readied', [{ type: 'Condition', var: 'Readied' }]],
      ['from using Fire Skills while moving', [{ type: 'SkillType', skillType: 'Fire' }]],
      ['from using Cold Skills while moving', [{ type: 'SkillType', skillType: 'Cold' }]],
      ['from using Skills while moving', undefined],
    ] as const) {
      expect(parse(`20% ${kind} Movement Speed Penalty ${suffix}`))
        .toEqual([contract('MovementSpeedPenalty', type, amount, 0, tags ? [...tags] : undefined)]);
    }
  });

  it('checks real Battle Dance, Running Assault and elemental penalty descriptions', () => {
    const lines = tree.nodes.flatMap(n => n.st ?? []).filter(s => /^\d+% (?:increased|reduced|more|less) Movement Speed Penalty from using (?:\w+ )?Skills while moving$/i.test(s));
    expect(lines).toContain('5% increased Movement Speed Penalty from using Skills while moving');
    expect(lines).toContain('40% less Movement Speed Penalty from using Skills while moving');
    for (const raw of lines) {
      const mod = parse(raw)[0]!;
      expect(mod.name).toBe('MovementSpeedPenalty');
      const match = raw.match(/^(\d+)% (increased|reduced|more|less)/i)!;
      expect(mod.type).toBe(/more|less/i.test(match[2]!) ? 'MORE' : 'INC');
      expect(mod.value).toBe(Number(match[1]) * (/reduced|less/i.test(match[2]!) ? -1 : 1));
    }
    const fire = parse('20% reduced Movement Speed Penalty from using Fire Skills while moving')[0]!;
    expect(value(fire, { skillTypes: { Cold: true } })).toBe(0);
    expect(value(fire, { skillTypes: { Fire: true } })).toBe(-20);
  });

  it('retains Quarterstaff attack AoE condition', () => {
    const expected = contract('AreaOfEffect', 'INC', 8, ModFlag.Attack, [{ type: 'Condition', var: 'UsingQuarterstaff' }]);
    expect(parse(line(326))).toEqual([expected]);
    expect(value(expected)).toBe(0);
    expect(value(expected, { conditions: { UsingQuarterstaff: true } })).toBe(8);
  });

  it.each([
    ['increased', 'INC', 12], ['reduced', 'INC', -12], ['more', 'MORE', 12], ['less', 'MORE', -12],
  ] as const)('keeps Attack AoE and minion AoE scopes for %s', (kind, type, amount) => {
    expect(parse(`12% ${kind} Attack Area of Effect`)).toEqual([contract('AreaOfEffect', type, amount, ModFlag.Attack)]);
    for (const nonMinion of [false, true]) {
      const mod = parse(`12% ${kind} Area of Effect of ${nonMinion ? 'non-' : ''}Minion Skills`)[0]!;
      expect(mod).toEqual(contract('AreaOfEffect', type, amount, 0, [
        { type: 'SkillType', skillType: 'Minion', ...(nonMinion ? { neg: true } : {}) },
      ]));
      expect(value(mod, { skillTypes: { Minion: true } })).toBe(nonMinion ? 0 : amount);
      expect(value(mod, { skillTypes: { Attack: true } })).toBe(nonMinion ? amount : 0);
    }
  });
});

describe("PoE 2 Sync #37 Cat O' Nine Tails thorns", () => {
  it('reads the real unique range without adding regular physical damage', () => {
    const unique = uniques.uniques.find(u => u.en === "Cat O' Nine Tails");
    expect(unique).toBeDefined();
    const raw = unique!.e.find(s => s.startsWith('Gain Physical Thorns damage equal to'))!;
    expect(raw).toBe('Gain Physical Thorns damage equal to 8% - 12% of maximum Life');
    expect(parse(raw)).toEqual([
      contract('ThornsPhysicalMin', 'BASE', 1, 0, [{ type: 'PercentStat', stat: 'Life', percent: 8 }]),
      contract('ThornsPhysicalMax', 'BASE', 1, 0, [{ type: 'PercentStat', stat: 'Life', percent: 12 }]),
    ]);
    expect(parse(raw).map(m => value(m, { stats: { Life: 2500 } }))).toEqual([200, 300]);
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'])('supports %s thorns ranges, single values and shapeshift conditions', element => {
    for (const range of [false, true]) {
      for (const conditional of [false, true]) {
        const mods = parse(`Gain ${element} Thorns damage equal to ${range ? '8% - 12%' : '10%'} of maximum Life${conditional ? ' while Shapeshifted' : ''}`);
        expect(mods).toHaveLength(2);
        for (const [i, mod] of mods.entries()) {
          const percent = range ? (i === 0 ? 8 : 12) : 10;
          expect(mod).toEqual(contract(`Thorns${element}${i === 0 ? 'Min' : 'Max'}`, 'BASE', 1, 0, [
            { type: 'PercentStat', stat: 'Life', percent },
            ...(conditional ? [{ type: 'Condition' as const, var: 'Shapeshifted' }] : []),
          ]));
          expect(value(mod, { stats: { Life: 2000 } })).toBe(conditional ? 0 : percent * 20);
          expect(value(mod, { stats: { Life: 2000 }, conditions: { Shapeshifted: true } })).toBe(percent * 20);
          expect(value(mod)).toBe(0);
        }
      }
    }
  });

  it('retains other while conditions and rejects incomplete descriptions', () => {
    expect(parse('Gain Fire Thorns damage equal to 5% of maximum Life while on Low Life')[0]?.tags)
      .toContainEqual({ type: 'Condition', var: 'LowLife' });
    for (const raw of ['Gain Physical Thorns damage equal to 8% - of maximum Life', 'Gain Unknown Thorns damage equal to 10% of maximum Life']) {
      expect(parse(raw)).toEqual([]);
    }
  });
});
