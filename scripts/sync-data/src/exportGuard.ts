import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** PoB2 #2718 guards Vaal gems without secondaryGrantedEffectId during headless boot. */
export const POE2_MIN_UPSTREAM_COMMIT_WITH_2718 = 'e7b50fa682e5617aa930bbdbd293f9acb36c1842';
/** PoB2 #2725 includes #2718 and is the intended data refresh baseline. */
export const POE2_TARGET_UPSTREAM_COMMIT = 'd6633d6424df8b22258f37c9746130f0bc0a9ed8';

/** Child worktrees share the main checkout's read-only upstream/tool cache. */
export function resolveLuaCacheDir(repoRoot: string): string {
  if (process.env.WEBPOB_CACHE_DIR) return path.resolve(process.env.WEBPOB_CACHE_DIR);
  const local = path.join(repoRoot, '.cache');
  if (existsSync(local)) return local;
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    return path.join(path.dirname(path.resolve(repoRoot, commonDir)), '.cache');
  } catch {
    return local;
  }
}

export async function assertUpstreamContainsCommit(repoDir: string, requiredCommit: string): Promise<void> {
  try {
    await execFileAsync('git', ['merge-base', '--is-ancestor', requiredCommit, 'HEAD'], { cwd: repoDir });
  } catch (cause) {
    throw new Error(
      `Upstream checkout must contain ${requiredCommit} (PoB2 #2718 headless initialization fix). ` +
      'Fetch upstream history and update the checkout to this commit or a descendant before exporting or generating Oracle snapshots.',
      { cause },
    );
  }
}

/** HeadlessWrapper can print a fatal boot error and still exit with status zero. */
export function detectLuaHeadlessErrors(stdout: string, stderr: string): string[] {
  return [...new Set(`${stdout}\n${stderr}`.split(/\r?\n/).filter((line) =>
    /table index is nil|Modules[/\\]Data\.lua:|HeadlessWrapper\.lua:|stack traceback:|Error loading|attempt to index/i.test(line),
  ).map((line) => line.trim()))];
}

export interface ExportPaths {
  bases: string;
  gems: string;
  uniques: string;
  clusters?: string;
}

export interface ExportCounts {
  bases: number;
  gems: number;
  uniques: number;
  /** Zero when the game does not export clusters. */
  clusters: number;
}

export interface ExportValidationOptions {
  minimumCounts?: Partial<ExportCounts>;
  /** Legacy exports key gems by display name, so duplicate names can lower map size. */
  requireExactGemKeyCount?: boolean;
}

const MINIMUM_COUNTS: ExportCounts = { bases: 100, gems: 100, uniques: 50, clusters: 1 };
const ASSET_KEYS = ['bases', 'gems', 'uniques', 'clusters'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function validateExportedJsonFiles(
  stagedPaths: ExportPaths,
  game: 'poe1' | 'poe2',
  opts: ExportValidationOptions = {},
): Promise<ExportCounts> {
  const counts: ExportCounts = { bases: 0, gems: 0, uniques: 0, clusters: 0 };
  const failures: string[] = [];
  for (const key of ASSET_KEYS) {
    const file = stagedPaths[key];
    if (key === 'clusters' && file === undefined) continue;
    try {
      if (!file) throw new Error('missing output path');
      const payload: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!isRecord(payload)) throw new Error('expected a JSON object');
      if (payload.game !== game) throw new Error(`expected game=${game}, received game=${String(payload.game)}`);
      const entries = payload[key === 'clusters' ? 'notables' : key];
      const count = payload.count;
      const actual = key === 'uniques'
        ? (Array.isArray(entries) ? entries.length : -1)
        : (isRecord(entries) ? Object.keys(entries).length : -1);
      // Even custom thresholds cannot authorize empty exports.
      const minimum = Math.max(1, opts.minimumCounts?.[key] ?? MINIMUM_COUNTS[key]);
      if (!Number.isInteger(minimum)) throw new Error(`invalid minimum count=${minimum}`);
      if (typeof count !== 'number' || !Number.isInteger(count) || count < minimum) {
        throw new Error(`count=${String(count)}, actual entries=${actual}, minimum=${minimum}; expected matching non-empty ${key === 'uniques' ? 'array' : 'map'}`);
      }
      if (key === 'gems') {
        if (actual < minimum || actual > count) {
          throw new Error(`count=${String(count)}, actual entries=${actual}, minimum=${minimum}; gems map must contain at least the minimum and no more entries than count`);
        }
        if (opts.requireExactGemKeyCount && actual !== count) {
          throw new Error(`count=${count}, actual entries=${actual}; exact gem key count required`);
        }
      } else if (actual !== count) {
        throw new Error(`count=${String(count)}, actual entries=${actual}, minimum=${minimum}; expected matching non-empty ${key === 'uniques' ? 'array' : 'map'}`);
      }
      counts[key] = count;
    } catch (error) {
      failures.push(`${key} (${file ?? 'missing path'}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length) throw new Error(`Lua export validation failed:\n${failures.join('\n')}`);
  return counts;
}

export interface ProtectedLuaExportOptions {
  game: 'poe1' | 'poe2';
  luajitBin: string;
  luaScript: string;
  upstreamSrc: string;
  targetPaths: ExportPaths;
  clibsDir?: string;
  env?: NodeJS.ProcessEnv;
  validation?: ExportValidationOptions;
}

/**
 * Prepare same-filesystem replacements and backups before touching any target.
 * Each rename is atomic; if a later rename fails, restore earlier destinations.
 * As with ordinary multi-file exports, concurrent readers are not a transaction.
 */
async function promoteFiles(staged: ExportPaths, targets: ExportPaths): Promise<void> {
  const prepared: Array<{ target: string; dir: string; next: string; backup?: string; promoted: boolean }> = [];
  try {
    const destinations = ASSET_KEYS.flatMap((key) => targets[key] === undefined ? [] : [path.resolve(targets[key]!)]);
    if (new Set(destinations).size !== destinations.length) throw new Error('Lua export target paths must be distinct');
    for (const key of ASSET_KEYS) {
      const target = targets[key];
      if (target === undefined) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      const dir = await fs.mkdtemp(path.join(path.dirname(target), '.webpob-export-'));
      const item = { target, dir, next: path.join(dir, 'next'), backup: undefined as string | undefined, promoted: false };
      prepared.push(item);
      try {
        const stat = await fs.lstat(target);
        if (!stat.isFile()) throw new Error(`Lua export target must be a regular file: ${target}`);
        item.backup = path.join(dir, 'previous');
        await fs.copyFile(target, item.backup);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      await fs.copyFile(staged[key]!, item.next);
    }
    for (const item of prepared) {
      await fs.rename(item.next, item.target);
      item.promoted = true;
    }
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const item of [...prepared].reverse()) {
      if (!item.promoted) continue;
      try {
        if (item.backup) await fs.rename(item.backup, item.target);
        else await fs.unlink(item.target);
      } catch (rollbackError) { rollbackErrors.push(rollbackError); }
    }
    if (rollbackErrors.length) throw new AggregateError([error, ...rollbackErrors], 'Lua export promotion and rollback failed');
    throw error;
  } finally {
    await Promise.all(prepared.map((item) => fs.rm(item.dir, { recursive: true, force: true })));
  }
}

export async function runProtectedLuaExport(options: ProtectedLuaExportOptions): Promise<{ stdout: string; counts: ExportCounts }> {
  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-lua-export-'));
  try {
    const staged: ExportPaths = {
      bases: path.join(stagingDir, 'bases.json'),
      gems: path.join(stagingDir, 'gems.json'),
      uniques: path.join(stagingDir, 'uniques.json'),
      ...(options.targetPaths.clusters !== undefined ? { clusters: path.join(stagingDir, 'clusters.json') } : {}),
    };
    let stdout = '';
    let stderr = '';
    let executionError: unknown;
    try {
      ({ stdout, stderr } = await execFileAsync(options.luajitBin, [
        options.luaScript, options.game, staged.bases, staged.gems, staged.uniques,
        ...(staged.clusters ? [staged.clusters] : []),
      ], {
        cwd: options.upstreamSrc,
        env: {
          ...process.env,
          LUA_PATH: './?.lua;../runtime/lua/?.lua;../runtime/lua/?/init.lua;;',
          ...(options.clibsDir ? { LUA_CPATH: `${options.clibsDir}/?.so;;` } : {}),
          ...options.env,
        },
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 30_000,
      }));
    } catch (error) {
      executionError = error;
      const captured = error as { stdout?: string | Buffer; stderr?: string | Buffer };
      stdout = String(captured.stdout ?? '');
      stderr = String(captured.stderr ?? '');
      if ((error as NodeJS.ErrnoException & { killed?: boolean }).killed) {
        stderr += '\nPoB2 headless initialization timed out (possible table index is nil on pre-#2718 upstream).';
      }
    }
    const failures = detectLuaHeadlessErrors(stdout, stderr);
    if (executionError) failures.unshift(`LuaJIT execution failed: ${executionError instanceof Error ? executionError.message : String(executionError)}`);
    let counts: ExportCounts | undefined;
    try { counts = await validateExportedJsonFiles(staged, options.game, options.validation); }
    catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
    if (failures.length || !counts) {
      throw new Error(`Protected Lua export failed (${options.game}); target assets were not modified.\n${failures.join('\n')}`, { cause: executionError });
    }
    await promoteFiles(staged, options.targetPaths);
    return { stdout, counts };
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true });
  }
}
