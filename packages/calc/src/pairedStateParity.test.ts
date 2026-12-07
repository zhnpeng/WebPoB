import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

interface StatePair {
  id: string;
  fixture: string;
  find: string;
  replace: string;
  modifiedState: 'before' | 'after';
  before: number;
  after: number;
}

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/oracle/paired-state-snapshots.json', import.meta.url), 'utf8')) as {
  snapshots: StatePair[];
};

describe('LuaJIT parity across paired state transitions', () => {
  beforeAll(registerOracleData);

  it.each(fixture.snapshots)('$id', pair => {
    const xml = snapshots.find(snapshot => snapshot.id === pair.fixture)!.xml;
    expect(xml).toContain(pair.find);
    const changedXml = xml.replaceAll(pair.find, pair.replace);
    const original = calculateBuild(xmlToBuild(xml)).offence.hitDps;
    const changed = calculateBuild(xmlToBuild(changedXml)).offence.hitDps;
    const [before, after] = pair.modifiedState === 'before' ? [changed, original] : [original, changed];

    const expectedDelta = pair.after - pair.before;
    const actualDelta = after - before;
    expect(expectedDelta).not.toBe(0);
    expect(Math.abs(before - pair.before)).toBeLessThanOrEqual(pair.before * .01);
    expect(Math.abs(after - pair.after)).toBeLessThanOrEqual(pair.after * .01);
    expect(Math.sign(actualDelta)).toBe(Math.sign(expectedDelta));
    expect(Math.abs(actualDelta - expectedDelta)).toBeLessThanOrEqual(Math.abs(expectedDelta) * .01);
    expect(Math.abs(after / before - pair.after / pair.before)).toBeLessThanOrEqual(pair.after / pair.before * .01);
  });
});
