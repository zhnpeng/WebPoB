import type { Build, GameId, Locale } from '@webpob/core';
import { createDefaultConfig } from '@webpob/data';
import {
  buildToPobXml, createZipArchive, decodePobCodeToXml, importBuildFromCode,
  importBuildFromPoe2BuildPlanner, isPoe2BuildPlannerJson, makeUniqueArchivePath,
  readZipArchive, sanitizeArchiveFilename, type ZipEntryInput,
} from '@webpob/codec';
import {
  listSavedBuilds, saveBuildRecord, validateAndNormalizeSavedBuildRecord, type SavedBuildRecord,
} from '../storage/buildLibrary';
import {
  CRAFT_PLAN_JSON_FORMAT, CRAFT_PLANS_JSON_FORMAT, CRAFT_PRICES_JSON_FORMAT,
  computeCraftPlanFingerprint, exportCraftPlanToJson, exportCraftPricesPayload,
  hasCustomCraftPricesInStorage, importCraftPricesPayload, listSavedCraftPlans,
  parseCraftPlansPayload, saveCraftPlanRecord,
} from '../storage/craftStorage';

export const BACKUP_ZIP_MANIFEST_FORMAT = 'webpob-backup-zip-v1';
export const LAST_BACKUP_AT_KEY = 'webpob.lastBackupAt.v1';
export const BACKUP_REMINDER_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_SINGLE_IMPORT_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_ZIP_IMPORT_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_BACKUP_ZIP_FILES = 4096;

export interface BackupZipManifestBuildEntry {
  id: string;
  name: string;
  game: GameId;
  classId: string;
  ascendancyId: string;
  level: number;
  dps: number;
  life: number;
  energyShield: number;
  updatedAt: number;
  path: string;
}

export interface BackupZipManifestCraftPlanEntry {
  id: string;
  name: string;
  mode: 'route' | 'workbench';
  baseName: string;
  itemLevel: number;
  updatedAt: number;
  path: string;
}

export interface BackupZipManifest {
  format: typeof BACKUP_ZIP_MANIFEST_FORMAT;
  version: 1;
  exportedAt: string;
  builds: BackupZipManifestBuildEntry[];
  craftPlans: BackupZipManifestCraftPlanEntry[];
  hasCraftPrices: boolean;
}

export interface ExportFullBackupZipResult {
  bytes: Uint8Array;
  filename: string;
  buildCount: number;
  craftPlanCount: number;
  hasCraftPrices: boolean;
}

export interface ImportInputFile {
  name: string;
  path?: string;
  bytes: Uint8Array;
}

export interface BatchFileImportError {
  file: string;
  reason: string;
}

export interface BatchFileImportProgress {
  processed: number;
  total: number;
  currentFile: string;
}

export interface BatchFileImportSummary {
  buildsAdded: number;
  buildsUpdated: number;
  buildsSkippedDuplicate: number;
  buildsFailed: number;
  craftPlansAdded: number;
  craftPlansSkippedDuplicate: number;
  craftPlansFailed: number;
  craftPricesRestored: boolean;
  ignoredFiles: number;
  cancelled: boolean;
  firstImportedBuild: SavedBuildRecord | null;
  errors: BatchFileImportError[];
}

export interface BatchFileImportOptions {
  onProgress?: (progress: BatchFileImportProgress) => void;
  signal?: AbortSignal;
  ensureGameData?: (game: GameId, treeVersion?: string) => Promise<void>;
  locale?: Locale;
}

export interface StoragePersistenceInfo {
  supported: boolean;
  persisted: boolean | null;
  usageBytes?: number;
  quotaBytes?: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function hasForbiddenXmlDoctypeOrEntity(xml: string): boolean {
  return /<!(?:DOCTYPE|ENTITY)\b/i.test(xml);
}

export function buildRecordToXmlFilename(name: string): string {
  return sanitizeArchiveFilename(name) + '.xml';
}

function normalizeBuildForXml(build: Build, fallbackName = ''): Build {
  const hasConfig = Boolean(build.config && typeof build.config === 'object');
  const hasName = typeof build.name === 'string';
  if (hasConfig && hasName) return build;
  return {
    ...build,
    ...(hasName ? {} : { name: fallbackName }),
    ...(hasConfig ? {} : { config: createDefaultConfig() }),
  };
}

export function exportBuildToXmlBytes(build: Build): Uint8Array {
  return encoder.encode(buildToPobXml(normalizeBuildForXml(build)));
}

export function triggerBlobDownload(data: Uint8Array | string, mimeType: string, filename: string): void {
  const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type: mimeType });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadSingleBuildXml(build: Build, nameOverride?: string): string {
  const filename = buildRecordToXmlFilename(nameOverride ?? build.name);
  triggerBlobDownload(exportBuildToXmlBytes(build), 'application/xml;charset=utf-8', filename);
  return filename;
}

export function formatBackupZipFilename(now = new Date()): string {
  return `WebPoB-backup-${now.toISOString().slice(0, 10)}.zip`;
}

interface BackupOptions {
  includeCraftPlans?: boolean;
  now?: Date;
}

export async function exportFullBackupZip(opts: BackupOptions = {}): Promise<ExportFullBackupZipResult> {
  const now = opts.now ?? new Date();
  const includeCraft = opts.includeCraftPlans !== false;
  const [records, plans] = await Promise.all([
    listSavedBuilds({ strict: true }),
    includeCraft ? listSavedCraftPlans({ strict: true }) : Promise.resolve([]),
  ]);
  const hasCraftPrices = includeCraft && hasCustomCraftPricesInStorage();
  const manifest: BackupZipManifest = {
    format: BACKUP_ZIP_MANIFEST_FORMAT, version: 1, exportedAt: now.toISOString(),
    builds: [], craftPlans: [], hasCraftPrices,
  };
  const entries: ZipEntryInput[] = [];
  const paths = new Set<string>();
  let totalUncompressedBytes = 0;
  const pushBoundedEntry = (path: string, content: string) => {
    if (entries.length >= MAX_BACKUP_ZIP_FILES) {
      throw new Error(`Backup archive exceeds maximum restorable file count (${MAX_BACKUP_ZIP_FILES})`);
    }
    const encoded = encoder.encode(content);
    if (encoded.byteLength > MAX_SINGLE_IMPORT_FILE_BYTES) {
      throw new Error(`Backup entry "${path}" exceeds maximum restorable file size (8 MiB)`);
    }
    if (totalUncompressedBytes + encoded.byteLength > MAX_ZIP_IMPORT_FILE_BYTES) {
      throw new Error('Backup archive exceeds maximum restorable total size (64 MiB)');
    }
    totalUncompressedBytes += encoded.byteLength;
    entries.push({ path, data: encoded, mtime: now });
  };
  for (const { build, ...metadata } of records) {
    const path = makeUniqueArchivePath(metadata.game, metadata.name, '.xml', paths);
    pushBoundedEntry(path, buildToPobXml(normalizeBuildForXml(build, metadata.name)));
    manifest.builds.push({ ...metadata, path });
  }
  for (const plan of plans) {
    const { id, name, mode, baseName, itemLevel, updatedAt } = plan;
    const path = makeUniqueArchivePath('craft-plans', name, '.craft.json', paths);
    pushBoundedEntry(path, exportCraftPlanToJson(plan));
    manifest.craftPlans.push({ id, name, mode, baseName, itemLevel, updatedAt, path });
  }
  if (hasCraftPrices) {
    pushBoundedEntry('craft-plans/prices.json', JSON.stringify(exportCraftPricesPayload(), null, 2));
  }
  pushBoundedEntry('manifest.json', JSON.stringify(manifest, null, 2));
  const bytes = createZipArchive(entries);
  if (bytes.byteLength > MAX_ZIP_IMPORT_FILE_BYTES) {
    throw new Error('Backup archive exceeds maximum restorable ZIP size (64 MiB)');
  }
  return {
    bytes, filename: formatBackupZipFilename(now),
    buildCount: records.length, craftPlanCount: plans.length, hasCraftPrices,
  };
}

export async function downloadFullBackupZip(opts?: BackupOptions): Promise<Omit<ExportFullBackupZipResult, 'bytes'>> {
  const { bytes, ...info } = await exportFullBackupZip(opts);
  triggerBlobDownload(bytes, 'application/zip', info.filename);
  if (info.buildCount > 0 || info.craftPlanCount > 0 || info.hasCraftPrices) {
    markBackupCompleted(opts?.now?.getTime());
  }
  return info;
}

function zip(file: ImportInputFile): boolean {
  const b = file.bytes;
  return /\.zip$/i.test(file.name) || (b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4);
}

// Carry per-file read failures through collection without allocating oversized buffers.
const readErrors = new WeakMap<ImportInputFile, string>();

async function collect(file: File, path?: string, signal?: AbortSignal): Promise<ImportInputFile> {
  const input = { name: file.name, path: path || file.webkitRelativePath || file.name, bytes: new Uint8Array() };
  if (signal?.aborted) return input;
  try {
    if (file.size > MAX_SINGLE_IMPORT_FILE_BYTES) {
      input.bytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      if (signal?.aborted) return input;
      if (!zip(input) || file.size > MAX_ZIP_IMPORT_FILE_BYTES) {
        readErrors.set(input, zip(input) ? 'ZIP exceeds 64 MiB' : 'File exceeds 8 MiB');
        return input;
      }
    }
    if (signal?.aborted) return input;
    input.bytes = new Uint8Array(await file.arrayBuffer());
  } catch { readErrors.set(input, 'Unable to read file'); }
  return input;
}

export async function collectFilesFromFileList(
  fileList: FileList | readonly File[],
  opts?: { signal?: AbortSignal },
): Promise<ImportInputFile[]> {
  const result: ImportInputFile[] = [];
  for (const file of Array.from(fileList)) {
    if (opts?.signal?.aborted) break;
    const item = await collect(file, undefined, opts?.signal);
    if (opts?.signal?.aborted) break;
    result.push(item);
  }
  return result;
}

export async function collectFilesFromDataTransfer(
  dataTransfer: DataTransfer,
  opts?: { signal?: AbortSignal },
): Promise<ImportInputFile[]> {
  // Capture entries synchronously while the drop event's data store is still readable.
  const items = Array.from(dataTransfer.items ?? []).filter(item => item.kind === 'file');
  const roots = items.map(item => item.webkitGetAsEntry?.() ?? item.getAsFile());
  if (!roots.some(Boolean)) return collectFilesFromFileList(dataTransfer.files, opts);
  const result: ImportInputFile[] = [];
  const pushUnreadable = (path: string, fallbackName: string) => {
    const cleanPath = path || fallbackName || 'unknown';
    const name = cleanPath.split('/').pop() || fallbackName || 'unknown';
    const input: ImportInputFile = { name, path: cleanPath, bytes: new Uint8Array() };
    readErrors.set(input, 'Unable to read file');
    result.push(input);
  };
  async function walk(entry: FileSystemEntry): Promise<void> {
    if (opts?.signal?.aborted) return;
    const path = entry.fullPath.replace(/^\/+/, '');
    if (entry.isFile) {
      try {
        const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
        if (opts?.signal?.aborted) return;
        const item = await collect(file, path, opts?.signal);
        if (opts?.signal?.aborted) return;
        result.push(item);
      } catch {
        if (!opts?.signal?.aborted) pushUnreadable(path, entry.name);
      }
    } else if (entry.isDirectory) {
      try {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        // Chromium returns at most 100 entries per call.
        for (;;) {
          if (opts?.signal?.aborted) return;
          const children = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
          if (!children.length) break;
          for (const child of children) {
            if (opts?.signal?.aborted) return;
            await walk(child);
          }
        }
      } catch {
        if (!opts?.signal?.aborted) pushUnreadable(path, entry.name);
      }
    }
  }
  for (const root of roots) {
    if (opts?.signal?.aborted) break;
    if (!root) continue;
    if ('fullPath' in root) await walk(root);
    else {
      const item = await collect(root, undefined, opts?.signal);
      if (opts?.signal?.aborted) break;
      result.push(item);
    }
  }
  return result;
}

export function computeBuildContentFingerprint(build: Build, fallbackName = ''): string {
  // Desktop XML ignores transient IDs and filename-derived names. Include exact trimmed name
  // so distinct names (including Alpha vs alpha) stay separate while exact re-imports deduplicate.
  const rawName = typeof build.name === 'string' ? build.name : fallbackName;
  const nameKey = `${build.game}:${rawName.trim()}\n`;
  try { return nameKey + buildToPobXml(normalizeBuildForXml({ ...build, name: '' })); }
  catch {
    const { id, name, ...content } = build;
    return nameKey + JSON.stringify(content);
  }
}

function peekGame(xml: string): GameId {
  // Keep in sync with xmlToBuild so data is available before decoding nodes and items.
  const poe2 = /<PathOfBuilding2\b/i.test(xml)
    || /className="(?:Sorceress|Monk|Warrior|Mercenary|Huntress|Druid)"/i.test(xml)
    || /(?:ascendClassName|ascendancyName)="(?:Master at Arms|Knight|Infiltrator)"/i.test(xml)
    || /treeVersion="(?:0_\d+|1_0(?:[_."]|$))/i.test(xml)
    || /targetVersion="0_\d+"/i.test(xml)
    || /\b(?:classInternalId|ascendancyInternalId)="/i.test(xml)
    || /weaponSet[123]Nodes="|<WeaponSet[123]\b/i.test(xml);
  return poe2 ? 'poe2' : 'poe1';
}

function checkSize(file: ImportInputFile, archive = false): void {
  const error = readErrors.get(file);
  if (error) throw new Error(error);
  if (file.bytes.length > (archive ? MAX_ZIP_IMPORT_FILE_BYTES : MAX_SINGLE_IMPORT_FILE_BYTES)) {
    throw new Error(archive ? 'ZIP exceeds 64 MiB' : 'File exceeds 8 MiB');
  }
}

type ParseOptions = Pick<BatchFileImportOptions, 'ensureGameData' | 'locale'>;
type ParsedBuild = { build: Build; sourceKind: 'xml' | 'poe2-build' | 'pob-code' };

async function parseBuild(name: string, text: string, opts: ParseOptions): Promise<ParsedBuild> {
  let build: Build;
  let sourceKind: ParsedBuild['sourceKind'];
  if (text.startsWith('{') || (/\.build$/i.test(name) && !text.startsWith('<'))) {
    if (!/\.build$/i.test(name) && !isPoe2BuildPlannerJson(text)) throw new Error('Unknown build JSON format');
    await opts.ensureGameData?.('poe2', 'latest');
    let result = importBuildFromPoe2BuildPlanner(text, { locale: opts.locale });
    if (result.diagnostics.skippedPassives.length) {
      await opts.ensureGameData?.('poe2', '0_5');
      result = importBuildFromPoe2BuildPlanner(text, { locale: opts.locale });
    }
    build = result.build;
    sourceKind = 'poe2-build';
  } else {
    sourceKind = text.startsWith('<') ? 'xml' : 'pob-code';
    const xml = sourceKind === 'xml' ? text : decodePobCodeToXml(text);
    if (hasForbiddenXmlDoctypeOrEntity(xml) || /<html\b/i.test(xml)) {
      throw new Error('Forbidden XML DOCTYPE, ENTITY or HTML document');
    }
    const treeVersion = xml.match(/\btreeVersion\s*=\s*["']([^"']+)["']/i)?.[1];
    await opts.ensureGameData?.(peekGame(xml), treeVersion);
    build = importBuildFromCode(xml).build;
    if (!/\bbuildName\s*=\s*["'][^"']+/i.test(xml)) build.name = '';
  }
  if (!build.name.trim() || /^(?:Untitled|New|Imported) Build$/i.test(build.name.trim())) {
    build.name = name.replace(/\.[^.]+$/, '') || 'Imported Build';
  }
  return { build, sourceKind };
}

export async function parseSingleBuildFileForActiveLoad(
  file: ImportInputFile, opts: ParseOptions = {},
): Promise<ParsedBuild> {
  checkSize(file);
  return parseBuild(file.name, decoder.decode(file.bytes).trim(), opts);
}

function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function pathKey(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter(p => p && p !== '.').join('/').normalize().toLowerCase();
}

function manifestIndex(data?: Uint8Array): Map<string, BackupZipManifestBuildEntry> | null {
  if (!data) return null;
  try {
    const manifest = JSON.parse(decoder.decode(data));
    if (manifest?.format !== BACKUP_ZIP_MANIFEST_FORMAT || !Array.isArray(manifest.builds)) return null;
    const index = new Map<string, BackupZipManifestBuildEntry>();
    for (const row of manifest.builds) {
      if (typeof row?.path === 'string' && typeof row.id === 'string' && row.id.trim()
        && typeof row.name === 'string' && Number.isFinite(row.updatedAt)) index.set(pathKey(row.path), row);
    }
    return index;
  } catch { return null; }
}

export async function importFilesBatch(
  files: readonly ImportInputFile[], opts: BatchFileImportOptions = {},
): Promise<BatchFileImportSummary> {
  const result: BatchFileImportSummary = {
    buildsAdded: 0, buildsUpdated: 0, buildsSkippedDuplicate: 0, buildsFailed: 0,
    craftPlansAdded: 0, craftPlansSkippedDuplicate: 0, craftPlansFailed: 0, craftPricesRestored: false,
    ignoredFiles: 0, cancelled: false, firstImportedBuild: null, errors: [],
  };
  function cancelled() {
    if (opts.signal?.aborted) result.cancelled = true;
    return result.cancelled;
  }
  if (cancelled()) return result;
  const [builds, plans] = await Promise.all([listSavedBuilds(), listSavedCraftPlans()]);
  const addCount = (counts: Map<string, number>, key: string) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  const removeCount = (counts: Map<string, number>, key: string) => {
    const next = (counts.get(key) ?? 0) - 1;
    if (next <= 0) counts.delete(key);
    else counts.set(key, next);
  };
  const existingBuildsById = new Map(builds.map(row => [row.id, row]));
  const existingBuildFingerprints = new Map<string, number>();
  for (const row of builds) addCount(existingBuildFingerprints, computeBuildContentFingerprint(row.build, row.name));
  const existingCraftPlansById = new Map(plans.map(row => [row.id, row]));
  const existingCraftPlanFingerprints = new Map<string, number>();
  for (const row of plans) addCount(existingCraftPlanFingerprints, computeCraftPlanFingerprint(row));
  let processed = 0;
  let total = files.length;

  function fail(file: string, reason: string, craft = false) {
    result.errors.push({ file, reason });
    if (craft) result.craftPlansFailed++;
    else result.buildsFailed++;
  }

  async function saveBuild(row: SavedBuildRecord, path: string) {
    const existing = existingBuildsById.get(row.id);
    const fingerprint = computeBuildContentFingerprint(row.build, row.name);
    if (existing ? existing.updatedAt >= row.updatedAt : existingBuildFingerprints.has(fingerprint)) {
      result.buildsSkippedDuplicate++;
      return;
    }
    const saved = await saveBuildRecord(row);
    if (!saved.ok) return fail(path, saved.error ?? 'Unable to save build');
    if (existing) {
      result.buildsUpdated++;
      removeCount(existingBuildFingerprints, computeBuildContentFingerprint(existing.build, existing.name));
    } else result.buildsAdded++;
    existingBuildsById.set(row.id, row);
    addCount(existingBuildFingerprints, fingerprint);
    result.firstImportedBuild ??= row;
  }

  async function importJson(raw: unknown, path: string, craft: boolean): Promise<boolean> {
    const data = object(raw) ? raw : {};
    if (data.format === CRAFT_PRICES_JSON_FORMAT) {
      if (importCraftPricesPayload(data).ok) result.craftPricesRestored = true;
      else fail(path, 'Invalid craft prices or storage unavailable', true);
      return true;
    }
    const rows = parseCraftPlansPayload(raw);
    if (rows.length || craft || data.format === CRAFT_PLAN_JSON_FORMAT || data.format === CRAFT_PLANS_JSON_FORMAT) {
      if (!rows.length) fail(path, 'Invalid craft plan', true);
      for (const row of rows) {
        if (cancelled()) break;
        const existing = existingCraftPlansById.get(row.id);
        const fingerprint = computeCraftPlanFingerprint(row);
        if (existing ? existing.updatedAt >= row.updatedAt : existingCraftPlanFingerprints.has(fingerprint)) {
          result.craftPlansSkippedDuplicate++;
          continue;
        }
        const saved = await saveCraftPlanRecord(row);
        if (!saved.ok) {
          fail(path, saved.error ?? 'Unable to save craft plan', true);
          continue;
        }
        if (existing) {
          removeCount(existingCraftPlanFingerprints, computeCraftPlanFingerprint(existing));
        }
        existingCraftPlansById.set(row.id, row);
        addCount(existingCraftPlanFingerprints, fingerprint);
        result.craftPlansAdded++;
      }
      return true;
    }
    const records = Array.isArray(raw) ? raw : data.records;
    if (!Array.isArray(records)) return false;
    for (const entry of records) {
      if (cancelled()) break;
      const row = validateAndNormalizeSavedBuildRecord(entry, { allowDefaultUpdatedAt: true });
      if (row) await saveBuild({ ...row, build: normalizeBuildForXml(row.build, row.name) }, path);
      else fail(path, 'Invalid library build record');
    }
    return true;
  }

  async function processFile(file: ImportInputFile, metadata?: BackupZipManifestBuildEntry) {
    const path = file.path || file.name;
    const name = file.name.toLowerCase();
    const craft = name.endsWith('.craft.json');
    try {
      if (zip(file)) { result.ignoredFiles++; return; } // nested archive
      checkSize(file);
      if (/^(?:manifest\.json|readme\.txt|license\.txt|\.ds_store|[.][_].*)$/.test(name)) {
        result.ignoredFiles++;
        return;
      }
      const text = decoder.decode(file.bytes).trim();
      if (!/^(?:<\?xml|<PathOfBuilding)/i.test(text)) {
        if (name.endsWith('.json')) {
          if (await importJson(JSON.parse(text), path, craft)) return;
          if (!text.startsWith('{')) throw new Error('Unknown JSON format');
        } else if (!/\.(?:xml|txt|build)$/.test(name)) {
          result.ignoredFiles++;
          return;
        }
      }
      const { build } = await parseBuild(file.name, text, opts);
      if (cancelled()) return;
      const meta = metadata?.game === build.game ? metadata : undefined;
      build.id = meta?.id ?? `imported_${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
      build.name = meta?.name ?? build.name;
      const { id, game, classId, ascendancyId, level } = build;
      const row = validateAndNormalizeSavedBuildRecord({
        id, game, classId, ascendancyId, level, name: build.name, build,
        dps: meta?.dps, life: meta?.life, energyShield: meta?.energyShield, updatedAt: meta?.updatedAt ?? Date.now(),
      });
      if (!row) throw new Error('Invalid build');
      await saveBuild(row, path);
    } catch (error) {
      if (!cancelled()) fail(path, error instanceof Error ? error.message : String(error), craft);
    } finally {
      opts.onProgress?.({ processed: ++processed, total, currentFile: path });
    }
  }

  for (const file of files) {
    if (cancelled()) break;
    if (!zip(file)) {
      await processFile(file);
      continue;
    }
    // Expand one archive at a time to bound memory across multi-ZIP imports.
    let entries;
    try {
      checkSize(file, true);
      entries = readZipArchive(file.bytes, {
        maxFiles: MAX_BACKUP_ZIP_FILES,
        maxFileBytes: MAX_SINGLE_IMPORT_FILE_BYTES,
        maxTotalBytes: MAX_ZIP_IMPORT_FILE_BYTES,
      });
    } catch (error) {
      const path = file.path || file.name;
      fail(path, error instanceof Error ? error.message : String(error));
      opts.onProgress?.({ processed: ++processed, total, currentFile: path });
      continue;
    }
    const manifest = entries.find(row => pathKey(row.path) === 'manifest.json');
    const index = manifestIndex(manifest?.data);
    const contents = entries.filter(row => !index || row !== manifest);
    total += contents.length - 1;
    for (const { path, data } of contents) {
      if (cancelled()) break;
      await processFile({ path, name: path.split('/').pop()!, bytes: data }, index?.get(pathKey(path)));
    }
  }
  cancelled();
  return result;
}

export function readLastBackupAt(): number | null {
  try {
    const value = localStorage.getItem(LAST_BACKUP_AT_KEY);
    return value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  } catch { return null; }
}

export function markBackupCompleted(now = Date.now()): void {
  try { localStorage.setItem(LAST_BACKUP_AT_KEY, String(now)); } catch { /* storage disabled */ }
}

export function shouldShowBackupReminder(savedCount: number, now = Date.now()): boolean {
  if (savedCount < 3) return false;
  const last = readLastBackupAt();
  return last === null || now - last >= BACKUP_REMINDER_INTERVAL_MS;
}

export async function requestPersistentStorage(): Promise<'persisted' | 'not-persisted' | 'unsupported'> {
  try {
    if (!globalThis.navigator?.storage?.persist) return 'unsupported';
    return await navigator.storage.persist() ? 'persisted' : 'not-persisted';
  } catch { return 'not-persisted'; }
}

export async function getStoragePersistenceInfo(): Promise<StoragePersistenceInfo> {
  const info: StoragePersistenceInfo = { supported: false, persisted: null };
  try {
    const storage = globalThis.navigator?.storage;
    if (!storage) return info;
    info.supported = typeof storage.persist === 'function';
    if (storage.persisted) info.persisted = await storage.persisted();
  } catch { /* unavailable in some private contexts */ }
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (estimate?.usage !== undefined) info.usageBytes = estimate.usage;
    if (estimate?.quota !== undefined) info.quotaBytes = estimate.quota;
  } catch { /* estimates are optional */ }
  return info;
}
