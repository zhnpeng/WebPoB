import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createEmptyBuild, type CompactUniquesPayload } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';

describe('PoE 2 augment socket variants', () => {
  const parse = (variant: number, header = '') => parseItemText([
    'Rarity: UNIQUE', 'Greymake', 'Brimmed Helm', 'Variant: Pre 0.4.0', 'Variant: Current',
    header, 'Implicits: 0', '+40 to Strength', '{variant:2}Has 4 Augment Sockets',
  ].join('\n'), 'helm', 'poe2', { variant })!;

  it('changes empty inferred sockets from zero to four and back without fixing a header', () => {
    expect([1, 2, 1].map(v => parse(v).socketCount)).toEqual([0, 4, 0]);
    const raw = formatItemToPobText(parse(2), 'poe2');
    expect(raw).not.toContain('Sockets:');
    expect(parseItemText(raw, 'copy', 'poe2')?.socketCount).toBe(4);
    const old = parseItemText(raw, 'copy', 'poe2', { variant: 1 })!;
    expect(old.socketCount).toBe(0);
    expect(parseItemText(formatItemToPobText(old, 'poe2'), 'copy', 'poe2', { variant: 2 })?.socketCount).toBe(4);
  });

  it.each([2, 4])('keeps an explicit %i sockets in either variant', count => {
    const header = 'Sockets: ' + Array(count).fill('S').join(' ');
    for (const variant of [1, 2]) {
      const item = parse(variant, header);
      expect(item.socketCount).toBe(count);
      expect(formatItemToPobText(item, 'poe2')).toContain(header);
    }
  });

  it('recognizes singular socket text on other bases and excludes PoE 1', () => {
    const text = 'Rarity: RARE\nTest\nWyrmbone Staff\nImplicits: 0\nHas 1 Augment Socket';
    expect(parseItemText(text, 'w', 'poe2')?.socketCount).toBe(1);
    expect(parseItemText(text, 'w', 'poe1')?.socketCount).toBeUndefined();
  });
});

describe("Pale Sovereign's Demand", () => {
  const data: CompactUniquesPayload = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8'));
  const jewel = data.uniques.find(u => u.en === "Pale Sovereign's Demand")!;
  const names = jewel.variantNames!;
  const text = (grouped: boolean, ids: number[]) => [
    'Rarity: UNIQUE', jewel.en, jewel.b,
    ...ids.map((id, i) => grouped ? `Selected Variant Group: ${i + 1}=${id}` :
      ['Selected Variant: ', 'Selected Alt Variant: ', 'Selected Alt Variant Two: '][i] + String(id)),
    ...names.map(name => 'Variant: ' + name), 'Limited to: 1',
    ...names.map((name, i) => `{variant:${i + 1}}${grouped ? '{group:' + (i < 19 ? 1 : i < 78 ? 2 : 3) + '}' : ''}${i === 97 ? '' : 'Grants ' + name}`),
  ].join('\n');

  it('keeps the shipped default and the empty third group', () => {
    expect(jewel.variantGroups).toEqual({ 1: 13, 2: 51, 3: 98 });
    expect(names[97]).toBe('No Greater Affinity');
    expect(parseItemText(text(true, [13, 51, 98]), 'j', 'poe2')?.explicits).toEqual(jewel.e);
  });

  it.each([97, 98])('round-trips group 3 selection %i and legacy alt headers', third => {
    const ids = [19, 78, third];
    const explicits = ids.filter(id => id !== 98).map(id => 'Grants ' + names[id - 1]);
    for (const grouped of [true, false]) {
      const item = parseItemText(text(grouped, ids), 'j', 'poe2')!;
      const raw = formatItemToPobText(item, 'poe2');
      expect(raw).toContain('Selected Variant Group: 3=' + third);
      expect(raw).toContain('{variant:98}{group:3}');
      const build = createEmptyBuild('poe2');
      build.items.j = item;
      const shared = Object.values(xmlToBuild(buildToPobXml(build)).items)[0];
      for (const copy of [item, parseItemText(raw, 'copy', 'poe2'), shared]) {
        expect(copy).toMatchObject({ variant: 19, variantAlts: [78, third], explicits });
      }
    }
  });

  it('applies saved XML selections to a grouped template', () => {
    const original = parseItemText(text(true, [13, 51, 98]), 'j', 'poe2')!;
    const item = parseItemText(formatItemToPobText(original, 'poe2'), 'j', 'poe2', { variant: 1, variantAlts: [20, 79] });
    expect(item?.explicits).toEqual([1, 20, 79].map(id => 'Grants ' + names[id - 1]));
  });
});
