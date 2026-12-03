import { describe, expect, it } from 'vitest';
import { getCleanItemModLines, getDisplayItemModEntries } from '@webpob/core';
import {
  buildToPobXml,
  encodeBuildToPobCode,
  extractModStrings,
  importBuildFromCode,
  parseCharacterJsonToBuild,
} from './index.js';

describe('characterImporter (Tencent CN & GGG PoE 1/2 resilience)', () => {
  it('extractModStrings cleanly unwraps strings, objects, nested arrays, and drops non-string garbage', () => {
    const result = extractModStrings([
      '+85 to maximum Life',
      { description: '+42% to Fire Resistance', values: [['+42%', 0]] },
      { text: '<<set:MS>>+30 to Strength' },
      { mod: '15% increased Attack Speed' },
      { value: '+20% to Chaos Resistance' },
      { values: ['+18 to Dexterity', 999, null] },
      { mods: ['+12% to Cold Resistance', { description: '+10 to Intelligence' }] },
      { stats: ['+5% to all Elemental Resistances'] },
      ['+25 to maximum Mana', { unknownKey: 42 }, false, undefined],
      12345,
      null,
      {},
    ]);

    expect(result).toEqual([
      '+85 to maximum Life',
      '+42% to Fire Resistance',
      '+30 to Strength',
      '15% increased Attack Speed',
      '+20% to Chaos Resistance',
      '+18 to Dexterity',
      '+12% to Cold Resistance',
      '+10 to Intelligence',
      '+5% to all Elemental Resistances',
      '+25 to maximum Mana',
    ]);

    // Also handles single non-array string or object gracefully
    expect(extractModStrings('+60 to maximum Life\n+15% to Lightning Resistance')).toEqual([
      '+60 to maximum Life',
      '+15% to Lightning Resistance',
    ]);
    expect(extractModStrings({ description: '+50 最大生命' })).toEqual(['+50 最大生命']);
    expect(extractModStrings(42)).toEqual([]);
    expect(extractModStrings(null)).toEqual([]);
  });

  it('imports Tencent CN PoE 1 character JSON with object/numeric/non-array mods without crashing serialization', () => {
    const pollutedItemsJson = {
      character: {
        name: 'CN_Test_Hero',
        class: '元素使',
        level: 95,
        league: 'S28',
      },
      items: [
        {
          id: 98765432101234,
          name: '<<set:MS>>测试战甲',
          baseType: 'Vaal Regalia',
          inventoryId: 'BodyArmour',
          frameType: 2,
          properties: [
            { name: '品质', values: [[20, 1]] },
          ],
          enchantMods: { description: 'Life and Mana Modifiers have 8% increased effect' },
          implicitMods: [
            { description: '+24 最大生命' },
            null,
            123,
            { unexpected: 'ignored' },
          ],
          fracturedMods: ['+110 to maximum Life'],
          explicitMods: [
            '+45% to Fire Resistance',
            { description: '+38% 冰霜抗性', values: [['+38%', 0]] },
            { text: '+30 力量' },
            { values: ['+25 智慧', 42] },
            ['+18% 混沌抗性', null, { empty: true }],
            999,
            false,
          ],
          craftedMods: '+22% to Lightning Resistance',
          socketedItems: [
            {
              baseType: 'Arc',
              properties: [
                { name: '等级', values: [[21, 0]] },
                { name: '品质', values: [[20, 1]] },
              ],
            },
            {
              baseType: 'Spell Echo Support',
              support: true,
              properties: [
                { name: 'Level', values: [['20 (Max)', 0]] },
                { name: 'Quality', values: [['+20%', 1]] },
              ],
            },
            null,
          ],
        },
        {
          id: 'flask_001',
          name: '',
          typeLine: 'Quicksilver Flask',
          inventoryId: 'Flask',
          x: 0,
          frameType: 1,
          utilityMods: [{ description: '40% increased Movement Speed' }],
          explicitMods: [{ description: '14% increased Movement Speed during Effect' }],
        },
      ],
    };

    const passivesJson = {
      hashes: [54447, '57264', null, 'not-a-number'],
      hashes_ex: [37569],
    };

    const build = parseCharacterJsonToBuild({
      game: 'poe1',
      passivesJson: JSON.stringify(passivesJson),
      itemsJson: JSON.stringify(pollutedItemsJson),
    });

    expect(build.game).toBe('poe1');
    expect(build.classId).toBe('Witch');
    expect(build.ascendancyId).toBe('Elementalist');
    expect(build.level).toBe(95);

    const bodyId = build.equipped['Body Armour'];
    expect(bodyId).toBeTruthy();
    const bodyItem = build.items[bodyId!]!;
    expect(bodyItem.quality).toBe(20);
    expect(bodyItem.implicits.every((m) => typeof m === 'string')).toBe(true);
    expect(bodyItem.explicits.every((m) => typeof m === 'string')).toBe(true);
    expect(bodyItem.implicits).toEqual([
      'Life and Mana Modifiers have 8% increased effect',
      '+24 最大生命',
    ]);
    expect(bodyItem.explicits).toContain('+110 to maximum Life');
    expect(bodyItem.explicits).toContain('+45% to Fire Resistance');
    expect(bodyItem.explicits).toContain('+38% 冰霜抗性');
    expect(bodyItem.explicits).toContain('+30 力量');
    expect(bodyItem.explicits).toContain('+25 智慧');
    expect(bodyItem.explicits).toContain('+18% 混沌抗性');
    expect(bodyItem.explicits).toContain('+22% to Lightning Resistance');

    // Socketed gems parsed with numeric CN property values
    expect(build.skills.length).toBeGreaterThanOrEqual(1);
    const bodySkillGroup = build.skills.find((sg) => sg.slot === 'Body Armour');
    expect(bodySkillGroup?.gems[0]?.level).toBe(21);
    expect(bodySkillGroup?.gems[0]?.quality).toBe(20);

    // Core regression: ImportExportTab shareCode / xmlPreview rendering must never throw
    // `TypeError: w.match is not a function`
    const xml = buildToPobXml(build);
    expect(xml).toContain('Vaal Regalia');
    expect(xml).toContain('+110 to maximum Life');

    const code = encodeBuildToPobCode(build);
    expect(code.length).toBeGreaterThan(20);

    const roundTripped = importBuildFromCode(code).build;
    const rtBodyId = roundTripped.equipped['Body Armour'];
    expect(rtBodyId).toBeTruthy();
    const cleanLines = getCleanItemModLines(roundTripped.items[rtBodyId!]);
    expect(cleanLines.some((line) => line.includes('+110 to maximum Life'))).toBe(true);
    expect(getDisplayItemModEntries(roundTripped.items[rtBodyId!]!.explicits).length).toBeGreaterThan(0);
  });

  it('matches Traditional Chinese (zh-TW) class and ascendancy names including zhTw overlay labels', async () => {
    const { getClassesForGame } = await import('@webpob/data');
    // 1. Direct Traditional Chinese ascendancy via Simplified fallback (`死靈師` -> Necromancer)
    const necroBuild = parseCharacterJsonToBuild({
      game: 'poe1',
      itemsJson: JSON.stringify({
        character: { name: 'TW_Necro', class: '死靈師', level: 92 },
        items: [],
      }),
    });
    expect(necroBuild.classId).toBe('Witch');
    expect(necroBuild.ascendancyId).toBe('Necromancer');

    // 2. Taiwan-specific zhTw overlay label (e.g. `秘術家` vs custom `zhTw` override)
    const classes = getClassesForGame('poe1');
    const ranger = classes.find((c) => c.id === 'Ranger')!;
    const pathfinder = ranger.ascendancies.find((a) => a.id === 'Pathfinder')!;
    const prevZhTw = pathfinder.name.zhTw;
    pathfinder.name.zhTw = '藥俠';
    try {
      const pfBuild = parseCharacterJsonToBuild({
        game: 'poe1',
        itemsJson: JSON.stringify({
          character: { name: 'TW_Pathfinder', class: '藥俠', level: 96 },
          items: [],
        }),
      });
      expect(pfBuild.classId).toBe('Ranger');
      expect(pfBuild.ascendancyId).toBe('Pathfinder');
    } finally {
      pathfinder.name.zhTw = prevZhTw;
    }
  });
});
