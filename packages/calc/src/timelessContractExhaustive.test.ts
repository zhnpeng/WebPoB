import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameId, Item, PassiveTreeData } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import { runCalcSetup } from './calcSetup.js';
import {
  evaluateTimelessJewels,
  filterActiveHistoricJewels,
  getConquerorKeystoneSpec,
  parseTimelessJewel,
} from './timelessTreeRuntime.js';
import type { TimelessJewelType } from './timelessRuntimeTypes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDataDir = path.resolve(__dirname, '../../../apps/web/public/data');

interface DataConquerorKeystone {
  jewel: TimelessJewelType;
  conquerorType: string;
  conqueror: string;
  aliases?: string[];
  legacy?: boolean;
  keystoneId: string;
  name: string;
  stats: string[];
}

interface TimelessDataContract {
  game: GameId;
  radius?: number;
  conquerorKeystones: DataConquerorKeystone[];
}

const poe1Contract = JSON.parse(
  fs.readFileSync(path.join(publicDataDir, 'poe1-timeless-jewels.json'), 'utf8'),
) as TimelessDataContract;

const poe2Contract = JSON.parse(
  fs.readFileSync(path.join(publicDataDir, 'poe2-timeless-jewels.json'), 'utf8'),
) as TimelessDataContract;

const poe2TwOverlay = JSON.parse(
  fs.readFileSync(path.join(publicDataDir, 'poe2-i18n-zh-TW.json'), 'utf8'),
) as Record<string, Record<string, string>>;

function buildCanonicalConquerorLine(jewel: TimelessJewelType, conqueror: string, seed = 712): string {
  switch (jewel) {
    case 'Glorious Vanity':
      return `Bathed in the blood of ${seed} sacrificed in the name of ${conqueror}`;
    case 'Lethal Pride':
      return `Commanded leadership over ${seed} warriors under ${conqueror}`;
    case 'Brutal Restraint':
      return `Denoted service of ${seed} dekhara in the akhara of ${conqueror}`;
    case 'Militant Faith':
      return `Carved to glorify ${seed} new faithful converted by High Templar ${conqueror}`;
    case 'Elegant Hubris':
      return `Commissioned ${seed} coins to commemorate ${conqueror}`;
    case 'Heroic Tragedy':
      return `Remembrancing ${seed} songworthy deeds by the line of ${conqueror}`;
    case 'Undying Hate':
      return `Glorifying the defilement of ${seed} souls in tribute to ${conqueror}`;
    case 'Festering Vengeance':
    case 'Extinguishing Grasp':
    case 'Baleful Dominion':
    case 'Destructive Aspiration':
      return `Subjugating ${seed} souls in the thrall of ${conqueror}`;
    case 'Reclaimed Malevolence':
      return `Binding ${seed} souls to phylacteries to sustain ${conqueror}`;
  }
}

function buildFactionConquestLine(jewel: TimelessJewelType): string {
  switch (jewel) {
    case 'Glorious Vanity':
      return 'Passives in radius are Conquered by the Vaal';
    case 'Lethal Pride':
      return 'Passives in radius are Conquered by the Karui';
    case 'Brutal Restraint':
      return 'Passives in radius are Conquered by the Maraketh';
    case 'Militant Faith':
      return 'Passives in radius are Conquered by the Templars';
    case 'Elegant Hubris':
      return 'Passives in radius are Conquered by the Eternal Empire';
    case 'Heroic Tragedy':
      return 'Passives in radius are Conquered by the Kalguur';
    case 'Undying Hate':
    case 'Festering Vengeance':
    case 'Extinguishing Grasp':
    case 'Baleful Dominion':
    case 'Destructive Aspiration':
    case 'Reclaimed Malevolence':
      return 'Passives in radius are Conquered by the Abyss';
  }
}

describe('Exhaustive Dual-Game Timeless Jewel Contract & Trilingual Invariants', () => {
  it('enforces 100% data-contract ↔ runtime keystone name parity and zero silent Mod drops across all 35 PoE 1 & PoE 2 conqueror keystones', () => {
    const syntheticTree = (game: GameId): PassiveTreeData => ({
      game,
      version: `contract-${game}`,
      classStartNodeIds: {},
      nodes: {
        1: { id: 1, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 0, y: 0, adjacent: [2] },
        2: { id: 2, kind: 'keystone', name: { en: 'Base Keystone', zh: '基础基石' }, stats: ['+50 to maximum Life'], x: 200, y: 0, adjacent: [1] },
      },
    });

    for (const [game, contract] of [
      ['poe1', poe1Contract],
      ['poe2', poe2Contract],
    ] as const) {
      const tree = syntheticTree(game);
      for (const entry of contract.conquerorKeystones) {
        const spec = getConquerorKeystoneSpec(entry.jewel, entry.conqueror, game);
        expect(spec, `${game} ${entry.jewel}/${entry.conqueror} missing runtime spec`).not.toBeNull();
        expect(spec!.keystoneName, `${game} ${entry.jewel}/${entry.conqueror} keystoneName`).toBe(entry.name);

        const builtMods = spec!.buildMods(`ContractTest:${game}:${entry.jewel}:${entry.conqueror}`);
        expect(
          builtMods.length,
          `${game} ${entry.jewel}/${entry.conqueror} (${entry.name}) emitted 0 Mods (silent drop!)`,
        ).toBeGreaterThan(0);

        const conquerorLine = buildCanonicalConquerorLine(entry.jewel, entry.conqueror, 712);
        const item: Item = {
          id: `${game}-${entry.jewel}-${entry.conqueror}`,
          name: entry.jewel,
          baseName: 'Timeless Jewel',
          rarity: 'UNIQUE',
          slotType: 'Any',
          quality: 0,
          implicits: [],
          explicits: ['Limited to: 1 Historic', conquerorLine, buildFactionConquestLine(entry.jewel)],
        };
        const parsed = parseTimelessJewel(item, game);
        expect(parsed, `${game} ${entry.jewel}/${entry.conqueror} parseTimelessJewel`).not.toBeNull();
        expect(parsed!.jewelType).toBe(entry.jewel);
        expect(parsed!.conqueror.toLowerCase()).toBe(entry.conqueror.toLowerCase());
        expect(parsed!.keystoneName).toBe(entry.name);
        expect(parsed!.radiusLabel).toBe(game === 'poe2' ? 'Very Large' : 'Large');

        // Verify keystone replacement in evaluateTimelessJewels
        const isPoe1Abyssal =
          game === 'poe1' &&
          ['Festering Vengeance', 'Extinguishing Grasp', 'Baleful Dominion', 'Destructive Aspiration'].includes(
            entry.jewel,
          );
        const evalResult = evaluateTimelessJewels(
          [{ nodeId: 1, jewel: item }],
          tree,
          new Set([1, 2]),
          {
            game,
            lutLookup: isPoe1Abyssal
              ? {
                  affectedNodes: () => [2],
                  lookupNode: () => null,
                }
              : undefined,
          },
        );
        expect(evalResult.replacedKeystones.map((k) => k.keystoneName)).toEqual([entry.name]);
        expect(evalResult.suppressedNodeIds.has(2)).toBe(true);
        expect(evalResult.addedMods.length).toBeGreaterThan(0);
      }
    }

    // Reclaimed Malevolence (Zorath) has no conqueror keystone in PoE 1 and must NEVER suppress allocated keystones!
    const zorathTree: PassiveTreeData = {
      game: 'poe1',
      version: 'contract-zorath',
      classStartNodeIds: {},
      nodes: {
        1: { id: 1, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 0, y: 0, adjacent: [2] },
        2: { id: 2, kind: 'keystone', name: { en: 'Resolute Technique', zh: '坚毅之心' }, stats: ["Your Hits can't be Evaded"], x: 200, y: 0, adjacent: [1] },
      },
    };
    const zorathItem: Item = {
      id: 'zorath-1',
      name: 'Reclaimed Malevolence',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Binding 712 souls to phylacteries to sustain Zorath'],
    };
    const zorathEval = evaluateTimelessJewels([{ nodeId: 1, jewel: zorathItem }], zorathTree, new Set([1, 2]), {
      game: 'poe1',
      lutLookup: { affectedNodes: () => [2], lookupNode: () => null },
    });
    expect(zorathEval.suppressedNodeIds.has(2)).toBe(false);
    expect(zorathEval.replacedKeystones).toEqual([]);
  });

  it('enforces 100% EN / zh-CN / zh-TW (standalone & merged) clipboard import round-trip across every PoE 1 & PoE 2 conqueror', () => {
    const allEntries: Array<{ game: GameId; jewel: TimelessJewelType; conqueror: string; expectedKeystone: string }> = [
      ...poe1Contract.conquerorKeystones.map((e) => ({
        game: 'poe1' as const,
        jewel: e.jewel,
        conqueror: e.conqueror,
        expectedKeystone: e.name,
      })),
      { game: 'poe1', jewel: 'Reclaimed Malevolence', conqueror: 'Zorath', expectedKeystone: '' },
      ...poe2Contract.conquerorKeystones.map((e) => ({
        game: 'poe2' as const,
        jewel: e.jewel,
        conqueror: e.conqueror,
        expectedKeystone: e.name,
      })),
    ];

    for (const { game, jewel, conqueror, expectedKeystone } of allEntries) {
      const enConq = buildCanonicalConquerorLine(jewel, conqueror, 712);
      const enFaction = buildFactionConquestLine(jewel);
      const cnConq = localizeStatLine(enConq, 'zh-CN');
      const twConq = localizeStatLine(enConq, 'zh-TW');
      const cnFaction = localizeStatLine(enFaction, 'zh-CN');
      const twFaction = localizeStatLine(enFaction, 'zh-TW');

      // Localized conqueror lines must contain CJK and zero untranslated Latin words
      expect(cnConq, `zh-CN localize ${game} ${jewel}/${conqueror}`).toMatch(/[\u3400-\u9fff]/);
      expect(cnConq, `zh-CN leak ${game} ${jewel}/${conqueror}`).not.toMatch(/[a-zA-Z]/);
      expect(twConq, `zh-TW localize ${game} ${jewel}/${conqueror}`).toMatch(/[\u3400-\u9fff]/);
      expect(twConq, `zh-TW leak ${game} ${jewel}/${conqueror}`).not.toMatch(/[a-zA-Z]/);

      const rawVariants = [
        // 1. Canonical EN
        ['Rarity: Unique', jewel, 'Timeless Jewel', '--------', 'Limited to: 1 Historic', enConq, enFaction].join('\n'),
        // 2. Standalone zh-CN
        ['稀 有 度: 传奇', jewel, '永恒珠宝', '--------', '仅限：1 历史', cnConq, cnFaction].join('\n'),
        // 3. Merged single-line zh-CN (as seen in CN WeGame / poe2db exports)
        [
          '稀 有 度: 传奇',
          jewel,
          '永恒珠宝',
          '--------',
          '仅限：1 历史',
          `${cnConq} ${cnFaction}${jewel === 'Undying Hate' ? ' 渎灵会使物品不稳定。' : ''}`,
        ].join('\n'),
        // 4. Standalone zh-TW
        ['稀有度: 傳奇', jewel, '永恆珠寶', '--------', '僅限：1 歷史', twConq, twFaction].join('\n'),
      ];

      for (const raw of rawVariants) {
        const parsedItem = parseItemText(raw);
        expect(parsedItem, `parseItemText returned null for ${game} ${jewel}/${conqueror}:\n${raw}`).not.toBeNull();
        const timeless = parseTimelessJewel(parsedItem!, game);
        expect(timeless, `round-trip failed for ${game} ${jewel}/${conqueror}:\n${raw}`).not.toBeNull();
        expect(timeless!.jewelType).toBe(jewel);
        expect(timeless!.conqueror.toLowerCase()).toBe(conqueror.toLowerCase());
        expect(timeless!.seed).toBe(712);
        expect(timeless!.keystoneName).toBe(expectedKeystone);
      }
    }

    // Idiomatic TW client phrasings without spaces around digits (`緬懷712個...血脈值得歌頌的事蹟` & `以712個玷污的靈魂榮耀...之名`)
    const twIdiomaticCases: Array<[string, TimelessJewelType, string]> = [
      ['緬懷712個沃拉娜血脈值得歌頌的事蹟', 'Heroic Tragedy', 'Vorana'],
      ['緬懷712個梅德韋德血脈值得歌頌的事蹟', 'Heroic Tragedy', 'Medved'],
      ['緬懷712個歐羅什血脈值得歌頌的事蹟', 'Heroic Tragedy', 'Olroth'],
      ['以712個玷污的靈魂榮耀阿姆納姆之名', 'Undying Hate', 'Amanamu'],
      ['以712個玷污的靈魂榮耀庫勒馬克之名', 'Undying Hate', 'Kulemak'],
      ['以712個玷污的靈魂榮耀古加爾之名', 'Undying Hate', 'Kurgal'],
      ['以712個玷污的靈魂榮耀特克羅德之名', 'Undying Hate', 'Tecrod'],
      ['以712個玷污的靈魂榮耀烏拉曼之名', 'Undying Hate', 'Ulaman'],
    ];
    for (const [twLine, expectedType, expectedConqueror] of twIdiomaticCases) {
      const item = parseItemText(['稀有度: 傳奇', '永恆珠寶', '--------', '僅限：1 歷史', twLine].join('\n'));
      expect(item, `parseItemText returned null for TW idiomatic: ${twLine}`).not.toBeNull();
      const parsed = parseTimelessJewel(item!, 'poe2');
      expect(parsed, `TW idiomatic failed: ${twLine} -> ${normalizeStatLineToEn(twLine)}`).toMatchObject({
        jewelType: expectedType,
        conqueror: expectedConqueror,
        seed: 712,
      });
    }
  });

  it('enforces zero raw English / [Key|Display] / {0} leaks across all 35 conqueror keystone stat descriptions in zh-CN & zh-TW and verifies TW overlay names', () => {
    for (const [game, contract] of [
      ['poe1', poe1Contract],
      ['poe2', poe2Contract],
    ] as const) {
      for (const entry of contract.conquerorKeystones) {
        for (const statLine of entry.stats) {
          for (const locale of ['zh-CN', 'zh-TW'] as const) {
            const localized = localizeStatLine(statLine, locale);
            expect(localized, `${game} ${entry.jewel}/${entry.conqueror} ${locale}: ${statLine}`).toMatch(/[\u3400-\u9fff]/);
            expect(localized, `${game} ${entry.jewel}/${entry.conqueror} ${locale} ASCII leak: ${statLine}`).not.toMatch(/[a-zA-Z]/);
            expect(localized).not.toMatch(/\{\d+\}/);
            expect(localized).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
          }
        }
      }
    }

    // Verify poe2-i18n-zh-TW.json unique overlay maps Heroic Tragedy & Undying Hate to official TW names
    const twMaps = Object.values(poe2TwOverlay).filter(
      (section) => section && typeof section === 'object' && ('Heroic Tragedy' in section || 'Undying Hate' in section),
    );
    expect(twMaps.length).toBeGreaterThan(0);
    for (const section of twMaps) {
      if ('Heroic Tragedy' in section) expect(section['Heroic Tragedy']).toBe('英雄悲劇');
      if ('Undying Hate' in section) expect(section['Undying Hate']).toBe('不朽恨意');
    }
  });

  it('verifies PoE 2 Heroic Tragedy Very Large (1800px) reaches real 0_5 keystones (#7960 -> 46742, #54127 -> 33369) and enforces dual-game 1-Historic in runCalcSetup', () => {
    const rawPoe2Tree = JSON.parse(
      fs.readFileSync(path.join(publicDataDir, 'poe2-tree-0_5.json'), 'utf8'),
    ) as CompactTreePayload;
    const poe2Tree = hydrateCompactTree(rawPoe2Tree);
    registerTreeData(poe2Tree);

    // Real 0_5 geometry: #7960 -> Elemental Equilibrium (46742) is 1626.04px (> Large 1560px, <= Very Large 1800px)
    // and #54127 -> Vaal Pact (33369) is 1778.07px (> Large 1560px, <= Very Large 1800px)
    for (const [socketId, keystoneId] of [
      [7960, 46742],
      [54127, 33369],
    ] as const) {
      const dist = Math.hypot(
        poe2Tree.nodes[socketId]!.x - poe2Tree.nodes[keystoneId]!.x,
        poe2Tree.nodes[socketId]!.y - poe2Tree.nodes[keystoneId]!.y,
      );
      expect(dist).toBeGreaterThan(1560);
      expect(dist).toBeLessThanOrEqual(1800);

      const workshopHeroic: Item = {
        id: `workshop-ht-${socketId}`,
        name: 'Heroic Tragedy',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [
          'Limited to: 1 Historic',
          'Remembrancing 712 songworthy deeds by the line of Vorana',
          'Passives in radius are Conquered by the Kalguur',
        ],
        rawText: [
          'Rarity: Unique',
          'Heroic Tragedy',
          'Timeless Jewel',
          '--------',
          'Radius: Very Large',
          '--------',
          'Limited to: 1 Historic',
          'Remembrancing 712 songworthy deeds by the line of Vorana',
          'Passives in radius are Conquered by the Kalguur',
        ].join('\n'),
      };

      const evalRes = evaluateTimelessJewels(
        [{ nodeId: socketId, jewel: workshopHeroic }],
        poe2Tree,
        new Set([socketId, keystoneId]),
        { game: 'poe2' },
      );
      expect(evalRes.replacedKeystones.map((k) => k.keystoneName)).toEqual(['Black Scythe Training']);
    }

    // End-to-end 2x Historic in runCalcSetup: 2nd Historic jewel is ignored while non-Historic jewel stays active
    const build = createEmptyBuild('poe2');
    build.tree = {
      ...build.tree,
      treeVersion: '0_5',
      allocatedNodeIds: [7960, 46742, 54127, 33369],
      socketedJewels: {
        7960: 'ht-vorana',
        54127: 'uh-amanamu',
      },
    };
    build.items['ht-vorana'] = {
      id: 'ht-vorana',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Remembrancing 712 songworthy deeds by the line of Vorana'],
    };
    build.items['uh-amanamu'] = {
      id: 'uh-amanamu',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Glorifying the defilement of 712 souls in tribute to Amanamu'],
    };
    const filtered = filterActiveHistoricJewels(
      [
        { nodeId: 7960, jewel: build.items['ht-vorana']! },
        { nodeId: 54127, jewel: build.items['uh-amanamu']! },
      ],
      'poe2',
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.nodeId).toBe(7960);

    const setup = runCalcSetup(build);
    expect(setup.db.flag('BlackScytheTraining')).toBe(true);
    expect(setup.db.flag('SacrificeOfFlesh')).toBe(false);

    // Vaal-bricked Rarity: RARE Timeless Jewel loses Historic and must NEVER consume the 1-Historic slot!
    const brickedRareTimeless: Item = {
      id: 'bricked-rare-timeless',
      name: 'Oblivion Bliss',
      baseName: 'Timeless Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['6% increased maximum Energy Shield', '5% increased Attack Speed'],
      corrupted: true,
    };
    const uniqueHubris: Item = {
      id: 'unique-hubris',
      name: 'Elegant Hubris',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Commissioned 21480 coins to commemorate Caspiro', 'Historic'],
    };
    const afterBricked = filterActiveHistoricJewels(
      [
        { nodeId: 33989, jewel: brickedRareTimeless },
        { nodeId: 36634, jewel: uniqueHubris },
      ],
      'poe1',
    );
    expect(afterBricked).toHaveLength(2);
  });
});
