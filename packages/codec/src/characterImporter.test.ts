import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { getCleanItemModLines, getDisplayItemModEntries } from '@webpob/core';
import { registerItemMods } from '@webpob/data';
import {
  buildToPobXml,
  encodeBuildToPobCode,
  extractModStrings,
  fetchCharacterProfileBuildWithDiagnostics,
  importBuildFromCode,
  parseCharacterJsonToBuild,
  parseCharacterJsonToBuildWithDiagnostics,
  reconcileCharacterImportEquipment,
  type GggRawItem,
  xmlToBuild,
} from './index.js';

describe('same-character equipment reconciliation', () => {
  it('updates shared equipment and retains referenced items when the active set changes gear', () => {
    const character = (items: GggRawItem[]) => parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items } });
    const belt = { name: 'Synthetic Harness', baseType: 'Leather Belt', inventoryId: 'Belt', frameType: 2 };
    const existing = character([
      { ...belt, id: 'old-belt', explicitMods: ['+25 to maximum Life'] },
      { id: 'plan-ring', inventoryId: 'Ring', baseType: 'Gold Ring' },
      { id: 'retired', inventoryId: 'Amulet', baseType: 'Amber Amulet' },
    ]);
    existing.itemSets = [
      { id: 'plan', title: 'Planned', equipped: { Belt: 'ggg_old-belt', 'Ring 2': 'ggg_plan-ring' }, weaponSet: 3 },
      { id: 'live', title: 'Live', equipped: existing.equipped, weaponSet: 2 },
    ];
    existing.activeItemSetIndex = 1;
    const incoming = character([
      { ...belt, id: 'new-belt', explicitMods: ['+50 to maximum Life'] },
      { id: 'new-flask', inventoryId: 'Flask', x: 0, baseType: 'Life Flask' },
      { id: 'plan-ring', inventoryId: 'Ring', baseType: 'Ruby Ring' },
    ]);
    const result = reconcileCharacterImportEquipment(incoming, existing);

    expect(result.activeItemSetIndex).toBe(1);
    expect(result.itemSets![0]).toEqual(existing.itemSets[0]);
    expect(result.itemSets![1]).toMatchObject({ id: 'live', title: 'Live', weaponSet: 1, activeFlaskSlots: { 'Flask 1': true } });
    expect(result.equipped).toBe(result.itemSets![1]!.equipped);
    expect(result.equipped.Belt).toBe('ggg_old-belt');
    expect(result.items['ggg_old-belt']?.explicits).toEqual(['+50 to maximum Life']);
    expect(result.items['ggg_plan-ring']?.baseName).toBe('Gold Ring');
    const replacementRing = result.equipped['Ring 1']!;
    expect(replacementRing).not.toBe('ggg_plan-ring');
    expect(result.items[replacementRing]).toMatchObject({ id: replacementRing, baseName: 'Ruby Ring' });
    expect(Object.keys(result.items).sort()).toEqual(['ggg_old-belt', 'ggg_new-flask', 'ggg_plan-ring', replacementRing].sort());
    expect(existing.items['ggg_old-belt']?.explicits).toEqual(['+25 to maximum Life']);
  });
});

describe('characterImporter (Tencent CN & GGG PoE 1/2 resilience)', () => {
  it('imports and round-trips Transcendent Limb implicit tags from official character data', () => {
    registerItemMods(JSON.parse(readFileSync(new URL('../../../apps/web/public/data/poe2-item-mods.json', import.meta.url), 'utf8')));
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items: [{
      id: 'limb-test', frameType: 0, name: '', typeLine: 'Decrepifying Arm', baseType: 'Decrepifying Arm',
      inventoryId: 'IncursionArmLeft', ilvl: 80, implicitMods: ['15% increased Curse Magnitudes'],
      mods: { implicit: [
        { id: 'IncursionLimb', stats: { has_incursion_limb: 1 } },
        { id: 'IncursionArm4', stats: { 'curse_effect_+%': 15 } },
      ] },
    }] } });
    const xml = buildToPobXml(build);
    expect(xml).toContain('{tags:caster,curse}15% increased Curse Magnitudes');
    const equipped = build.equipped as Record<string, string>;
    expect(build.items[equipped['Arm 2']!]?.slotType).toBe('Arm 2');
    for (const imported of [build, xmlToBuild(xml)]) {
      const arm = imported.items[(imported.equipped as Record<string, string>)['Arm 2']!];
      expect(arm).toMatchObject({
        baseName: 'Decrepifying Arm', itemLevel: 80, slotType: 'Arm 2',
        modLines: [{ bucket: 'implicit', line: '15% increased Curse Magnitudes', modTags: ['caster', 'curse'] }],
      });
    }
  });

  it.each([
    ['IncursionArmRight', 'Arm 1'], ['IncursionArmLeft', 'Arm 2'],
    ['IncursionLegRight', 'Leg 1'], ['IncursionLegLeft', 'Leg 2'],
    ['Arm 1', 'Arm 1'], ['Arm 2', 'Arm 2'], ['Leg 1', 'Leg 1'], ['Leg 2', 'Leg 2'],
    ['IncursionArm', 'Arm'], ['IncursionLeg', 'Leg'],
  ] as const)('maps limb inventory %s to %s', (inventoryId, slot) => {
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items: [{
      id: 'limb', inventoryId, baseType: 'Example Limb',
    }] } });
    for (const imported of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(imported.items[imported.equipped[slot]!]?.slotType).toBe(slot);
    }
  });

  it('returns skipped-gem diagnostics through the character fetch API', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => new Response(JSON.stringify(
      input.includes('get-passive-skills') ? {} : { items: [
        { inventoryId: 'BodyArmour', baseType: 'Plate Vest', socketedItems: [
          { baseType: 'Unknown Skill' }, { baseType: 'Arc' },
        ] },
      ] },
    ), { status: 200 })));
    try {
      const { build, skippedGems } = await fetchCharacterProfileBuildWithDiagnostics({
        realm: 'pc', accountName: 'ExampleAccount', characterName: 'ExampleHero',
      });
      expect(build.skills[0]?.gems).toHaveLength(1);
      expect(skippedGems).toEqual([{ name: 'Unknown Skill', kind: 'active', slot: 'Body Armour' }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports unknown OAuth skills once with their orphaned supports and keeps recognized gems', () => {
    const { build, skippedGems } = parseCharacterJsonToBuildWithDiagnostics({ itemsJson: { skills: [
      { baseType: 'Uncut Skill Gem', typeLine: '<<set:MS>>Unknown Skill', socketedItems: [
        { baseType: 'Unknown Orphan Support', support: true },
        { baseType: 'Considered Casting', support: true },
      ] },
      { baseType: 'Uncut Skill Gem', typeLine: 'Spark', socketedItems: [
        { baseType: 'Uncut Support Gem', typeLine: 'Unknown Support', support: true },
        { baseType: 'Considered Casting', support: true },
      ] },
    ] } });
    expect(build.skills).toHaveLength(1);
    expect(build.skills[0]?.gems.map((gem) => gem.gemId)).toEqual(['poe2_spark', 'poe2_sup_considered_casting']);
    expect(skippedGems).toEqual([
      { name: 'Unknown Skill', kind: 'active', skippedSupportCount: 2 },
      { name: 'Unknown Support', kind: 'support', parentSkillName: 'Spark' },
    ]);
    expect(build.notes).toContain('Skipped unrecognized gems (2): Unknown Skill (and 2 socketed supports); Unknown Support.');
    expect(build.notes).not.toContain('Unknown Orphan Support');
  });

  it('imports recognized OAuth gems without diagnostics or a skipped-gem note', () => {
    const { build, skippedGems } = parseCharacterJsonToBuildWithDiagnostics({ itemsJson: { skills: [
      { baseType: 'Spark', socketedItems: [{ baseType: 'Considered Casting', support: true }] },
    ] } });
    expect(skippedGems).toEqual([]);
    expect(build.skills[0]?.gems.map((gem) => gem.gemId)).toEqual(['poe2_spark', 'poe2_sup_considered_casting']);
    expect(build.notes).toBe('Imported from GGG/Tencent Character Profile (Standard).');
  });

  it.each([0, 1])('reports an unknown OAuth active skill with %i socketed supports', (count) => {
    const { build, skippedGems } = parseCharacterJsonToBuildWithDiagnostics({ itemsJson: { skills: [
      { baseType: 'Uncut Spirit Gem', typeLine: 'Unknown Spirit Skill', socketedItems:
        Array.from({ length: count }, () => ({ baseType: 'Unknown Orphan Support', support: true })) },
      { baseType: 'Spark' },
    ] } });
    expect(skippedGems).toEqual([{ name: 'Unknown Spirit Skill', kind: 'active', skippedSupportCount: count }]);
    expect(build.notes).toContain(count === 1 ? 'Unknown Spirit Skill (and 1 socketed support)' : 'Unknown Spirit Skill.');
  });

  it('reports every unmatched legacy socketed gem with its equipment slot and kind', () => {
    const { build, skippedGems } = parseCharacterJsonToBuildWithDiagnostics({ game: 'poe1', itemsJson: { items: [
      { baseType: 'Plate Vest', inventoryId: 'BodyArmour', socketedItems: [
        { baseType: 'Unknown Skill' },
        { baseType: 'Unknown Support', support: true },
        { baseType: 'Arc' },
      ] },
    ] } });
    expect(skippedGems).toEqual([
      { name: 'Unknown Skill', kind: 'active', slot: 'Body Armour' },
      { name: 'Unknown Support', kind: 'support', slot: 'Body Armour' },
    ]);
    expect(build.skills[0]?.gems).toHaveLength(1);
  });
  it.each(['wrapped items JSON', 'bare passives JSON'] as const)(
    'imports and round-trips PoE 2 OAuth data from %s',
    (source) => {
      const character = {
        name: 'ExampleHero',
        class: 'Stormweaver',
        level: 86,
        league: 'Example League',
        passives: {
          hashes: [51000],
          hashes_ex: ['51001'],
          specialisations: { set1: [51002], set2: ['51003'], set3: [51004, '51004'] },
        },
        equipment: [
          { id: 'third-wand', inventoryId: 'Weapon3', baseType: 'Attuned Wand' },
          { id: 'third-focus', inventoryId: 'Offhand3', baseType: 'Expert Plumed Focus' },
          { id: 'wand', inventoryId: 'Weapon', baseType: 'Attuned Wand' },
          { id: 'swap', inventoryId: 'Offhand2', baseType: 'Expert Plumed Focus' },
          { id: 'ring-three', inventoryId: 'Ring3', baseType: 'Breach Ring', explicitMods: ['+35% to Chaos Resistance'] },
          { id: 'life', inventoryId: 'Flask', x: 0, baseType: 'Ultimate Life Flask' },
          { id: 'mana', inventoryId: 'Flask', x: 1, baseType: 'Ultimate Mana Flask' },
          { id: 'charm-one', inventoryId: 'Charms', x: 0, baseType: 'Thawing Charm' },
          { id: 'charm-two', inventoryId: 'Charm', x: 1, baseType: 'Grounding Charm' },
          { id: 'charm-three', inventoryId: 'Flask', x: 4, baseType: 'Dousing Charm' },
          { id: 'charm-four', inventoryId: 'Charms', x: 3, baseType: 'Stone Charm' },
          { id: 'charm-five', inventoryId: 'Charm', x: 4, baseType: 'Silver Charm' },
          { id: 'charm-six', inventoryId: 'Charms', x: 5, baseType: 'Golden Charm' },
        ],
        jewels: [
          {
            id: 'jewel-zero',
            name: 'Storm Shimmer',
            baseType: 'Sapphire',
            inventoryId: 'PassiveJewels',
            frameType: 2,
            x: 0,
            explicitMods: ['12% increased Spell Damage', '+10% to Lightning Resistance'],
          },
        ],
        skills: [{
          baseType: 'Uncut Skill Gem',
          typeLine: 'Spark',
          properties: [
            { name: 'Level', values: [['18', 0]] },
            { name: 'Quality', values: [['+15%', 0]] },
          ],
          socketedItems: [{ baseType: 'Considered Casting Support', support: true }],
        }, { baseType: 'Comet' }],
      };
      const build = parseCharacterJsonToBuild(source === 'wrapped items JSON'
        ? { itemsJson: JSON.stringify({ character }) }
        : { passivesJson: JSON.stringify(character) });
      expect(build).toMatchObject({
        game: 'poe2',
        name: 'ExampleHero',
        classId: 'Sorceress',
        ascendancyId: 'Stormweaver',
        level: 86,
        tree: {
          allocatedNodeIds: expect.arrayContaining([51000, 51001, 26725]),
          weaponSet1NodeIds: [51002],
          weaponSet2NodeIds: [51003],
          weaponSet3NodeIds: [51004],
          socketedJewels: { 26725: 'ggg_jewel-zero' },
        },
        equipped: {
          'Weapon 1': 'ggg_wand',
          'Weapon 1 Set 3': 'ggg_third-wand',
          'Weapon 2 Set 3': 'ggg_third-focus',
          'Weapon 2 Swap': 'ggg_swap',
          'Ring 3': 'ggg_ring-three',
          'Flask 1': 'ggg_life',
          'Flask 2': 'ggg_mana',
          'Charm 1': 'ggg_charm-one',
          'Charm 2': 'ggg_charm-two',
          'Charm 3': 'ggg_charm-three',
          'Charm 4': 'ggg_charm-four',
          'Charm 5': 'ggg_charm-five',
          'Charm 6': 'ggg_charm-six',
        },
      });
      expect(build.tree.allocatedNodeIds).not.toContain(51002);
      expect(build.tree.allocatedNodeIds).not.toContain(51003);
      expect(build.tree.allocatedNodeIds).not.toContain(51004);
      expect(build.items.ggg_wand?.baseName).toBe('Attuned Wand');
      expect(build.items['ggg_ring-three']?.baseName).toBe('Breach Ring');
      expect(build.items['ggg_jewel-zero']?.explicits).toEqual([
        '12% increased Spell Damage',
        '+10% to Lightning Resistance',
      ]);
      expect(build.skills).toHaveLength(2);
      expect(build.skills[0]?.gems).toMatchObject([
        { gemId: 'poe2_spark', level: 18, quality: 15 },
        { gemId: 'poe2_sup_considered_casting' },
      ]);
      expect(build.mainSkillGroupId).toBe(build.skills[0]?.id);

      const xml = buildToPobXml(build);
      expect(xml).toContain('<WeaponSet1 nodes="51002"');
      expect(xml).toContain('<WeaponSet2 nodes="51003"');
      expect(xml).toContain('<WeaponSet3 nodes="51004"');
      expect(xml).toContain('<Slot name="Ring 3"');
      expect(xml).toContain('<Socket nodeId="26725"');
      const { build: decoded } = importBuildFromCode(encodeBuildToPobCode(build));
      expect(decoded).toMatchObject({
        classId: 'Sorceress',
        ascendancyId: 'Stormweaver',
        level: 86,
        tree: {
          allocatedNodeIds: expect.arrayContaining([51000, 51001, 26725]),
          weaponSet1NodeIds: [51002],
          weaponSet2NodeIds: [51003],
          weaponSet3NodeIds: [51004],
        },
      });
      expect(decoded.tree.allocatedNodeIds).not.toContain(51004);
      for (const slot of ['Weapon 1 Set 3', 'Weapon 2 Set 3'] as const) {
        expect(decoded.items[decoded.equipped[slot]!]!.baseName).toBe(build.items[build.equipped[slot]!]!.baseName);
      }
      expect(decoded.skills[0]?.gems).toMatchObject([
        { gemId: 'poe2_spark', level: 18, quality: 15 },
        { gemId: 'poe2_sup_considered_casting' },
      ]);
      expect(decoded.items[decoded.equipped['Ring 3']!]?.baseName).toBe('Breach Ring');
      expect(decoded.items[decoded.equipped['Charm 1']!]?.baseName).toBe('Thawing Charm');
      for (const slot of ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const) {
        expect(build.activeFlaskSlots?.[slot]).toBe(true);
        expect(decoded.activeFlaskSlots?.[slot]).toBe(true);
        expect(decoded.items[decoded.equipped[slot]!]!.baseName)
          .toBe(build.items[build.equipped[slot]!]!.baseName);
      }
      const rtJewelId = decoded.tree.socketedJewels?.[26725];
      expect(rtJewelId).toBeTruthy();
      expect(decoded.items[rtJewelId!]?.baseName).toBe('Sapphire');
      expect(decoded.items[rtJewelId!]?.explicits).toContain('12% increased Spell Damage');
    },
  );

  it.each(['Charms', 'Charm', 'Flask', 'unpositioned charms'] as const)(
    'maps all six PoE 2 charms from %s without accepting a seventh slot',
    (inventory) => {
      const build = parseCharacterJsonToBuild({
        itemsJson: { character: {
          name: 'SixCharmHero', class: 'Stormweaver', level: 80,
          equipment: Array.from({ length: 7 }, (_, index) => ({
            id: `charm-${index + 1}`,
            inventoryId: inventory === 'unpositioned charms' ? 'Charms' : inventory,
            ...(inventory === 'unpositioned charms' ? {} : { x: index + (inventory === 'Flask' ? 2 : 0) }),
            baseType: 'Thawing Charm',
          })),
        } },
      });
      expect(Object.keys(build.equipped)).toHaveLength(6);
      for (const [index, slot] of (['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const).entries()) {
        expect(build.equipped[slot]).toBe(`ggg_charm-${index + 1}`);
        expect(build.activeFlaskSlots?.[slot]).toBe(true);
      }
    },
  );

  it.each([
    ['empty string', { game: 'poe2' as const, itemsJson: '   ' }],
    ['empty object', { game: 'poe2' as const, itemsJson: '{}' }],
    ['empty character wrapper', { game: 'poe2' as const, itemsJson: '{"character":{}}' }],
    ['name-only character wrapper', { game: 'poe2' as const, itemsJson: '{"character":{"name":"PlaceholderOnly"}}' }],
    ['unrecognized class wrapper', { game: 'poe2' as const, itemsJson: '{"character":{"name":"Hero","class":"UnknownClass"}}' }],
    ['equipment with unknown inventoryId only', { game: 'poe2' as const, itemsJson: '{"equipment":[{"inventoryId":"UnknownSlot","baseType":"Attuned Wand"}]}' }],
    ['equipment with inventoryId but no item identity', { game: 'poe2' as const, itemsJson: '{"equipment":[{"inventoryId":"Weapon"}]}' }],
    ['equipment with blank markup-only name', { game: 'poe2' as const, itemsJson: '{"equipment":[{"inventoryId":"Weapon","name":"<<set:MS>>   "}]}' }],
    ['jewel with socket x but no item identity', { game: 'poe2' as const, itemsJson: '{"jewels":[{"inventoryId":"PassiveJewels","x":0}]}' }],
    ['invalid passive hashes (negative, zero, fractional, out-of-range)', { game: 'poe2' as const, itemsJson: '{"passives":{"hashes":[-1,0,1.5,"0","-2","1.5",5000000000]}}' }],
    ['skills with unrecognized gem only', { game: 'poe2' as const, itemsJson: '{"skills":[{"baseType":"Nonexistent Skill"}]}' }],
    ['empty OAuth arrays', { game: 'poe2' as const, itemsJson: '{"character":{"passives":{},"equipment":[],"jewels":[],"skills":[]}}' }],
    ['GGG API rate-limit error', { game: 'poe2' as const, itemsJson: '{"error":{"code":3,"message":"Rate limit exceeded"}}' }],
    ['OAuth string error', { game: 'poe2' as const, itemsJson: '{"error":"invalid_token"}' }],
    ['character nested error', { game: 'poe2' as const, itemsJson: '{"character":{"error":"Forbidden"}}' }],
    ['unrelated JSON object', { game: 'poe2' as const, itemsJson: '{"name":"not-a-character","version":"1.0.0"}' }],
    ['JSON array', { game: 'poe2' as const, itemsJson: '[]' }],
    ['JSON primitive', { game: 'poe2' as const, itemsJson: '"hello"' }],
    ['JSON null', { game: 'poe2' as const, itemsJson: 'null' }],
    ['PoE 1 empty payloads with characterName', { game: 'poe1' as const, characterName: 'TypedName', passivesJson: '{}', itemsJson: '{}' }],
  ])('rejects invalid character JSON payload (%s) before replacing an existing build', (_label, input) => {
    expect(() => parseCharacterJsonToBuild(input)).toThrow();
    expect(() => parseCharacterJsonToBuildWithDiagnostics(input)).toThrow();
  });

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
      '+24 to maximum Life',
    ]);
    expect(bodyItem.explicits).toContain('+110 to maximum Life');
    expect(bodyItem.explicits).toContain('+45% to Fire Resistance');
    expect(bodyItem.explicits).toContain('+38% to Cold Resistance');
    expect(bodyItem.explicits).toContain('+30 to Strength');
    expect(bodyItem.explicits).toContain('+25 to Intelligence');
    expect(bodyItem.explicits).toContain('+18% to Chaos Resistance');
    expect(bodyItem.explicits).toContain('+22% to Lightning Resistance');
    expect(bodyItem.rawText).toContain('{enchant}Life and Mana Modifiers have 8% increased effect');
    expect(bodyItem.rawText).toContain('{fractured}+110 to maximum Life');
    expect(bodyItem.rawText).toContain('{crafted}+22% to Lightning Resistance');
    expect(bodyItem.modLines).toContainEqual({ line: '+110 to maximum Life', bucket: 'explicit', fractured: true });
    expect(bodyItem.modLines).toContainEqual({ line: '+22% to Lightning Resistance', bucket: 'explicit', crafted: true });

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

describe('GGG catalyst quality properties', () => {
  it.each(['poe1', 'poe2'] as const)('separates EN/CN/TW catalyst and plain quality for %s', game => {
    for (const header of ['Quality (Attack Modifiers)', '品质（攻击词缀）', '品質（攻擊詞綴）',
      '<<set:MS>><<set:M>><<set:S>>[Quality|品质]（[Attack|攻击]词缀）']) {
      const build = parseCharacterJsonToBuild({ game, itemsJson: JSON.stringify({
        character: { name: 'ExampleHero', class: game === 'poe2' ? 'Monk' : 'Witch', level: 80 },
        items: [
          { id: 'catalyst', inventoryId: 'Ring', baseType: 'Gold Ring', frameType: 2,
            properties: [{ name: header, values: [['+20%', 1]] }], explicitMods: ['+37% to Lightning Resistance'] },
          ...['Quality', '品质', '品質', '[Quality|品质]'].map((name, i) => ({
            id: 'plain' + i, inventoryId: ['Helm', 'BodyArmour', 'Gloves', 'Boots'][i], baseType: 'Simple Robe',
            properties: [{ name, values: [['+20%', 1]] }],
          })),
        ],
      }) });
      const item = build.items[build.equipped['Ring 1']!]!;
      expect(item).toMatchObject({
        quality: 0,
        catalyst: game === 'poe2' ? 'Reaver' : 'Attack Modifiers',
        catalystQuality: 20,
        explicits: ['+37% to Lightning Resistance'],
      });
      for (const slot of ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const) {
        const plain = build.items[build.equipped[slot]!]!;
        expect(plain.quality).toBe(20);
        expect(plain.catalyst).toBeUndefined();
        expect(plain.catalystQuality).toBeUndefined();
      }
    }
  });

  it.each(['poe1', 'poe2'] as const)('scales imported character enemy defaults for campaign (<68) vs endgame (>=68) in %s', (game) => {
    const campaign = parseCharacterJsonToBuild({
      game,
      itemsJson: JSON.stringify({
        character: { name: 'CampaignHero', class: game === 'poe2' ? 'Monk' : 'Witch', level: 18 },
        items: [],
      }),
    });
    expect(campaign.config.enemyIsBoss).toBe('None');
    expect(campaign.config.enemyLevel).toBe(18);
    expect(campaign.config.enemyFireResist).toBe(0);
    expect(campaign.config.enemyArmour).toBe(game === 'poe2' ? 73 : 147);
    expect(campaign.config.enemyEvasion).toBe(game === 'poe2' ? 144 : 493);

    const endgame = parseCharacterJsonToBuild({
      game,
      itemsJson: JSON.stringify({
        character: { name: 'EndgameHero', class: game === 'poe2' ? 'Monk' : 'Witch', level: 92 },
        items: [],
      }),
    });
    expect(endgame.config.enemyIsBoss).toBe('Guardian');
    expect(endgame.config.enemyLevel).toBe(85);
    expect(endgame.config.enemyFireResist).toBe(game === 'poe2' ? 30 : 40);
  });

  it('imports PoE 2 OAuth equipment socketed runes/idols/jewels, flags, metadata, grantedSkills, CJK normalization, and new slots', () => {
    const build = parseCharacterJsonToBuild({
      itemsJson: {
        character: {
          name: 'Poe2CanonicalHero',
          class: 'Stormweaver',
          level: 94,
          equipment: [
            {
              id: 'body-aug',
              inventoryId: 'BodyArmour',
              name: 'Augment Garb',
              baseType: 'Expert Plumed Focus',
              frameType: 2,
              ilvl: 82,
              doubleCorrupted: true,
              sanctified: true,
              mirrored: true,
              sockets: [{ group: 0, type: 'rune' }, { group: 1, type: 'rune' }, { group: 2, type: 'jewel' }],
              socketedItems: [
                { baseType: '完美钢铁符文' },
                { baseType: 'Fox Idol' },
                {
                  baseType: '翡翠',
                  explicitMods: [{ description: '+12% 闪电抗性', flags: { fractured: true } }],
                },
                { baseType: 'Spark', frameType: 4 },
              ],
              runeMods: ['[ShamanOnlyMods|羁绊]： +40 生命上限'],
              explicitMods: [
                { description: '镶嵌的增幅器物品效果提高 40%' },
                { description: '+25 力量', flags: { desecrated: true } },
                { description: '+18 敏捷', flags: { mutated: true } },
                { description: '+30 生命上限', flags: { crafted: true } },
              ],
            },
            {
              id: 'sceptre-grant',
              inventoryId: 'Offhand',
              name: 'Granted Sceptre',
              baseType: 'Rattling Sceptre',
              frameType: 2,
              properties: [{ name: 'Spirit', values: [['150', 1]] }],
              grantedSkills: [{ name: 'Grants Skill', values: [['Level 18 Sigil of Power', 0]] }],
              explicitMods: ['50% increased Spirit', '+30 to Spirit'],
            },
            {
              id: 'belt-charms',
              inventoryId: 'Belt',
              name: 'Charm Belt',
              baseType: 'Fine Belt',
              frameType: 2,
              properties: [{ name: 'Charm Slots', values: [['3', 0]] }],
            },
            { id: 'arm-item', inventoryId: 'IncursionArm', baseType: 'Example Arm' },
            { id: 'leg-item', inventoryId: 'IncursionLeg', baseType: 'Example Leg' },
            { id: 'chakra-item', inventoryId: 'Chakra', baseType: 'Example Chakra' },
            { id: 'coin-1', inventoryId: 'AssassinCoin1', baseType: "Prospero's Coin" },
            { id: 'coin-2', inventoryId: 'AssassinCoin2', baseType: "Prospero's Coin" },
            { id: 'charm-4', inventoryId: 'Charm4', baseType: 'Stone Charm' },
          ],
          skills: [{ baseType: 'Spark' }],
        },
      },
    });

    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.baseName).toBe('Expert Plumed Focus');
    expect(body.itemLevel).toBe(82);
    expect(body.sockets).toBe('S S J');
    expect(body.socketCount).toBe(2);
    expect(body.jewelSocketCount).toBe(1);
    expect(body.filledSocketCount).toBe(2);
    expect(body.runes).toEqual(['Perfect Iron Rune', 'Fox Idol']);
    expect(body.corrupted).toBe(true);
    expect(body.doubleCorrupted).toBe(true);
    expect(body.sanctified).toBe(true);
    expect(body.mirrored).toBe(true);
    expect(body.implicits).toContain('Bonded: +40 to maximum Life');
    expect(body.explicits).toContain('40% increased effect of Socketed Augment Items');
    expect(body.explicits).toContain('+12% to Lightning Resistance');
    expect(body.explicits).toContain('+25 to Strength');
    expect(body.explicits).toContain('+18 to Dexterity');
    expect(body.explicits).toContain('+30 to maximum Life');
    expect(body.modLines).toContainEqual({ line: 'Bonded: +40 to maximum Life', bucket: 'rune', bonded: true });
    expect(body.modLines).toContainEqual({ line: '+12% to Lightning Resistance', bucket: 'explicit', fractured: true });
    expect(body.modLines).toContainEqual({ line: '+25 to Strength', bucket: 'explicit', desecrated: true });
    expect(body.modLines).toContainEqual({ line: '+18 to Dexterity', bucket: 'explicit', mutated: true });
    expect(body.modLines).toContainEqual({ line: '+30 to maximum Life', bucket: 'explicit', crafted: true });
    expect(body.rawText).toContain('Rune: Perfect Iron Rune');
    expect(body.rawText).toContain('Twice Corrupted');
    expect(body.rawText).toContain('Sanctified');
    expect(body.rawText).toContain('Mirrored');
    // OAuth skill gems come strictly from `character.skills`, not `equipment[].socketedItems`.
    expect(build.skills).toHaveLength(1);

    const sceptre = build.items[build.equipped['Weapon 2']!]!;
    expect(sceptre.spiritBase).toBe(150);
    expect(sceptre.implicits).toContain('+150 to Spirit');
    expect(sceptre.implicits).toContain('Grants Skill: Level 18 Sigil of Power');
    expect(sceptre.grantedSkills).toEqual([{ name: 'Sigil of Power', level: 18 }]);
    expect(sceptre.explicits).not.toContain('+30 to Spirit');

    const belt = build.items[build.equipped.Belt!]!;
    expect(belt.charmSlots).toBe(3);
    expect(belt.rawText).toContain('Charm Slots: 3');

    expect(build.equipped.Arm).toBe('ggg_arm-item');
    expect(build.equipped.Leg).toBe('ggg_leg-item');
    expect((build.equipped as Record<string, string | undefined>).Chakra).toBe('ggg_chakra-item');
    expect(build.equipped["Prospero's Coin 1"]).toBe('ggg_coin-1');
    expect(build.equipped["Prospero's Coin 2"]).toBe('ggg_coin-2');
    expect(build.equipped['Charm 4']).toBe('ggg_charm-4');
  });
});
