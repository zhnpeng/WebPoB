import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { createEmptyBuild, type CompactUniquesPayload } from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '../pobCode.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

describe('PoE 2 selectable item XML round-trips', () => {
  const socketNodeId = 38615;
  const seed = 'Glorifying the defilement of 101 souls in tribute to Amanamu';
  const conquest = 'Passives in radius are Conquered by the Abyssals';
  const armour = (value: number) => 'Conquered Small Passive Skills also grant ' + value + '% increased Armour';
  const intelligence = 'Conquered Notable Passive Skills also grant +13 to Intelligence';
  const damage = '12% increased Damage';
  const limit = 'Limited to: 1 Historic';
  const jewelText = (...rows: string[]) => [
    'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1', 'Radius: Very Large',
    limit, 'Implicits: 0', seed, conquest, ...rows,
  ].join('\n');
  const shareJewel = (item: Item) => {
    const build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [socketNodeId];
    build.tree.socketedJewels = { [socketNodeId]: item.id };
    build.items[item.id] = item;
    const shared = importBuildFromCode(encodeBuildToPobCode(build));
    return shared.build.items[shared.build.tree.socketedJewels![socketNodeId]!]!;
  };

  it.each([
    { sourceTag: '{variant:1}', edited: 4, remainingRows: [] },
    { sourceTag: '{variant:1,2}', edited: 3, remainingRows: ['{variant:2}' + armour(4)] },
  ])('keeps both choices when Workshop edits a $sourceTag Timeless modifier', ({ sourceTag, edited, remainingRows }) => {
    const originalRow = sourceTag + armour(4);
    const source = jewelText(originalRow, '{variant:2}' + intelligence, '{variant:2}' + damage);
    const raw = source.replace(originalRow, [...remainingRows, '{variant:1}' + armour(edited)].join('\n'));
    const item = parseItemText(source, 'timeless', 'poe2')!;
    item.rawText = raw;
    item.explicits = [limit, seed, conquest, armour(edited)];
    item.modLines = item.modLines?.map(mod => mod.line === armour(4) ? { ...mod, line: armour(edited) } : mod);
    const restored = shareJewel(item);
    expect(restored).toMatchObject({
      name: 'Undying Hate', baseName: 'Timeless Jewel', variant: 1, explicits: [seed, conquest, armour(edited)],
      rawText: raw,
    });
    expect(parseItemText(restored.rawText!, 'alternate', 'poe2', { variant: 2 })?.explicits)
      .toEqual([seed, conquest, ...(remainingRows.length ? [armour(4)] : []), intelligence, damage]);
  });

  it('preserves grouped version and base selectors while syncing the league', () => {
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'League: Previous',
      'Version: Current', 'Selected Version: 1', 'Variant: One', 'Variant: Two', 'Variant: Three',
      'Selected Variant Group: 1=1', 'Selected Variant Group: 2=3',
      'Base Variant: Original', 'Selected Base Variant: 1', 'Allow Duplicate Variants: true',
      'Implicits: 0', seed, conquest, '{group:1}{variant:1}{desecrated}' + armour(3),
      '{group:1}{variant:2}' + armour(4), '{group:2}{variant:3}{base:1}{version:1}{range:0.5}+(10-20) to maximum Life',
      '{disabled}' + damage,
    ].join('\n');
    const item = parseItemText(raw, 'timeless', 'poe2')!;
    item.league = 'Current';
    const restored = shareJewel(item);
    expect(restored).toMatchObject({
      variant: 1, variantAlts: [3], league: 'Current',
      explicits: [seed, conquest, armour(3), '+15 to maximum Life'],
      rawText: raw.replace('League: Previous\n', '').replace('Implicits: 0', 'League: Current\nImplicits: 0'),
    });
    expect(restored.modLines).toContainEqual({ line: armour(3), bucket: 'explicit', desecrated: true });
  });

  it('normalizes legacy headers and honors the selections saved in XML attributes', () => {
    const raw = jewelText('{variant:1}' + armour(3), '{variant:2}' + armour(4), '{variant:3}' + damage,
      '{variant:4}' + intelligence)
      .replace('Implicits: 0', 'Selected Alt Variant: 3\nSelected Alt Variant 2: 2\nImplicit: 0');
    const variantAlts: number[] = [];
    variantAlts[1] = 4;
    const item = parseItemText(raw, 'timeless', 'poe2', { variant: 2, variantAlts: [3, 4] })!;
    item.variantAlts = variantAlts;
    const restored = shareJewel(item);
    expect(restored.explicits).toEqual([seed, conquest, armour(4), damage, intelligence]);
    expect(restored.rawText).toBe(raw.replace('Variant 2: 2', 'Variant Two: 4').replace('Implicit:', 'Implicits:'));
  });

  it('exports structured explicit edits when the selectable raw text is stale', () => {
    const item = parseItemText(jewelText('{variant:1}' + armour(4), '{variant:2}' + damage), 'timeless', 'poe2')!;
    item.explicits.push(armour(4));
    const restored = shareJewel(item);
    expect(restored.explicits).toEqual([seed, conquest, armour(4), armour(4)]);
    expect(restored.rawText).not.toContain('{variant:2}');
  });

  it('uses the selected base in Desktop PoB item-granted skill sources', () => {
    const raw = [
      'Rarity: UNIQUE', 'Synthetic Maul', 'Fortified Hammer',
      'Base Variant: Original', 'Base Variant: Alternate', 'Selected Base Variant: 2',
      '{base:1}Fortified Hammer', '{base:2}Pointed Maul', 'Implicits: 0',
      'Grants Level 3 Anchor Drop',
    ].join('\n');
    const item = parseItemText(raw, 'maul', 'poe2')!;
    const build = createEmptyBuild('poe2');
    build.items.maul = item;
    build.equipped['Weapon 1'] = item.id;
    build.skills = [{ id: 'anchor', label: 'Anchor Drop', source: 'Item:maul', enabled: true, gems: [] }];
    const restored = importBuildFromCode(encodeBuildToPobCode(build));
    expect(restored.xml).toContain('source="Item:1:Synthetic Maul, Pointed Maul"');
    expect(restored.build.items[restored.build.equipped['Weapon 1']!]!).toMatchObject({ baseName: 'Pointed Maul', rawText: raw });
  });

  it('exports structured quality and provenance edits when the selectable raw text is stale', () => {
    const raw = jewelText('{variant:1}{desecrated}' + armour(4), '{variant:2}' + damage);
    const source = parseItemText(raw, 'timeless', 'poe2')!;
    const withQuality = shareJewel({ ...source, quality: 20 });
    expect(withQuality.quality).toBe(20);
    expect(withQuality.rawText).not.toContain('{variant:2}');

    const modLines = source.modLines!.map(mod => ({ ...mod, desecrated: undefined }));
    const withProvenance = shareJewel({ ...source, modLines });
    expect(withProvenance.explicits).toEqual(source.explicits);
    expect(withProvenance.modLines?.find(mod => mod.line === armour(4))?.desecrated).toBeUndefined();
    expect(withProvenance.rawText).not.toContain('{variant:2}');
  });

  it('does not restore a stale Timeless desecrated override order on share-code export', () => {
    const kingslayer = 'One Conquered Notable Passive Skill becomes Kingslayer';
    const reserve = 'One Conquered Notable Passive Skill becomes Ancient Reserve';
    const raw = jewelText(
      '{variant:1}{desecrated}' + kingslayer,
      '{variant:1}{desecrated}' + reserve,
      '{variant:2}' + damage,
    );
    const source = parseItemText(raw, 'timeless', 'poe2')!;
    const swappedExplicits = [...source.explicits];
    const kIdx = swappedExplicits.indexOf(kingslayer);
    const rIdx = swappedExplicits.indexOf(reserve);
    expect(kIdx).toBeGreaterThanOrEqual(0);
    expect(rIdx).toBeGreaterThan(kIdx);
    [swappedExplicits[kIdx], swappedExplicits[rIdx]] = [swappedExplicits[rIdx]!, swappedExplicits[kIdx]!];
    const swappedModLines = [...source.modLines!];
    const kmIdx = swappedModLines.findIndex(mod => mod.line === kingslayer);
    const rmIdx = swappedModLines.findIndex(mod => mod.line === reserve);
    [swappedModLines[kmIdx], swappedModLines[rmIdx]] = [swappedModLines[rmIdx]!, swappedModLines[kmIdx]!];

    const restored = shareJewel({ ...source, explicits: swappedExplicits, modLines: swappedModLines });
    const restoredOverrides = restored.explicits.filter(line => line.startsWith('One Conquered Notable Passive Skill becomes '));
    expect(restoredOverrides).toEqual([reserve, kingslayer]);
    expect(restored.modLines?.filter(mod => mod.line.startsWith('One Conquered Notable Passive Skill becomes ')).map(mod => mod.line))
      .toEqual([reserve, kingslayer]);
    expect(restored.rawText).not.toContain('{variant:2}');
  });
});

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
  const grants = ['Grants Lesser Elusion Affinity', 'Grants Moderate Anima Affinity', 'Grants Greater Anima Affinity'];

  it.each([
    '获得 低阶闪避亲和获得 中阶灵魄亲和获得 高阶灵魄亲和',
    '賦予次級閃避親和 授予中階靈魄親和獲得 高級靈魄 親和',
    grants.join(''),
    grants.join(' '),
  ])('splits independent grants in XML, clipboard, character and WeGame imports of %s', line => {
    const header = `Rarity: UNIQUE\n${jewel.en}\nDiamond`;
    const xml = `<PathOfBuilding2><Build level="80" className="Shadow" />
      <Items><Item id="17">${header}\nImplicits: 0\n${line}</Item></Items></PathOfBuilding2>`;
    const character = parseCharacterJsonToBuild({
      game: 'poe2', itemsJson: { character: {
        name: 'Synthetic', level: 80, class: 'Shadow',
        jewels: [{ id: 'diamond', inventoryId: 'PassiveJewels', x: 50, frameType: 3,
          name: jewel.en, baseType: 'Diamond', explicitMods: [line] }],
      } },
    });
    const wegame = parseWeGamePoe2Build({
      jewels: { jewel_data: JSON.stringify([{
        socket_id: 'PassiveJewel_50',
        jewel: { id: 'diamond', display_name: '苍白王谕', name: '宝钻', rarity: 3,
          mod_descriptions: [{ type: 0, values: [line] }] },
      }]) },
    });
    for (const item of [
      xmlToBuild(xml).items.imp_item_17,
      parseItemText(`${header}\n--------\n${line}`, 'diamond', 'poe2'),
      character.items.ggg_diamond,
      wegame.items.wg_jewel_diamond,
    ]) {
      expect(item?.explicits).toEqual(grants);
      expect(item?.modLines?.map(m => m.line)).toEqual(grants);
      expect(formatItemToPobText(item!, 'poe2')).toContain(grants.join('\n'));
    }
  });

  it('keeps a modifier following 亲和 separate and preserves the crafted tag on export', () => {
    const item = parseItemText([
      'Rarity: RARE', 'Synthetic Jewel', 'Diamond', 'Implicits: 0', '获得低阶闪避亲和',
      '10% increased Fire Damage', '{crafted}当你镶嵌有一颗蓝玉和一颗翡翠时，击中会使敌人疲惫',
    ].join('\n'), 'diamond', 'poe2')!;
    const crafted = 'Debilitate Enemies on Hit while you have an Emerald and a Sapphire socketed in your tree';
    expect(item.explicits).toEqual([grants[0], '10% increased Fire Damage', crafted]);
    expect(item.modLines?.[2]).toMatchObject({ line: crafted, crafted: true });
    expect(formatItemToPobText(item, 'poe2')).toContain('{crafted}' + crafted);
  });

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
