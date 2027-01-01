import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { calculateBuild, runCalcSetup } from '../index.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { poe2ManaPerMinute } from './skillPartTiming.js';

const xml = (id: string) => snapshots.find(s => s.id === id)!.xml;
const thunder = xml('poe2_v034_falling_thunder_projectile_5pc_q20');

describe('PoE 2 1.0 skill and defence probes at 1c42e596', () => {
  beforeAll(registerOracleData);

  // Independent LuaJIT mainOutput.TotalDPS with both stat sets and 0/5 charges.
  it.each([
    [1, 0, 0, 28.5675], [1, 0, 20, 28.5675], [1, 5, 0, 28.5675], [1, 5, 20, 28.5675],
    [2, 0, 0, 35.88], [2, 0, 20, 35.88], [2, 5, 0, 250.38], [2, 5, 20, 357.825],
  ] as const)('Falling Thunder part %i, %i charges, Q%i', (part, charges, quality, expected) => {
    const build = xmlToBuild(thunder.replace(/(skillPart|statSetIndex|index)(Calcs)?="2"/g,
      (_, key, suffix) => `${key}${suffix ?? ''}="${part}"`)
      .replace('quality="20"', `quality="${quality}"`)
      .replace('boolean="true"', `boolean="${charges > 0}"`)
      .replace('number="5"', `number="${charges}"`));
    expect(Math.abs(calculateBuild(build).offence.hitDps / expected - 1)).toBeLessThanOrEqual(0.005);
  });

  it('keeps the old per-charge quality coefficient on the historical tree', () => {
    expect(calculateBuild(xmlToBuild(thunder.replace('treeVersion="1_0"', 'treeVersion="0_5"')))
      .offence.hitDps).toBe(322.11);
  });

  it('applies Turtle Charm exactly once and restores full mitigation without it', () => {
    const turtle = xml('poe2_asc_warbringer_turtle_charm_block');
    const db = runCalcSetup(xmlToBuild(turtle)).db;
    expect(db.entriesByPrefix('BlockEffect')[0]?.[1]).toEqual([
      expect.objectContaining({ value: 15, source: 'Tree: Turtle Charm', sourceNodeId: 52068 }),
    ]);
    for (const [source, mitigation, ehp] of [[turtle, 85, 1365.967057],
      [turtle.replace(',52068', ''), 100, 1508.351758]] as const) {
      const d = calculateBuild(xmlToBuild(source)).defence;
      expect(d.blockEffectPct).toBe(mitigation);
      expect(Math.abs(d.effectiveHitPool / ehp - 1)).toBeLessThan(0.005);
    }
  });

  it('uses per-minute metadata before compact cost fallback and charges no upfront mana', () => {
    const gem = getGemById('poe2', 'poe2_resonatingshield')!;
    expect(poe2ManaPerMinute(gem, 20)).toBe(2816);
    expect(poe2ManaPerMinute(gem, 20, { ManaPerMinute: 1800 })).toBe(1800);
    expect(poe2ManaPerMinute(getGemById('poe2', 'poe2_spark')!, 20)).toBeUndefined();
    const build = xmlToBuild(xml('poe2_audit_resonating_shield'));
    const o = calculateBuild(build).offence;
    expect(o.speed).toBe(1.25);
    expect(o.manaCost).toBe(0);
    expect(o.manaPerSecond).toBe(46);
  });
});
