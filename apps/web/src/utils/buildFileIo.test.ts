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

  it('only marks completion on download, and requests a backup after 30 days with 3 builds', async () => {
    expect(shouldShowBackupReminder(2)).toBe(false);
    expect(shouldShowBackupReminder(3)).toBe(true);
    const link = { click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
    vi.useFakeTimers();
    await downloadFullBackupZip({ now: new Date(1000) });
    expect(link.click).toHaveBeenCalled();
    expect(readLastBackupAt()).toBe(1000);
    vi.runAllTimers();
    markBackupCompleted(2000);
    expect(shouldShowBackupReminder(3, 3000)).toBe(false);
    expect(shouldShowBackupReminder(3, 3000 + BACKUP_REMINDER_INTERVAL_MS)).toBe(true);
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
