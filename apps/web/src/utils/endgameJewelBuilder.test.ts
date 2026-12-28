import fs from 'node:fs';
import path from 'node:path';
import { createElement, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseItemText } from '@webpob/codec';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item, Locale } from '@webpob/core';
import { EndgameJewelBuilderModal } from '../components/EndgameJewelBuilderModal';
import { allocateAndSocketJewelInBuild } from './itemBuildTransition';
import {
  createEmptyBuild,
  getTreeForGame,
  hydrateCompactTree,
  registerClassesData,
  registerGemsData,
  registerTreeData,
} from '@webpob/data';
import {
  calculateBuild,
  parseWatchersEyeCondition,
  parseWatchersEyeEffectLine,
} from '@webpob/calc';
import {
  applyForbiddenPairToBuild,
  applyWatchersEyeToBuild,
  buildForbiddenTradeSearch,
  buildWatchersEyeTradeSearch,
  createForbiddenJewelPair,
  createWatchersEyeItem,
  detectActiveWatchersEyeAuras,
  detectEquippedForbiddenPairState,
  detectEquippedWatchersEyeState,
  listEndgameBuilderCandidateSockets,
  resolveEndgameBuilderState,
  filterForbiddenNotables,
  filterWatchersEyeMods,
  listForbiddenClassNotables,
  WATCHERS_EYE_AURA_CATALOG,
  WATCHERS_EYE_MOD_CATALOG,
} from './endgameJewelBuilder';
import { clearJewelWorkshopSession, savePoe1EndgameSessionDraft } from './jewelWorkshopSession';

let modalState: { build: Build; locale: Locale; transformBuild?: (fn: (build: Build) => Build) => void };
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => modalState }));
function renderBuilder(build: Build, socketNodeId: number, locale: Locale = 'en') {
  modalState = { build, locale };
  return renderToStaticMarkup(createElement(EndgameJewelBuilderModal, { socketNodeId, onClose: vi.fn() }));
}

// Exercise the actual modal handlers in sequence, letting React rerender after each selection.
function interactWithBuilder(build: Build, socketNodeId: number, actions: [string, number?][], locale: Locale = 'en') {
  modalState = { build, locale, transformBuild: fn => { modalState.build = fn(modalState.build); } };
  function Builder() {
    const modal = EndgameJewelBuilderModal({ socketNodeId, onClose: vi.fn() });
    const action = actions.shift();
    if (!action) return modal;
    const [testId, value] = action;
    function dispatch(node: unknown): boolean {
      if (Array.isArray(node)) return node.some(dispatch);
      if (!isValidElement<Record<string, any>>(node)) return false;
      if (node.props['data-testid'] !== testId) return dispatch(node.props.children);
      expect(node.props.disabled).toBeFalsy();
      if (value === undefined) node.props.onClick();
      else node.props.onChange({ target: { value: String(value) } });
      return true;
    }
    expect(dispatch(modal), testId).toBe(true);
    return modal;
  }
  const html = renderToStaticMarkup(createElement(Builder));
  expect(actions).toHaveLength(0);
  return { html, build: modalState.build };
}

const DATA_DIR = path.resolve(__dirname, '../../public/data');

function loadPoe1OfficialTestData() {
  const rawTree = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-tree-3_30.json'), 'utf8'));
  const rawClasses = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-classes.json'), 'utf8'));
  const rawGems = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-gems.json'), 'utf8'));
  const tree = hydrateCompactTree(rawTree);
  registerTreeData(tree);
  registerClassesData('poe1', rawClasses);
  registerGemsData('poe1', rawGems);
  return tree;
}

describe('endgameJewelBuilder — Watcher’s Eye & Forbidden Flesh / Flame', () => {
  it('validates all 51 Watcher’s Eye mods across all 17 auras parse cleanly in @webpob/calc and have official Trade stat IDs', () => {
    expect(WATCHERS_EYE_AURA_CATALOG).toHaveLength(17);
    expect(WATCHERS_EYE_MOD_CATALOG.length).toBeGreaterThanOrEqual(51);

    const coveredAuras = new Set<string>();
    for (const entry of WATCHERS_EYE_MOD_CATALOG) {
      coveredAuras.add(entry.aura);
      expect(entry.tradeStatId).toMatch(/^explicit\.stat_\d+$/);
      expect(entry.labelEn.length).toBeGreaterThan(5);
      expect(entry.labelZhCn).toMatch(/[\u4e00-\u9fff]/);
      expect(entry.labelZhTw).toMatch(/[\u4e00-\u9fff]/);

      const cond = parseWatchersEyeCondition(entry.modLine);
      expect(cond, `Watcher's Eye condition should parse: ${entry.modLine}`).not.toBeNull();
      expect(cond!.requiredAura).toBe(entry.aura);
      const parsedMods = parseWatchersEyeEffectLine(cond!.strippedModLine, "Watcher's Eye");
      expect(
        parsedMods.length,
        `Watcher's Eye effect should produce Mods: ${entry.modLine}`,
      ).toBeGreaterThan(0);
    }
    expect(coveredAuras.size).toBe(17);
  });

  it('detects item and gem auras only on the active weapon set', () => {
    const build = createEmptyBuild('poe1');
    build.items = {
      main: { id: 'main', name: 'Main', baseName: 'Wand', rarity: 'RARE', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: ['Grants Level 20 Hatred Skill'] },
      swap: { id: 'swap', name: 'Swap', baseName: 'Wand', rarity: 'RARE', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: ['Grants Level 20 Determination Skill'] },
    };
    build.equipped = { 'Weapon 1': 'main', 'Weapon 1 Swap': 'swap' };
    build.skills = [
      { id: 'one', label: 'Main', enabled: true, slot: 'Weapon 1', gems: [{ instanceId: 'grace', gemId: 'poe1_grace', nameSpec: 'Grace', enabled: true, level: 20, quality: 0 }] },
      { id: 'two', label: 'Swap', enabled: true, slot: 'Weapon 2 Swap', gems: [{ instanceId: 'wrath', gemId: 'poe1_wrath', nameSpec: 'Wrath', enabled: true, level: 20, quality: 0 }] },
    ];
    expect(detectActiveWatchersEyeAuras(build)).toEqual(['Hatred', 'Grace']);
    build.activeWeaponSet = 2;
    expect(detectActiveWatchersEyeAuras(build)).toEqual(['Wrath', 'Determination']);
  });

  it('detects active auras (including Vaal base auras & item-granted auras, excluding Generosity) and filters mods', () => {
    loadPoe1OfficialTestData();
    const base = createEmptyBuild('poe1');
    const build: Build = {
      ...base,
      skills: [
        {
          id: 'auras-1',
          label: 'Player Auras',
          enabled: true,
          gems: [
            { instanceId: 'a1', gemId: 'poe1_hatred', nameSpec: 'Hatred', level: 20, quality: 0, enabled: true },
            { instanceId: 'a2', gemId: 'poe1_vaal_grace', nameSpec: 'Vaal Grace', level: 20, quality: 0, enabled: true, enableGlobal1: true },
            { instanceId: 'a3', gemId: 'poe1_wrath', nameSpec: 'Wrath', level: 20, quality: 0, enabled: false },
          ],
        },
        {
          id: 'auras-minion',
          label: 'Generosity Aura',
          enabled: true,
          gems: [
            { instanceId: 'g1', gemId: 'poe1_anger', nameSpec: 'Anger', level: 20, quality: 0, enabled: true },
            { instanceId: 'g2', gemId: 'poe1_generosity', nameSpec: 'Generosity', level: 20, quality: 0, enabled: true },
          ],
        },
      ],
      items: {
        amulet1: {
          id: 'amulet1',
          name: 'Aul Amulet',
          baseName: 'Onyx Amulet',
          rarity: 'UNIQUE',
          slotType: 'Amulet',
          quality: 0,
          implicits: [],
          explicits: ['Grants Level 20 Determination Skill'],
        },
      },
      equipped: { Amulet: 'amulet1' },
    };

    const active = detectActiveWatchersEyeAuras(build);
    expect(active).toEqual(['Hatred', 'Determination', 'Grace']);

    const matched = filterWatchersEyeMods({ matchActiveOnly: true, activeAuras: active });
    expect(matched.length).toBe(9);
    expect(matched.every((m) => ['Hatred', 'Determination', 'Grace'].includes(m.aura))).toBe(true);

    const searchZhTw = filterWatchersEyeMods({
      matchActiveOnly: false,
      searchQuery: '法術壓抑',
    });
    expect(searchZhTw.some((m) => m.id === 'grace_suppress')).toBe(true);
  });

  it('generates authentic Watcher’s Eye item, increases live DPS/EHP when socketed, and builds Trade URLs without hardcoded /Standard', () => {
    const prevTree = getTreeForGame('poe1', '3_30');
    loadPoe1OfficialTestData();
    try {
      const base = createEmptyBuild('poe1');
      const socketId = 26725;
      const build: Build = {
        ...base,
        skills: [
          {
            id: 'main',
            label: 'Main',
            enabled: true,
            gems: [
              { instanceId: 'm1', gemId: 'poe1_ice_nova', nameSpec: 'Ice Nova of Frostbolts', level: 20, quality: 0, enabled: true },
              { instanceId: 'a1', gemId: 'poe1_hatred', nameSpec: 'Hatred', level: 20, quality: 0, enabled: true },
              { instanceId: 'a2', gemId: 'poe1_determination', nameSpec: 'Determination', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'main',
        config: {
          ...base.config,
          enemyColdResist: 50,
        },
        tree: {
          ...base.tree,
          treeVersion: '3_30',
          allocatedNodeIds: [socketId],
          socketedJewels: {},
        },
      };

      const weItem = createWatchersEyeItem(['hatred_cold_pen', 'determination_armour'], 'we-test-1');
      expect(weItem.name).toBe("Watcher's Eye");
      expect(weItem.nameZh).toBe('守望之眼');
      expect(weItem.nameZhTw).toBe('看守之眼');
      expect(weItem.baseName).toBe('Prismatic Jewel');
      expect(weItem.explicits).toContain('Damage Penetrates 15% Cold Resistance while affected by Hatred');
      expect(weItem.explicits).toContain('+1000 to Armour while affected by Determination');

      const beforeCalc = calculateBuild(build);
      const equipped = applyWatchersEyeToBuild(build, weItem, socketId);
      expect(equipped.socketed).toBe(true);
      const afterCalc = calculateBuild(equipped.build);
      expect(afterCalc.offence.totalDps).toBeGreaterThan(beforeCalc.offence.totalDps);
      expect(afterCalc.defence.armour).toBeGreaterThan(beforeCalc.defence.armour);
      expect(afterCalc.defence.effectiveHitPool).toBeGreaterThan(beforeCalc.defence.effectiveHitPool);

      // Official Trade URL checks: NO /Standard when league === 'current', Tencent CN uses Chinese name/type
      const intlCurrent = buildWatchersEyeTradeSearch({
        modIds: ['hatred_cold_pen', 'determination_armour'],
        realm: 'intl',
        league: 'current',
      });
      expect(intlCurrent.tradeUrl.startsWith('https://www.pathofexile.com/trade/search?q=')).toBe(
        true,
      );
      expect(intlCurrent.tradeUrl).not.toContain('/Standard');
      const intlPayload = JSON.parse(intlCurrent.queryJson);
      expect(intlPayload.query.name).toBe("Watcher's Eye");
      expect(intlPayload.query.type).toBe('Prismatic Jewel');
      expect(intlPayload.query.stats[0].filters).toHaveLength(2);

      const tencentCurrent = buildWatchersEyeTradeSearch({
        modIds: ['hatred_cold_pen'],
        realm: 'tencent',
        league: 'current',
      });
      expect(tencentCurrent.tradeUrl.startsWith('https://poe.game.qq.com/trade/search?q=')).toBe(
        true,
      );
      expect(tencentCurrent.tradeUrl).not.toContain('/Standard');
      const tencentPayload = JSON.parse(tencentCurrent.queryJson);
      expect(tencentPayload.query.status.option).toBe('securable');
      expect(tencentPayload.query.name).toBe('守望之眼');
      expect(tencentPayload.query.type).toBe('三相珠宝');

      const tencentStandard = buildWatchersEyeTradeSearch({
        modIds: ['hatred_cold_pen'],
        realm: 'tencent',
        league: 'standard',
      });
      expect(
        tencentStandard.tradeUrl.startsWith('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85?q='),
      ).toBe(true);
    } finally {
      registerTreeData(prevTree);
    }
  });

  it('filters Forbidden Flesh & Flame notables strictly to base class siblings (including Ranger Warden->Raider & hidden exclusives), excludes allocated notables, and equips pair with live calc impact', () => {
    const prevTree = getTreeForGame('poe1', '3_30');
    const tree = loadPoe1OfficialTestData();
    try {
      const base = createEmptyBuild('poe1');

      // 1. Witch (Occultist) sees Elementalist, Occultist, Necromancer + Nine Lives, excluding allocated notables
      const mastermindNode = Object.values(tree.nodes).find(
        (n) => n.name.en === 'Mastermind of Discord',
      )!;
      const profaneBloomNode = Object.values(tree.nodes).find(
        (n) => n.name.en === 'Profane Bloom',
      )!;
      expect(mastermindNode).toBeDefined();
      expect(profaneBloomNode).toBeDefined();

      const witchBuild: Build = {
        ...base,
        classId: 'Witch',
        ascendancyId: 'Occultist',
        skills: [
          {
            id: 'main',
            label: 'Main',
            enabled: true,
            gems: [{ instanceId: 'f1', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'main',
        config: {
          ...base.config,
          enemyFireExposure: true,
          enemyFireResist: 50,
        },
        tree: {
          ...base.tree,
          treeVersion: '3_30',
          allocatedNodeIds: [profaneBloomNode.id, 26725, 61834],
          socketedJewels: {},
        },
      };

      const witchOptions = listForbiddenClassNotables(witchBuild, tree);
      expect(witchOptions.length).toBeGreaterThan(20);
      // Profane Bloom is already allocated -> excluded!
      expect(witchOptions.some((o) => o.nodeId === profaneBloomNode.id)).toBe(false);
      // Mastermind of Discord (Elementalist) & Nine Lives (Witch Forbidden Exclusive) included!
      const mastermindOpt = witchOptions.find((o) => o.name.en === 'Mastermind of Discord')!;
      expect(mastermindOpt).toBeDefined();
      expect(mastermindOpt.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(mastermindOpt.name.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(witchOptions.some((o) => o.name.en === 'Nine Lives' && o.isHiddenExclusive)).toBe(
        true,
      );
      // Non-Witch ascendancies (e.g. Slayer, Assassin, Juggernaut) must NEVER appear!
      expect(
        witchOptions.every((o) =>
          ['Elementalist', 'Occultist', 'Necromancer', 'ForbiddenExclusive'].includes(
            o.ascendancyId,
          ),
        ),
      ).toBe(true);

      // 2. Ranger sees Deadeye, Pathfinder, AND Warden (mapped from internal 'Raider' key!)
      const rangerOptions = listForbiddenClassNotables(
        { ...witchBuild, classId: 'Ranger', ascendancyId: 'Deadeye', tree: { ...witchBuild.tree, allocatedNodeIds: [] } },
        tree,
      );
      expect(rangerOptions.some((o) => o.ascendancyId === 'Warden' && o.name.en === 'Avatar of the Wilds')).toBe(
        true,
      );
      expect(rangerOptions.some((o) => o.name.en === 'Fury of Nature')).toBe(true);

      // 3. Filter search in Traditional Chinese
      const filteredTw = filterForbiddenNotables(witchOptions, { searchQuery: '九命貓魂' });
      expect(filteredTw).toHaveLength(1);
      expect(filteredTw[0]!.name.en).toBe('Nine Lives');

      // 4. 1-click equip pair into the 2 allocated jewel sockets increases live Fireball DPS!
      const beforeCalc = calculateBuild(witchBuild);
      const pair = createForbiddenJewelPair('Mastermind of Discord', {
        flameId: 'test-flame',
        fleshId: 'test-flesh',
      });
      const equipped = applyForbiddenPairToBuild(witchBuild, pair, { tree });
      expect(equipped.socketed).toBe(true);
      expect(equipped.usedSockets).toEqual([26725, 61834]);
      const afterCalc = calculateBuild(equipped.build);
      expect(afterCalc.offence.totalDps).toBeGreaterThan(beforeCalc.offence.totalDps);

      // 5. Allocate the second path automatically, retaining an explicit stash-only mode.
      const oneSocketBuild: Build = {
        ...witchBuild,
        tree: { ...witchBuild.tree, allocatedNodeIds: [26725] },
      };
      const allocated = applyForbiddenPairToBuild(oneSocketBuild, pair, { tree });
      expect(allocated.socketed).toBe(true);
      expect(allocated.usedSockets![0]).toBe(26725);
      expect(allocated.build.tree.allocatedNodeIds).toContain(allocated.usedSockets![1]);
      const fallback = applyForbiddenPairToBuild(oneSocketBuild, pair, { tree, itemsOnly: true });
      expect(fallback.socketed).toBe(false);
      expect(fallback.build.items['test-flame']?.name).toBe('Forbidden Flame');
      expect(fallback.build.items['test-flesh']?.name).toBe('Forbidden Flesh');

      // 6. Official Trade URLs for Forbidden Flame / Flesh respect no-/Standard and Tencent CN
      const flameTradeCn = buildForbiddenTradeSearch({
        option: mastermindOpt,
        which: 'flame',
        realm: 'tencent',
        league: 'current',
      });
      expect(flameTradeCn.tradeUrl.startsWith('https://poe.game.qq.com/trade/search?q=')).toBe(
        true,
      );
      expect(flameTradeCn.tradeUrl).not.toContain('/Standard');
      const cnJson = JSON.parse(flameTradeCn.queryJson);
      expect(cnJson.query.status.option).toBe('securable');
      expect(cnJson.query.name).toBe('禁断之火');
      expect(cnJson.query.type).toBe('赤红珠宝');
      expect(cnJson.query.stats[0].filters[0].id).toBe(`explicit.stat_1190333629|${mastermindOpt.nodeId}`);
    } finally {
      registerTreeData(prevTree);
    }
  });
});

describe('PoE 1 endgame jewel editing', () => {
  beforeEach(clearJewelWorkshopSession);

  function emptyTree() {
    const tree = loadPoe1OfficialTestData();
    const build = createEmptyBuild('poe1');
    build.classId = 'Witch';
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [];
    build.tree.socketedJewels = {};
    const sockets = listEndgameBuilderCandidateSockets(build, 'en', tree);
    return { build, tree, sockets, first: sockets[0]!.nodeId, second: sockets[1]!.nodeId };
  }

  it('recovers every catalog entry in EN, zh-CN, and zh-TW and recognizes variable rolls', () => {
    const eye = createWatchersEyeItem([]);
    for (const mod of WATCHERS_EYE_MOD_CATALOG) {
      for (const line of [mod.modLine, mod.labelZhCn, mod.labelZhTw]) {
        expect(detectEquippedWatchersEyeState({ ...eye, explicits: [line] }), line).toEqual({ modIds: [mod.id], unrecognizedLines: [] });
      }
    }
    const imported = {
      ...eye, name: '看守之眼', nameZh: undefined, nameZhTw: undefined,
      explicits: ['5% increased maximum Life', '+1.2% to Critical Strike Chance while affected by Hatred',
        '{range:0.4}+(600-1000) to Armour while affected by Determination',
        'Damage Penetrates #% Cold Resistance while affected by Hatred'],
    };
    expect(detectEquippedWatchersEyeState(imported)?.modIds).toEqual([
      'hatred_base_crit', 'determination_armour', 'hatred_cold_pen',
    ]);
    expect(detectEquippedWatchersEyeState({ ...imported, name: 'Ordinary Jewel' })).toBeNull();
    expect(detectEquippedWatchersEyeState(undefined)).toBeNull();
  });

  function importedEye() {
    const rawText = [
      'Rarity: Unique', "Watcher's Eye", 'Prismatic Jewel', 'Limited to: 1', 'Item Level: 86', 'Quality: 12',
      'Implicits: 1', 'Corrupted Blood cannot be inflicted on you',
      '4% increased maximum Energy Shield', '6% increased maximum Life', '6% increased maximum Mana',
      '+1.4% to Critical Strike Chance while affected by Hatred',
      'Damage Penetrates 15% Cold Resistance while affected by Hatred', 'Corrupted',
    ].join('\n');
    return parseItemText(rawText, 'imported', 'poe1')!;
  }

  it('keeps the entire imported Eye when reordering or deduplicating the same aura selection', () => {
    const { build } = emptyTree();
    const source = importedEye();
    expect(source).toMatchObject({ quality: 12, itemLevel: 86, corrupted: true,
      implicits: ['Corrupted Blood cannot be inflicted on you'] });
    const ids = ['hatred_cold_pen', 'hatred_cold_pen', 'hatred_base_crit'];
    expect(createWatchersEyeItem(ids, undefined, source)).toEqual(source);
    expect(createWatchersEyeItem(ids, 'preview', source)).toEqual({ ...source, id: 'preview' });
    const equipped = applyWatchersEyeToBuild(build, source, 36634).build;
    const saved = applyWatchersEyeToBuild(equipped, createWatchersEyeItem(ids, 'save'), 36634).build;
    expect(saved.tree.socketedJewels![36634]).toBe(source.id);
    expect(saved.items).toEqual({ imported: source });
  });

  it('swaps only the removed aura, keeping the exact Hatred roll, implicits, base rolls and corruption on export', () => {
    const { build } = emptyTree();
    const source = importedEye();
    const ids = ['hatred_base_crit', 'zealotry_cast_speed'];
    const preview = createWatchersEyeItem(ids, 'preview', source);
    const equipped = applyWatchersEyeToBuild(build, source, 36634).build;
    const edited = applyWatchersEyeToBuild(equipped, createWatchersEyeItem(ids), 36634).build.items.imported!;
    expect(edited).toEqual({ ...preview, id: 'imported' });
    const explicits = [
      '4% increased maximum Energy Shield', '6% increased maximum Life', '6% increased maximum Mana',
      '+1.4% to Critical Strike Chance while affected by Hatred', '15% increased Cast Speed while affected by Zealotry',
    ];
    const expected = { explicits, implicits: source.implicits, corrupted: true, quality: 12, itemLevel: 86 };
    expect(edited).toMatchObject(expected);
    expect(edited.modLines?.map(mod => mod.line)).toEqual([...source.implicits, ...explicits]);
    expect(edited.rawText).toContain(['Implicits: 1', ...source.implicits, ...explicits, 'Corrupted'].join('\n'));
    expect((edited.rawText?.match(/Limited to:\s*1\b/gi) ?? []).length).toBe(1);
    expect(edited.rawText).not.toContain('Penetrates');
    expect(parseItemText(edited.rawText!, 'roundtrip', 'poe1')).toMatchObject(expected);
    const twice = createWatchersEyeItem(ids, 'twice', { ...source, doubleCorrupted: true });
    expect(twice.doubleCorrupted).toBe(true);
    expect(twice.rawText).toContain('Twice Corrupted');
  });

  it('keeps uncatalogued aura rolls when space permits and caps the selection at three distinct mods', () => {
    const unknown = 'Gain 5 Mana per Enemy Hit while affected by Clarity';
    const source = createWatchersEyeItem(['hatred_base_crit']);
    source.explicits.push(unknown);
    const two = createWatchersEyeItem(['hatred_base_crit', 'hatred_cold_pen'], 'two', source);
    expect(two.explicits).toContain(unknown);
    const three = createWatchersEyeItem([
      'hatred_base_crit', 'hatred_base_crit', 'hatred_cold_pen', 'zealotry_cast_speed', 'determination_armour',
    ], 'three', source);
    expect(three.explicits).not.toContain(unknown);
    expect(detectEquippedWatchersEyeState(three)?.modIds).toEqual([
      'hatred_base_crit', 'hatred_cold_pen', 'zealotry_cast_speed',
    ]);
  });

  it('saves an entirely uncatalogued Eye verbatim and stashes the original when the player edits it', () => {
    const { build, tree } = emptyTree();
    const unrecognizedLines = ['Gain 25 Energy Shield per Enemy Hit while affected by Discipline',
      'Gain 25 Life per Enemy Hit while affected by Vitality'];
    const source = parseItemText([
      'Rarity: UNIQUE', "Watcher's Eye", 'Prismatic Jewel', 'Limited to: 1',
      'Implicits: 1', 'Corrupted Blood cannot be inflicted on you',
      '4% increased maximum Energy Shield', '6% increased maximum Life', '6% increased maximum Mana',
      ...unrecognizedLines, 'Corrupted',
    ].join('\n'), 'imp_item_1', 'poe1')!;
    const original = structuredClone(source);
    const equipped = applyWatchersEyeToBuild(build, source, 36634).build;
    expect(detectEquippedWatchersEyeState(source)).toEqual({ modIds: [], unrecognizedLines });
    const sockets = listEndgameBuilderCandidateSockets(equipped, 'en', tree, 36634);
    expect(resolveEndgameBuilderState(equipped, sockets, [], ['Hatred'], 36634).selectedModIds).toEqual([]);
    for (const [locale, stash] of [['en', 'Build Stash'], ['zh-CN', '装备库'], ['zh-TW', '裝備庫']] as const) {
      const html = renderBuilder(equipped, 36634, locale);
      const notice = html.match(/data-testid="endgame-watchers-uncatalogued-notice"[^]*?<\/ul>/)?.[0];
      expect(notice).toContain(stash);
      if (locale === 'en') for (const line of unrecognizedLines) expect(notice).toContain(line);
      if (locale !== 'en') expect(notice).not.toMatch(/per Enemy Hit|while affected by/);
      if (locale === 'zh-TW') expect(notice).not.toMatch(/[宝库词缀护纪击获]/);
      expect(html).not.toMatch(/data-testid="watchers-mod-option" aria-pressed="true"/);
    }
    const saved = interactWithBuilder(equipped, 36634, [['watchers-equip-btn']]).build;
    expect(saved.items).toEqual({ imp_item_1: original });
    expect(saved.tree.socketedJewels).toEqual({ 36634: 'imp_item_1' });
    const edited = interactWithBuilder(saved, 36634, [['watchers-mod-option'], ['watchers-equip-btn']]).build;
    const id = edited.tree.socketedJewels![36634]!;
    expect(id).toMatch(/^watchers-eye-/);
    expect(edited.items.imp_item_1).toEqual(original);
    expect(edited.items[id]).toMatchObject({ corrupted: true, implicits: original.implicits,
      explicits: [...original.explicits.slice(0, 3), WATCHERS_EYE_MOD_CATALOG[0]!.modLine] });
    expect(edited.items[id]!.rawText).toContain('Limited to: 1');
    expect(edited.items[id]!.rawText).not.toContain('per Enemy Hit');
  });

  it('keeps mixed and extra lines safe even when a replacement reuses the imported ID', () => {
    const { build } = emptyTree();
    const source = importedEye();
    source.explicits.push('Custom roll');
    const equipped = applyWatchersEyeToBuild(build, source, 36634).build;
    expect(detectEquippedWatchersEyeState(source)).toEqual({
      modIds: ['hatred_base_crit', 'hatred_cold_pen'], unrecognizedLines: ['Custom roll'],
    });
    const edited = applyWatchersEyeToBuild(equipped, createWatchersEyeItem(['hatred_base_crit'], source.id), 36634).build;
    expect(edited.items[source.id]).toEqual(source);
    expect(edited.tree.socketedJewels![36634]).toMatch(/^watchers-eye-/);
    const other = listEndgameBuilderCandidateSockets(equipped).find(s => s.nodeId !== 36634)!;
    const reset = interactWithBuilder(equipped, 36634, [
      ['watchers-mod-option'], ['watchers-socket-select', other.nodeId], ['watchers-socket-select', 36634], ['watchers-equip-btn'],
    ]);
    expect(reset.build.items).toEqual({ imported: source });
  });

  it('warns in all three locales before evicting a different Eye and keeps its original item intact', () => {
    const { build } = emptyTree();
    const source = importedEye();
    const equipped = applyWatchersEyeToBuild(build, source, 36634).build;
    const warning = 'data-testid="endgame-watchers-limit-conflict"';
    expect(renderBuilder(equipped, 36634)).not.toContain(warning);
    for (const [locale, message] of [
      ['en', 'Limited to 1: socketing will automatically unsocket #36634.'],
      ['zh-CN', '此传奇珠宝仅限镶嵌 1 颗：镶嵌后将自动取下插槽 #36634 中的同名珠宝。'],
      ['zh-TW', '此傳奇珠寶僅限鑲嵌 1 顆：鑲嵌後將自動取下插槽 #36634 中的同名珠寶。'],
    ] as const) {
      const html = renderBuilder(equipped, 61419, locale);
      expect(html).toContain(warning);
      expect(html).toContain(message);
    }
    const incoming = createWatchersEyeItem(['zealotry_cast_speed'], source.id);
    const saved = applyWatchersEyeToBuild(equipped, incoming, 61419).build;
    const id = saved.tree.socketedJewels![61419]!;
    expect(id).not.toBe(source.id);
    expect(saved.tree.socketedJewels).toEqual({ 61419: id });
    expect(saved.items.imported).toEqual(source);
    expect(saved.items[id]).toEqual({ ...incoming, id });
  });

  it('opens the requested medium sub-socket, preserves displaced gear, and skips nested cluster hosts', () => {
    const { build, tree } = emptyTree();
    const cobalt: Item = { id: 'soul', name: 'Soul Glimmer', baseName: 'Cobalt Jewel', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [], explicits: ['7% increased maximum Life'] };
    const cluster: Item = { ...cobalt, id: 'host', name: 'Cluster', baseName: 'Large Cluster Jewel',
      implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets',
        'Added Small Passive Skills grant: 12% increased Cold Damage'], explicits: [] };
    const mind = { ...cobalt, id: 'mind', name: 'Mind Spark' };
    let equipped = allocateAndSocketJewelInBuild(build, 32763, cluster, tree);
    equipped = allocateAndSocketJewelInBuild(equipped, 26725, mind, tree);
    equipped = allocateAndSocketJewelInBuild(equipped, 33753, cobalt, tree);
    expect(equipped.tree.allocatedNodeIds).toContain(33753);
    const sockets = listEndgameBuilderCandidateSockets(equipped, 'en', tree, 33753);
    expect(resolveEndgameBuilderState(equipped, sockets, [], [], 33753).weSocketId).toBe(33753);
    expect(renderBuilder(equipped, 33753)).toMatch(/data-testid="watchers-socket-select"[^]*?value="33753" selected=""/);
    const eye = createWatchersEyeItem(['hatred_base_crit'], 'eye');
    const next = applyWatchersEyeToBuild(equipped, eye, 33753).build;
    expect(next.tree.socketedJewels).toMatchObject({ 33753: 'eye', 26725: 'mind', 32763: 'host' });
    expect(next.items.soul).toEqual(cobalt);
    expect(next.items.mind).toEqual(mind);
    expect(next.tree.allocatedNodeIds).toContain(33753);
    const pair = createForbiddenJewelPair('Nine Lives');
    const result = applyForbiddenPairToBuild(equipped, pair, { socket1: 6910, socket2: 33753, tree });
    expect(result.usedSockets).toEqual([6910, 33753]);
    expect(result.build.tree.socketedJewels).toMatchObject({ 6910: pair.flame.id, 33753: pair.flesh.id, 26725: 'mind' });
    expect(result.build.items.soul).toEqual(cobalt);
    equipped.items.soul = { ...cobalt, baseName: 'Medium Cluster Jewel' };
    expect(listEndgameBuilderCandidateSockets(equipped, 'en', tree, 33753).some(s => s.nodeId === 33753)).toBe(false);
    expect(applyWatchersEyeToBuild(equipped, eye, 33753).socketed).toBe(false);
  });

  it('rejects an explicit Cluster Jewel host on both tabs until valid targets are selected', () => {
    const { build, tree } = emptyTree();
    const host: Item = { id: 'host', name: 'Focus Core', baseName: 'Medium Cluster Jewel', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: ['Adds 4 Passive Skills'], explicits: [] };
    const equipped = applyWatchersEyeToBuild(build, importedEye(), 26725).build;
    equipped.items.host = host;
    equipped.tree.allocatedNodeIds.push(6910, 36634);
    equipped.tree.socketedJewels![6910] = host.id;
    const sockets = listEndgameBuilderCandidateSockets(equipped, 'en', tree, 6910);
    expect(sockets.some(s => s.nodeId === 6910)).toBe(false);
    expect(resolveEndgameBuilderState(equipped, sockets, [], [], 6910)).toMatchObject({
      rejectedSocketId: 6910, weSocketId: 0, ffSocket1: 0, ffSocket2: 0,
    });
    for (const id of [0, undefined]) expect(resolveEndgameBuilderState(equipped, sockets, [], [], id).weSocketId).toBe(26725);
    const warning = 'data-testid="endgame-unsupported-socket-notice"';
    const html = renderBuilder(equipped, 6910);
    expect(html).toContain(warning);
    expect(html).toContain('Select a target jewel socket');
    expect(html).toMatch(/data-testid="watchers-equip-btn"[^>]* disabled=""/);
    const chosen = interactWithBuilder(equipped, 6910, [['watchers-socket-select', 26725]]).html;
    expect(chosen).not.toContain(warning);
    expect(chosen).not.toMatch(/data-testid="watchers-equip-btn"[^>]* disabled=""/);
    const switched = interactWithBuilder(equipped, 6910, [
      ['watchers-socket-select', 26725], ['endgame-tab-forbidden'],
    ]).html;
    expect(switched).toContain(warning);
    expect(switched).toMatch(/data-testid="forbidden-equip-pair-btn"[^>]* disabled=""/);
    const partial = interactWithBuilder(equipped, 6910, [['endgame-tab-forbidden'], ['forbidden-socket-1', 36634]]).html;
    expect(partial).toContain(warning);
    expect(partial).toMatch(/data-testid="forbidden-equip-pair-btn"[^>]* disabled=""/);
    const ready = interactWithBuilder(equipped, 6910, [
      ['endgame-tab-forbidden'], ['forbidden-socket-1', 36634], ['forbidden-socket-2', 26725],
    ]).html;
    expect(ready).not.toContain(warning);
    expect(ready).not.toMatch(/data-testid="forbidden-equip-pair-btn"[^>]* disabled=""/);
    expect(equipped.tree.socketedJewels).toEqual({ 26725: 'imported', 6910: 'host' });
  });

  it('warns about both evicted Forbidden jewels, excluding either order of the selected sockets', () => {
    const { build, tree } = emptyTree();
    build.tree.allocatedNodeIds = [36634, 61419, 41263, 61834];
    const pair = createForbiddenJewelPair(listForbiddenClassNotables(build, tree)[0]!.name.en);
    const equipped = applyForbiddenPairToBuild(build, pair, { socket1: 36634, socket2: 61419, tree }).build;
    const warning = 'data-testid="endgame-forbidden-limit-conflict"';
    expect(renderBuilder(equipped, 36634)).not.toContain(warning);
    const swapped = interactWithBuilder(equipped, 36634, [['forbidden-socket-1', 61419]]).html;
    expect(swapped).not.toContain(warning);
    expect(swapped).toMatch(/data-testid="forbidden-socket-1"[^]*?value="61419" selected=""/);
    expect(swapped).toMatch(/data-testid="forbidden-socket-2"[^]*?value="36634" selected=""/);
    const one = interactWithBuilder(equipped, 36634, [['forbidden-socket-1', 41263]]).html;
    expect(one).toContain(warning);
    expect(one.match(/data-testid="endgame-forbidden-limit-conflict"[^]*?<\/p>/)?.[0]).not.toContain('#61419');
    for (const [locale, stash] of [['en', 'Build Stash'], ['zh-CN', '装备库'], ['zh-TW', '裝備庫']] as const) {
      const { html } = interactWithBuilder(equipped, 36634,
        [['forbidden-socket-1', 41263], ['forbidden-socket-2', 61834]], locale);
      const message = html.match(/role="status" data-testid="endgame-forbidden-limit-conflict"[^]*?<\/p>/)?.[0];
      expect(message).toContain('#36634');
      expect(message).toContain('#61419');
      expect(message).toContain(stash);
      expect(html.indexOf(warning)).toBeLessThan(html.indexOf('data-testid="forbidden-equip-pair-btn"'));
    }
    const moved = interactWithBuilder(equipped, 36634, [
      ['forbidden-socket-1', 41263], ['forbidden-socket-2', 61834], ['forbidden-equip-pair-btn'],
    ]);
    expect(moved.html).not.toContain(warning);
    expect(Object.keys(moved.build.tree.socketedJewels!)).toEqual(['41263', '61834']);
    expect(moved.build.items[pair.flame.id]).toEqual(pair.flame);
    expect(moved.build.items[pair.flesh.id]).toEqual(pair.flesh);
  });

  it('allows allocated or occupied virtual sub-sockets for both builders and rejects arbitrary IDs', () => {
    const { build, tree } = emptyTree();
    const virtual = 65540;
    const eye = createWatchersEyeItem(['hatred_base_crit'], 'eye');
    const pair = createForbiddenJewelPair('Nine Lives');
    expect(applyWatchersEyeToBuild(build, eye, virtual).socketed).toBe(false);
    expect(applyForbiddenPairToBuild(build, pair, { socket1: virtual, socket2: 26725, tree }).socketed).toBe(false);
    build.tree.clusterNodeIds = [virtual];
    const equipped = applyWatchersEyeToBuild(build, eye, virtual).build;
    expect(equipped.tree.socketedJewels![virtual]).toBe('eye');
    expect(listEndgameBuilderCandidateSockets(equipped, 'en', tree, virtual).some(s => s.nodeId === virtual)).toBe(true);
    const result = applyForbiddenPairToBuild(equipped, pair, { socket1: virtual, socket2: 26725, tree });
    expect(result.usedSockets).toEqual([virtual, 26725]);
    expect(result.build.tree.socketedJewels).toMatchObject({ [virtual]: pair.flame.id, 26725: pair.flesh.id });
    expect(result.build.items.eye).toEqual(eye);
  });

  it('hydrates the actual Flame and Flesh sockets in either order and rejects mismatched notables', () => {
    const { build, sockets, first, second } = emptyTree();
    const opts = [{ nodeId: 1, nameEn: 'Nine Lives', nameZh: '九命猫魂', nameZhTw: '九命貓魂' },
      { nodeId: 2, nameEn: 'Mastermind of Discord' }];
    const { flame, flesh } = createForbiddenJewelPair('Nine Lives');
    build.items = { [flame.id]: { ...flame, name: '禁斷之火', explicits: ['若禁斷之肉上有相符的詞綴，則配置「九命貓魂」'] },
      [flesh.id]: { ...flesh, name: '禁断之肉', explicits: ['若禁断之火上有匹配的词缀，则配置 九命猫魂'] } };
    build.tree.socketedJewels = { [first]: flesh.id, [second]: flame.id };
    expect(detectEquippedForbiddenPairState(build, sockets, opts, first)).toEqual({
      notableNodeId: 1, socket1: second, socket2: first,
    });
    build.items[flesh.id] = createForbiddenJewelPair('Mastermind of Discord').flesh;
    expect(detectEquippedForbiddenPairState(build, sockets, opts)).toBeNull();
  });

  it('offers reachable sockets with landmarks and localized costs, even with no allocations', () => {
    const { build, tree, sockets } = emptyTree();
    expect(sockets).toHaveLength(8);
    expect(sockets.every(s => !s.allocated && /Near .+.*\+\d+ pts/.test(s.label))).toBe(true);
    const tw = listEndgameBuilderCandidateSockets(build, 'zh-TW', tree);
    const cn = listEndgameBuilderCandidateSockets(build, 'zh-CN', tree);
    expect(tw[0]!.label).toMatch(/近「.+」.*\+\d+ 點/);
    expect(tw.map(s => s.label).join(' ')).not.toMatch(/[宝点镶团]/);
    expect(cn[0]!.label).toMatch(/近「.+」.*\+\d+ 点/);
  });

  it('restores the socket draft on empty targets and exposes equipped mods outside the active aura filter', () => {
    const { build, tree, sockets, first, second } = emptyTree();
    const opts = listForbiddenClassNotables(build, tree);
    const draft = { activeTab: 'forbidden' as const, selectedNotableId: opts[1]!.nodeId, selectedModIds: ['hatred_cold_pen'] };
    savePoe1EndgameSessionDraft(first, draft);
    expect(resolveEndgameBuilderState(build, sockets, opts, ['Hatred'], first)).toMatchObject(draft);
    const mods = ['hatred_base_crit', 'determination_armour'];
    const equipped = applyWatchersEyeToBuild(build, createWatchersEyeItem(mods), first).build;
    expect(resolveEndgameBuilderState(equipped, sockets, opts, ['Hatred'], first)).toMatchObject({
      activeTab: 'watchers', selectedModIds: mods, matchActiveOnly: false,
    });
    expect(resolveEndgameBuilderState(equipped, sockets, opts, ['Hatred'], second)).toMatchObject(draft);
  });

  it('auto-allocates a full path for the Eye and keeps the ID until a second spec shares it', () => {
    const { build, first, sockets } = emptyTree();
    const apply = (cur: Build, mod: string, id: string) =>
      applyWatchersEyeToBuild(cur, createWatchersEyeItem([mod], id), first).build;
    const next = apply(build, 'hatred_base_crit', 'eye');
    expect(next.tree.allocatedNodeIds.length).toBe(Number(sockets[0]!.label.match(/\+(\d+) pts/)![1]));
    expect(next.tree.allocatedNodeIds).toContain(first);
    expect(build.tree.allocatedNodeIds).toEqual([]);
    const updated = apply(apply(next, 'hatred_cold_pen', 'eye-2'), 'determination_armour', 'eye-3');
    expect(Object.keys(updated.items)).toEqual(['eye']);
    expect(detectEquippedWatchersEyeState(updated.items.eye)?.modIds).toEqual(['determination_armour']);
    updated.treeSpecs = [updated.tree, { ...updated.tree }];
    updated.activeTreeSpecIndex = 0;
    const split = apply(updated, 'hatred_base_crit', 'eye');
    expect(split.tree.socketedJewels![first]).not.toBe('eye');
    expect(split.treeSpecs![1]!.socketedJewels![first]).toBe('eye');
    expect(split.items.eye).toEqual(updated.items.eye);
  });

  it('auto-allocates both paths, opens from Flesh on the right tab and reuses only exclusive IDs', () => {
    const { build, tree, sockets, first, second } = emptyTree();
    const opts = listForbiddenClassNotables(build, tree);
    const pair = createForbiddenJewelPair(opts[1]!.name.en, { flameId: 'red', fleshId: 'blue' });
    const initial = applyForbiddenPairToBuild(build, pair, { tree });
    expect(initial.usedSockets).toEqual([first, second]);
    expect(initial.build.tree.allocatedNodeIds).toEqual(expect.arrayContaining([first, second]));
    expect(initial.build.tree.allocatedNodeIds.length).toBeGreaterThan(2);
    expect(resolveEndgameBuilderState(initial.build, sockets, opts, [], second)).toMatchObject({
      activeTab: 'forbidden', ffSocket1: first, ffSocket2: second, selectedNotableId: opts[1]!.nodeId,
    });
    expect(resolveEndgameBuilderState(initial.build, sockets, opts, [], first, 'watchers').activeTab).toBe('watchers');
    const edit = (cur: Build) => applyForbiddenPairToBuild(cur, createForbiddenJewelPair(opts[2]!.name.en),
      { socket1: first, socket2: second, tree }).build;
    const updated = edit(edit(initial.build));
    expect(Object.keys(updated.items).sort()).toEqual(['blue', 'red']);
    expect(updated.items.red!.explicits[0]).toContain(opts[2]!.name.en);
    updated.treeSpecs = [updated.tree, { ...updated.tree, socketedJewels: { [second]: 'blue' } }];
    updated.activeTreeSpecIndex = 0;
    const split = edit(updated);
    expect(split.tree.socketedJewels![first]).toBe('red');
    expect(split.tree.socketedJewels![second]).not.toBe('blue');
    expect(split.treeSpecs![1]!.socketedJewels![second]).toBe('blue');
  });
});
