import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  setLatestTreeVersion,
  type CompactTreePayload,
} from '@webpob/data';
import {
  buildCanonicalItemText,
  buildCanonicalModLines,
  buildItemViaCanonicalPipeline,
} from '../canonicalItemBuilder.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { parseMaxrollPoe2Planner } from './maxrollPlannerImporter.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const readPublicJson = <T>(fileName: string): T =>
  JSON.parse(
    fs.readFileSync(new URL(`../../../../apps/web/public/data/${fileName}`, import.meta.url), 'utf8'),
  ) as T;

beforeAll(() => {
  registerClassesData('poe2', readPublicJson('poe2-classes.json'));
  registerBaseItems(readPublicJson('poe2-bases.json'));
  registerGemsData('poe2', readPublicJson('poe2-gems.json'));
  registerTreeData(hydrateCompactTree(readPublicJson<CompactTreePayload>('poe2-tree-1_0.json')));
  setLatestTreeVersion('poe2', '1_0');
});

function pickCanonicalSignature(item: Item) {
  return {
    rarity: item.rarity,
    baseName: item.baseName,
    slotType: item.slotType,
    quality: item.quality,
    itemLevel: item.itemLevel,
    sockets: item.sockets,
    socketCount: item.socketCount,
    jewelSocketCount: item.jewelSocketCount,
    filledSocketCount: item.filledSocketCount,
    runes: item.runes,
    catalyst: item.catalyst,
    catalystQuality: item.catalystQuality,
    spiritBase: item.spiritBase,
    charmSlots: item.charmSlots,
    corrupted: item.corrupted,
    doubleCorrupted: item.doubleCorrupted,
    sanctified: item.sanctified,
    mirrored: item.mirrored,
    grantedSkills: item.grantedSkills,
    implicits: item.implicits,
    explicits: item.explicits,
    modLines: item.modLines,
  };
}

describe('canonicalItemBuilder unit invariants', () => {
  it('emits canonical PoB item text with all 6 buckets, flags, headers, and round-trips through parseItemText', () => {
    const spec = {
      game: 'poe2' as const,
      id: 'canon_test_1',
      rarity: 'RARE' as const,
      name: 'Mirrored Sanctified Vest',
      baseName: 'Full Plate',
      slotType: 'Body Armour' as const,
      quality: 20,
      itemLevel: 84,
      levelReq: 72,
      sockets: 'S S J',
      runes: ['Iron Rune', 'Fox Idol'],
      filledSocketCount: 3,
      doubleCorrupted: true,
      sanctified: true,
      mirrored: true,
      enchantMods: ['Allocates Paragon'],
      runeMods: ['Bonded: +40 to maximum Life'],
      implicitMods: ['+15 to maximum Life'],
      fracturedMods: ['+100 to maximum Life'],
      desecratedMods: ['+25 to Strength'],
      mutatedMods: ['+18 to Dexterity'],
      explicitMods: ['+35% to Fire Resistance'],
      craftedMods: ['+20% to Cold Resistance'],
      grantedSkills: [{ name: 'Sigil of Power', level: 18 }],
      localStatsPrecomputed: false,
    };

    const text = buildCanonicalItemText(spec);
    expect(text).toContain('Rarity: RARE');
    expect(text).toContain('Quality: 20');
    expect(text).toContain('Sockets: S S J');
    expect(text).toContain('Rune: Iron Rune');
    expect(text).toContain('Rune: Fox Idol');
    expect(text).toContain('LevelReq: 72');
    expect(text).toContain('ItemLevel: 84');
    expect(text).toContain('Implicits: 4');
    expect(text).toContain('{enchant}Allocates Paragon');
    expect(text).toContain('{rune}Bonded: +40 to maximum Life');
    expect(text).toContain('Grants Skill: Level 18 Sigil of Power');
    expect(text).toContain('{fractured}+100 to maximum Life');
    expect(text).toContain('{desecrated}+25 to Strength');
    expect(text).toContain('{mutated}+18 to Dexterity');
    expect(text).toContain('{crafted}+20% to Cold Resistance');
    expect(text).toContain('Twice Corrupted');
    expect(text).toContain('Sanctified');
    expect(text).toContain('Mirrored');

    const modLines = buildCanonicalModLines(spec);
    expect(modLines).toEqual([
      { line: 'Allocates Paragon', bucket: 'enchant' },
      { line: 'Bonded: +40 to maximum Life', bucket: 'rune', bonded: true },
      { line: '+15 to maximum Life', bucket: 'implicit' },
      { line: 'Grants Skill: Level 18 Sigil of Power', bucket: 'implicit' },
      { line: '+100 to maximum Life', bucket: 'explicit', fractured: true },
      { line: '+25 to Strength', bucket: 'explicit', desecrated: true },
      { line: '+18 to Dexterity', bucket: 'explicit', mutated: true },
      { line: '+35% to Fire Resistance', bucket: 'explicit' },
      { line: '+20% to Cold Resistance', bucket: 'explicit', crafted: true },
    ]);

    const item = buildItemViaCanonicalPipeline(spec);
    expect(item.rawText).toBe(text);
    expect(item.modLines).toEqual(modLines);
    expect(item.jewelSocketCount).toBe(1);
    expect(item.socketCount).toBe(2);
    expect(item.filledSocketCount).toBe(3);
    expect(item.corrupted).toBe(true);
    expect(item.doubleCorrupted).toBe(true);
    expect(item.sanctified).toBe(true);
    expect(item.mirrored).toBe(true);
    expect(item.grantedSkills).toEqual([{ name: 'Sigil of Power', level: 18 }]);
    expect(item.implicits).toEqual([
      'Allocates Paragon',
      'Bonded: +40 to maximum Life',
      '+15 to maximum Life',
      'Grants Skill: Level 18 Sigil of Power',
    ]);
    expect(item.explicits).toEqual([
      '+100 to maximum Life',
      '+25 to Strength',
      '+18 to Dexterity',
      '+35% to Fire Resistance',
      '+20% to Cold Resistance',
    ]);
  });

  it('keeps Sockets: S J idempotent on PoB text round-trip, excludes classRequirement from Implicits: N, and aligns modLines with parsed scaled text', () => {
    const built = buildItemViaCanonicalPipeline({
      game: 'poe2',
      id: 'review_regressions',
      rarity: 'UNIQUE',
      name: 'Roundtrip Relic',
      baseName: 'Full Plate',
      slotType: 'Body Armour',
      quality: 0,
      sockets: 'S J',
      classRequirementMods: ['Requires Class Witch'],
      implicitMods: ['+20 to maximum Life'],
      explicitMods: ['{corruptedRange:0.5}+(10-20) to Strength', '+50 to maximum Mana'],
    });
    expect(built.socketCount).toBe(1);
    expect(built.jewelSocketCount).toBe(1);
    expect(built.implicits).toEqual(['+20 to maximum Life']);
    expect(built.explicits).toContain('+50 to maximum Mana');
    // modLines must reflect parsed interpolated/scaled explicit lines rather than raw unscaled templates
    expect(built.modLines?.some((ml) => ml.line === '+50 to maximum Mana' && ml.bucket === 'explicit')).toBe(true);
    expect(built.modLines?.some((ml) => /\(10-20\)/.test(ml.line))).toBe(false);

    const exported = formatItemToPobText(built, 'poe2');
    const socketLines = exported.split('\n').filter((l) => /^Sockets:/i.test(l));
    expect(socketLines).toEqual(['Sockets: S J']);
    const reparsed = parseItemText(exported, 'review_regressions_rt', 'poe2')!;
    expect(reparsed.socketCount).toBe(1);
    expect(reparsed.jewelSocketCount).toBe(1);
  });
});

describe('3-way cross-importer canonical parity (OAuth Character vs WeGame CN vs Maxroll Planner)', () => {
  it('produces identical canonical item structure, modLines, and rawText across all 3 PoE 2 importers', () => {
    const fromOAuth = parseCharacterJsonToBuild({
      itemsJson: {
        character: {
          name: 'ParityHero',
          class: 'Stormweaver',
          level: 95,
          equipment: [
            {
              id: 'body_p',
              inventoryId: 'BodyArmour',
              name: 'Parity Armour',
              baseType: 'Full Plate',
              frameType: 2,
              ilvl: 84,
              doubleCorrupted: true,
              sanctified: true,
              mirrored: true,
              properties: [{ name: 'Quality', values: [['+20%', 1]] }],
              sockets: [{ group: 0, type: 'rune' }, { group: 1, type: 'rune' }],
              socketedItems: [{ baseType: 'Glacial Rune' }, { baseType: 'Storm Rune' }],
              enchantMods: ['+10 to Dexterity'],
              runeMods: ['+14% to Cold Resistance'],
              implicitMods: ['+15 to maximum Life'],
              fracturedMods: ['+90 to maximum Life'],
              desecratedMods: ['+25 to Strength'],
              mutatedMods: ['+18 to Intelligence'],
              explicitMods: ['+35% to Fire Resistance'],
              craftedMods: ['+20 to maximum Mana'],
            },
            {
              id: 'sceptre_p',
              inventoryId: 'Offhand',
              name: 'Parity Sceptre',
              baseType: 'Rattling Sceptre',
              frameType: 2,
              properties: [{ name: 'Spirit', values: [['150', 1]] }],
              grantedSkills: [{ name: 'Grants Skill', values: [['Level 18 Sigil of Power', 0]] }],
              explicitMods: ['50% increased Spirit', '+20 to Intelligence'],
            },
            {
              id: 'ring_p',
              inventoryId: 'Ring',
              name: 'Parity Ring',
              baseType: 'Gold Ring',
              frameType: 2,
              ilvl: 82,
              properties: [{ name: 'Quality (Lightning Modifiers)', values: [['+20%', 1]] }],
              explicitMods: ['+37% to Lightning Resistance'],
            },
            {
              id: 'belt_p',
              inventoryId: 'Belt',
              name: 'Parity Belt',
              baseType: 'Fine Belt',
              frameType: 2,
              properties: [{ name: 'Charm Slots', values: [['3', 0]] }],
            },
          ],
          skills: [{ baseType: 'Spark' }],
        },
      },
    });

    const fromWeGame = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'ParityHero', level: 95, class_name: 'Stormweaver' } },
      equipments: {
        equipments: [
          {
            id: 'body_p',
            inventoryId: 'BodyArmour',
            name: 'Parity Armour',
            baseType: 'Full Plate',
            frameType: 2,
            ilvl: 84,
            doubleCorrupted: true,
            sanctified: true,
            mirrored: true,
            properties: [{ name: '品質', values: [['+20%', 1]] }],
            sockets: [{ group: 0 }, { group: 1 }],
            socketedItems: [{ baseType: 'Glacial Rune' }, { baseType: 'Storm Rune' }],
            enchantMods: ['+10 敏捷'],
            runeMods: ['+14% 冰霜抗性'],
            implicitMods: ['+15 生命上限'],
            fracturedMods: ['+90 生命上限'],
            desecratedMods: ['+25 力量'],
            mutatedMods: ['+18 智慧'],
            explicitMods: ['+35% 火焰抗性'],
            craftedMods: ['+20 魔力上限'],
          },
          {
            id: 'sceptre_p',
            inventoryId: 'Offhand',
            name: 'Parity Sceptre',
            baseType: 'Rattling Sceptre',
            frameType: 2,
            properties: [{ name: '精魂', type: 25, values: [['150', 1]] }],
            grantedSkills: [{ name: '获得技能', values: [['等级 18 威能法印', 25]] }],
            explicitMods: ['该装备精魂提高 50%', '+20 智慧'],
          },
          {
            id: 'ring_p',
            inventoryId: 'Ring',
            name: 'Parity Ring',
            baseType: 'Gold Ring',
            frameType: 2,
            ilvl: 82,
            properties: [{ name: '[Quality|品质]（[Lightning|闪电]词缀）', values: [['+20%', 1]] }],
            explicitMods: ['+37% 闪电抗性'],
          },
          {
            id: 'belt_p',
            inventoryId: 'Belt',
            name: 'Parity Belt',
            baseType: 'Fine Belt',
            frameType: 2,
            properties: [{ name: '咒符欄', values: [['3', 0]] }],
          },
        ],
      },
      skills: { skills: [{ inventoryId: 'SkillSlots', baseType: 'Spark' }] },
    });

    const fromMaxroll = parseMaxrollPoe2Planner(
      {
        id: 'parity_planner',
        name: 'ParityHero',
        game: 'poe2',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Main',
              class: 'IntFourb',
              ascendancy: 'Sorceress1',
              level: 95,
              equipment: {
                active: 0,
                variants: [
                  {
                    name: 'Set 1',
                    items: { BodyArmour: 'body_p', Offhand: 'sceptre_p', Ring: 'ring_p', Belt: 'belt_p' },
                  },
                ],
              },
              skills: { step: 0, steps: [{ name: 'Main', skills: [] }] },
              passives: { active: 0, variants: [{ name: 'Main', history: [] }] },
            },
          ],
          items: {
            body_p: {
              base: 'Full Plate',
              name: 'Parity Armour',
              rarity: 'rare',
              ilvl: 84,
              quality: 20,
              doubleCorrupted: true,
              sanctified: true,
              mirrored: true,
              sockets: ['Metadata/Items/SoulCores/RuneCold', 'Metadata/Items/SoulCores/RuneLightning'],
              stats: {
                enchant: { additional_dexterity: 10 },
                rune: { 'base_cold_damage_resistance_%': 14 },
                implicit: { base_maximum_life: 15 },
                fractured: { base_maximum_life: 90 },
                desecrated: { additional_strength: 25 },
                mutated: { additional_intelligence: 18 },
                explicit: { 'base_fire_damage_resistance_%': 35 },
                crafted: { base_maximum_mana: 20 },
              },
            },
            sceptre_p: {
              base: 'Rattling Sceptre',
              name: 'Parity Sceptre',
              rarity: 'rare',
              properties: { spirit: 150 },
              grantedSkills: [{ name: 'Sigil of Power', level: 18 }],
              stats: { explicit: { additional_intelligence: 20 } },
            },
            ring_p: {
              base: 'Gold Ring',
              name: 'Parity Ring',
              rarity: 'rare',
              ilvl: 82,
              catalyst: 'Lightning Modifiers',
              catalystQuality: 20,
              stats: { explicit: { 'base_lightning_damage_resistance_%': 37 } },
            },
            belt_p: {
              base: 'Fine Belt',
              name: 'Parity Belt',
              rarity: 'rare',
              properties: { charmSlots: 3 },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: (p) =>
            p === 'Metadata/Items/SoulCores/RuneCold'
              ? 'Glacial Rune'
              : p === 'Metadata/Items/SoulCores/RuneLightning'
                ? 'Storm Rune'
                : p,
        },
      },
    );

    for (const slot of ['Body Armour', 'Weapon 2', 'Ring 1', 'Belt'] as const) {
      const oauthItem = fromOAuth.items[fromOAuth.equipped[slot]!]!;
      const wegameItem = fromWeGame.items[fromWeGame.equipped[slot]!]!;
      const maxrollItem = fromMaxroll.items[fromMaxroll.equipped[slot]!]!;

      expect(oauthItem.rawText, `${slot} OAuth rawText`).toBeTruthy();
      expect(wegameItem.rawText, `${slot} WeGame rawText`).toBeTruthy();
      expect(maxrollItem.rawText, `${slot} Maxroll rawText`).toBeTruthy();

      expect(pickCanonicalSignature(wegameItem), `${slot} WeGame vs OAuth`).toEqual(
        pickCanonicalSignature(oauthItem),
      );
      expect(pickCanonicalSignature(maxrollItem), `${slot} Maxroll vs OAuth`).toEqual(
        pickCanonicalSignature(oauthItem),
      );
      expect(wegameItem.rawText, `${slot} rawText WeGame vs OAuth`).toBe(oauthItem.rawText);
      expect(maxrollItem.rawText, `${slot} rawText Maxroll vs OAuth`).toBe(oauthItem.rawText);
    }

    // Verify lossless XML export & re-import across all 3 builds
    for (const build of [fromOAuth, fromWeGame, fromMaxroll]) {
      const xml = buildToPobXml(build);
      expect(xml).toContain('Twice Corrupted');
      expect(xml).toContain('Sanctified');
      expect(xml).toContain('Mirrored');
      expect(xml).toContain('{desecrated}+25 to Strength');
      expect(xml).toContain('{mutated}+18 to Intelligence');
      expect(xml).toContain('Grants Skill: Level 18 Sigil of Power');
      const restored = xmlToBuild(xml);
      const rtBody = restored.items[restored.equipped['Body Armour']!]!;
      expect(rtBody.doubleCorrupted).toBe(true);
      expect(rtBody.sanctified).toBe(true);
      expect(rtBody.mirrored).toBe(true);
      expect(rtBody.runes).toEqual(['Glacial Rune', 'Storm Rune']);
    }
  });
});
