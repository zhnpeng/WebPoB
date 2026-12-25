import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createEmptyBuild, hydrateCompactTree, registerTimelessJewelData } from '@webpob/data';
import { workshopSeedInput } from '../../components/poe2/Poe2JewelWorkshopModal';
import {
  lookupPoe2TimelessPassiveByName, localizePoe2TimelessStat, resolveActivePoe2TimelessContext,
} from './poe2ConqueredNotables';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)));
function timelessBuild(abyss = false) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.items.timeless = {
    id: 'timeless', name: abyss ? 'Undying Hate' : 'Heroic Tragedy',
    baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [],
    explicits: [abyss ? 'Glorifying the defilement of 79 souls in tribute to Amanamu'
      : 'Remembrancing 100 songworthy deeds by the line of Medved'],
  };
  build.tree.allocatedNodeIds = [38615, 16820];
  build.tree.socketedJewels = { 38615: 'timeless' };
  return build;
}

const official = JSON.parse(readFileSync(new URL('../../../public/data/poe2-timeless-jewels.json', import.meta.url), 'utf8'));
type Row = { id: string; dn: string; dnZh: string; dnZhTw: string; sd: string[] };
const rows = (Object.values(official.legionPassives) as Row[]).filter(row => /^(kalguur|abyss)_/.test(row.id));

it.each([false, true])('matches official names and stats with metadata registered = %s', loaded => {
  registerTimelessJewelData('poe2', loaded ? official : null);
  try {
    expect(rows).toHaveLength(77);
    for (const row of rows) {
      for (const name of [row.dn.toUpperCase(), row.dnZh, row.dnZhTw]) {
        const passive = lookupPoe2TimelessPassiveByName(' ' + name + ' ')!;
        expect(passive).toMatchObject({ en: row.dn, zhCn: row.dnZh, zhTw: row.dnZhTw });
        if (row.dn !== 'Tribute') expect(passive).toMatchObject({ id: row.id, stats: row.sd });
      }
      for (const line of row.sd) {
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const stat = localizePoe2TimelessStat(line, locale);
          expect(stat, line).toMatch(/[\u3400-\u9fff]/);
          expect(stat, line).not.toMatch(/[a-z\[\]|]/i);
          if (line.includes('Tribute')) expect(stat).toContain(locale === 'zh-CN' ? '贡品' : '貢禮');
        }
      }
    }
    expect(lookupPoe2TimelessPassiveByName('Unknown')).toBeUndefined();
    expect(localizePoe2TimelessStat('+5 to [Tribute|Tribute]', 'zh-TW')).toBe('+5 貢禮');
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it.each([false, true])('resolves the 1_0 socket, active allocation order and candidate pool (abyss = %s)', abyss => {
  const build = timelessBuild(abyss);
  const context = resolveActivePoe2TimelessContext(build, tree)!;
  expect(context.socketNodeId).toBe(38615);
  expect(context.parsed).toMatchObject({ conqueror: abyss ? 'Amanamu' : 'Medved', seed: abyss ? 79 : 100, radiusLabel: 'Very Large' });
  expect(context.radiusPx).toBe(1260);
  expect(context.keystones.map(node => node.id)).toEqual([55048]);
  expect(context.notables.map(node => node.id)).toEqual([
    16820, 4091, 11428, 17229, 21784, 23078, 27388, 28267, 35966, 43939, 45632, 45874, 48565, 53030, 53910, 55450, 59433,
  ]);
  expect(context.candidates.map(p => p.id)).toEqual(Array.from({ length: abyss ? 30 : 37 },
    (_, i) => (abyss ? 'abyss_notable_' : 'kalguur_notable') + (i + 1)));
});

it('prunes a disconnected socket when the class root is allocated', () => {
  const build = timelessBuild();
  build.tree.allocatedNodeIds.push(tree.classStartNodeIds[build.classId]!);
  expect(resolveActivePoe2TimelessContext(build, tree)).toBeNull();
});

it.each([
  ['Undying Hate', 79, 30977],
  ['Heroic Tragedy', 100, 8000],
] as const)('uses %s bounds on input and on blur', (kind, min, max) => {
  let value = '';
  const input = workshopSeedInput(value, next => { value = next; }, kind);
  expect(input).toMatchObject({ min, max });
  for (const n of [min - 1, min, max, max + 1]) {
    input.onChange({ currentTarget: { value: String(n) } });
    expect(value).toBe(String(n));
    input.onBlur({ currentTarget: { value } });
    expect(value).toBe(String(Math.max(min, Math.min(max, n))));
  }
});
