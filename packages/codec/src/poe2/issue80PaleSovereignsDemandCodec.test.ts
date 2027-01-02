import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createEmptyBuild, hydrateCompactTree, registerBaseItems, registerLocaleOverlay, registerTreeData,
  registerUniques, setLatestTreeVersion,
} from '@webpob/data';
import { parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { parseWeGamePoe2BuildWithDiagnostics, type WeGamePoe2Bundle } from './wegameImporter.js';

const name = "Pale Sovereign's Demand";
const socket = 42747;
const jewel = { name, baseName: 'Diamond', rarity: 'UNIQUE' } as const;
const grants = [
  'Grants Lesser Molten Affinity', 'Grants Moderate Marksman Affinity', 'Grants Greater Bewitchment Affinity',
];

beforeAll(() => {
  const read = (file: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
  registerUniques(read('uniques'));
  registerTreeData(hydrateCompactTree(read('tree-1_0')));
  setLatestTreeVersion('poe2', '1_0');
});

describe("Pale Sovereign's Demand imports", () => {
  it.each([
    ['Rarity: Unique', name, 'Diamond', 'Limited to: 1', grants],
    ['稀有度: 传奇', '苍白王谕', '宝钻', '仅限: 1', ['赋予低阶熔火亲和', '赋予中阶神射亲和', '赋予高阶蛊惑亲和']],
    ...['鑽石', '寶鑽'].map(base => [
      '稀有度: 傳奇', '蒼白君主的號令', base, '僅限: 1', ['賦予低階熔火親和', '賦予中階射手親和', '賦予高階巫幻親和'],
    ] as const),
  ] as const)('parses a %s clipboard item named %s on %s', (rarity, title, base, limit, lines) => {
    const item = parseItemText([rarity, title, base, '--------', limit, '--------', ...lines].join('\n'), 'jewel', 'poe2');
    expect(item).toMatchObject({ ...jewel, explicits: grants });
  });

  it('resolves the pre-release English title on a Diamond in both clipboard and PoB XML', () => {
    const title = "Conqueror's Demand";
    const clipboard = ['Rarity: Unique', title, 'Diamond', '--------', 'Limited to: 1', '--------', ...grants].join('\n');
    const pobItem = ['Rarity: UNIQUE', title, 'Diamond', 'Implicits: 0', ...grants].join('\n');
    const xml = `<PathOfBuilding2><Items><Item id="1">${pobItem}</Item></Items></PathOfBuilding2>`;
    expect(parseItemText(clipboard, 'jewel', 'poe2')).toMatchObject({ ...jewel, explicits: grants });
    expect(Object.values(xmlToBuild(xml).items)).toMatchObject([{ ...jewel, explicits: grants }]);
    expect(parseItemText(clipboard.replace('Diamond', 'Sapphire'), 'jewel', 'poe2')?.name).toBe(title);
  });

  it.each([2, 3])('round-trips a socketed jewel with %i Affinity modifiers through PoB XML', count => {
    const explicits = grants.slice(0, count);
    const item = parseItemText(['Rarity: Unique', name, 'Diamond', 'Implicits: 0', ...explicits].join('\n'), 'jewel', 'poe2')!;
    const build = createEmptyBuild('poe2');
    build.items[item.id] = item;
    build.tree.allocatedNodeIds = [socket];
    build.tree.socketedJewels = { [socket]: item.id };

    const restored = xmlToBuild(buildToPobXml(build));
    const id = restored.tree.socketedJewels?.[socket];
    expect(id).toBeDefined();
    expect(restored.items[id!]).toMatchObject({ ...jewel, explicits });
  });

  it('imports all three WeGame Affinities at socket 42747 from the Chayula build', () => {
    const fixture: { bundles: Record<string, WeGamePoe2Bundle> } = JSON.parse(readFileSync(new URL(
      '../../../../fixtures/wegame/poe2-1_0-real-bundles.json', import.meta.url,
    ), 'utf8'));
    const { build } = parseWeGamePoe2BuildWithDiagnostics(fixture.bundles.monk_chayula_1_0!);
    const id = build.tree.socketedJewels?.[socket];
    expect(id).toBeDefined();
    expect(build.items[id!]).toMatchObject({
      ...jewel,
      nameZh: '苍白王谕',
      explicits: ['Grants Lesser Entropy Affinity', 'Grants Moderate Tumble Affinity', 'Grants Greater Entropy Affinity'],
    });
  });

  it('enriches exact native WeGame unique modifiers while preserving imported tags and unmatched rolls', () => {
    const { build } = parseWeGamePoe2BuildWithDiagnostics({ equipments: { equipments: [{
      name: 'Bonemeld', baseType: 'Gold Amulet', inventoryId: 'Amulet', frameType: 3,
      explicitMods: [
        '+1 to Level of all Minion Skills', '{tags:custom}16% increased Rarity of Items found', '+13 to all Attributes',
      ],
    }] } });
    const mods = build.items[build.equipped.Amulet!]?.modLines;
    expect(mods?.map(({ line, modTags }) => [line, modTags])).toEqual([
      ['+1 to Level of all Minion Skills', ['minion', 'gem']],
      ['16% increased Rarity of Items found', ['custom']],
      ['+13 to all Attributes', undefined],
    ]);
  });

  it('preserves every tag on compound {tags:...}{tags:...} prefixes across import and PoB XML round-trip', () => {
    const ring = parseItemText([
      'Rarity: RARE',
      'Compound Band',
      'Gold Ring',
      'Implicits: 0',
      '{tags:life}{tags:attack}+20 to maximum Life',
    ].join('\n'), 'compound_ring', 'poe2')!;
    expect(ring.modLines?.[0]?.modTags).toEqual(['life', 'attack']);

    const build = createEmptyBuild('poe2');
    build.items[ring.id] = ring;
    build.equipped['Ring 1'] = ring.id;
    const restored = xmlToBuild(buildToPobXml(build));
    const restoredRing = restored.items[restored.equipped['Ring 1']!];
    expect(restoredRing?.modLines?.[0]?.modTags).toEqual(['life', 'attack']);
  });
});
