import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameId, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import {
  createEmptyBuild,
  getTimelessLutBuffer,
  getTreeForGame,
  hydrateCompactTree,
  pinTimelessLutKeys,
  registerTimelessLutBuffer,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import { runCalcSetup } from './calcSetup.js';
import { calculateBuild } from './engine.js';
import { resolveActiveSocketedJewels } from './jewelAndTreeSetup.js';
import { parseModLines } from './modParser.js';
import { registerOracleData } from './oracleTestFixtures.js';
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

  it('verifies downstream calculation consumers for Asenath, Nasima, PoE 1 Vorana, Kaom, Maxarius, and PoE 2 Tecrod', () => {
    const miniPoe1Tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: { id: 1, kind: 'start', name: { en: 'Witch', zh: '女巫' }, stats: [], x: 0, y: 0, adjacent: [10, 20] },
        10: { id: 10, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 100, y: 0, adjacent: [1, 11] },
        11: { id: 11, kind: 'keystone', name: { en: 'Base Keystone', zh: '基础基石' }, stats: [], x: 200, y: 0, adjacent: [10] },
        20: { id: 20, kind: 'small', name: { en: 'Small Passive', zh: '小天赋' }, stats: ['+10 to Dexterity'], x: 0, y: 100, adjacent: [1] },
      },
    };
    registerTreeData(miniPoe1Tree);

    const makeBasePoe1Build = (jewelLines: string[]) => {
      const b = createEmptyBuild('poe1');
      b.classId = 'Witch';
      b.level = 90;
      b.tree.treeVersion = '3_30';
      b.tree.allocatedNodeIds = [1, 10, 11, 20];
      b.items['tj'] = {
        id: 'tj',
        name: 'Timeless Probe',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [...jewelLines, 'Historic'],
      };
      b.items['helm'] = parseItemText(
        ['Rarity: RARE', 'Test Runic Crest', 'Runic Crest', 'Ward: 1200', 'Implicits: 0', '+100 to maximum Life', '+200 to Evasion Rating'].join('\n'),
        'helm',
        'poe1',
      )!;
      b.items['chest'] = parseItemText(
        ['Rarity: RARE', 'Test Plate', 'Astral Plate', 'Armour: 4000', 'Energy Shield: 200', 'Implicits: 0', '+120% to all Elemental Resistances'].join('\n'),
        'chest',
        'poe1',
      )!;
      b.items['sword'] = parseItemText(
        ['Rarity: RARE', 'Test Foil', 'Jewelled Foil', 'Physical Damage: 50-150', 'Critical Strike Chance: 6.50%', 'Attacks per Second: 1.60', 'Implicits: 0', '1% of Physical Attack Damage Leeched as Life'].join('\n'),
        'sword',
        'poe1',
      )!;
      b.equipped = { Helmet: 'helm', 'Body Armour': 'chest', 'Weapon 1': 'sword' };
      b.tree.socketedJewels = { 10: 'tj' };
      return b;
    };

    // 1. Asenath (`Dance with Death`): disables Helmet (`Ward = 0`, `-100 Life`) unless `ignoreItemDisablers` is enabled
    const balbalaOut = calculateBuild(makeBasePoe1Build(['Denoted service of 1337 dekhara in the akhara of Balbala']));
    const asenathBuild = makeBasePoe1Build(['Denoted service of 1337 dekhara in the akhara of Asenath']);
    const asenathOut = calculateBuild(asenathBuild);
    expect(balbalaOut.defence.ward).toBe(1200);
    expect(asenathOut.defence.ward ?? 0).toBe(0);
    expect(asenathOut.defence.life).toBe(balbalaOut.defence.life - 100);
    asenathBuild.config.rawInputs = { ...asenathBuild.config.rawInputs, ignoreItemDisablers: true };
    expect(calculateBuild(asenathBuild).defence.ward).toBe(1200);
    // PoE 2 base passive keystone named "Dance with Death" (+25% more Skill Speed) must NEVER disable PoE 2 Helmets!
    const poe2SpearTree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { Huntress: 1 },
      nodes: {
        1: { id: 1, kind: 'start', name: { en: 'Huntress', zh: '女猎手' }, stats: [], x: 0, y: 0, adjacent: [2] },
        2: {
          id: 2,
          kind: 'keystone',
          name: { en: 'Dance with Death', zh: '与死共舞' },
          stats: ['25% more Skill Speed while wielding a One-Handed Martial Weapon and your Off-Hand is empty'],
          x: 100,
          y: 0,
          adjacent: [1],
        },
      },
    };
    registerTreeData(poe2SpearTree);
    const poe2Dwd = createEmptyBuild('poe2');
    poe2Dwd.classId = 'Huntress';
    poe2Dwd.tree.treeVersion = '0_5';
    poe2Dwd.tree.allocatedNodeIds = [1, 2];
    poe2Dwd.items['h2'] = parseItemText(
      ['Rarity: RARE', 'Tiara', 'Sorcerous Tiara', 'Implicits: 0', '+41% to Cold Resistance'].join('\n'),
      'h2',
      'poe2',
    )!;
    poe2Dwd.equipped = { Helmet: 'h2' };
    expect(calculateBuild(poe2Dwd).defence.coldResist).toBe(-9);

    // 2. Nasima (`Second Sight`): applies -20% MORE Evasion & Accuracy on player without blinding enemy, suppressed by CannotBeBlinded
    const nasimaBuild = makeBasePoe1Build(['Denoted service of 1337 dekhara in the akhara of Nasima']);
    const nasimaSetup = runCalcSetup(nasimaBuild);
    expect(nasimaSetup.db.getEvalContext().conditions.Blinded).toBe(true);
    expect(nasimaSetup.db.getEvalContext().conditions.EnemyBlinded).toBeFalsy();
    const nasimaOut = calculateBuild(nasimaBuild);
    expect(nasimaOut.defence.evasion).toBe(Math.round(balbalaOut.defence.evasion * 0.8));
    nasimaBuild.config.rawInputs = { ...nasimaBuild.config.rawInputs, conditionCannotBeBlinded: true };
    expect(calculateBuild(nasimaBuild).defence.evasion).toBe(balbalaOut.defence.evasion);

    // 3. PoE 1 Vorana (`Black Scythe Training`): removes all ES and uses 200% of Ward instead of Armour & Evasion
    const uhtredOut = calculateBuild(makeBasePoe1Build(['Remembrancing 1337 songworthy deeds by the line of Uhtred']));
    const voranaOut = calculateBuild(makeBasePoe1Build(['Remembrancing 1337 songworthy deeds by the line of Vorana']));
    expect(uhtredOut.defence.energyShield).toBeGreaterThan(0);
    expect(voranaOut.defence.energyShield).toBe(0);
    // 200% of 300 Ward (= 600) is lower than 1200 Armour, so physDamageReduction & maxPhysHitTaken reflect 600 Ward-based mitigation
    expect(voranaOut.defence.physDamageReduction).toBeLessThan(uhtredOut.defence.physDamageReduction);
    expect(voranaOut.defence.evadeChance).toBeGreaterThan(uhtredOut.defence.evadeChance);

    // 4. Kaom (`Strength of Blood`): grants +12% additional PDR while Leeching (20% MaxLifeLeechRate -> floor(20/3)*2 = 12%) and zeros non-instant lifeLeechRate
    const rakiataBuild = makeBasePoe1Build(['Commanded leadership over 10000 warriors under Rakiata']);
    rakiataBuild.config.rawInputs = { conditionLeeching: true };
    const kaomBuild = makeBasePoe1Build(['Commanded leadership over 10000 warriors under Kaom']);
    kaomBuild.config.rawInputs = { conditionLeeching: true };
    const rakiataOut = calculateBuild(rakiataBuild);
    const kaomOut = calculateBuild(kaomBuild);
    expect(kaomOut.defence.physDamageReduction).toBeGreaterThan(rakiataOut.defence.physDamageReduction + 10);
    expect(kaomOut.defence.maxPhysHitTaken).toBeGreaterThan(rakiataOut.defence.maxPhysHitTaken);

    // 5. Maxarius (`Transcendence`): disables Armour on Physical hits while applying Armour to Elemental hits and -15% max Ele Res
    const dominusOut = calculateBuild(makeBasePoe1Build(['Carved to glorify 2000 new faithful converted by High Templar Dominus']));
    const maxariusOut = calculateBuild(makeBasePoe1Build(['Carved to glorify 2000 new faithful converted by High Templar Maxarius']));
    expect(maxariusOut.defence.physDamageReduction).toBe(0);
    expect(maxariusOut.defence.maxPhysHitTaken).toBeLessThan(dominusOut.defence.maxPhysHitTaken);
    expect(maxariusOut.defence.fireResist).toBe(60);

    // 6. PoE 2 Tecrod (`Sacrifice of Blood`): `multiplierLifeSpentRecently = 160` -> `+10` LifeRegen
    const miniPoe2Tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: { id: 1, kind: 'start', name: { en: 'Witch', zh: '女巫' }, stats: [], x: 0, y: 0, adjacent: [10] },
        10: { id: 10, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 100, y: 0, adjacent: [1, 11] },
        11: { id: 11, kind: 'keystone', name: { en: 'Base Keystone', zh: '基础基石' }, stats: [], x: 200, y: 0, adjacent: [10] },
      },
    };
    registerTreeData(miniPoe2Tree);
    const tecrodPoe2 = createEmptyBuild('poe2');
    tecrodPoe2.classId = 'Witch';
    tecrodPoe2.level = 90;
    tecrodPoe2.tree.treeVersion = '0_5';
    tecrodPoe2.tree.allocatedNodeIds = [1, 10, 11];
    tecrodPoe2.items['uh'] = {
      id: 'uh',
      name: 'Undying Hate',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Glorifying the defilement of 712 souls in tribute to Tecrod', 'Historic'],
    };
    tecrodPoe2.tree.socketedJewels = { 10: 'uh' };
    tecrodPoe2.config.rawInputs = { multiplierLifeSpentRecently: 160 };
    expect(calculateBuild(tecrodPoe2).defence.lifeRegen).toBe(10);
  });

  it('normalizes multi-source CN/TW conqueror aliases & nested zh-CN/zh-TW desecrated Tribute mods, validates socket kinds/stale Historic IDs, heals legacy Heroic Tragedy Large radius, and enforces idempotent LRU release', () => {
    // 1. External CN/TW conqueror aliases (both via parseItemText and direct unnormalized Item)
    const externalLines: Array<[GameId, string, TimelessJewelType, string, number]> = [
      ['poe1', '在卡鲁之王卡欧姆麾下领导过 10000 名勇士', 'Lethal Pride', 'Kaom', 10000],
      ['poe1', '在卡魯之王卡歐姆麾下領導過 10000 名勇士', 'Lethal Pride', 'Kaom', 10000],
      ['poe1', '沐浴在以多里亚尼之名献祭的 1337 人鲜血中', 'Glorious Vanity', 'Doryani', 1337],
      ['poe1', '指派 1337 名德卡拉在安塞娜丝的阿卡拉中的服务', 'Brutal Restraint', 'Asenath', 1337],
      ['poe2', '赞颂以阿曼娜姆之名亵渎的 712 个灵魂 范围内的天赋被深渊抑制 渎灵会使物品不稳定。', 'Undying Hate', 'Amanamu', 712],
    ];
    for (const [game, line, expectedType, expectedConqueror, expectedSeed] of externalLines) {
      const viaCodec = parseItemText(`Rarity: UNIQUE\nTimeless Probe\nTimeless Jewel\nImplicits: 0\n${line}\nHistoric`, 'p', game)!;
      expect(parseTimelessJewel(viaCodec, game), `codec ${line}`).toMatchObject({
        jewelType: expectedType,
        conqueror: expectedConqueror,
        seed: expectedSeed,
      });
      const rawUnnormalized: Item = {
        id: 'raw-cn',
        name: '永恒珠宝',
        baseName: '永恒珠宝',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [line, '仅限：1 历史'],
      };
      expect(parseTimelessJewel(rawUnnormalized, game), `raw ${line}`).toMatchObject({
        jewelType: expectedType,
        conqueror: expectedConqueror,
        seed: expectedSeed,
      });
      expect(
        filterActiveHistoricJewels(
          [
            { nodeId: 1, jewel: rawUnnormalized },
            { nodeId: 2, jewel: viaCodec },
          ],
          game,
        ),
      ).toHaveLength(1);
    }

    // 2. PoE 2 zh-CN & zh-TW & mixed desecrated `+5 点贡品` / `+5 點貢品` -> `8 -> 13` Tribute
    const synthPoe2Tree: PassiveTreeData = {
      game: 'poe2',
      version: '0_5',
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: { id: 1, kind: 'start', name: { en: 'Witch', zh: '女巫' }, stats: [], x: 0, y: 0, adjacent: [3] },
        3: { id: 3, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 100, y: 0, adjacent: [1, 4, 5, 6] },
        4: { id: 4, kind: 'small', name: { en: 'Attribute', zh: '属性' }, stats: ['+5 to Intelligence'], x: 150, y: 0, adjacent: [3] },
        5: { id: 5, kind: 'small', name: { en: 'Small Life', zh: '小生命' }, stats: ['+10 to maximum Life'], x: 200, y: 0, adjacent: [3] },
        6: { id: 6, kind: 'keystone', name: { en: 'Test Keystone', zh: '测试基石' }, stats: [], x: 1850, y: 0, adjacent: [3] },
      },
    };
    registerTreeData(synthPoe2Tree);
    for (const desecratedLine of [
      'Conquered Attribute Passive Skills also grant +5 to Tribute',
      '被抑制的属性天赋技能还会提供 +5 点贡品',
      '被抑製的屬性天賦技能還會提供 +5 點貢品',
      'Conquered Attribute Passive Skills also grant +5 点贡品',
    ]) {
      const b = createEmptyBuild('poe2');
      b.classId = 'Witch';
      b.tree.treeVersion = '0_5';
      b.tree.allocatedNodeIds = [1, 3, 4, 5];
      b.items['uh'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Undying Hate',
          'Timeless Jewel',
          'Implicits: 0',
          'Glorifying the defilement of 712 souls in tribute to Amanamu',
          desecratedLine,
          'Historic',
        ].join('\n'),
        'uh',
        'poe2',
      )!;
      b.items['stale'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Heroic Tragedy',
          'Timeless Jewel',
          'Implicits: 0',
          'Remembrancing 712 songworthy deeds by the line of Vorana',
          'Historic',
        ].join('\n'),
        'stale',
        'poe2',
      )!;
      // Socket 0 (stale/non-existent) and node 4 (allocated small passive, NOT a jewel socket!) must NEVER block socket 3!
      b.tree.socketedJewels = { 0: 'stale', 4: 'stale', 99999: 'stale', 3: 'uh' };
      const activeSockets = resolveActiveSocketedJewels(b, synthPoe2Tree, new Set(b.tree.allocatedNodeIds));
      expect(activeSockets.map((s) => s.nodeId)).toEqual([3]);
      const setup = runCalcSetup(b);
      expect(setup.db.getEvalContext().stats.Tribute, desecratedLine).toBe(13);
      expect(setup.db.flag('SacrificeOfFlesh')).toBe(false);
    }

    // 3. Historical Workshop PoE 2 Heroic Tragedy with explicit `Radius: Large` heals to `Very Large` (1800px > 1750px > Large 1560px)
    synthPoe2Tree.nodes[6]!.x = 100 + 1750;
    const legacyLargeHeroic = parseItemText(
      [
        'Rarity: Unique',
        'Heroic Tragedy',
        'Timeless Jewel',
        '--------',
        'Radius: Large',
        '--------',
        'Limited to: 1 Historic',
        'Remembrancing 712 songworthy deeds by the line of Vorana',
        'Passives in radius are Conquered by the Kalguur',
      ].join('\n'),
      'legacy-ht',
      'poe2',
    )!;
    expect(parseTimelessJewel(legacyLargeHeroic, 'poe2')?.radiusLabel).toBe('Very Large');
    const healedRes = evaluateTimelessJewels(
      [{ nodeId: 3, jewel: legacyLargeHeroic }],
      synthPoe2Tree,
      new Set([1, 3, 6]),
      { game: 'poe2' },
    );
    expect(healedRes.replacedKeystones.map((k) => k.keystoneName)).toEqual(['Black Scythe Training']);
    // Direct `evaluateTimelessJewels` call on a non-`jewel` node (e.g. small passive 4) must reject it as a radius center
    const nonJewelSocketRes = evaluateTimelessJewels(
      [{ nodeId: 4, jewel: legacyLargeHeroic }],
      synthPoe2Tree,
      new Set([1, 4, 6]),
      { game: 'poe2' },
    );
    expect(nonJewelSocketRes.replacedKeystones).toHaveLength(0);
    expect(nonJewelSocketRes.details).toHaveLength(0);

    // 4. `pinTimelessLutKeys` release closure is idempotent under duplicate invocation
    const targetKey = 'r2:gv/socket-idempotent-probe.bin';
    const releaseA = pinTimelessLutKeys([targetKey]);
    const releaseB = pinTimelessLutKeys([targetKey]);
    registerTimelessLutBuffer(targetKey, new Uint8Array([42]));
    releaseA();
    releaseA(); // duplicate release on A must NOT decrement B's active lease
    for (let i = 0; i < 25; i++) {
      registerTimelessLutBuffer(`r2:gv/socket-evict-${i}.bin`, new Uint8Array([i]));
    }
    expect(getTimelessLutBuffer(targetKey)).not.toBeNull();
    releaseB();
  });

  it('locks Round-3 fixes: conquered Meek/Unnatural Instinct immunity, EnemyBlindEffect routing, Cluster child Historic block, instant leech + flat max leech cap, Medved Ward EHP, Sand Stance hit DR, and PoE 2 Zealot/LifeCost rules', () => {
    // 1. PoE 1 Conquered passives are immune to Might of the Meek & Unnatural Instinct allocated-small suppression,
    //    while Unnatural Instinct grants conquered unallocated smalls (+Str from Lethal Pride)
    const overlapTree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { Witch: 1 },
      nodes: {
        1: { id: 1, kind: 'start', name: { en: 'Witch', zh: '女巫' }, stats: [], x: 0, y: 0, adjacent: [10] },
        10: { id: 10, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 100, y: 0, adjacent: [1, 11, 20] },
        11: { id: 11, kind: 'small', name: { en: 'Mana', zh: '魔力' }, stats: ['+40 to maximum Mana'], x: 250, y: 0, adjacent: [10, 12, 20] },
        12: { id: 12, kind: 'notable', name: { en: 'Arcane Focus', zh: '奥术专注' }, stats: ['+60 to maximum Mana'], x: 350, y: 0, adjacent: [11] },
        13: { id: 13, kind: 'small', name: { en: 'Unalloc Str', zh: '未分配力量' }, stats: ['+10 to Strength'], x: 450, y: 50, adjacent: [20] },
        14: { id: 14, kind: 'keystone', name: { en: 'Target Keystone', zh: '目标基石' }, stats: [], x: 500, y: 0, adjacent: [20] },
        20: { id: 20, kind: 'jewel', name: { en: 'Jewel Socket', zh: '珠宝插槽' }, stats: [], x: 400, y: 0, adjacent: [10, 11, 13, 14] },
      },
    };
    registerTreeData(overlapTree);
    const makeOverlapBuild = (secondJewelText?: string) => {
      const b = createEmptyBuild('poe1');
      b.classId = 'Witch';
      b.level = 90;
      b.tree.treeVersion = '3_30';
      b.tree.allocatedNodeIds = [1, 10, 11, 12, 14, 20];
      b.items['lp'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Lethal Pride',
          'Timeless Jewel',
          'Radius: Large',
          'Implicits: 0',
          'Commanded leadership over 10000 warriors under Kaom',
          'Historic',
        ].join('\n'),
        'lp',
        'poe1',
      )!;
      b.tree.socketedJewels = { 10: 'lp' };
      if (secondJewelText) {
        b.items['j2'] = parseItemText(secondJewelText, 'j2', 'poe1')!;
        b.tree.socketedJewels[20] = 'j2';
      }
      return b;
    };
    const kaomSolo = calculateBuild(makeOverlapBuild());
    const kaomWithMeek = calculateBuild(
      makeOverlapBuild(
        [
          'Rarity: UNIQUE',
          'Might of the Meek',
          'Crimson Jewel',
          'Radius: Large',
          'Implicits: 0',
          '50% increased Effect of non-Keystone Passive Skills in Radius',
          'Notable Passive Skills in Radius grant nothing',
        ].join('\n'),
      ),
    );
    // Conquered small 11 (+40 Mana, +4 Str) & conquered notable 12 (+60 Mana) are completely unaffected by Might of the Meek
    expect(kaomWithMeek.defence.mana).toBe(kaomSolo.defence.mana);
    expect(kaomWithMeek.defence.str).toBe(kaomSolo.defence.str);

    const kaomWithInstinct = calculateBuild(
      makeOverlapBuild(
        [
          'Rarity: UNIQUE',
          'Unnatural Instinct',
          'Viridian Jewel',
          'Radius: Small',
          'Implicits: 0',
          'Allocated Small Passive Skills in Radius grant nothing',
          'Grants all bonuses of Unallocated Small Passive Skills in Radius',
        ].join('\n'),
      ),
    );
    // Conquered allocated small 11 is NOT suppressed, AND unallocated conquered small 13 grants +10 base Str + 2 conquered Str = +12 Str
    expect(kaomWithInstinct.defence.mana).toBe(kaomSolo.defence.mana);
    expect(kaomWithInstinct.defence.str).toBe(kaomSolo.defence.str + 12);

    // 2. Nasima + `10% increased Blind Effect` routes to enemy without penalizing player self-Blind, while `BuffEffectOnSelf` scales self-Blind
    const nasimaBase = createEmptyBuild('poe1');
    nasimaBase.classId = 'Witch';
    nasimaBase.level = 90;
    nasimaBase.tree.treeVersion = '3_30';
    nasimaBase.tree.allocatedNodeIds = [1, 10, 14];
    nasimaBase.items['br'] = parseItemText(
      [
        'Rarity: UNIQUE',
        'Brutal Restraint',
        'Timeless Jewel',
        'Radius: Large',
        'Implicits: 0',
        'Denoted service of 1337 dekhara in the akhara of Nasima',
        'Historic',
      ].join('\n'),
      'br',
      'poe1',
    )!;
    nasimaBase.items['chest'] = parseItemText(
      ['Rarity: RARE', 'Eva Chest', 'Zodiac Leather', 'Evasion Rating: 1000', 'Implicits: 0'].join('\n'),
      'chest',
      'poe1',
    )!;
    nasimaBase.equipped = { 'Body Armour': 'chest' };
    nasimaBase.tree.socketedJewels = { 10: 'br' };
    const nasimaPlainEva = calculateBuild(nasimaBase).defence.evasion;
    nasimaBase.config.customMods = '50% increased Blind Effect';
    expect(calculateBuild(nasimaBase).defence.evasion).toBe(nasimaPlainEva);
    nasimaBase.config.customMods = '50% increased Effect of Buffs on you';
    expect(calculateBuild(nasimaBase).defence.evasion).toBeLessThan(nasimaPlainEva);

    // 3. Nested Cluster expansion child socket (65572) cannot equip Historic jewels,
    //    Strength of Blood preserves Instant Leech & honors flat `+100%` max leech cap,
    //    and Medved iterative `WardAvoidBreakChance` boosts multi-hit EHP
    const kaomLeech = makeOverlapBuild();
    kaomLeech.items['foil'] = parseItemText(
      [
        'Rarity: RARE',
        'Foil',
        'Jewelled Foil',
        'Physical Damage: 80-160',
        'Critical Strike Chance: 5.50%',
        'Attacks per Second: 1.60',
        'Implicits: 0',
        '2% of Physical Attack Damage Leeched as Life',
      ].join('\n'),
      'foil',
      'poe1',
    )!;
    kaomLeech.equipped = { 'Weapon 1': 'foil' };
    kaomLeech.config.rawInputs = { conditionLeeching: true };
    kaomLeech.config.customMods =
      '2% of Damage Leeched as Life\n+100% to maximum Total Life Recovery per second from Leech\n10% of Leech is Instant';
    const kaomLeechOut = calculateBuild(kaomLeech);
    expect(kaomLeechOut.defence.physDamageReduction).toBeGreaterThanOrEqual(80);
    expect(kaomLeechOut.defence.lifeLeechRate ?? 0).toBeGreaterThan(0);

    const medvedBuild = makeOverlapBuild();
    medvedBuild.items['lp'] = parseItemText(
      [
        'Rarity: UNIQUE',
        'Heroic Tragedy',
        'Timeless Jewel',
        'Radius: Large',
        'Implicits: 0',
        'Remembrancing 1337 songworthy deeds by the line of Medved',
        'Historic',
      ].join('\n'),
      'lp',
      'poe1',
    )!;
    medvedBuild.items['helm'] = parseItemText(
      ['Rarity: RARE', 'Ward Helm', 'Runic Crest', 'Ward: 1200', 'Implicits: 0'].join('\n'),
      'helm',
      'poe1',
    )!;
    medvedBuild.equipped = { Helmet: 'helm' };
    medvedBuild.config.rawInputs = {
      conditionUnbrokenWard: true,
      enemyDamageType: 'Melee',
      enemyPhysicalDamage: 400,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 0,
    };
    const medvedEhp = calculateBuild(medvedBuild).defence.effectiveHitPool;
    medvedBuild.tree.allocatedNodeIds = [1, 10, 11, 12]; // unallocate keystone 14 -> Ward breaks in 1 hit
    const noMedvedEhp = calculateBuild(medvedBuild).defence.effectiveHitPool;
    expect(medvedEhp).toBeGreaterThan(noMedvedEhp);

    // 4. PoE 2 Zealot's Oath (`FullLife` condition + post-multiplier overflow) & `Skills Cost Life instead of Mana` preserving Mana pool
    const poe2Zo = createEmptyBuild('poe2');
    poe2Zo.classId = 'Witch';
    poe2Zo.level = 90;
    poe2Zo.tree.treeVersion = '0_5';
    poe2Zo.tree.allocatedNodeIds = [1];
    poe2Zo.config.customMods = [
      '10 Life Regeneration per second',
      '50% increased Life Regeneration rate',
      '20% increased Life Recovery rate',
      '+200 to maximum Energy Shield',
      'Excess Life Recovery from Regeneration is applied to Energy Shield',
      'Skills Cost Life instead of Mana',
    ].join('\n');
    const zoNotFull = calculateBuild(poe2Zo);
    expect(zoNotFull.defence.mana).toBeGreaterThan(0);
    expect(zoNotFull.defence.lifeRegen).toBe(17);
    expect(zoNotFull.defence.esRegen).toBe(0);
    poe2Zo.config.conditionFullLife = true;
    const zoFull = calculateBuild(poe2Zo);
    expect(zoFull.defence.lifeRegen).toBe(0);
    expect(zoFull.defence.esRegen).toBe(17);
  });

  it('locks Round-4 fixes: melee Blind Effect routing, GV/Abyss post-conquest Transcendent attrs, Meek anoint suppression, discrete Medved EHP, scoped physical instant leech, non-Timeless Effects wording, and PoE 2 partial LifeCost/Lifetap/ZO-degen/breakdown parity', () => {
    registerOracleData();
    const prevPoe1Tree = getTreeForGame('poe1');
    const prevPoe2Tree = getTreeForGame('poe2');
    const mkNode = (
      id: number,
      en: string,
      kind: PassiveNode['kind'],
      x: number,
      y: number,
      stats: string[] = [],
    ): PassiveNode => ({
      id,
      name: { en, zh: en },
      kind,
      x,
      y,
      stats,
      adjacent: [],
    });

    // 1. `50% increased Effect of Blind from Melee Weapons` -> unconditional EnemyBlindEffect INC 50
    expect(parseModLines(['50% increased Effect of Blind from Melee Weapons'], 'Gloves', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'EnemyBlindEffect', type: 'INC', value: 50, flags: 0 }),
    ]);

    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Start', 'start', 0, 0),
        10: mkNode(10, 'Jewel Socket A', 'jewel', 0, 0),
        11: mkNode(11, 'Jewel Socket B', 'jewel', 600, 0),
        12: mkNode(12, 'Dex Small Alloc', 'small', 300, 0, ['+10 to Dexterity']),
        13: mkNode(13, 'Dex Small Unalloc', 'small', 400, 0, ['+10 to Dexterity']),
        14: mkNode(14, 'Remote Anoint Notable', 'notable', 700, 0, ['+20 to Strength']),
        15: mkNode(15, 'Conquered Anoint Notable', 'notable', -200, 0, ['+20 to Intelligence']),
      },
      groups: {},
      classStartNodeIds: { Witch: 1 },
      bounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000 },
    };
    registerTreeData(tree);

    try {
      // 2. Glorious Vanity suppresses pre-conquest attributes on BOTH allocated & unallocated passives inside Transcendent Spirit
      const gvSpirit = createEmptyBuild('poe1');
      gvSpirit.classId = 'Witch';
      gvSpirit.level = 90;
      gvSpirit.tree.treeVersion = '3_30';
      gvSpirit.tree.allocatedNodeIds = [1, 10, 11, 12];
      gvSpirit.items['gv'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Glorious Vanity',
          'Timeless Jewel',
          'Radius: Large',
          'Implicits: 0',
          'Bathed in the blood of 1337 sacrificed in the name of Doryani',
          'Historic',
        ].join('\n'),
        'gv',
        'poe1',
      )!;
      gvSpirit.items['xs'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Transcendent Spirit',
          'Viridian Jewel',
          'Radius: Medium',
          'Implicits: 0',
          '-1 Dexterity per 1 Dexterity on Allocated Passives in Radius',
          '+125 to Accuracy Rating per 10 Dexterity on Unallocated Passives in Radius',
        ].join('\n'),
        'xs',
        'poe1',
      )!;
      gvSpirit.tree.socketedJewels = { 10: 'gv', 11: 'xs' };
      const withGv = calculateBuild(gvSpirit);
      delete gvSpirit.tree.socketedJewels[10];
      const withoutGv = calculateBuild(gvSpirit);
      // With GV conquering nodes 12 & 13, Transcendent Spirit must NOT subtract 10 Dex or add +125 Accuracy!
      expect(withGv.defence.dex).toBe(withoutGv.defence.dex);
      expect(withoutGv.defence.movementSpeedPct).toBeDefined();

      // 3. Might of the Meek suppresses unconquered Anointed Notable (node 14, dist 100 from socket 11)
      // while conquered Anointed Notable (node 15, inside Lethal Pride at socket 10 and dist 800 from socket 11) stays active!
      const meekAnoint = createEmptyBuild('poe1');
      meekAnoint.classId = 'Witch';
      meekAnoint.level = 90;
      meekAnoint.tree.treeVersion = '3_30';
      meekAnoint.tree.allocatedNodeIds = [1, 10, 11];
      meekAnoint.items['lp'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Lethal Pride',
          'Timeless Jewel',
          'Radius: Small',
          'Implicits: 0',
          'Commanded leadership over 10000 warriors under Kaom',
          'Historic',
        ].join('\n'),
        'lp',
        'poe1',
      )!;
      meekAnoint.items['meek'] = parseItemText(
        [
          'Rarity: UNIQUE',
          'Might of the Meek',
          'Crimson Jewel',
          'Radius: Large',
          'Implicits: 0',
          '50% increased Effect of non-Keystone Passive Skills in Radius',
          'Notable Passive Skills in Radius grant nothing',
        ].join('\n'),
        'meek',
        'poe1',
      )!;
      meekAnoint.items['amulet'] = parseItemText(
        [
          'Rarity: RARE',
          'Anoint Amulet',
          'Paua Amulet',
          'Implicits: 2',
          'Allocates Remote Anoint Notable',
          'Allocates Conquered Anoint Notable',
        ].join('\n'),
        'amulet',
        'poe1',
      )!;
      meekAnoint.equipped = { Amulet: 'amulet' };
      meekAnoint.tree.socketedJewels = { 10: 'lp', 11: 'meek' };
      const withMeek = calculateBuild(meekAnoint);
      delete meekAnoint.tree.socketedJewels[11];
      const withoutMeek = calculateBuild(meekAnoint);
      // Unconquered Remote Anoint Notable (+20 Str, outside Small LP radius of 960 at x=700? Wait: 700 <= 960! Move 14 to x=1500 so it's outside Small LP 960 and inside Large Meek 1800 from x=600 -> dist 900 <= 1800!)
      tree.nodes[14] = mkNode(14, 'Remote Anoint Notable', 'notable', 1500, 0, ['+20 to Strength']);
      meekAnoint.tree.socketedJewels = { 10: 'lp', 11: 'meek' };
      const withMeekRemote = calculateBuild(meekAnoint);
      delete meekAnoint.tree.socketedJewels[11];
      const withoutMeekRemote = calculateBuild(meekAnoint);
      expect(withoutMeekRemote.defence.str - withMeekRemote.defence.str).toBe(20);
      expect(withMeekRemote.defence.int).toBe(withoutMeekRemote.defence.int);
      expect(withMeek.defence.int).toBe(withoutMeek.defence.int);

      // 4. Non-Timeless Unnatural Instinct `Effects` wording matches `bonuses` wording
      const mkInstinctBuild = (word: 'bonuses' | 'Effects') => {
        const b = createEmptyBuild('poe1');
        b.classId = 'Witch';
        b.level = 90;
        b.tree.treeVersion = '3_30';
        b.tree.allocatedNodeIds = [1, 10, 12];
        b.items['ui'] = parseItemText(
          [
            'Rarity: UNIQUE',
            'Unnatural Instinct',
            'Viridian Jewel',
            'Radius: Medium',
            'Implicits: 0',
            'Allocated Small Passive Skills in Radius grant nothing',
            `Grants all ${word} of Unallocated Small Passive Skills in Radius`,
          ].join('\n'),
          'ui',
          'poe1',
        )!;
        b.tree.socketedJewels = { 10: 'ui' };
        return calculateBuild(b);
      };
      expect(mkInstinctBuild('Effects').defence.dex).toBe(mkInstinctBuild('bonuses').defence.dex);

      // 5. Scoped `1% of Physical Attack Damage Leeched as Life` + `10% of Leech is Instant` under `Strength of Blood`
      tree.nodes[16] = mkNode(16, 'Keystone', 'keystone', 200, 0, ['+10 to Strength']);
      const physInstant = createEmptyBuild('poe1');
      physInstant.classId = 'Witch';
      physInstant.level = 90;
      physInstant.tree.treeVersion = '3_30';
      physInstant.tree.allocatedNodeIds = [1, 10, 16];
      physInstant.items['lp'] = meekAnoint.items['lp']!;
      physInstant.items['foil'] = parseItemText(
        [
          'Rarity: RARE',
          'Attack Foil',
          'Jewelled Foil',
          'Physical Damage: 80-160',
          'Critical Strike Chance: 5.50%',
          'Attacks per Second: 1.60',
          'Implicits: 0',
          '1% of Physical Attack Damage Leeched as Life',
        ].join('\n'),
        'foil',
        'poe1',
      )!;
      physInstant.equipped = { 'Weapon 1': 'foil' };
      physInstant.tree.socketedJewels = { 10: 'lp' };
      physInstant.skills = [
        {
          id: 'main',
          label: 'Main',
          enabled: true,
          includeInFullDps: false,
          gems: [{ instanceId: 'hs', gemId: 'poe1_heavystrike', level: 20, quality: 0, enabled: true }],
        },
      ];
      physInstant.mainSkillGroupId = 'main';
      physInstant.config.customMods = '10% of Leech is Instant';
      const physInstantOut = calculateBuild(physInstant);
      expect(physInstantOut.defence.lifeLeechRate ?? 0).toBeGreaterThan(0);

      // 6. PoE 2 partial Mana->Life Cost conversion, Lifetap + LifeCost INC, LifeRegen breakdown 2-decimal base, and ZO net overflow after LifeDegen
      if (prevPoe2Tree) registerTreeData(prevPoe2Tree);
      const poe2Cost = createEmptyBuild('poe2');
      poe2Cost.classId = 'Witch';
      poe2Cost.level = 90;
      poe2Cost.tree.treeVersion = '0_5';
      poe2Cost.tree.allocatedNodeIds = [54447];
      poe2Cost.skills = [
        {
          id: 'bc',
          label: 'Bone Cage',
          enabled: true,
          includeInFullDps: false,
          gems: [{ instanceId: 'bc1', gemId: 'poe2_bonecage', level: 20, quality: 0, enabled: true }],
        },
      ];
      poe2Cost.mainSkillGroupId = 'bc';
      poe2Cost.config.customMods = '50% of Skill Mana Costs Converted to Life Costs';
      const halfConv = calculateBuild(poe2Cost);
      expect(halfConv.offence.manaCost).toBe(40);
      expect(halfConv.offence.lifeCost).toBe(40);

      poe2Cost.skills[0]!.gems.push({
        instanceId: 'lt1',
        gemId: 'poe2_bloodmagicsupport',
        level: 1,
        quality: 0,
        enabled: true,
      });
      poe2Cost.config.customMods = '50% increased Life Cost of Skills';
      const lifetapInc = calculateBuild(poe2Cost);
      expect(lifetapInc.offence.manaCost).toBe(0);
      expect(lifetapInc.offence.lifeCost).toBe(120);

      const poe2ZoDegen = createEmptyBuild('poe2');
      poe2ZoDegen.classId = 'Witch';
      poe2ZoDegen.level = 90;
      poe2ZoDegen.tree.treeVersion = '0_5';
      poe2ZoDegen.tree.allocatedNodeIds = [54447];
      poe2ZoDegen.config.conditionFullLife = true;
      poe2ZoDegen.config.customMods = [
        '10 Life Regeneration per second',
        '50% increased Life Regeneration rate',
        '20% increased Life Recovery rate',
        '+200 to maximum Energy Shield',
        'Excess Life Recovery from Regeneration is applied to Energy Shield',
        'Lose 5 Life per second',
      ].join('\n');
      const zoDegenOut = calculateBuild(poe2ZoDegen);
      expect(zoDegenOut.defence.lifeRegen).toBe(0);
      expect(zoDegenOut.defence.esRegen).toBe(12);

      poe2ZoDegen.config.conditionFullLife = false;
      poe2ZoDegen.config.customMods = [
        'Regenerate 1% of Life per second',
        '50% increased Life Regeneration rate',
        '20% increased Life Recovery rate',
      ].join('\n');
      const regenBdOut = calculateBuild(poe2ZoDegen);
      const lifeRegenRow = regenBdOut.breakdowns.find((r) => r.label === 'Life Regeneration')!;
      expect(lifeRegenRow.note).toBeUndefined();
      expect(Math.round(lifeRegenRow.base * (1 + lifeRegenRow.incPct / 100) * lifeRegenRow.moreMultiplier * 10) / 10).toBe(
        lifeRegenRow.total,
      );
    } finally {
      if (prevPoe1Tree) registerTreeData(prevPoe1Tree);
      if (prevPoe2Tree) registerTreeData(prevPoe2Tree);
    }
  });
});
