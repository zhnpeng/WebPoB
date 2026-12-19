import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
// Browser modules deliberately stay native ESM so the public command needs no loader.
// @ts-expect-error Native browser-runner module has no declaration file.
import { buildE2eRows, buildViewportSchedule, parseE2eCliOptions } from '../verify-ninja-e2e.mjs';
// @ts-expect-error Native browser-runner module has no declaration file.
import { fixtureXml, pobCode, restoreFixture, LOCALES } from './v1-fixtures.mjs';

describe('PoE 2 1.0 browser regression registration and synthetic fixture guards', () => {
  it('registers every scenario and locale without community fixtures in the default runner', () => {
    const all = buildE2eRows([], parseE2eCliOptions(['--fn-only'], {}));
    const rows = all.filter((row: { id: string }) => row.id.startsWith('fn-poe2-1_0-'));
    expect(rows).toHaveLength(18);
    expect(new Set(rows.map((row: { id: string }) => row.id)).size).toBe(18);
    expect(rows.every((row: { game: string }) => row.game === 'poe2')).toBe(true);
    expect(buildViewportSchedule(rows)).toHaveLength(36);
    for (const scenario of ['restore', 'classes', 'warband', 'skills', 'namespaces', 'buildplanner']) for (const locale of LOCALES) {
      const id = `fn-poe2-1_0-${scenario}-${locale.toLowerCase()}`;
      const options = parseE2eCliOptions(['--game', 'poe2', '--only', id], {});
      expect(buildE2eRows([], options).map((row: { id: string }) => row.id)).toEqual([id]);
      expect(() => parseE2eCliOptions(['--game', 'poe1', '--only', id], {})).toThrow(/Conflicting/);
    }
    expect(buildE2eRows([], parseE2eCliOptions(['--game', 'poe1'], {})).some((row: { id: string }) => row.id.startsWith('fn-poe2-1_0-'))).toBe(false);
    expect(() => parseE2eCliOptions(['--only', 'fn-poe2-1_0-empty'], {})).toThrow(/Unknown/);
    expect(() => parseE2eCliOptions(['--only', ''], {})).toThrow(/requires/);
  });
  it('keeps historical cold fixtures historical and imports current fixtures through compressed PoB XML', () => {
    expect(restoreFixture('0_5').tree.treeVersion).toBe('0_5');
    expect(restoreFixture('1_0').tree.treeVersion).toBe('1_0');
    expect(() => restoreFixture('latest')).toThrow();
    const xml = fixtureXml({ historicalSpec: true, gem: 'Sword Slash' });
    expect(inflateSync(Buffer.from(pobCode(xml), 'base64url')).toString()).toBe(xml);
    expect(xml).toContain('activeSpec="2"');
    expect(xml).toContain('treeVersion="0_5"');
    expect(xml).toContain('treeVersion="1_0"');
    expect(() => pobCode('<PathOfBuilding><Tree/></PathOfBuilding>')).toThrow();
    expect(() => pobCode(xml.replaceAll('treeVersion="1_0"', 'treeVersion="0_5"'))).toThrow();
  });
});
