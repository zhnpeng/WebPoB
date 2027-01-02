import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectLuaHeadlessErrors, POE2_MIN_UPSTREAM_COMMIT_WITH_2718,
  POE2_TARGET_UPSTREAM_COMMIT, resolveLuaCacheDir, runProtectedLuaExport,
  validateExportedJsonFiles, type ExportPaths,
} from './exportGuard.js';
import { parseOracleRunnerOutput, verifyPoe2OracleBaseline } from '../../oracle-diff/src/generate.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CACHE = resolveLuaCacheDir(ROOT);
const PRE_2718 = '9a094f80853e72e5ca4a71530363dd5ea478dcb0';
const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-export-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function pathsIn(dir: string, clusters = false): ExportPaths {
  return {
    bases: path.join(dir, 'poe2-bases.json'),
    gems: path.join(dir, 'poe2-gems-lua.json'),
    uniques: path.join(dir, 'poe2-uniques.json'),
    ...(clusters ? { clusters: path.join(dir, 'poe1-clusters.json') } : {}),
  };
}

function payloads(game = 'poe2') {
  const map = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`asset${i}`, { en: `Asset ${i}` }]));
  return {
    bases: { game, count: 100, bases: map(100) },
    gems: { game, count: 100, gems: map(100) },
    uniques: { game, count: 50, uniques: Object.values(map(50)) },
    clusters: { game, count: 1, notables: map(1) },
  };
}

async function writePayloads(paths: ExportPaths, data = payloads()) {
  for (const key of Object.keys(paths) as Array<keyof ExportPaths>) {
    await fs.writeFile(paths[key]!, JSON.stringify(data[key]));
  }
}

async function sentinels(paths: ExportPaths) {
  const original = new Map<string, Buffer>();
  for (const file of Object.values(paths)) {
    const bytes = Buffer.from(`sentinel:${path.basename(file)}\n\0\xff`, 'latin1');
    await fs.writeFile(file, bytes);
    original.set(file, bytes);
  }
  return original;
}

async function expectPreserved(original: Map<string, Buffer>) {
  for (const [file, bytes] of original) expect(await fs.readFile(file)).toEqual(bytes);
}

describe('Lua export structural and boot guards', () => {
  it('recognizes errors on either stream, including zero-exit headless tracebacks', () => {
    expect(detectLuaHeadlessErrors('Modules/Data.lua:1107: table index is nil\nstack traceback:', '')).toHaveLength(2);
    for (const line of ['HeadlessWrapper.lua:23:', 'Error loading module', 'attempt to index a nil value']) {
      expect(detectLuaHeadlessErrors('', line)).toEqual([line]);
    }
    expect(detectLuaHeadlessErrors('Exported 1780 poe2 base items', 'a harmless warning')).toEqual([]);
  });

  it.each(['bases', 'gems', 'uniques'] as const)('rejects zero %s with exact file and counts', async (key) => {
    const paths = pathsIn(await tempDir());
    const data = payloads();
    data[key].count = 0;
    await writePayloads(paths, data);
    await expect(validateExportedJsonFiles(paths, 'poe2')).rejects.toThrow(new RegExp(`${key} .*count=0.*minimum=`));
  });

  it.each(['bases', 'gems', 'uniques'] as const)('rejects mismatched %s counts', async (key) => {
    const paths = pathsIn(await tempDir());
    const data = payloads();
    data[key].count = key === 'gems' ? data[key].count - 1 : data[key].count + 1;
    await writePayloads(paths, data);
    await expect(validateExportedJsonFiles(paths, 'poe2')).rejects.toThrow(/actual entries=/);
  });

  it('rejects below-floor counts, wrong shapes/game, missing and malformed files, and empty clusters', async () => {
    const paths = pathsIn(await tempDir(), true);
    await writePayloads(paths);
    await fs.writeFile(paths.bases, JSON.stringify({ game: 'poe2', count: 1, bases: { only: {} } }));
    await fs.writeFile(paths.gems, JSON.stringify({ game: 'poe1', count: 100, gems: [] }));
    await fs.writeFile(paths.uniques, '{broken');
    await fs.writeFile(paths.clusters!, JSON.stringify({ game: 'poe2', count: 0, notables: {} }));
    await expect(validateExportedJsonFiles(paths, 'poe2')).rejects.toThrow(/bases.*count=1[\s\S]*gems.*expected game=poe2[\s\S]*uniques[\s\S]*clusters.*count=0/);
    await fs.unlink(paths.bases);
    await expect(validateExportedJsonFiles(paths, 'poe2')).rejects.toThrow(/bases.*ENOENT/);
    await writePayloads(paths);
    await fs.writeFile(paths.gems, JSON.stringify({ game: 'poe2', count: 100, gems: Array(100).fill({}) }));
    await expect(validateExportedJsonFiles(paths, 'poe2')).rejects.toThrow(/gems.*actual entries=-1/);
  });

  it('validates complete PoE1 and PoE2 exports and never accepts zero with an overridden floor', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const paths = pathsIn(await tempDir(), game === 'poe1');
      await writePayloads(paths, payloads(game));
      expect(await validateExportedJsonFiles(paths, game)).toEqual({ bases: 100, gems: 100, uniques: 50, clusters: game === 'poe1' ? 1 : 0 });
      await fs.writeFile(paths.bases, JSON.stringify({ game, count: 0, bases: {} }));
      await expect(validateExportedJsonFiles(paths, game, { minimumCounts: { bases: 0 } })).rejects.toThrow(/minimum=1/);
    }
  });

  it('accepts legacy duplicate gem names by default and rejects them in strict mode', async () => {
    const paths = pathsIn(await tempDir());
    const data = payloads();
    data.gems = { game: 'poe2', count: 971, gems: Object.fromEntries(Array.from({ length: 963 }, (_, i) => [`gem${i}`, { en: 'Gem' }])) };
    await writePayloads(paths, data);
    expect((await validateExportedJsonFiles(paths, 'poe2')).gems).toBe(971);
    await expect(validateExportedJsonFiles(paths, 'poe2', { requireExactGemKeyCount: true })).rejects.toThrow(/exact gem key count required/);
  });
});

describe('protected export process and promotion', () => {
  // A real child process writes the same positional outputs as the Lua CLI.
  // This keeps fast process-failure coverage independent of the optional Lua cache.
  async function fixture(mode: string, game: 'poe1' | 'poe2' = 'poe2') {
    const dir = await tempDir();
    const targets = pathsIn(dir, game === 'poe1');
    const original = await sentinels(targets);
    const runner = path.join(dir, 'runner.cjs');
    const capture = path.join(dir, 'staged-path.txt');
    await fs.writeFile(runner, `
const fs = require('node:fs');
const [game, ...outputs] = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(capture)}, outputs[0]);
const data = ${JSON.stringify(payloads(game))};
const keys = ['bases', 'gems', 'uniques', 'clusters'];
for (let i = 0; i < outputs.length; i++) {
  if (${JSON.stringify(mode)} === 'missing' && i === 1) continue;
  if (${JSON.stringify(mode)} === 'empty') { data[keys[i]].count = 0; data[keys[i]][keys[i]] = {}; }
  fs.writeFileSync(outputs[i], ${JSON.stringify(mode)} === 'malformed' ? '{broken' : JSON.stringify(data[keys[i]]));
}
if (${JSON.stringify(mode)} === 'headless') console.log('Modules/Data.lua:1107: table index is nil');
if (${JSON.stringify(mode)} === 'failure') { console.error('runner failed'); process.exit(7); }
console.log('Exported fixture');
`);
    return {
      original, capture, dir,
      options: { game, luajitBin: process.execPath, luaScript: runner, upstreamSrc: dir, targetPaths: targets },
    };
  }

  it.each(['failure', 'headless', 'empty', 'missing', 'malformed'])('preserves every target byte on %s and removes staging', async (mode) => {
    const { options, original, capture, dir } = await fixture(mode);
    await expect(runProtectedLuaExport(options)).rejects.toThrow(/Protected Lua export failed/);
    await expectPreserved(original);
    const stagedFile = await fs.readFile(capture, 'utf8');
    expect(path.dirname(stagedFile)).not.toBe(dir);
    expect(existsSync(path.dirname(stagedFile))).toBe(false);
  });

  it.each(['poe1', 'poe2'] as const)('promotes validated %s data with same-filesystem atomic renames and cleans temporary files', async (game) => {
    const { options, capture, dir } = await fixture('success', game);
    const rename = vi.spyOn(fs, 'rename');
    const result = await runProtectedLuaExport(options);
    expect(result.stdout).toContain('Exported fixture');
    expect(result.counts).toEqual({ bases: 100, gems: 100, uniques: 50, clusters: game === 'poe1' ? 1 : 0 });
    expect(await validateExportedJsonFiles(options.targetPaths, game)).toEqual(result.counts);
    expect(rename).toHaveBeenCalledTimes(Object.keys(options.targetPaths).length);
    for (const [source, target] of rename.mock.calls) {
      expect(path.dirname(path.dirname(String(source)))).toBe(path.dirname(String(target)));
    }
    expect((await fs.readdir(dir)).some((file) => file.startsWith('.webpob-export-'))).toBe(false);
    expect(existsSync(path.dirname(await fs.readFile(capture, 'utf8')))).toBe(false);
  });

  it('rolls back earlier promotions if a later rename fails', async () => {
    const { options, original, dir } = await fixture('success');
    const rename = fs.rename.bind(fs);
    let calls = 0;
    vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
      if (++calls === 2) throw new Error('synthetic rename failure');
      return rename(...args);
    });
    await expect(runProtectedLuaExport(options)).rejects.toThrow('synthetic rename failure');
    await expectPreserved(original);
    expect((await fs.readdir(dir)).some((file) => file.startsWith('.webpob-export-'))).toBe(false);
  });
});

describe('Oracle output and baseline guard', () => {
  it('reports boot failures before missing markers or even apparently valid JSON', () => {
    expect(() => parseOracleRunnerOutput('Modules/Data.lua:1107: table index is nil\nstack traceback:', '', 'spark')).toThrow(/headless init failure for spark.*#2718/);
    expect(() => parseOracleRunnerOutput('__ORACLE_JSON_START__\n{"CombinedDPS":88}\n__ORACLE_JSON_END__', 'stack traceback:', 'spark')).toThrow(/headless init failure/);
  });

  it('parses bounded JSON with harmless logs and rejects malformed/incomplete output', () => {
    expect(parseOracleRunnerOutput('warning\n__ORACLE_JSON_START__\n{"CombinedDPS":88.367857}\n__ORACLE_JSON_END__\nfinished', '', 'spark').CombinedDPS).toBe(88.367857);
    expect(() => parseOracleRunnerOutput('no markers', '', 'spark')).toThrow('Oracle marker missing for spark');
    expect(() => parseOracleRunnerOutput('__ORACLE_JSON_START__{broken}__ORACLE_JSON_END__', '', 'spark')).toThrow('Invalid Oracle JSON for spark');
    expect(() => parseOracleRunnerOutput('__ORACLE_JSON_START__{}__ORACLE_JSON_END__', '', 'spark')).toThrow('Invalid Oracle JSON for spark');
  });

  it('requires an explicit legacy override when ancestry cannot be verified', async () => {
    const missingRepo = await tempDir();
    vi.stubEnv('ORACLE_ALLOW_LEGACY_UPSTREAM', '0');
    await expect(verifyPoe2OracleBaseline(missingRepo)).rejects.toThrow(/#2718/);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('ORACLE_ALLOW_LEGACY_UPSTREAM', '1');
    await expect(verifyPoe2OracleBaseline(missingRepo)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ORACLE_ALLOW_LEGACY_UPSTREAM=1'));
  });
});

it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(CACHE))('counts every raw implicit before filtering unique versions and variants', async () => {
  const dir = await tempDir();
  const targets = pathsIn(dir);
  await fs.writeFile(path.join(dir, 'HeadlessWrapper.lua'), `
data = { itemBases = { stub = {} }, gems = { stub = {} }, uniques = { belt = { [[
Test Belt
{version:1}Old Belt
{version:2}Plate Belt
Version: Pre 1.0.0
Version: Current
Base Type Id: Metadata/Items/Belts/Test
Crafted: true
Selected Variant Group: 1=2
Variant: First
Variant: Second
Variant: Third
Sockets: S S
Implicits: 5
{version:1}+100 to Armour
{version:2}+(140-180) to Armour
{variant:1}{group:1}Has 1 Charm Slot
{version:1}{variant:2}Has 3 Charm Slots
{version:2}{variant:2}{group:1}Has (1-2) Charm Slot
{version:2}+15 to Strength
{version:1}+5% to Maximum Fire Resistance
{variant:3}+30 to Strength
+(25-50)% to Fire Resistance
{variant:2}+(25-50)% of Armour also applies to Fire Damage
]] } } }
`);
  await execFileAsync(path.join(CACHE, 'luajit-src/src/luajit'), [
    path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'), 'poe2',
    targets.bases, targets.gems, targets.uniques,
  ], { cwd: dir });
  expect(JSON.parse(await fs.readFile(targets.uniques, 'utf8')).uniques).toEqual([{
    en: 'Test Belt', b: 'Plate Belt', s: 'Belt', sk: 'S S',
    variant: 2, variantGroups: { '1': 2 }, variantNames: ['First', 'Second', 'Third'],
    variants: [
      expect.objectContaining({
        id: 'variant-1', variant: 1, i: ['+160 to Armour', 'Has 1 Charm Slot'],
        ir: ['+(140-180) to Armour', 'Has 1 Charm Slot'],
        er: ['+15 to Strength', '+(25-50)% to Fire Resistance'],
      }),
      expect.objectContaining({ id: 'variant-2', variant: 2, variantGroups: { '1': 2 } }),
      expect.objectContaining({ id: 'variant-3', variant: 3, e: expect.arrayContaining(['+30 to Strength']) }),
    ],
    legacyVersions: [{
      id: 'version-1', en: 'Pre 1.0.0', b: 'Old Belt', sk: 'S S', variant: 1, variantGroups: { '1': 1 },
      i: ['+100 to Armour', 'Has 1 Charm Slot'], e: ['+5% to Maximum Fire Resistance', '+37% to Fire Resistance'],
      er: ['+5% to Maximum Fire Resistance', '+(25-50)% to Fire Resistance'],
    }],
    i: ['+160 to Armour', 'Has 2 Charm Slot'],
    ir: ['+(140-180) to Armour', 'Has (1-2) Charm Slot'],
    er: ['+15 to Strength', '+(25-50)% to Fire Resistance', '+(25-50)% of Armour also applies to Fire Damage'],
    e: ['+15 to Strength', '+37% to Fire Resistance', '+38% of Armour also applies to Fire Damage'],
  }]);
});

// With live tests enabled, partial or broken tool caches fail loudly.
describe.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(CACHE))('real LuaJIT PoB2 #2718 Vaal regression', () => {
  it.each([PRE_2718, POE2_MIN_UPSTREAM_COMMIT_WITH_2718])('protects exports against synthetic Vaal boot failure at %s', async (commit) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-vaal-regression-'));
    try {
      const upstream = path.join(CACHE, 'upstream-pob2');
      const lua = path.join(CACHE, 'luajit-src/src/luajit');
      await fs.access(lua);
      await fs.access(path.join(CACHE, 'clibs'));
      // Verify both objects exist, then archive into this private temp checkout;
      // the shared upstream worktree is never changed or checked out.
      await execFileAsync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: upstream });
      const archive = path.join(dir, `${commit}.tar`);
      await execFileAsync('git', ['archive', '--format=tar', `--output=${archive}`, commit, 'src', 'runtime'], { cwd: upstream });
      await execFileAsync('tar', ['-xf', archive, '-C', dir]);
      await fs.unlink(archive);
      const gemsFile = path.join(dir, 'src/Data/Gems.lua');
      const originalGems = await fs.readFile(gemsFile, 'utf8');
      expect(originalGems).toContain('return {');
      // Clone all Spark metadata while keeping its primary granted effect; no secondary effect.
      const injected = originalGems.replace('return {', 'local gems = {') + `
local synthetic = {}
for k, v in pairs(gems["Metadata/Items/Gems/SkillGemSpark"]) do synthetic[k] = v end
synthetic.name = "Synthetic Vaal Spark"
synthetic.baseTypeName = synthetic.name
synthetic.gameId = "Metadata/Items/Gems/SkillGemVaalSyntheticSpark"
synthetic.variantId = "VaalSyntheticSpark"
synthetic.secondaryGrantedEffectId = nil
gems[synthetic.gameId] = synthetic
return gems
`;
      await fs.writeFile(gemsFile, injected);
      const outputDir = path.join(dir, 'output');
      await fs.mkdir(outputDir);
      const targets = pathsIn(outputDir);
      const original = await sentinels(targets);
      const options = {
        game: 'poe2' as const, luajitBin: lua,
        luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
        upstreamSrc: path.join(dir, 'src'), clibsDir: path.join(CACHE, 'clibs'), targetPaths: targets,
        validation: { requireExactGemKeyCount: true },
      };
      if (commit === PRE_2718) {
        const result = runProtectedLuaExport(options);
        await expect(result).rejects.toThrow(/table index is nil/);
        await expectPreserved(original);
        console.info('#2718 pre-fix: table index is nil detected; all 3 sentinel assets preserved byte-for-byte');
      } else {
        const exported = await runProtectedLuaExport(options);
        expect(exported.counts.bases).toBeGreaterThanOrEqual(1780);
        // 970 upstream records plus the injected Vaal Spark variant.
        expect(exported.counts.gems).toBe(971);
        expect(exported.counts.uniques).toBeGreaterThanOrEqual(420);
        const gems = JSON.parse(await fs.readFile(targets.gems, 'utf8')).gems;
        // The first gem keeps the effect key. Later variants retain their metadata keys.
        expect(gems.SparkPlayer).toMatchObject({
          en: 'Spark', gemId: 'Metadata/Items/Gems/SkillGemSpark', grantedEffectId: 'SparkPlayer',
        });
        const synthetic = 'Metadata/Items/Gems/SkillGemVaalSyntheticSpark';
        expect(gems[synthetic]).toMatchObject({
          en: 'Synthetic Vaal Spark', gemId: synthetic, grantedEffectId: 'SparkPlayer',
        });
        expect(gems.SupportEmpoweredSparksPlayer).toMatchObject({
          en: 'Empowered Sparks I', gemId: 'Metadata/Items/Gems/SkillGemEmpoweredSparksSupport',
          grantedEffectId: 'SupportEmpoweredSparksPlayer',
        });
        const empoweredTwo = 'Metadata/Items/Gems/SkillGemEmpoweredSparksSupportTwo';
        expect(gems[empoweredTwo]).toMatchObject({
          en: 'Empowered Sparks II', gemId: empoweredTwo, grantedEffectId: 'SupportEmpoweredSparksPlayer',
        });
        expect(Object.keys(gems)).toHaveLength(exported.counts.gems);
        const xmlPath = path.join(dir, 'spark.xml');
        await fs.writeFile(xmlPath, `<?xml version="1.0"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`);
        const { stdout, stderr } = await execFileAsync(lua, [path.join(ROOT, 'scripts/oracle-diff/lua/run_oracle.lua'), xmlPath], {
          cwd: options.upstreamSrc,
          env: { ...process.env, LUA_PATH: './?.lua;../runtime/lua/?.lua;../runtime/lua/?/init.lua;;', LUA_CPATH: `${options.clibsDir}/?.so;;` },
          maxBuffer: 10 * 1024 * 1024,
        });
        const oracle = parseOracleRunnerOutput(stdout, stderr, 'synthetic-vaal-spark');
        console.info(`#2718 post-fix: bases=${exported.counts.bases}, gems=${exported.counts.gems}, uniques=${exported.counts.uniques}, CombinedDPS=${oracle.CombinedDPS}`);
        expect(oracle.CombinedDPS).toBeGreaterThan(0);
        expect(Math.abs(oracle.CombinedDPS - 88.367857)).toBeLessThan(1e-4);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('traces the intended target to the #2718 minimum commit', async () => {
    const repo = path.join(CACHE, 'upstream-pob2');
    // Trace commit objects directly; this does not require changing the shared
    // worktree HEAD or creating a persistent worktree.
    await execFileAsync('git', ['cat-file', '-e', `${POE2_MIN_UPSTREAM_COMMIT_WITH_2718}^{commit}`], { cwd: repo });
    await execFileAsync('git', ['merge-base', '--is-ancestor', POE2_MIN_UPSTREAM_COMMIT_WITH_2718, POE2_TARGET_UPSTREAM_COMMIT], { cwd: repo });
    await expect(execFileAsync('git', ['merge-base', '--is-ancestor', POE2_MIN_UPSTREAM_COMMIT_WITH_2718, PRE_2718], { cwd: repo })).rejects.toThrow();
  });
});
