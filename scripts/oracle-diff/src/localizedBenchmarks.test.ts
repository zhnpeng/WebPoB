import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from '../../../packages/calc/src/calcSetup.js';
import { calculateBuild } from '../../../packages/calc/src/engine.js';
import {
  locales, localizedCase, pasteBuild, registerLocalizedItems, shards,
} from '../../../packages/calc/src/localizedOracleFixtures.js';
import { registerOracleData, rootDir } from '../../../packages/calc/src/oracleTestFixtures.js';
import { buildItemViaCanonicalPipeline } from '../../../packages/codec/src/canonicalItemBuilder.js';
import { resolveLuaCacheDir } from '../../sync-data/src/exportGuard.js';
import { runUpstreamOracle } from './generate.js';
import { endgameMetrics, LOCALIZED_ORACLE_BENCHMARKS as benchmarks } from './localizedBenchmarks.js';

const root = path.join(rootDir, 'fixtures/oracle/localized');
const index = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'));
const cache = resolveLuaCacheDir(process.env.WEBPOB_ORACLE_ROOT || rootDir);
const repo = (game: string) => path.join(cache, game === 'poe1' ? 'upstream-pob' : 'upstream-pob2');
const han = /\p{Script=Han}/u;

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

it('indexes every version, case and English reference exactly once', () => {
  expect(index.shards.map(({ pobCommit, ...shard }: { pobCommit: string }) => {
    expect(pobCommit).toMatch(/^[a-f0-9]{40}$/);
    return shard;
  })).toEqual(shards.map(({ cases, ...shard }) => ({
    ...shard, cases: cases.map(c => ({ caseId: c.caseId, oracleIds: c.steps.map(s => s.oracleId) })),
  })));
  const cases = shards.flatMap(s => s.cases);
  expect(cases).toHaveLength(25);
  expect(new Set(cases.map(c => c.caseId)).size).toBe(cases.length);
  expect(new Set(benchmarks.map(b => b.id)).size).toBe(benchmarks.length);
  expect(benchmarks.map(b => b.id)).toEqual(cases.flatMap(c => c.steps.map(s => s.oracleId)));
  const corpus = JSON.stringify([index, cases]);
  expect(corpus).not.toMatch(/:\/\/|(?:^|[\\/])(?:users|home|private|tmp)[\\/]|[.]local\b|@|github_pat_|gh[pousr]_|\b[a-f\d]{32}\b|PRIVATE KEY|<Notes|buildName=/i);
  for (const { id, xml, game } of benchmarks) {
    expect(xml, id).not.toMatch(han);
    expect(xml, id).not.toContain('<!-- rotation -->');
    const build = xmlToBuild(xml);
    expect(build.game).toBe(game);
    expect(build.tree.treeVersion).toBe(game === 'poe1' ? '3_30' : '1_0');
    expect(build.skills.some(g => g.enabled && g.gems.length)).toBe(true);
  }
});

for (const { cases, game } of shards) {
  it.each(cases)('$caseId has native inputs and preserves pasted modifier buckets in the canonical builder', sample => {
    expect(Object.keys(sample.locales).sort()).toEqual([...locales].sort());
    expect(sample.steps.some(s => s.oracleId === sample.caseId)).toBe(true);
    const entry = localizedCase(sample.caseId);
    for (const lang of locales) {
      const input = sample.locales[lang];
      expect(input.clipboard.length).toBeGreaterThan(0);
      expect(!!input.amuletInstead).toBe(!!sample.passivePath);
      const clips = [...input.clipboard];
      if (input.amuletInstead) clips.push(input.amuletInstead.clipboard);
      for (const clip of clips) {
        const [header, body] = clip.split('\n--------\n');
        expect(header!.split('\n').length).toBeGreaterThanOrEqual(3);
        // Unmodified white bases and fixed-only uniques have a header only.
        if (!body) expect(sample.fixedMods?.length || /Normal|普通/.test(header!)).toBeTruthy();
        expect(header).toMatch(lang === 'en' ? /^Item Class: .+\nRarity: /
          : lang === 'zh-CN' ? /^物品种类：.+\n稀有度：/ : /^物品種類：.+\n稀有度：/);
      }
      const native = [...input.skills ?? [], input.extraCurse, input.passive?.name,
        ...input.passive?.lines ?? [], ...input.passive?.alternateLines ?? []].filter((s): s is string => !!s);
      const lines = [...clips, ...native, input.customMods, ...(input.amuletInstead ? [input.amuletInstead.customMods] : [])]
        .flatMap(text => text.split('\n')).filter(line => line && line !== '--------');
      if (!input.skills) expect(input.customMods.trim()).toBeTruthy();
      for (const line of lines) {
        if (lang === 'en') expect(line).not.toMatch(han);
        else {
          const text = line.replace(/^\{(?:enchant|fractured|implicit)\}/, '');
          expect(text).toMatch(han);
          expect(text).not.toMatch(/[a-z]/i);
        }
      }
      const build = pasteBuild(entry, lang, !!input.amuletInstead);
      for (const item of Object.values(build.items)) {
        const mods = item.modLines ?? [];
        const canonical = buildItemViaCanonicalPipeline({
          ...item, game, grantedSkills: undefined, // already encoded by the implicit lines
          enchantMods: mods.filter(m => m.bucket === 'enchant').map(m => m.line),
          implicitMods: mods.filter(m => m.bucket === 'implicit').map(m => m.line),
          runeMods: mods.filter(m => m.bucket === 'rune').map(m => m.line),
          desecratedMods: mods.filter(m => m.desecrated).map(m => m.line),
          fracturedMods: mods.filter(m => m.fractured).map(m => m.line),
          explicitMods: mods.filter(m => m.bucket === 'explicit' && !m.fractured && !m.desecrated).map(m => m.line),
        });
        expect(canonical.modLines ?? []).toEqual(mods);
        expect(canonical.grantedSkills ?? []).toEqual(item.grantedSkills ?? []);
        build.items[item.id] = canonical;
      }
      const before = pasteBuild(entry, lang, !!input.amuletInstead);
      expect(calculateBuild(build)).toEqual(calculateBuild(before));
    }
  });
}

function strict(actual: number, expected: number, label: string) {
  expect(Number.isFinite(actual) && Number.isFinite(expected), label).toBe(true);
  if (expected === 0) expect(actual, label).toBe(0);
  else expect(Math.abs(actual - expected) / Math.abs(expected), label).toBeLessThanOrEqual(0.005);
}

function metrics(build: Build, expanded = false) {
  const setup = expanded ? runCalcSetup(build) : undefined;
  const { offence: o, defence: d } = calculateBuild(build);
  // Skyfall shows a two-decimal cast rate. Recover its unrounded rate from the single hit.
  const speed = o.mainSkillName.en === 'Skyfall' ? o.hitDps / o.averageHit : o.speed;
  return {
    ...(setup && {
      Spirit: d.spirit, SpiritReserved: d.spiritReserved, SpiritUnreserved: d.spiritUnreserved,
      Tribute: setup.db.sum('BASE', 'Tribute'), DamageTaken: setup.auraEnemyDb.sum('INC', 'DamageTaken'),
      ManaCost: o.manaCost, LifeCost: o.lifeCost ?? 0, SkillTriggerRate: o.triggerRate ?? 0,
      ManaRegen: d.manaRegen, ProjectileCount: o.projectileCount ?? 0,
      AreaOfEffectMod: o.areaOfEffectMod ?? 1,
    }),
    LifeRegen: d.lifeRegen, Str: d.str, BlockChance: d.blockChance,
    Life: d.life, Mana: d.mana, EnergyShield: d.energyShield, Ward: d.ward ?? 0,
    LifeUnreserved: d.lifeUnreserved, ManaUnreserved: d.manaUnreserved,
    Armour: d.armour, Evasion: d.evasion, FireResist: d.fireResist, ColdResist: d.coldResist,
    LightningResist: d.lightningResist, ChaosResist: d.chaosResist,
    PhysicalMaximumHitTaken: d.maxPhysHitTaken, TotalEHP: d.effectiveHitPool,
    CombinedDPS: o.totalDps, TotalDPS: o.hitDps, FullDPS: o.fullDps ?? 0,
    AverageDamage: o.averageHit * o.hitChance / 100, Speed: speed, HitChance: o.hitChance,
    IgniteDPS: o.igniteDps, BleedDPS: o.bleedDps, TotalPoisonDPS: o.poisonDps,
  };
}

// Freeze each outstanding producer difference independently of the Lua golden.
// All 13 pre-Round-3 producer differences have been retired across Tracks A & B.
const producerDiffs: Record<string, Record<string, number>> = {};

function compareWeb(id: string, field: string, actual: number, expected: number) {
  // PoB accepts the illegal shield on import. Retain the item, but require
  // Web to exclude every shield contribution (including +100 Life).
  if (id === 'poe2_loc_giants_blood_swap_giantNo') {
    const legal: Record<string, number> = { Life: 1287, BlockChance: 0, Armour: 0, FireResist: -50, PhysicalMaximumHitTaken: 1287 };
    if (field in legal) {
      expect(actual, field).toBe(legal[field]);
      return;
    }
  }
  if (id === 'poe2_loc_tecrod_set_cost_empty' && field === 'TotalEHP') {
    // Unsocketing restores Chaos Inoculation. Web exposes integer EHP at one life.
    expect(expected).toBeCloseTo(8.669951, 6);
    expect(actual).toBe(Math.round(expected));
    return;
  }
  const prior = producerDiffs[id]?.[field];
  if (prior !== undefined && actual === prior && !process.env.ORACLE_STRICT_PRODUCERS) return;
  strict(actual, expected, field);
}

it.each(benchmarks)('$id matches the frozen upstream metrics offline', async bench => {
  await setImmediate();
  const entry = localizedCase(bench.id);
  const expanded = 'ManaCost' in entry.step.expected;
  const values = metrics(pasteBuild(entry, 'en'), expanded);
  const keys = ['Life', 'Mana', 'EnergyShield', 'Ward', 'CombinedDPS', 'TotalDPS', 'FullDPS', 'AverageDamage', 'Speed'] as const;
  const required: string[] = [...keys, ...endgameMetrics(entry.sample.caseId)];
  const variant = entry.step.variant;
  if (variant?.startsWith('fang')) required.push('TotalPoisonDPS', 'BlockChance');
  if (variant?.startsWith('aul')) required.push('ManaUnreserved', 'LifeRegen', 'Armour');
  if (variant?.startsWith('rings')) required.push('FireResist', 'ColdResist');
  if (variant?.startsWith('giant')) required.push('BlockChance', 'Armour', 'Str', 'FireResist', 'PhysicalMaximumHitTaken');
  if (expanded) {
    required.push('DamageTaken', 'ManaCost', 'LifeCost', 'SkillTriggerRate', 'ManaRegen', 'LifeRegen');
    if (entry.game === 'poe2') required.push('Tribute');
    if (bench.id.includes('invention_web')) required.push('AreaOfEffectMod');
    if (bench.id.includes('automation_disgorged') && !entry.step.main) required.push('ProjectileCount');
  }
  expect(Object.keys(entry.step.expected).sort()).toEqual(required.sort());
  for (const key of required) compareWeb(bench.id, key, values[key as keyof typeof values]!, entry.step.expected[key]!);
});

describe.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !shards.every(s => existsSync(repo(s.game))))('live localized LuaJIT references', () => {
  it('uses the recorded upstream revisions', () => {
    for (const { game, pobCommit } of index.shards) {
      expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo(game), encoding: 'utf8' }).trim()).toBe(pobCommit);
    }
  });
  // Serial execution caps LuaJIT at one process even when Vitest runs other files.
  it.each(benchmarks)('$id', async bench => {
    const entry = localizedCase(bench.id);
    const oracle = await runUpstreamOracle(bench);
    for (const [key, expected] of Object.entries(entry.step.expected)) {
      expect(oracle[key as keyof typeof oracle], key).toBe(expected);
    }
    for (const build of [xmlToBuild(bench.xml), pasteBuild(entry, 'en')]) {
      for (const [name, value] of Object.entries(metrics(build))) {
        if (entry.step.variant && !(name in entry.step.expected)) continue;
        compareWeb(bench.id, name, value, oracle[name as keyof ReturnType<typeof metrics>]!);
      }
    }
  }, 35_000);

  it('compares the second wand grant as a hit preview without a trigger event', async () => {
    const bench = benchmarks.find(b => b.id.endsWith('_storm_caster_wand'))!;
    const xml = bench.xml.replace('mainSocketGroup="1"', 'mainSocketGroup="2"');
    const oracle = await runUpstreamOracle({ ...bench, xml });
    const { offence } = calculateBuild(xmlToBuild(xml));
    strict(offence.averageHit, oracle.AverageHit, 'Elemental Discharge');
    strict(offence.hitDps, oracle.TotalDPS, 'No trigger');
    expect(oracle.TotalDPS).toBe(0);
  }, 35_000);
});
