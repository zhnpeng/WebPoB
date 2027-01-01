import { deepStrictEqual } from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type GameId, type Locale, type Mod, type PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild, createShortestPathFinder, getGemsForGame, getUniquesForGame, instantiateUniqueItem,
  registerLocaleOverlay, registerUniques, setRegisteredGems, type CompactUniqueEntry, getTreeForGame, hydrateCompactTree, registerBaseItems,
  registerGemsData, registerTreeData, registerTimelessJewelData, registerTimelessLutBuffer,
} from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { ModDB } from './modDb.js';
import * as engine from './engine.js';
import * as setupPipeline from './calcSetup.js';
import { computeHeatmapBatch, computeNodePowerBatch } from './calcBreakdown.js';
import { rankUniqueUpgradesForSlot, type RankedUniqueUpgrade } from './itemOptimizer.js';
import { rankSupportGemsForGroup } from './supportOptimizer.js';
import { buildTimelessJewelItemText } from './poe1/timelessJewelFinder.js';

const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
const mod = (name: string, type: Mod['type'], value: Mod['value'], tags?: Mod['tags']): Mod =>
  ({ name, type, value, tags, flags: 0, keywordFlags: 0, source: 'Synthetic' });

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerTreeData(hydrateCompactTree(read(`${game}-tree-${game === 'poe1' ? '3_30' : '0_5'}.json`)));
    registerGemsData(game, read(`${game}-gems.json`));
    registerBaseItems(read(`${game}-bases.json`));
    const nodes: PassiveTreeData['nodes'] = {
      100: { id: 100, kind: 'start', name: { en: 'Start', zh: '起点' }, x: 0, y: 0, adjacent: [], stats: [] },
    };
    for (let i = 101; i <= 160; i++) {
      nodes[100]!.adjacent.push(i);
      nodes[i] = { id: i, kind: i === 160 ? 'keystone' : i % 2 ? 'small' : 'notable',
        name: { en: i === 160 ? 'Resolute Technique' : `Damage ${i}`, zh: '伤害' },
        x: i, y: 0, adjacent: [100], stats: i === 160 ? ['Your hits can\'t be Evaded', 'Never deal Critical Strikes'] : [`${i - 100}% increased Damage`] };
    }
    registerTreeData({ game, version: 'advisor-parity', classStartNodeIds: { Marauder: 100, Witch: 100 }, nodes });
  }
  const timeless = read('poe1-timeless-jewels.json');
  registerTimelessJewelData('poe1', timeless);
  for (const jewel of Object.values(timeless.jewels) as Array<{ file?: string }>) {
    if (jewel.file) registerTimelessLutBuffer(jewel.file, inflateRawSync(fs.readFileSync(path.join(dataDir, jewel.file))));
  }
});

function buildFor(game: GameId): Build {
  const build = createEmptyBuild(game);
  build.classId = game === 'poe1' ? 'Marauder' : 'Witch';
  build.ascendancyId = 'None'; build.level = 90;
  build.tree = { ...build.tree, treeVersion: 'advisor-parity', allocatedNodeIds: [100],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: {}, socketedJewels: {} };
  build.items = {}; build.equipped = {}; build.config.customMods = '';
  const gem = getGemsForGame(game).find(g => g.name.en === (game === 'poe1' ? 'Fireball' : 'Spark'))!;
  expect(gem).toBeDefined();
  build.skills = [{ id: 'main', enabled: true, label: 'Main', gems: [
    { instanceId: 'active', gemId: gem.id, level: 20, quality: 0, enabled: true },
  ] }];
  build.mainSkillGroupId = 'main';
  return build;
}

describe('ModDB zero-copy parent overlays', () => {
  it('prefers active child overrides and preserves scopes through flattened clones', () => {
    const parent = new ModDB();
    parent.setEvalContext({ conditions: {}, multipliers: {}, stats: {}, skillTypes: { Spell: true } });
    parent.addMods([mod('Cap', 'OVERRIDE', 10), mod('Multiplier:X', 'OVERRIDE', 10),
      mod('OtherCap', 'OVERRIDE', 11), mod('Damage', 'BASE', 100), mod('Damage', 'INC', 13), mod('Damage', 'MORE', 13.4)]);
    const child = parent.createChild();
    child.getEvalContext().skillTypes!.Spell = false;
    expect(parent.getEvalContext().skillTypes!.Spell).toBe(true);
    child.setCondition('Gate', true);
    child.addMods([mod('Cap', 'OVERRIDE', 20, [{ type: 'Condition', var: 'Gate' }]),
      mod('Multiplier:X', 'OVERRIDE', 20, [{ type: 'Condition', var: 'Gate' }]),
      mod('OtherCap', 'OVERRIDE', 21), mod('Damage', 'INC', 17), mod('Damage', 'MORE', 7.3)]);
    const clone = child.clone(), twice = clone.clone();
    for (const db of [child, clone, twice]) {
      expect(db.override('Cap')).toBe(20);
      expect(db.calcStatTotal('Cap')).toBe(20);
      expect(db.calcStat('Cap').total).toBe(20);
      expect(db.getEvalContext().multipliers.X).toBe(20);
      // The local scope wins even when another requested name appears first in the parent.
      expect(db.override(['Cap', 'OtherCap'])).toBe(20);
      expect(db.calcStatTotal(['Cap', 'OtherCap'])).toBe(20);
      expect(db.sum('INC', 'Damage')).toBe(30);
      expect(db.more('Damage')).toBe(child.more('Damage'));
      db.setCondition('Gate', false);
      expect(db.override('Cap')).toBe(10);
      expect(db.calcStatTotal('Cap')).toBe(10);
      expect(db.getEvalContext().multipliers.X).toBe(10);
      expect(db.override(['Cap', 'OtherCap'])).toBe(21);
      expect(db.calcStatTotal(['Cap', 'OtherCap'])).toBe(21);
    }
    expect(parent.override('Cap')).toBe(10);
    expect(parent.getEvalContext().multipliers.X).toBe(10);
    expect(child.clone().calcStat('Damage').sources).toEqual(child.calcStat('Damage').sources);
  });
  it('matches independent clones through multiple parents, queries, setters and derived transitions', () => {
    const parent = new ModDB();
    parent.setCondition('Gate', true); parent.setStat('Str', 30); parent.setMultiplier('PowerCharge', 3);
    parent.addMods([
      mod('Damage', 'BASE', 10), mod('Damage', 'INC', 25), mod('Damage', 'MORE', 13),
      mod('Condition:Dependent', 'FLAG', true, [{ type: 'Condition', var: 'Gate' }]),
      mod('Multiplier:Live', 'BASE', 4, [{ type: 'Condition', var: 'Gate' }]),
      mod('Life', 'BASE', 2, [{ type: 'Multiplier', var: 'Live' }]),
      mod('Accuracy', 'BASE', 2, [{ type: 'PerStat', stat: 'Str', div: 1 }]),
      mod('Always', 'FLAG', true), mod('Cap', 'OVERRIDE', 7),
    ]);
    const child = parent.createChild(), clone = parent.clone();
    for (const db of [child, clone]) {
      db.addMods([mod('Damage', 'INC', 10), mod('AdditionalCap', 'OVERRIDE', 9)]);
      db.setStat('Str', 40);
    }
    const grandchild = child.createChild(), standalone = clone.clone();
    const compare = () => {
      for (const [a, b] of [[child, clone], [grandchild, standalone]]) {
        expect(a!.sum('BASE', 'Accuracy')).toBe(b!.sum('BASE', 'Accuracy'));
        expect(a!.flag('Always')).toBe(b!.flag('Always'));
        expect(a!.flag('Condition:Dependent')).toBe(b!.flag('Condition:Dependent'));
        expect(a!.override('Cap')).toBe(b!.override('Cap'));
        expect(a!.more('Damage')).toBe(b!.more('Damage'));
        expect(a!.calcStat('Damage')).toEqual(b!.calcStat('Damage'));
        expect(a!.calcStatTotal('Damage')).toBe(b!.calcStat('Damage').total);
        expect(a!.sum('BASE', 'Life')).toBe(b!.sum('BASE', 'Life'));
        expect(a!.entriesByPrefix('')).toEqual(b!.entriesByPrefix(''));
      }
    };
    compare();
    for (const db of [child, clone, grandchild, standalone]) db.setCondition('Gate', false);
    compare();
    expect(grandchild.getEvalContext().conditions.Dependent).toBe(false);
    expect(grandchild.getEvalContext().multipliers.Live).toBe(0);
    expect(parent.getEvalContext().conditions.Dependent).toBe(true);
    expect(parent.getEvalContext().stats.Str).toBe(30);
    expect(parent.calcStatTotal('Damage')).toBe(parent.calcStat('Damage').total);
    const detached = grandchild.clone();
    detached.entriesByPrefix('Damage')[0]![1].splice(0);
    expect(grandchild.calcStatTotal('Damage')).toBeGreaterThan(0);
  });

  it('inherits live explicit contexts and newly registered derived variables without sticky child writes', () => {
    const parent = new ModDB(), child = parent.createChild();
    child.sum('BASE', 'Life'); // Prime the query view before the parent's derived flag exists.
    parent.setCondition('Gate', true);
    parent.addMod(mod('Condition:Dependent', 'FLAG', true, [{ type: 'Condition', var: 'Gate' }]));
    parent.addMod(mod('Life', 'BASE', 10, [{ type: 'Condition', var: 'Dependent' }]));
    expect(child.sum('BASE', 'Life')).toBe(10);
    parent.setCondition('Gate', false);
    expect(child.sum('BASE', 'Life')).toBe(0);
    parent.setEvalContext({ conditions: { Gate: true }, stats: { Str: 80 }, multipliers: { Count: 5 } });
    expect(child.getEvalContext().stats.Str).toBe(80);
    expect(child.getEvalContext().multipliers.Count).toBe(5);
    expect(child.sum('BASE', 'Life')).toBe(10);
    child.setEvalContext({ conditions: { ChildOnly: true }, stats: { Dex: 20 }, multipliers: {} });
    parent.setStat('Str', 90);
    expect(child.getEvalContext().stats).toMatchObject({ Str: 90, Dex: 20 });
    expect(child.sum('BASE', 'Life')).toBe(10);
    expect(parent.getEvalContext().conditions.ChildOnly).toBeUndefined();
  });

  it('preserves independent inherited Damage rounding and numeric evaluation without breakdown entries', () => {
    const parent = new ModDB(); parent.addMods([mod('Damage', 'BASE', 100), mod('Damage', 'MORE', 13.4)]);
    const child = parent.createChild(), clone = parent.clone();
    for (const db of [child, clone]) {
      db.separateInheritedDamageMultipliers();
      db.addMod(mod('Damage', 'MORE', 13.4));
      db.addMod({ ...mod('Damage', 'INC', 20), flags: ModFlag.Attack });
    }
    expect(child.more('Damage')).toBe(clone.more('Damage'));
    expect(child.calcStat('Damage', ModFlag.Attack)).toEqual(clone.calcStat('Damage', ModFlag.Attack));
    expect(child.calcStatTotal('Damage', ModFlag.Attack)).toBe(clone.calcStat('Damage', ModFlag.Attack).total);
    expect(child.createChild().calcStat('Damage')).toEqual(child.clone().calcStat('Damage'));
    let attributionReads = 0;
    const numeric = new ModDB();
    numeric.addMod({ ...mod('Life', 'BASE', 10), get source() { attributionReads++; return 'Synthetic'; } });
    expect(numeric.calcStatTotal('Life')).toBe(10);
    expect(attributionReads).toBe(0);
    expect(numeric.calcStat('Life').sources).toHaveLength(1);
    expect(attributionReads).toBe(1);
  });
});

function fullCalculationRunner(base: Build): engine.PreparedBuildOffenceRunner {
  return {
    baseline: engine.calculateBuild(base), canReuse: false, canReuseNodes: false,
    diagnostics: { setupRuns: 1, reusedCandidates: 0, fullCandidates: 0 },
    evaluateSkills: skills => engine.calculateBuild({ ...base, skills }),
    evaluateNodeMods: candidate => engine.calculateBuild(candidate),
  };
}

describe('Incremental advisors preserve full-calculation numerical identity', () => {
  it('fully evaluates class-switchable, contextual-header and structured-only passive nodes', () => {
    const build = buildFor('poe2');
    const original = getTreeForGame('poe2', 'advisor-parity');
    const tree = structuredClone(original);
    tree.version = 'advisor-switchable';
    tree.nodes[101]!.stats = ['100% increased Damage'];
    tree.nodes[101]!.classOptions = { Witch: { name: 'Witch choice', stats: ['25% increased Damage'] } };
    tree.nodes[102]!.stats = ['Storm and Plant Spells:', '100% increased Damage'];
    tree.nodes[103]!.stats = [];
    registerTreeData(tree);
    build.tree.treeVersion = tree.version;
    const baseline = engine.calculateBuild(build);
    const spy = vi.spyOn(setupPipeline, 'prepareCalcSetup');
    let actual: ReturnType<typeof computeNodePowerBatch>;
    try {
      actual = computeNodePowerBatch(build, [101, 102, 103], baseline);
      expect(spy).toHaveBeenCalledTimes(4); // One preparation plus one full calculation per unsafe node.
    } finally { spy.mockRestore(); }
    for (const id of [101, 102, 103]) deepStrictEqual(actual!.get(id), engine.computeNodePower(build, id, baseline));
    const runner = engine.prepareBuildOffenceRunner(build, baseline);
    const candidate = { ...build, tree: { ...build.tree, allocatedNodeIds: [100, 101] } };
    expect(runner.evaluateNodeMods(candidate, [mod('Damage', 'INC', 100)])).toEqual(engine.calculateBuild(candidate));
    expect(runner.diagnostics.fullCandidates).toBe(1);
  });
  for (const game of ['poe1', 'poe2'] as const) {
    it(`${game}: support rankings equal naive per-candidate calculation exactly`, () => {
      const build = buildFor(game);
      const optimized = rankSupportGemsForGroup(build, 'main', 1000);
      const spy = vi.spyOn(engine, 'prepareBuildOffenceRunner').mockImplementation(fullCalculationRunner);
      try {
        engine.invalidateAdvisorAssets(game);
        deepStrictEqual(optimized, rankSupportGemsForGroup(build, 'main', 1000));
        expect(spy).toHaveBeenCalledOnce();
        expect(optimized.length).toBeGreaterThan(0);
      } finally { spy.mockRestore(); }
    });

    it(`${game}: batches match individual node deltas across smalls, notables, keystones and allocation removal`, () => {
      const build = buildFor(game), baseline = engine.calculateBuild(build);
      const ids = [101, 102, 103, 104, 160, 100];
      const deltas = computeNodePowerBatch(build, ids, baseline);
      for (const id of ids) expect(deltas.get(id)).toEqual(engine.computeNodePower(build, id, baseline));
      build.tree.allocatedNodeIds.push(101);
      expect(computeNodePowerBatch(build, [101]).get(101)).toEqual(engine.computeNodePower(build, 101));
    });

    it(`${game}: reuse reduces actual setup runs and does not bleed state between candidates`, () => {
      const build = buildFor(game), runner = engine.prepareBuildOffenceRunner(build);
      expect(runner.canReuse).toBe(true);
      expect(runner.baseline).toEqual(engine.calculateBuild(build));
      const support = getGemsForGame(game).find(g => engine.isOffenceOnlySupport(g))!;
      const skills = [{ ...build.skills[0]!, gems: [...build.skills[0]!.gems,
        { instanceId: 'support', gemId: support.id, level: 20, quality: 0, enabled: true }] }];
      const expected = engine.calculateBuild({ ...build, skills });
      for (let i = 0; i < 4; i++) expect(runner.evaluateSkills(skills)).toEqual(expected);
      expect(runner.diagnostics).toEqual({ setupRuns: 1, reusedCandidates: 4, fullCandidates: 0 });
      expect(runner.evaluateSkills(build.skills)).toEqual(runner.baseline);
      // Changing the active gem is never an incremental support addition.
      const changed = [{ ...build.skills[0]!, gems: [] }];
      expect(runner.evaluateSkills(changed)).toEqual(engine.calculateBuild({ ...build, skills: changed }));
      expect(runner.diagnostics.fullCandidates).toBe(1);
    });

    it(`${game}: ordinary ascendancy support searches reuse setup but passive changes retain the full pipeline`, () => {
      const build = buildFor(game);
      build.tree.treeVersion = game === 'poe1' ? '3_30' : '0_5';
      build.ascendancyId = game === 'poe1' ? 'Juggernaut' : 'Stormweaver';
      const tree = getTreeForGame(game, build.tree.treeVersion);
      const notable = Object.values(tree.nodes).find(node => node.ascendancyId === build.ascendancyId && node.kind === 'notable')!;
      expect(notable).toBeDefined();
      build.tree.allocatedNodeIds = [tree.classStartNodeIds[build.classId]!, notable.id];
      const runner = engine.prepareBuildOffenceRunner(build);
      expect(runner.canReuse).toBe(true);
      expect(runner.canReuseNodes).toBe(false);
      for (const support of getGemsForGame(game).filter(engine.isOffenceOnlySupport)) {
        const skills = [{ ...build.skills[0]!, gems: [...build.skills[0]!.gems,
          { instanceId: 'support', gemId: support.id, level: 20, quality: 0, enabled: true }] }];
        expect(runner.evaluateSkills(skills)).toEqual(engine.calculateBuild({ ...build, skills }));
      }
      expect(runner.diagnostics.setupRuns).toBe(1);
    });
  }

  it('falls back for reservation supports and Timeless-conquered radius nodes', () => {
    const build = buildFor('poe1');
    const runner = engine.prepareBuildOffenceRunner(build);
    const support = getGemsForGame('poe1').find(g => /^Arrogance(?: Support)?$/.test(g.name.en))!;
    expect(support).toBeDefined();
    const skills = [{ ...build.skills[0]!, gems: [...build.skills[0]!.gems,
      { instanceId: 'reservation', gemId: support.id, level: 20, quality: 0, enabled: true }] }];
    expect(runner.evaluateSkills(skills)).toEqual(engine.calculateBuild({ ...build, skills }));
    expect(runner.diagnostics.fullCandidates).toBe(1);
    build.tree.treeVersion = '3_30';
    const tree = getTreeForGame('poe1', '3_30'), socket = tree.nodes[26725]!;
    const ids = Object.values(tree.nodes).filter(n => n.kind === 'notable' &&
      (n.x - socket.x) ** 2 + (n.y - socket.y) ** 2 <= 1800 ** 2).slice(0, 3).map(n => n.id);
    build.items.timeless = parseItemText(buildTimelessJewelItemText({ jewelKey: 'lethalPride', seed: 12345, conqueror: 'Kaom' }), 'timeless', 'poe1')!;
    build.tree.socketedJewels = { 26725: 'timeless' };
    build.tree.allocatedNodeIds = [tree.classStartNodeIds.Marauder!, 26725, ...ids];
    expect(engine.prepareBuildOffenceRunner(build).canReuse).toBe(false);
    const baseline = engine.calculateBuild(build), results = computeNodePowerBatch(build, ids, baseline);
    for (const id of ids) expect(results.get(id)).toEqual(engine.computeNodePower(build, id, baseline));
  });

  it('retains full selection semantics when an explicitly selected main group is disabled', () => {
    const build = buildFor('poe2');
    build.skills.push({ ...build.skills[0]!, id: 'disabled', enabled: false, weaponSets: [2] });
    build.mainSkillGroupId = 'disabled';
    const runner = engine.prepareBuildOffenceRunner(build);
    expect(runner.canReuse).toBe(false);
    expect(runner.baseline).toEqual(engine.calculateBuild(build));
  });

  it('benchmarks a batch against naive evaluation while asserting deterministic outputs and no input mutation', () => {
    const build = buildFor('poe1');
    for (const slot of ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Belt', 'Ring 1', 'Ring 2', 'Amulet'] as const) {
      build.items[slot] = { id: slot, slotType: slot, name: 'Synthetic Rare', baseName: 'Synthetic Base',
        rarity: 'RARE', quality: 0, implicits: [], explicits: ['+50 to maximum Life', '+30 to maximum Mana',
          '+20 to Strength', '+20 to Dexterity', '+20 to Intelligence', '+30% to Fire Resistance',
          '+30% to Cold Resistance', '+30% to Lightning Resistance', '20% increased Damage'] };
      build.equipped[slot] = slot;
    }
    const snapshot = JSON.stringify(build);
    const ids = Array.from({ length: 59 }, (_, i) => 101 + i);
    const baseline = engine.calculateBuild(build);
    const setupSpy = vi.spyOn(setupPipeline, 'prepareCalcSetup');
    const t0 = performance.now();
    const expected = new Map(ids.map(id => [id, engine.computeNodePower(build, id, baseline)]));
    const naiveMs = performance.now() - t0;
    const naiveSetups = setupSpy.mock.calls.length;
    setupSpy.mockClear();
    const t1 = performance.now(), actual = computeNodePowerBatch(build, ids, baseline);
    const batchMs = performance.now() - t1;
    const batchSetups = setupSpy.mock.calls.length;
    setupSpy.mockRestore();
    expect(naiveSetups).toBe(59);
    expect(batchSetups).toBe(1);
    expect(actual).toEqual(expected);
    expect(computeNodePowerBatch(build, [...ids].reverse(), baseline)).toEqual(new Map([...expected].reverse()));
    expect(JSON.stringify(build)).toBe(snapshot);
    console.info(`Advisor benchmark: ${ids.length} nodes; naive=${naiveMs.toFixed(2)}ms batch=${batchMs.toFixed(2)}ms`);
  });
});

function localizedBuild(game: GameId, locale: Locale) {
  if (locale === 'zh-TW') registerLocaleOverlay(game, locale, read(`${game}-i18n-zh-TW.json`));
  const build = buildFor(game);
  const group = build.skills[0]!;
  const active = getGemsForGame(game).find(gem => gem.id === group.gems[0]!.gemId)!;
  group.label = locale === 'en' ? active.name.en : locale === 'zh-CN' ? active.name.zh : active.name.zhTw!;
  expect(group.label).toBeTruthy();
  build.name = group.label;
  return build;
}

function registerCandidates(game: GameId) {
  const entry = (en: string, b: string, s: string, damage: number, life: number): CompactUniqueEntry =>
    ({ en, b, s, zh: '测试', zhTw: '測試', e: [`${damage}% increased Damage`, `+${life} to maximum Life`] });
  const uniques = [
    entry('Rejected', 'Gold Ring', 'Ring 1', 0, 0),
    entry('First', 'Gold Ring', 'Ring 1', 20, 120),
    entry('FIRST', 'Gold Ring', 'Ring 1', 80, 450),
    entry('Second', 'Gold Ring', 'Ring 1', 40, 60),
    entry('One Hand', game === 'poe1' ? 'Carved Wand' : 'Akoyan Club', 'Weapon 1', 15, 100),
    entry('Shield', 'Buckler', 'Weapon 2', 35, 120),
    entry('Two Hands', game === 'poe1' ? 'Brass Maul' : 'Anvil Maul', 'Weapon 1', 45, 150),
    entry('Sceptre', game === 'poe1' ? 'Bronze Sceptre' : 'Aromatic Sceptre', 'Weapon 1', 25, 110),
    entry('Flask', 'Life Flask', 'Flask 1', 65, 130),
    entry('Charm', 'Ruby Charm', 'Charm 1', 50, 90),
    entry('Coin', 'Coin', "Prospero's Coin 1", 50, 90),
  ];
  registerUniques({ game, count: uniques.length, uniques });
  return uniques;
}

// Explicit eligibility and catalog order for the fixture, independent of the index and caches.
function replayUniques(build: Build, slot: EquipmentSlotId, objective: 'dps' | 'ehp', entries: CompactUniqueEntry[]) {
  const baseline = engine.calculateBuild(build);
  const dps = baseline.offence.fullDps ?? baseline.offence.totalDps;
  const ehp = baseline.defence.effectiveHitPool;
  const results: RankedUniqueUpgrade[] = [];
  for (const unique of entries) {
    const item = instantiateUniqueItem(build.game, unique);
    item.id = `__sim_uniq_${results.length}`;
    const next = engine.calculateBuild({
      ...build, items: { ...build.items, [item.id]: item }, equipped: { ...build.equipped, [slot]: item.id },
      ...(slot.startsWith('Flask ') ? { activeFlaskSlots: { ...build.activeFlaskSlots, [slot]: true } } : {}),
    });
    const dpsDelta = Math.round(((next.offence.fullDps ?? next.offence.totalDps) - dps) * 100) / 100;
    const ehpDelta = Math.round((next.defence.effectiveHitPool - ehp) * 100) / 100;
    if (objective === 'dps' ? dpsDelta <= 0.5 : ehpDelta <= 5) continue;
    results.push({
      unique, item, dpsDelta, ehpDelta,
      dpsDeltaPct: dps > 0 ? Math.round(dpsDelta / dps * 1000) / 10 : 100,
      ehpDeltaPct: Math.round(ehpDelta / Math.max(1, ehp) * 1000) / 10,
      lifeDelta: next.defence.life - baseline.defence.life,
      esDelta: next.defence.energyShield - baseline.defence.energyShield,
    });
  }
  return results.sort((a, b) => objective === 'dps'
    ? b.dpsDelta - a.dpsDelta || b.ehpDelta - a.ehpDelta
    : b.ehpDelta - a.ehpDelta || b.dpsDelta - a.dpsDelta);
}

describe('Exact batch and uncached advisor parity', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} %s heatmap and hover keep distinct allocation semantics`, locale => {
      const build = localizedBuild(game, locale);
      build.tree.allocatedNodeIds.push(104);
      const ids = [160, 104, 105, 100, 101, 105, 103];
      const baseline = engine.calculateBuild(build);
      const expected = new Map(ids.map(id => [id, engine.computeNodePower(build, id, baseline)]));
      deepStrictEqual([...computeNodePowerBatch(build, ids)], [...expected]);
      const spy = vi.spyOn(setupPipeline, 'prepareCalcSetup');
      try {
        const heat = computeHeatmapBatch(build, ids.reverse());
        expect(spy).toHaveBeenCalledTimes(2); // Baseline and keystone only, even with PoE 2's empty sets.
        deepStrictEqual(heat.baseline, baseline);
        deepStrictEqual([...heat.deltas], [...new Set(ids)].filter(id => !expected.get(id)!.isAllocated)
          .map(id => [id, expected.get(id)]));
      } finally { spy.mockRestore(); }
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} %s compares both unique objectives with full item replay`, locale => {
      const build = localizedBuild(game, locale);
      const entries = registerCandidates(game);
      const cases: [EquipmentSlotId, number[]][] = [
        ['Ring 1', [0, 1, 3]], ['Weapon 2', [4, 5, 7]], ['Weapon 1', [4, 6, 7]],
        ['Ring 3', [0, 1, 3]], ['Weapon 2 Swap', [4, 5, 7]], ['Flask 2', [8]],
        ['Charm 2', [9]], ["Prospero's Coin 2", [10]],
      ];
      if (locale === 'zh-CN') cases.reverse();
      for (const [slot, indexes] of cases) {
        for (const sort of ['ehp', 'dps'] as const) {
          const expected = replayUniques(build, slot, sort, indexes.map(i => entries[i]!));
          const limited = rankUniqueUpgradesForSlot(build, slot, sort, 1);
          deepStrictEqual(limited, expected.slice(0, 1));
          if (limited[0]) {
            limited[0].item.explicits[0] = 'mutated';
            limited[0].unique.en = 'mutated';
          }
          const spy = vi.spyOn(engine, 'calculateBuild');
          try {
            deepStrictEqual(rankUniqueUpgradesForSlot(structuredClone(build), slot, sort, 20), expected);
            expect(spy).not.toHaveBeenCalled();
          } finally { spy.mockRestore(); }
        }
      }
    });

    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} %s supports match full add and replacement runs`, locale => {
      const build = localizedBuild(game, locale);
      const gems = getGemsForGame(game);
      const supports = gems.filter(engine.isOffenceOnlySupport);
      const group = build.skills[0]!;
      group.includeInFullDps = true;
      group.gems.push({ instanceId: 'old', gemId: supports[0]!.id, enabled: true, level: 1, quality: 0 });
      setRegisteredGems(game, [...gems.filter(g => g.id === group.gems[0]!.gemId), ...supports]);
      try {
        for (const replaceInstanceId of [undefined, 'old']) {
          const options = { replaceInstanceId, includeNonPositive: true };
          const ref = vi.spyOn(engine, 'prepareBuildOffenceRunner').mockImplementation(fullCalculationRunner);
          const rank = (limit: number) => rankSupportGemsForGroup(structuredClone(build), 'main', limit, options);
          let expected;
          try {
            expected = rank(100);
            expect(ref).toHaveBeenCalledOnce();
          } finally { ref.mockRestore(); }
          expect(expected.length).toBeGreaterThan(0);
          engine.invalidateAdvisorAssets(game);
          const spy = vi.spyOn(engine, 'prepareBuildOffenceRunner');
          try {
            const first = rank(1);
            deepStrictEqual(first, expected.slice(0, 1));
            first[0]!.gem.name.en = 'mutated';
            deepStrictEqual(rank(100), expected);
            expect(spy).toHaveBeenCalledOnce();
          } finally { spy.mockRestore(); }
        }
      } finally { setRegisteredGems(game, gems); }
    });
  }
});

describe('Advisor isolation and invalidation', () => {
  it.each(['poe1', 'poe2'] as const)('%s protects occupied simulation IDs without changing accepted-result numbering', game => {
    const build = buildFor(game);
    const entries = registerCandidates(game);
    const equipped = (id: string): Build => ({
      ...build, equipped: { Helmet: id },
      items: { [id]: { id, name: 'Rare Helm', baseName: 'Iron Hat', rarity: 'RARE', slotType: 'Helmet',
        quality: 0, implicits: [], explicits: ['+300 to maximum Life', '100% increased Damage'] } },
    });
    const collision = equipped('__sim_uniq_0');
    const original = structuredClone(collision);
    const expected = replayUniques(equipped('helmet'), 'Ring 1', 'dps', [entries[0]!, entries[1]!, entries[3]!]);
    deepStrictEqual(expected.map(row => row.item.id), ['__sim_uniq_1', '__sim_uniq_0']);
    deepStrictEqual(rankUniqueUpgradesForSlot(collision, 'Ring 1'), expected);
    deepStrictEqual(collision, original);

    const filtered = equipped('helmet');
    filtered.items.ring = instantiateUniqueItem(game, entries[1]!);
    filtered.items.ring.id = 'ring';
    filtered.equipped['Ring 2'] = 'ring';
    const result = rankUniqueUpgradesForSlot(filtered, 'Ring 2');
    deepStrictEqual(result, replayUniques(filtered, 'Ring 2', 'dps', [entries[0]!, entries[3]!]));
    expect(result[0]?.item.id).toBe('__sim_uniq_0');
    deepStrictEqual(rankUniqueUpgradesForSlot(collision, 'Ring 1'), expected);
  });

  it('rechecks one-handed eligibility across the same off-hand family and weapon sets', () => {
    const build = buildFor('poe2');
    const entries = registerCandidates(build.game);
    const tree = structuredClone(getTreeForGame(build.game, build.tree.treeVersion));
    tree.version = 'advisor-handedness';
    tree.nodes[160]!.name.en = "Giant's Blood";
    registerTreeData(tree);
    build.tree.treeVersion = tree.version;
    build.tree.weaponSet3NodeIds = [160];
    for (const active of [1, 3, 2] as const) {
      build.activeWeaponSet = active;
      const slot = active === 1 ? 'Weapon 2' : active === 2 ? 'Weapon 2 Swap' : 'Weapon 2 Set 3';
      const indexes = active === 3 ? [4, 5, 6, 7] : [4, 5, 7];
      const expected = replayUniques(build, slot, 'ehp', indexes.map(i => entries[i]!));
      deepStrictEqual(rankUniqueUpgradesForSlot(build, slot, 'ehp'), expected);
    }
  });

  it('keeps the selected main skill and Spirit costs when ranking a pure buff group', () => {
    const build = buildFor('poe2');
    build.config.customMods = '+200 to Spirit';
    build.config.conditionLowLife = true;
    build.skills.push({ id: 'buff', enabled: true, label: 'Ghost Dance', gems: [
      { instanceId: 'buff', gemId: 'poe2_ghostdance', level: 20, quality: 0, enabled: true },
    ] });
    const rank = () => rankSupportGemsForGroup(build, 'buff', 1000, { includeNonPositive: true });
    const spy = vi.spyOn(engine, 'prepareBuildOffenceRunner').mockImplementation(fullCalculationRunner);
    let expected;
    try {
      expected = rank();
      expect(spy.mock.calls[0]![0].mainSkillGroupId).toBe('main');
      expect(expected.some(row => row.spiritCostDelta > 0)).toBe(true);
    } finally { spy.mockRestore(); }
    engine.invalidateAdvisorAssets(build.game);
    deepStrictEqual(rank(), expected);
    deepStrictEqual(rank(), expected);
  });

  it('skips empty baselines and invalidates on catalog, tree and asset replacement', () => {
    const build = buildFor('poe2');
    const game = build.game;
    const entries = registerCandidates(game);
    const spy = vi.spyOn(engine, 'calculateBuild');
    try {
      deepStrictEqual(rankUniqueUpgradesForSlot(build, 'Helmet'), []);
      expect(spy).not.toHaveBeenCalled();
      registerUniques({ game, count: 1, uniques: [{ ...entries[1]!, s: 'Helmet' }] });
      const rank = () => rankUniqueUpgradesForSlot(build, 'Helmet');
      const expected = rank();
      expect(expected).toHaveLength(1);
      deepStrictEqual(rank(), expected);
      expect(spy).toHaveBeenCalledTimes(2);
      registerTreeData(structuredClone(getTreeForGame(game, build.tree.treeVersion)));
      deepStrictEqual(rank(), expected);
      engine.invalidateAdvisorAssets(game);
      deepStrictEqual(rank(), expected);
      expect(spy).toHaveBeenCalledTimes(6);
      registerUniques({ game, count: 0, uniques: [] });
      deepStrictEqual(rank(), []);
      expect(spy).toHaveBeenCalledTimes(6);
    } finally { spy.mockRestore(); }
  });

  it('distinguishes signed zero, absent fields, sparse entries and ordering, and evicts old keys', () => {
    const build = buildFor('poe1');
    const cache = new engine.AdvisorResultCache<number>();
    const compute = vi.fn(() => [1, 2]);
    const rank = (inputs: unknown) => cache.rank(build, inputs, 2, compute);
    const values = [-0, 0, {}, { x: undefined }, [, 1], [undefined, 1], { x: 1, y: 2 }, { y: 2, x: 1 }];
    for (const value of values) {
      rank(value)[0] = -1;
      deepStrictEqual(rank(structuredClone(value)), [1, 2]);
    }
    expect(compute).toHaveBeenCalledTimes(values.length);
    rank(-0);
    expect(compute).toHaveBeenCalledTimes(values.length + 1);
    const before = compute.mock.calls.length;
    build.config.enemyFireResist = -0;
    rank('signed');
    build.config.enemyFireResist = 0;
    rank('signed');
    expect(compute).toHaveBeenCalledTimes(before + 2);
  });

  it('does not publish a partial support ranking after an interrupted simulation', () => {
    const build = buildFor('poe1');
    const runner = engine.prepareBuildOffenceRunner(build);
    const evaluate = vi.spyOn(runner, 'evaluateSkills')
      .mockImplementationOnce(() => runner.baseline)
      .mockImplementationOnce(() => { throw new Error('cancelled'); });
    const prepare = vi.spyOn(engine, 'prepareBuildOffenceRunner').mockReturnValueOnce(runner);
    const rank = () => rankSupportGemsForGroup(build, 'main', 5, { includeNonPositive: true });
    try {
      expect(rank).toThrow('cancelled');
      expect(evaluate).toHaveBeenCalledTimes(2);
      const complete = rank();
      expect(complete).toHaveLength(5);
      deepStrictEqual(rank(), complete);
      expect(prepare).toHaveBeenCalledTimes(2);
    } finally { prepare.mockRestore(); evaluate.mockRestore(); }
  });

  it.each([1, 2, 3] as const)('filters aliases in shared and active weapon set %i only', activeWeaponSet => {
    const build = buildFor('poe2');
    const tree = structuredClone(getTreeForGame(build.game, build.tree.treeVersion));
    tree.version = 'advisor-alias';
    tree.nodes[110]!.shadowOfNodeId = 101;
    tree.nodes[111]!.shadowOfNodeId = 102;
    registerTreeData(tree);
    build.activeWeaponSet = activeWeaponSet;
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [100, 110],
      weaponSet1NodeIds: [111], weaponSet2NodeIds: [103], weaponSet3NodeIds: [104] };
    const ids = [110, 104, 100, 102, 103, 111, 101, 105];
    const baseline = engine.calculateBuild(build);
    const expected = ids.map(id => engine.computeNodePower(build, id, baseline));
    deepStrictEqual([...computeNodePowerBatch(build, ids).values()], expected);
    const heat = computeHeatmapBatch(build, ids);
    deepStrictEqual([...heat.deltas.values()], expected.filter(row => !row.isAllocated));
    deepStrictEqual([...heat.deltas.keys()], [104, 102, 103, 111, 105].filter(id =>
      (id === 111 ? 102 : id) !== 101 + activeWeaponSet));
  });

  it('reports the path actually simulated for mastery unlocks and a shared jewel across weapon sets', () => {
    const build = buildFor('poe2');
    const tree = structuredClone(getTreeForGame('poe2', 'advisor-parity'));
    tree.version = 'advisor-unlocked-paths';
    const edges: Record<number, number[]> = {
      100: [101, 102, 110], 101: [100, 103], 103: [101, 104], 104: [103],
      102: [100, 112], 110: [100, 111], 111: [110, 112], 112: [102, 111],
    };
    for (const [id, adjacent] of Object.entries(edges)) tree.nodes[Number(id)]!.adjacent = adjacent;
    tree.nodes[101]!.variantEffects = [{ id: 900, name: { en: 'Choice', zh: '选择' }, stats: [] }];
    tree.nodes[103]!.variantRequirement = { nodeId: 101, effectId: 900 };
    tree.nodes[112]!.kind = 'jewel';
    registerTreeData(tree);
    build.activeWeaponSet = 1;
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [100, 101],
      weaponSet1NodeIds: [102], weaponSet2NodeIds: [110], masteryEffects: { 101: '900' } };
    const before = structuredClone(build);
    const heat = computeHeatmapBatch(build, [112, 104, 112, 101]);
    expect(heat.pathCosts.get(104)).toBe(2);
    // The one-step path from 102 cannot allocate a global jewel on a weapon set.
    expect(heat.pathCosts.get(112)).toBe(2);
    expect(heat.pathCosts.has(101)).toBe(false);
    for (const [id, delta] of heat.deltas) deepStrictEqual(delta, engine.computeNodePower(build, id));
    deepStrictEqual(build, before);
    build.tree.masteryEffects = {};
    expect(computeHeatmapBatch(build, [104]).pathCosts.has(104)).toBe(false);
  });

  it.each(['poe1', 'poe2'] as const)('invalidates in-place catalog changes only for %s', game => {
    const build = buildFor(game);
    const catalog = getGemsForGame(game);
    const gem = catalog.find(entry => entry.id === build.skills[0]!.gems[0]!.gemId)!;
    const original = gem.castTime;
    const cache = new engine.AdvisorResultCache<number>();
    const compute = vi.fn(() => [gem.castTime ?? 0]);
    const rank = () => cache.rank(build, {}, 1, compute);
    try {
      rank();
      gem.castTime = 11;
      engine.invalidateAdvisorAssets(game === 'poe1' ? 'poe2' : 'poe1');
      rank();
      expect(compute).toHaveBeenCalledOnce();
      engine.invalidateAdvisorAssets(game);
      expect(rank()).toEqual([11]);
      expect(compute).toHaveBeenCalledTimes(2);
    } finally {
      gem.castTime = original;
      engine.invalidateAdvisorAssets(game);
    }
  });

  it('preserves root and edge tie order across resumed BFS, unlocks and weapon-set restrictions', () => {
    const tree = structuredClone(getTreeForGame('poe2', 'advisor-parity'));
    const edges: Record<number, number[]> = {
      100: [103, 102, 160, 107], 101: [104], 102: [105], 103: [105], 104: [105],
      105: [106], 106: [], 107: [108], 108: [], 160: [109], 109: [],
    };
    for (const [id, adjacent] of Object.entries(edges)) tree.nodes[Number(id)]!.adjacent = adjacent;
    tree.nodes[106]!.unlockConstraint = { nodes: [101] };
    tree.nodes[107]!.isOnlyWeaponSet = true;
    const roots = new Set([100, 101]);
    const path = createShortestPathFinder(tree, roots);
    const weapon = createShortestPathFinder(tree, roots, { forbidUnallocatedGlobalNodes: true });
    roots.clear();
    deepStrictEqual(path(105), [103, 105]);
    deepStrictEqual(path(102), [102]);
    deepStrictEqual(path(109), [160, 109]);
    deepStrictEqual(path(108), []);
    deepStrictEqual(path(106), [103, 105, 106]);
    deepStrictEqual(weapon(109), []);
    deepStrictEqual(weapon(108), [107, 108]);
    deepStrictEqual(createShortestPathFinder(tree, new Set([101, 100]))(106), [104, 105, 106]);
    deepStrictEqual(createShortestPathFinder(tree, new Set([100]))(106), []);
  });
});
