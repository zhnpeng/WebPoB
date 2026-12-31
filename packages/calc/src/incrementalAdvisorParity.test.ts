import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ModFlag, type Build, type GameId, type Mod, type PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild, getGemsForGame, getTreeForGame, hydrateCompactTree, registerBaseItems,
  registerGemsData, registerTreeData, registerTimelessJewelData, registerTimelessLutBuffer,
} from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { ModDB } from './modDb.js';
import * as engine from './engine.js';
import * as setupPipeline from './calcSetup.js';
import { computeNodePowerBatch } from './calcBreakdown.js';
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
    for (const id of [101, 102, 103]) expect(actual!.get(id)).toEqual(engine.computeNodePower(build, id, baseline));
    const runner = engine.prepareBuildOffenceRunner(build, baseline);
    const candidate = { ...build, tree: { ...build.tree, allocatedNodeIds: [100, 101] } };
    expect(runner.evaluateNodeMods(candidate, [mod('Damage', 'INC', 100)])).toEqual(engine.calculateBuild(candidate));
    expect(runner.diagnostics.fullCandidates).toBe(1);
  });
  for (const game of ['poe1', 'poe2'] as const) {
    it(`${game}: support rankings equal naive per-candidate calculation exactly`, () => {
      const build = buildFor(game);
      const optimized = rankSupportGemsForGroup(build, 'main', 1000);
      const spy = vi.spyOn(engine, 'prepareBuildOffenceRunner').mockImplementation(base => ({
        baseline: engine.calculateBuild(base), canReuse: false, canReuseNodes: false,
        diagnostics: { setupRuns: 1, reusedCandidates: 0, fullCandidates: 0 },
        evaluateSkills: skills => engine.calculateBuild({ ...base, skills }),
        evaluateNodeMods: candidate => engine.calculateBuild(candidate),
      }));
      try {
        expect(optimized).toEqual(rankSupportGemsForGroup(build, 'main', 1000));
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
