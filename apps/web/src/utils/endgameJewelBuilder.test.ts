import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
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
  filterForbiddenNotables,
  filterWatchersEyeMods,
  listForbiddenClassNotables,
  WATCHERS_EYE_AURA_CATALOG,
  WATCHERS_EYE_MOD_CATALOG,
} from './endgameJewelBuilder';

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

      // 5. Fallback to adding both items when < 2 allocated sockets exist
      const oneSocketBuild: Build = {
        ...witchBuild,
        tree: { ...witchBuild.tree, allocatedNodeIds: [26725] },
      };
      const fallback = applyForbiddenPairToBuild(oneSocketBuild, pair, { tree });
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
