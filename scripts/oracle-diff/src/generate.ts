import { beastId } from './poe2/round2Benchmarks.js';
import { demonFormSpell, withoutTarget } from '../../../packages/calc/src/poe2/legacyOracleContracts.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { historicalIds, pinnedPoe2Commit, probe, promotions, replaceTargetRows, verifyTarget } from './poe2/legacyMigration.js';
import { ORACLE_BENCHMARKS, type OracleBenchmarkCase } from './benchmarks.js';
import {
  assertUpstreamContainsCommit,
  detectLuaHeadlessErrors,
  POE2_MIN_UPSTREAM_COMMIT_WITH_2718,
  resolveLuaCacheDir,
} from '../../sync-data/src/exportGuard.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
// Upstream checkouts may be shared read-only across independent worktrees.
const ORACLE_ROOT = path.resolve(process.env.WEBPOB_ORACLE_ROOT || ROOT_DIR);
const CACHE_DIR = resolveLuaCacheDir(ORACLE_ROOT);
const LUA_RUNNER = path.resolve(__dirname, '../lua/run_oracle.lua');
const FIXTURES_DIR = path.join(ROOT_DIR, 'fixtures/oracle');

export interface OracleNumericOutput {
  ManaPerSecondCost?: number;
  BlockEffect?: number;
  ProjectileCount?: number;
  AreaOfEffectMod?: number;
  DamageTaken?: number;
  Tribute?: number;
  ControlValue?: number;
  DemonFormSpark?: number;
  HumanFormSpark?: number;
  EvadeChance?: number;
  DeflectionRating?: number;
  DeflectChance?: number;
  Accuracy?: number;
  KernelPhysicalToPhysical?: number;
  KernelPhysicalToLightning?: number;
  KernelPhysicalToCold?: number;
  KernelPhysicalToFire?: number;
  KernelPhysicalToChaos?: number;
  KernelPhysicalTomult?: number;
  CombinedDPS: number;
  TotalDPS: number;
  FullDPS: number;
  AverageDamage: number;
  AverageHit: number;
  Speed: number;
  CritChance: number;
  CritMultiplier: number;
  HitChance: number;
  ManaCost: number;
  LifeCost?: number;
  Life: number;
  LifeUnreserved: number;
  LifeRegen: number;
  LifeRegenRecovery?: number;
  EnergyShield: number;
  EnergyShieldRegen?: number;
  EnergyShieldRegenRecovery?: number;
  EnergyShieldRecharge?: number;
  EnergyShieldRechargeDelay?: number;
  LifeRecharge?: number;
  Ward?: number;
  Mana: number;
  ManaUnreserved: number;
  ManaRegen: number;
  ManaRegenRecovery?: number;
  Spirit: number;
  SpiritReserved: number;
  SpiritUnreserved: number;
  Armour: number;
  PhysicalDamageReduction: number;
  Evasion: number;
  MeleeEvadeChance: number;
  BlockChance: number;
  SpellBlockChance: number;
  SpellSuppressionChance: number;
  FireResist: number;
  FireResistOverCap: number;
  FireResistMax: number;
  ColdResist: number;
  ColdResistOverCap: number;
  ColdResistMax: number;
  LightningResist: number;
  LightningResistOverCap: number;
  LightningResistMax: number;
  ChaosResist: number;
  ChaosResistOverCap: number;
  ChaosResistMax: number;
  Str: number;
  Dex: number;
  Int: number;
  EffectiveMovementSpeedMod: number;
  TotalEHP: number;
  PhysicalMaximumHitTaken: number;
  FireMaximumHitTaken: number;
  ColdMaximumHitTaken: number;
  LightningMaximumHitTaken: number;
  IgniteDPS: number;
  BleedDPS: number;
  TotalPoisonDPS: number;
  ImpaleDPS?: number;
  SkillTriggerRate?: number;
  PhysicalMin: number;
  PhysicalMax: number;
  FireMin: number;
  FireMax: number;
  ColdMin: number;
  ColdMax: number;
  LightningMin: number;
  LightningMax: number;
  ChaosMin: number;
  ChaosMax: number;
}

export interface OracleGoldenSnapshot {
  id: string;
  title: string;
  game: 'poe1' | 'poe2';
  xml: string;
  pobCommit: string;
  oracleVersion?: string;
  generatedAt: string;
  oracle: OracleNumericOutput;
}

async function getGitRev(repoDir: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir });
    return stdout.trim();
  } catch {
    return 'unknown';
  }
}

export function parseOracleRunnerOutput(stdout: string, stderr: string, benchId: string): OracleNumericOutput {
  const bootErrors = detectLuaHeadlessErrors(stdout, stderr);
  if (bootErrors.length) {
    throw new Error(`Oracle headless init failure for ${benchId}; ensure PoB2 upstream contains #2718 (${POE2_MIN_UPSTREAM_COMMIT_WITH_2718}).\n${bootErrors.join('\n')}`);
  }
  const startMarker = '__ORACLE_JSON_START__';
  const endMarker = '__ORACLE_JSON_END__';
  const sIdx = stdout.indexOf(startMarker);
  const eIdx = stdout.indexOf(endMarker, sIdx + startMarker.length);
  if (sIdx === -1 || eIdx === -1) {
    throw new Error(`Oracle marker missing for ${benchId}.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
  }
  try {
    const parsed: unknown = JSON.parse(stdout.slice(sIdx + startMarker.length, eIdx).trim());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !('CombinedDPS' in parsed) || typeof parsed.CombinedDPS !== 'number' || !Number.isFinite(parsed.CombinedDPS)) {
      throw new Error('expected numeric CombinedDPS');
    }
    return parsed as OracleNumericOutput;
  } catch (cause) {
    throw new Error(`Invalid Oracle JSON for ${benchId}`, { cause });
  }
}

/** The explicit override is only for reproducing historical upstream failures. */
export async function verifyPoe2OracleBaseline(repoDir: string): Promise<void> {
  try {
    await assertUpstreamContainsCommit(repoDir, POE2_MIN_UPSTREAM_COMMIT_WITH_2718);
  } catch (error) {
    if (process.env.ORACLE_ALLOW_LEGACY_UPSTREAM !== '1') throw error;
    console.warn('ORACLE_ALLOW_LEGACY_UPSTREAM=1: allowing PoB2 upstream without verified #2718 ancestry for regression testing.');
  }
}

export async function runUpstreamOracle(bench: OracleBenchmarkCase, targeted = false): Promise<OracleNumericOutput> {
  const repoDir = path.join(
    CACHE_DIR,
    bench.game === 'poe2' ? 'upstream-pob2' : 'upstream-pob',
  );
  const srcDir = path.join(repoDir, 'src');
  if (bench.game === 'poe2') await verifyPoe2OracleBaseline(repoDir);

  const tmpXml = path.join(
    os.tmpdir(),
    `webpob_oracle_${bench.id}_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.xml`,
  );
  await fs.writeFile(tmpXml, bench.xml, 'utf-8');

  const luajitBin = process.env.LUAJIT_BIN || path.join(CACHE_DIR, 'luajit-src/src/luajit');
  const clibsPath = path.join(CACHE_DIR, 'clibs/?.so');

  try {
    const env = {
      ...process.env,
      LUA_PATH: `${path.join(repoDir, 'runtime/lua/?.lua')};${path.join(repoDir, 'runtime/lua/?/init.lua')};${srcDir}/?.lua;;`,
      LUA_CPATH: `${clibsPath};;`,
    };
    const args = targeted
      ? ['-e', 'arg = {[1] = os.getenv("ORACLE_XML")}\n' + await fs.readFile(LUA_RUNNER, 'utf8') + probe]
      : [LUA_RUNNER, tmpXml, ...(/^poe[12]_loc_/.test(bench.id) ? ['--localized'] : [])];
    let stdout: string;
    let stderr: string;
    try {
      ({ stdout, stderr } = await execFileAsync(luajitBin, args, {
        cwd: srcDir,
        env: { ...env, ORACLE_XML: tmpXml },
        maxBuffer: 10 * 1024 * 1024,
        timeout: 60_000,
      }));
    } catch (error) {
      const captured = error as { stdout?: string; stderr?: string };
      // Non-zero exits still carry the headless diagnostics we need to explain.
      if (detectLuaHeadlessErrors(captured.stdout ?? '', captured.stderr ?? '').length) {
        return parseOracleRunnerOutput(captured.stdout ?? '', captured.stderr ?? '', bench.id);
      }
      throw new Error(`Oracle process failed for ${bench.id}`, { cause: error });
    }
    const oracle = parseOracleRunnerOutput(stdout, stderr, bench.id);
    if (targeted) Object.assign(oracle, verifyTarget(bench.id, bench.xml, stdout, oracle));
    return oracle;
  } finally {
    await fs.unlink(tmpXml).catch(() => {});
  }
}

async function loadExistingSnapshots(outPath: string): Promise<Map<string, OracleGoldenSnapshot>> {
  const map = new Map<string, OracleGoldenSnapshot>();
  try {
    const raw = await fs.readFile(outPath, 'utf-8');
    const parsed = JSON.parse(raw) as { snapshots?: OracleGoldenSnapshot[] };
    for (const s of parsed.snapshots ?? []) {
      map.set(s.id, s);
    }
  } catch {
    // ignore missing or unreadable file
  }
  return map;
}

// pnpm oracle:generate --ids id1,id2 (or --ids all-promotions)
async function regenerateTargets(selection: string) {
  const ids = selection === 'all-promotions' ? [...promotions.keys()] : selection.split(',');
  const targets = ORACLE_BENCHMARKS.filter(b => ids.includes(b.id));
  const validTarget = (b: OracleBenchmarkCase) =>
    b.game === 'poe1'
      ? b.xml.includes('treeVersion="3_30"')
      : promotions.has(b.id) || b.id === beastId || b.xml.includes('treeVersion="1_0"');
  if (targets.length !== ids.length || targets.some(b => !validTarget(b))) {
    throw new Error('Expected unique, reviewed PoE 1 3_30 or PoE 2 1_0 target IDs');
  }
  const poe1Repo = path.join(CACHE_DIR, 'upstream-pob');
  const poe2Repo = path.join(CACHE_DIR, 'upstream-pob2');
  const poe1Revision = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: poe1Repo })).stdout.trim();
  const revision = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: poe2Repo })).stdout.trim();
  if (revision !== pinnedPoe2Commit) throw new Error(`Expected PoB2 ${pinnedPoe2Commit}, got ${revision}`);
  await execFileAsync('git', ['diff', '--quiet', 'HEAD'], { cwd: poe2Repo });
  if (targets.some(b => b.game === 'poe1')) {
    await execFileAsync('git', ['diff', '--quiet', 'HEAD'], { cwd: poe1Repo });
  }
  const file = path.join(FIXTURES_DIR, 'snapshots.json');
  const raw = await fs.readFile(file, 'utf8');
  const existingIds = new Set((JSON.parse(raw).snapshots as OracleGoldenSnapshot[]).map(s => s.id));
  const updates = new Map<string, OracleGoldenSnapshot>();
  let cursor = 0;
  async function worker() {
    while (cursor < targets.length) {
      const bench = targets[cursor++]!;
      const oracle = await runUpstreamOracle(bench, bench.game === 'poe2' && promotions.has(bench.id));
      if (bench.id === beastId && (oracle.Spirit !== 1100 || oracle.SpiritReserved !== 579)) {
        throw new Error('Missing Diretusk Boar or Ancestral Bond reservation');
      }
      const recipe = promotions.get(bench.id)?.reconnect;
      if (recipe) {
        const xml = withoutTarget(bench.xml, recipe);
        const control = await runUpstreamOracle({ ...bench, xml });
        const field = recipe.metric as keyof OracleNumericOutput;
        const value = control[field] ?? (field === 'KernelPhysicalToLightning' ? 0 : undefined);
        if (!Number.isFinite(value) || !Number.isFinite(oracle[field]) || value === oracle[field]) {
          throw new Error(`Missing ${field} contrast for ${bench.id}: ${value} -> ${oracle[field]}`);
        }
        oracle.ControlValue = value;
        if (promotions.get(bench.id)!.effect === 'DemonFormPlayer') {
          const cast = (enabled: boolean) => runUpstreamOracle({ ...bench, xml: demonFormSpell(bench.xml, enabled) });
          oracle.DemonFormSpark = (await cast(true)).CombinedDPS;
          oracle.HumanFormSpark = (await cast(false)).CombinedDPS;
          if (!(oracle.DemonFormSpark > oracle.HumanFormSpark)) throw new Error('Inactive Demon Form');
        }
      }
      const commit = bench.game === 'poe2' ? revision : poe1Revision;
      updates.set(bench.id, {
        ...bench,
        pobCommit: commit,
        ...(bench.game === 'poe2' ? { oracleVersion: '1_0' } : {}),
        generatedAt: new Date().toISOString(),
        oracle,
      });
      console.log(`[${updates.size}/${targets.length}] ${bench.id}`);
    }
  }
  await Promise.all([worker(), worker()]);
  if (await fs.readFile(file, 'utf8') !== raw) throw new Error('Snapshot file changed during replay');
  const inserts: OracleGoldenSnapshot[] = [];
  for (const [id, row] of updates) {
    if (!existingIds.has(id)) {
      inserts.push(row);
      updates.delete(id);
    }
  }
  let output = updates.size ? replaceTargetRows(raw, updates) : raw;
  if (inserts.length) {
    const formatted = inserts.map(row => JSON.stringify(row, null, 2).replace(/^/gm, '    ')).join(',\n');
    const appended = output.replace(/(\r?\n  \]\r?\n}\s*)$/, (_, end) => ',\n' + formatted + end);
    if (appended === output) throw new Error('Unexpected snapshot footer');
    output = appended;
  }
  await fs.writeFile(file, output);
}

async function main() {
  const seenBenchIds = new Set<string>();
  for (const bench of ORACLE_BENCHMARKS) {
    if (seenBenchIds.has(bench.id)) {
      throw new Error(`Duplicate Oracle benchmark id detected: "${bench.id}". Every benchmark must have a unique id.`);
    }
    seenBenchIds.add(bench.id);
  }
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.length === 2 && args[0] === '--ids') return regenerateTargets(args[1]!);
  if (args.length === 1 && args[0]!.startsWith('--ids=')) return regenerateTargets(args[0]!.slice(6));
  const forceAll = args.length === 1 && args[0] === '--force';
  if (args.length && !forceAll) throw new Error('Expected --force or --ids id1,id2');
  console.log(
    `=== Generating Official PathOfBuilding Golden Snapshots (LuaJIT Oracle${forceAll ? ', --force' : ', incremental'}) ===\n`,
  );
  const poe1Rev = await getGitRev(path.join(CACHE_DIR, 'upstream-pob'));
  const poe2Rev = await getGitRev(path.join(CACHE_DIR, 'upstream-pob2'));
  const outPath = path.join(FIXTURES_DIR, 'snapshots.json');
  const existingMap = await loadExistingSnapshots(outPath);

  const results = new Array<OracleGoldenSnapshot>(ORACLE_BENCHMARKS.length);
  const pendingIndices: number[] = [];
  let cachedCount = 0;

  for (let i = 0; i < ORACLE_BENCHMARKS.length; i++) {
    const bench = ORACLE_BENCHMARKS[i]!;
    const targetRev = bench.game === 'poe2' ? poe2Rev : poe1Rev;
    const prev = existingMap.get(bench.id);
    // Replaying a historical XML on HEAD would erase its upstream reference.
    // Pinned promotions likewise require the actor probes in --ids mode.
    if (historicalIds.has(bench.id) || promotions.has(bench.id)) {
      if (!prev || prev.xml !== bench.xml) throw new Error(`Missing or changed protected snapshot: ${bench.id}`);
      results[i] = prev;
      cachedCount++;
    } else if (!forceAll && prev && prev.xml === bench.xml && prev.pobCommit === targetRev) {
      results[i] = prev.title === bench.title ? prev : { ...prev, title: bench.title };
      cachedCount++;
    } else {
      pendingIndices.push(i);
    }
  }

  if (cachedCount > 0) {
    console.log(`Reused ${cachedCount} unchanged snapshots; running LuaJIT on ${pendingIndices.length} benchmark(s)...\n`);
  }

  const concurrency = Math.min(6, Math.max(1, pendingIndices.length));
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= pendingIndices.length) return;
      const benchIdx = pendingIndices[idx]!;
      const bench = ORACLE_BENCHMARKS[benchIdx]!;
      const targetRev = bench.game === 'poe2' ? poe2Rev : poe1Rev;
      const oracle = await runUpstreamOracle(bench);
      console.log(
        `[${idx + 1}/${pendingIndices.length}] OK (${bench.game}) [${bench.id}] -> Life=${Math.round(oracle.Life)}, ES=${Math.round(oracle.EnergyShield)}, Spirit=${Math.round(oracle.Spirit)}, DPS=${Math.round(oracle.CombinedDPS)}`,
      );
      results[benchIdx] = {
        id: bench.id,
        title: bench.title,
        game: bench.game,
        xml: bench.xml,
        pobCommit: targetRev,
        generatedAt: new Date().toISOString(),
        oracle,
      };
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  await fs.mkdir(FIXTURES_DIR, { recursive: true });
  await fs.writeFile(outPath, JSON.stringify({ snapshots: results }, null, 2), 'utf-8');
  console.log(`\n✓ Wrote ${results.length} Golden Snapshots to ${outPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
