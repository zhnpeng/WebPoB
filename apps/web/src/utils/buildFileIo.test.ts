import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { createZipArchive, encodeBuildToPobCode, readZipArchive } from '@webpob/codec';
import { listSavedBuilds, saveBuildRecord, type SavedBuildRecord } from '../storage/buildLibrary';
import {
  exportCraftPlanToJson, listSavedCraftPlans, loadSavedCraftPricesFromStorage, saveCraftPlanRecord,
  saveCraftPricesToStorage, type SavedCraftPlanRecord,
} from '../storage/craftStorage';
import {
  BACKUP_REMINDER_INTERVAL_MS, BACKUP_ZIP_MANIFEST_FORMAT, MAX_SINGLE_IMPORT_FILE_BYTES,
  MAX_ZIP_IMPORT_FILE_BYTES, buildRecordToXmlFilename, collectFilesFromDataTransfer,
  collectFilesFromFileList, downloadFullBackupZip, exportBuildToXmlBytes, exportFullBackupZip,
  getStoragePersistenceInfo, hasForbiddenXmlDoctypeOrEntity, importFilesBatch, markBackupCompleted,
  parseSingleBuildFileForActiveLoad, readLastBackupAt, requestPersistentStorage, shouldShowBackupReminder,
} from './buildFileIo';

const textFile = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
function record(game: 'poe1' | 'poe2'): SavedBuildRecord {
  const build = { ...createEmptyBuild(game), id: game + '_id', name: '中文流派', level: 81 };
  const { id, name, classId, ascendancyId, level } = build;
  return { build, id, name, classId, ascendancyId, level, game, dps: 1234, life: 2222, energyShield: 3333, updatedAt: 42 };
}
const plan: SavedCraftPlanRecord = {
  id: 'plan', name: '頭盔', mode: 'route', baseName: 'Helm', slot: 'Helmet', itemLevel: 82,
  createdAt: 32, updatedAt: 42, goal: { baseName: 'Helm', itemLevel: 82, targets: [] },
};

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i],
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
    clear: () => data.clear(),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('local builds', () => {
  it.each(['\uFEFF  <!DOcTYPE test>', '<!ENTITY name "text">', '<!doctype html>', '<html>'])(
    'rejects %s before data loading', async prefix => {
      expect(hasForbiddenXmlDoctypeOrEntity(prefix)).toBe(!prefix.startsWith('<html'));
      const ensureGameData = vi.fn();
      const file = textFile('input.xml', prefix + '<PathOfBuilding/>');
      await expect(parseSingleBuildFileForActiveLoad(file, { ensureGameData })).rejects.toThrow(/Forbidden/);
      expect(ensureGameData).not.toHaveBeenCalled();
    });

  it.each(['poe1', 'poe2'] as const)('round trips %s XML and share codes', async game => {
    const { build } = record(game);
    const ensureGameData = vi.fn();
    const name = buildRecordToXmlFilename('中文流派?');
    expect(name).toBe('中文流派.xml');
    const file = { name, bytes: exportBuildToXmlBytes(build) };
    const parsed = await parseSingleBuildFileForActiveLoad(file, { ensureGameData });
    expect(parsed).toMatchObject({ sourceKind: 'xml', build: { name: build.name, level: 81, game } });
    expect(ensureGameData.mock.calls[0]?.[0]).toBe(game);
    const txt = textFile('code.txt', encodeBuildToPobCode(build));
    expect(await parseSingleBuildFileForActiveLoad(txt)).toMatchObject({ sourceKind: 'pob-code', build: { game } });
    expect(await importFilesBatch([file, txt, file])).toMatchObject({ buildsAdded: 1, buildsSkippedDuplicate: 2 });
  });

  it('uses the filename stem and peeks PoE 2 markers in XML without a PoE 2 root', async () => {
    const ensureGameData = vi.fn();
    const file = textFile('Example.xml', '<PathOfBuilding><Build className="Monk" buildName="New Build"/><Tree><Spec treeVersion="0_5"/></Tree></PathOfBuilding>');
    expect((await parseSingleBuildFileForActiveLoad(file, { ensureGameData })).build.name).toBe('Example');
    expect(ensureGameData).toHaveBeenCalledWith('poe2', '0_5');
  });

  it('retries skipped passives on 0_5 for the official planner', async () => {
    const ensureGameData = vi.fn();
    const raw = JSON.stringify({ name: 'Test', ascendancy: 'Titan', passives: ['unknown_passive'] });
    const parsed = await parseSingleBuildFileForActiveLoad(textFile('one.build', raw), { ensureGameData });
    expect(parsed.sourceKind).toBe('poe2-build');
    expect(ensureGameData.mock.calls).toEqual([['poe2', 'latest'], ['poe2', '0_5']]);
    expect(await importFilesBatch([textFile('one.json', raw)])).toMatchObject({ buildsAdded: 1 });
  });

  it('collects relative paths and drains every directory reader batch', async () => {
    const file = new File(['data'], 'x.xml');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'dir/x.xml' });
    expect(await collectFilesFromFileList([file])).toEqual([{ ...textFile('x.xml', 'data'), path: 'dir/x.xml' }]);
    const children = ['a', 'b'].map(dir => [{
      isFile: true, fullPath: '/' + dir + '/x.xml', file: (ok: (file: File) => void) => ok(file),
    }]);
    const root = {
      fullPath: '/folder', isDirectory: true,
      createReader: () => ({ readEntries: (ok: (entries: unknown[]) => void) => ok(children.shift() ?? []) }),
    };
    const items = [{ kind: 'file', webkitGetAsEntry: () => root }];
    const files = await collectFilesFromDataTransfer({ items } as unknown as DataTransfer);
    expect(files.map(row => row.path)).toEqual(['a/x.xml', 'b/x.xml']);
  });
});

describe('portable backups', () => {
  it('exports desktop XML and restores both games, metadata, craft plans and material prices', async () => {
    await saveBuildRecord(record('poe1'));
    await saveBuildRecord(record('poe2'));
    await saveCraftPlanRecord(plan);
    saveCraftPricesToStorage({ ...loadSavedCraftPricesFromStorage(), divineToExalt: 250 });
    const backup = await exportFullBackupZip();
    expect(backup).toMatchObject({ buildCount: 2, craftPlanCount: 1, hasCraftPrices: true });
    expect(readLastBackupAt()).toBeNull();
    const entries = readZipArchive(backup.bytes);
    expect(entries.map(row => row.path).sort()).toEqual([
      'craft-plans/prices.json', 'craft-plans/頭盔.craft.json', 'manifest.json', 'poe1/中文流派.xml', 'poe2/中文流派.xml',
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(entries.find(row => row.path === 'manifest.json')!.data));
    expect(manifest).toMatchObject({ format: BACKUP_ZIP_MANIFEST_FORMAT, version: 1, hasCraftPrices: true });
    expect(manifest.builds).toHaveLength(2);
    expect(manifest.craftPlans[0].path).toBe('craft-plans/頭盔.craft.json');
    expect(await exportFullBackupZip({ includeCraftPlans: false })).toMatchObject({ craftPlanCount: 0, hasCraftPrices: false });
    localStorage.clear();
    const file = { name: backup.filename, bytes: backup.bytes };
    expect(await importFilesBatch([file])).toMatchObject({
      buildsAdded: 2, craftPlansAdded: 1, craftPricesRestored: true, ignoredFiles: 0, errors: [],
    });
    const builds = await listSavedBuilds();
    for (const game of ['poe1', 'poe2'] as const) {
      const { build, ...metadata } = record(game);
      expect(builds.find(row => row.game === game)).toMatchObject({ ...metadata, build: { id: build.id, name: build.name, game } });
    }
    expect(await listSavedCraftPlans()).toEqual([plan]);
    expect(loadSavedCraftPricesFromStorage().divineToExalt).toBe(250);
    expect(await importFilesBatch([file])).toMatchObject({ buildsSkippedDuplicate: 2, craftPlansSkippedDuplicate: 1 });
  });

  it('ignores external metadata, nested archives and unrelated files and detects ZIP by signature', async () => {
    const bytes = createZipArchive([
      { path: 'manifest.json', data: '{"format":"external"}' },
      { path: 'README.md', data: 'readme' },
      { path: 'nested.zip', data: createZipArchive([]) },
      { path: 'poe1/a.xml', data: exportBuildToXmlBytes(record('poe1').build) },
      { path: 'poe2/b.xml', data: exportBuildToXmlBytes(record('poe2').build) },
      { path: 'folder/build.xml', data: exportBuildToXmlBytes({ ...record('poe1').build, level: 12 }) },
    ]);
    const onProgress = vi.fn();
    expect(await importFilesBatch([{ name: 'archive', bytes }], { onProgress })).toMatchObject({
      buildsAdded: 3, ignoredFiles: 3, errors: [],
    });
    expect(onProgress).toHaveBeenLastCalledWith({ processed: 6, total: 6, currentFile: 'folder/build.xml' });
  });

  it('updates only newer legacy records, deduplicates by content and imports craft files', async () => {
    const row = record('poe1');
    const next = { ...row, updatedAt: 44, life: 5000 };
    const library = { format: 'webpob-library-v1', records: [row, next, row, { ...next, id: 'copy' }] };
    const files = [textFile('lib.json', JSON.stringify(library)), textFile('one.craft.json', exportCraftPlanToJson(plan))];
    expect(await importFilesBatch(files)).toMatchObject({
      buildsAdded: 1, buildsUpdated: 1, buildsSkippedDuplicate: 2, craftPlansAdded: 1, errors: [],
    });
    expect((await listSavedBuilds())[0]?.life).toBe(5000);
  });

  it('returns per-file errors and honours cancellation between files', async () => {
    const files = [
      { name: 'large.xml', bytes: new Uint8Array(MAX_SINGLE_IMPORT_FILE_BYTES + 1) },
      { name: 'large.zip', bytes: new Uint8Array(MAX_ZIP_IMPORT_FILE_BYTES + 1) },
      textFile('bad.txt', 'not code'), textFile('bad.craft.json', '{}'), textFile('license.txt', 'ignored'),
    ];
    expect(await importFilesBatch(files)).toMatchObject({ buildsFailed: 3, craftPlansFailed: 1, ignoredFiles: 1 });
    const controller = new AbortController();
    const partial = await importFilesBatch(files, { signal: controller.signal, onProgress: () => controller.abort() });
    expect(partial).toMatchObject({ buildsFailed: 1, cancelled: true });
    expect(partial.errors).toHaveLength(1);
  });

  it('only marks completion on non-empty download, refuses broken IDB export, and requests a backup after 30 days with 3 builds', async () => {
    expect(shouldShowBackupReminder(2)).toBe(false);
    expect(shouldShowBackupReminder(3)).toBe(true);
    const link = { click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
    vi.useFakeTimers();
    // Empty library download must NOT mark backup completed
    await downloadFullBackupZip({ now: new Date(500) });
    expect(readLastBackupAt()).toBeNull();
    // Non-empty library download marks completion
    await saveBuildRecord(record('poe1'));
    await downloadFullBackupZip({ now: new Date(1000) });
    expect(link.click).toHaveBeenCalled();
    expect(readLastBackupAt()).toBe(1000);
    vi.runAllTimers();
    // Failed IDB open must reject full backup export and leave lastBackupAt untouched
    vi.stubGlobal('indexedDB', { open() { throw new Error('idb-failed'); } });
    await expect(downloadFullBackupZip({ now: new Date(1500) })).rejects.toThrow(/database unavailable/i);
    expect(readLastBackupAt()).toBe(1000);
    vi.stubGlobal('indexedDB', undefined);
    markBackupCompleted(2000);
    expect(shouldShowBackupReminder(3, 3000)).toBe(false);
    expect(shouldShowBackupReminder(3, 3000 + BACKUP_REMINDER_INTERVAL_MS)).toBe(true);
  });

  it('restores separately named equal-content builds and plans, updates newer same-ID plan renames, handles missing config, exports/restores 500+ builds, and isolates folder read errors and cancellation', async () => {
    // 1. Two separately named equal-content builds + two separately named equal-content plans
    const base = record('poe1');
    const buildA: SavedBuildRecord = { ...base, id: 'b_a', name: 'Alpha', build: { ...base.build, id: 'b_a', name: 'Alpha' } };
    const buildB: SavedBuildRecord = { ...base, id: 'b_b', name: 'Beta', build: { ...base.build, id: 'b_b', name: 'Beta' } };
    // Legacy record missing config must not crash full export
    const legacyNoConfig: SavedBuildRecord = {
      ...base,
      id: 'b_legacy',
      name: 'Legacy',
      build: { ...base.build, id: 'b_legacy', name: 'Legacy', config: undefined as unknown as typeof base.build.config },
    };
    const planA: SavedCraftPlanRecord = { ...plan, id: 'p_a', name: 'Plan Alpha' };
    const planB: SavedCraftPlanRecord = { ...plan, id: 'p_b', name: 'Plan Beta' };
    await saveBuildRecord(buildA);
    await saveBuildRecord(buildB);
    await saveBuildRecord(legacyNoConfig);
    await saveCraftPlanRecord(planA);
    await saveCraftPlanRecord(planB);

    const backup = await exportFullBackupZip();
    expect(backup).toMatchObject({ buildCount: 3, craftPlanCount: 2 });
    localStorage.clear();
    const restored = await importFilesBatch([{ name: backup.filename, bytes: backup.bytes }]);
    expect(restored).toMatchObject({ buildsAdded: 3, craftPlansAdded: 2, buildsFailed: 0, craftPlansFailed: 0 });
    expect((await listSavedBuilds()).map(b => b.name).sort()).toEqual(['Alpha', 'Beta', 'Legacy']);
    expect((await listSavedCraftPlans()).map(p => p.name).sort()).toEqual(['Plan Alpha', 'Plan Beta']);

    // Newer same-ID craft plan rename updates cleanly in batch restore
    const renamedPlanA: SavedCraftPlanRecord = { ...planA, name: 'Plan Alpha Renamed', updatedAt: planA.updatedAt + 100 };
    const updateRes = await importFilesBatch([textFile('rename.craft.json', exportCraftPlanToJson(renamedPlanA))]);
    expect(updateRes).toMatchObject({ craftPlansAdded: 1, craftPlansSkippedDuplicate: 0 });
    expect((await listSavedCraftPlans()).find(p => p.id === 'p_a')?.name).toBe('Plan Alpha Renamed');

    // 2. 500 builds + manifest (501 ZIP entries) exports and restores cleanly
    localStorage.clear();
    const entries = Array.from({ length: 500 }, (_, i) => {
      const b = { ...base.build, id: `bulk_${i}`, name: `Bulk ${i}` };
      return {
        path: `poe1/Bulk ${i}.xml`,
        data: exportBuildToXmlBytes(b),
      };
    });
    entries.push({
      path: 'manifest.json',
      data: new TextEncoder().encode(JSON.stringify({
        format: BACKUP_ZIP_MANIFEST_FORMAT,
        version: 1,
        exportedAt: new Date().toISOString(),
        builds: Array.from({ length: 500 }, (_, i) => ({
          id: `bulk_${i}`,
          name: `Bulk ${i}`,
          game: 'poe1',
          classId: base.classId,
          ascendancyId: base.ascendancyId,
          level: base.level,
          dps: 0,
          life: 100,
          energyShield: 0,
          updatedAt: 100 + i,
          path: `poe1/Bulk ${i}.xml`,
        })),
        craftPlans: [],
        hasCraftPrices: false,
      })),
    });
    const bulkZip = createZipArchive(entries);
    const bulkRes = await importFilesBatch([{ name: 'bulk-500.zip', bytes: bulkZip }]);
    expect(bulkRes).toMatchObject({ buildsAdded: 500, buildsFailed: 0 });

    // 3. One unreadable child in dropped folder does not abort sibling files
    const goodFile = new File([new Uint8Array(exportBuildToXmlBytes(buildA.build))], 'good.xml');
    const folderChildren = [
      { isFile: true, name: 'broken.xml', fullPath: '/folder/broken.xml', file: (_ok: unknown, fail: (e: Error) => void) => fail(new Error('unreadable')) },
      { isFile: true, name: 'good.xml', fullPath: '/folder/good.xml', file: (ok: (f: File) => void) => ok(goodFile) },
    ];
    let drained = false;
    const rootDir = {
      fullPath: '/folder', isDirectory: true, name: 'folder',
      createReader: () => ({ readEntries: (ok: (e: unknown[]) => void) => { ok(drained ? [] : folderChildren); drained = true; } }),
    };
    const collected = await collectFilesFromDataTransfer({ items: [{ kind: 'file', webkitGetAsEntry: () => rootDir }] } as unknown as DataTransfer);
    expect(collected).toHaveLength(2);
    expect(collected.map(c => c.path)).toEqual(['folder/broken.xml', 'folder/good.xml']);
    localStorage.clear();
    const dropRes = await importFilesBatch(collected);
    expect(dropRes).toMatchObject({ buildsAdded: 1, buildsFailed: 1 });

    // 4. Cancellation stops file collection immediately before reading remaining files
    const abortCtrl = new AbortController();
    let reads = 0;
    const lazyFile = (name: string) => ({
      name,
      size: 4,
      webkitRelativePath: name,
      arrayBuffer: async () => {
        reads++;
        abortCtrl.abort();
        return new Uint8Array([1, 2, 3, 4]).buffer;
      },
    } as unknown as File);
    const partialCollected = await collectFilesFromFileList([lazyFile('one.xml'), lazyFile('two.xml'), lazyFile('three.xml')], { signal: abortCtrl.signal });
    expect(reads).toBe(1);
    expect(partialCollected).toHaveLength(0);
  });

  it('enforces single-read IDB failure, restorable export size caps, Alpha/alpha & missing build.name, header-cancel abort, and shared fingerprint ref-counts', async () => {
    const base = record('poe1');

    // 1. Single-read strict IDB failure rejects export (no double-open TOCTOU) and does NOT mark backup complete
    const closeSpy = vi.fn();
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = {
            close: closeSpy,
            objectStoreNames: { contains: () => true },
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => {
                  const getAllReq: Record<string, unknown> = {};
                  queueMicrotask(() => (getAllReq.onerror as (() => void) | undefined)?.());
                  return { getAll: () => getAllReq };
                },
                abort: vi.fn(),
              };
              queueMicrotask(() => (tx.onerror as (() => void) | undefined)?.());
              return tx;
            },
          };
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    });
    await expect(exportFullBackupZip()).rejects.toThrow(/database unavailable/i);
    expect(closeSpy).toHaveBeenCalled();
    expect(readLastBackupAt()).toBeNull();
    vi.stubGlobal('indexedDB', undefined);

    // 2. Oversized single build (> 8 MiB) refuses to emit un-restorable backup ZIP
    localStorage.clear();
    const hugeBuild: SavedBuildRecord = {
      ...base,
      id: 'huge_1',
      name: 'Huge',
      build: { ...base.build, id: 'huge_1', name: 'Huge', notes: 'x'.repeat(MAX_SINGLE_IMPORT_FILE_BYTES + 1024) },
    };
    await saveBuildRecord(hugeBuild);
    await expect(exportFullBackupZip()).rejects.toThrow(/8 MiB/);

    // 3. Distinct case names (Alpha vs alpha) + legacy record lacking build.name all survive without crashing
    localStorage.clear();
    const alphaUpper: SavedBuildRecord = { ...base, id: 'a1', name: 'Alpha', build: { ...base.build, id: 'a1', name: 'Alpha' } };
    const alphaLower: SavedBuildRecord = { ...base, id: 'a2', name: 'alpha', build: { ...base.build, id: 'a2', name: 'alpha' } };
    const noBuildName: SavedBuildRecord = {
      ...base,
      id: 'a3',
      name: 'NoInnerName',
      build: { ...base.build, id: 'a3', name: undefined as unknown as string },
    };
    await saveBuildRecord(alphaUpper);
    await saveBuildRecord(alphaLower);
    await saveBuildRecord(noBuildName);
    const caseZip = await exportFullBackupZip();
    localStorage.clear();
    const caseRes = await importFilesBatch([{ name: caseZip.filename, bytes: caseZip.bytes }]);
    expect(caseRes).toMatchObject({ buildsAdded: 3, buildsFailed: 0 });
    expect((await listSavedBuilds()).map(b => b.name).sort()).toEqual(['Alpha', 'NoInnerName', 'alpha']);

    // 4. Aborting during 4-byte ZIP header inspection skips full arrayBuffer read
    const hdrCtrl = new AbortController();
    const fullReadSpy = vi.fn(async () => new Uint8Array(10).buffer);
    const bigZipFile = {
      name: 'ten-mb.zip',
      size: 10 * 1024 * 1024,
      webkitRelativePath: 'ten-mb.zip',
      slice: () => ({
        arrayBuffer: async () => {
          hdrCtrl.abort();
          return new Uint8Array([0x50, 0x4b, 3, 4]).buffer;
        },
      }),
      arrayBuffer: fullReadSpy,
    } as unknown as File;
    expect(await collectFilesFromFileList([bigZipFile], { signal: hdrCtrl.signal })).toEqual([]);
    expect(fullReadSpy).not.toHaveBeenCalled();

    // 5. Renaming ONE of two plans that share an identical fingerprint preserves the remaining plan's fingerprint
    localStorage.clear();
    const dup1: SavedCraftPlanRecord = { ...plan, id: 'dup_1', name: 'Shared', updatedAt: 10 };
    const dup2: SavedCraftPlanRecord = { ...plan, id: 'dup_2', name: 'Shared', updatedAt: 10 };
    await saveCraftPlanRecord(dup1);
    await saveCraftPlanRecord(dup2);
    const renamedDup1: SavedCraftPlanRecord = { ...dup1, name: 'Renamed', updatedAt: 20 };
    const thirdCopy: SavedCraftPlanRecord = { ...plan, id: 'dup_3', name: 'Shared', updatedAt: 30 };
    const multiPlanJson = JSON.stringify({ format: 'webpob-craft-plans-v1', plans: [renamedDup1, thirdCopy] });
    const refRes = await importFilesBatch([textFile('plans.craft.json', multiPlanJson)]);
    expect(refRes).toMatchObject({ craftPlansAdded: 1, craftPlansSkippedDuplicate: 1 });
    expect((await listSavedCraftPlans()).map(p => p.id).sort()).toEqual(['dup_1', 'dup_2']);

    // 6. Strict backup aborts cleanly when tx aborts AFTER getAll.onsuccess, and skips second-read migration when fallback rows exist
    localStorage.clear();
    await saveBuildRecord({ ...base, id: 'fb_build', name: 'FallbackBuild' });
    await saveCraftPlanRecord({ ...plan, id: 'fb_plan', name: 'FallbackPlan' });
    // Case A: tx aborts AFTER getAll.onsuccess on builds DB alone (includeCraftPlans: false) AND craft DB alone
    const makeSingleAbortIdb = (abortDbName: string) => ({
      open: (name: string) => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = {
            close: vi.fn(),
            objectStoreNames: { contains: () => true },
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => {
                  const getAllReq: Record<string, unknown> = { result: [] };
                  queueMicrotask(() => {
                    (getAllReq.onsuccess as (() => void) | undefined)?.();
                    queueMicrotask(() => {
                      if (name === abortDbName) (tx.onabort as (() => void) | undefined)?.();
                      else (tx.oncomplete as (() => void) | undefined)?.();
                    });
                  });
                  return { getAll: () => getAllReq };
                },
                abort: vi.fn(),
              };
              return tx;
            },
          };
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    });
    vi.stubGlobal('indexedDB', makeSingleAbortIdb('webpob_library_v1'));
    await expect(exportFullBackupZip({ includeCraftPlans: false })).rejects.toThrow(/database unavailable/i);
    vi.stubGlobal('indexedDB', makeSingleAbortIdb('webpob_craft_v1'));
    await expect(exportFullBackupZip({ includeCraftPlans: true })).rejects.toThrow(/database unavailable/i);
    // Case B: single readonly getAll succeeds with fallback present -> no migration tx, fallback wins equal-timestamp tie (matching normal migration)
    let txCount = 0;
    const idbBuild: SavedBuildRecord = { ...base, id: 'idb_build', name: 'IdbBuild' };
    const tiedIdbBuild: SavedBuildRecord = { ...base, id: 'fb_build', name: 'StaleIdbTied', updatedAt: base.updatedAt };
    const idbPlan: SavedCraftPlanRecord = { ...plan, id: 'idb_plan', name: 'IdbPlan' };
    vi.stubGlobal('indexedDB', {
      open: (name: string) => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = {
            close: vi.fn(),
            objectStoreNames: { contains: () => true },
            transaction: (_store: string, mode: string) => {
              txCount++;
              expect(mode).toBe('readonly');
              const tx: Record<string, unknown> = {
                objectStore: () => {
                  const getAllReq: Record<string, unknown> = {
                    result: name === 'webpob_library_v1' ? [idbBuild, tiedIdbBuild] : [idbPlan],
                  };
                  queueMicrotask(() => {
                    (getAllReq.onsuccess as (() => void) | undefined)?.();
                    queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                  });
                  return { getAll: () => getAllReq };
                },
                abort: vi.fn(),
              };
              return tx;
            },
          };
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    });
    const strictExport = await exportFullBackupZip();
    expect(txCount).toBe(2); // exactly 1 readonly tx for builds + 1 readonly tx for craft plans (no migration tx)
    expect(strictExport).toMatchObject({ buildCount: 2, craftPlanCount: 2 });
    const exportedManifest = JSON.parse(new TextDecoder().decode(
      readZipArchive(strictExport.bytes).find(e => e.path === 'manifest.json')!.data,
    ));
    expect(exportedManifest.builds.find((b: { id: string }) => b.id === 'fb_build')?.name).toBe('FallbackBuild');
    vi.stubGlobal('indexedDB', undefined);
  });

  it('detects optional storage support, denial and usage', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestPersistentStorage()).toBe('unsupported');
    expect(await getStoragePersistenceInfo()).toEqual({ supported: false, persisted: null });
    const persist = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.stubGlobal('navigator', { storage: { persist, persisted: async () => true, estimate: async () => ({ usage: 3, quota: 4 }) } });
    expect(await requestPersistentStorage()).toBe('not-persisted');
    expect(await requestPersistentStorage()).toBe('persisted');
    expect(await getStoragePersistenceInfo()).toEqual({ supported: true, persisted: true, usageBytes: 3, quotaBytes: 4 });
  });
});
