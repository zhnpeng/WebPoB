import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, getSampleBuild } from '@webpob/data';
import {
  clearDraftSnapshots,
  clearImportedUrlSignature,
  clearPreserveDraftLatch,
  clearTabDraft,
  computeBuildFingerprint,
  computeUrlImportSignature,
  consumePreserveDraftAcrossReload,
  deleteDraftSnapshot,
  getImportedUrlSignature,
  hasPreserveDraftAcrossReload,
  listDraftSnapshots,
  markPreserveDraftAcrossReload,
  markUrlImported,
  readTabDraft,
  saveDraftSnapshot,
  shouldSkipAlreadyImportedUrl,
  writeTabDraft,
} from './draftAutosave';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('draftAutosave storage primitives', () => {
  beforeEach(async () => {
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    await clearDraftSnapshots();
    clearTabDraft();
    clearImportedUrlSignature();
    consumePreserveDraftAcrossReload();
  });

  afterEach(async () => {
    await clearDraftSnapshots();
    vi.unstubAllGlobals();
  });

  it('enforces rolling 15-snapshot cap ordered newest-first', async () => {
    const base = createEmptyBuild('poe2');
    for (let i = 1; i <= 18; i++) {
      const variant = {
        ...base,
        name: `Draft #${i}`,
        level: 60 + i,
      };
      const rec = await saveDraftSnapshot(variant, 'autosave');
      expect(rec).not.toBeNull();
    }

    const list = await listDraftSnapshots();
    expect(list).toHaveLength(15);
    expect(list[0]!.buildName).toBe('Draft #18');
    expect(list[14]!.buildName).toBe('Draft #4');
    // Strictly descending savedAt
    for (let i = 1; i < list.length; i++) {
      expect(list[i - 1]!.savedAt).toBeGreaterThanOrEqual(list[i]!.savedAt);
    }
  });

  it('deduplicates consecutive identical snapshots while updating manual/before-replace metadata in place', async () => {
    const build = getSampleBuild('poe2');
    const first = await saveDraftSnapshot(build, 'autosave');
    expect(first).not.toBeNull();

    // Consecutive identical autosave / periodic / before-reload should not duplicate
    const second = await saveDraftSnapshot(build, 'periodic');
    expect(second?.id).toBe(first?.id);
    expect(second?.reason).toBe('autosave');
    expect(await listDraftSnapshots()).toHaveLength(1);

    // Consecutive identical manual updates savedAt and reason without creating a duplicate
    const third = await saveDraftSnapshot(build, 'manual');
    expect(third?.id).toBe(first?.id);
    expect(third?.reason).toBe('manual');
    expect(third!.savedAt).toBeGreaterThan(first!.savedAt);
    expect(await listDraftSnapshots()).toHaveLength(1);

    // Consecutive identical before-replace also updates in place without duplicating
    const fourth = await saveDraftSnapshot(build, 'before-replace');
    expect(fourth?.id).toBe(first?.id);
    expect(fourth?.reason).toBe('before-replace');
    expect(fourth!.savedAt).toBeGreaterThan(third!.savedAt);
    expect(await listDraftSnapshots()).toHaveLength(1);
  });

  it('deletes individual snapshots and clears all snapshots', async () => {
    const a = { ...createEmptyBuild('poe1'), name: 'Build A', level: 80 };
    const b = { ...createEmptyBuild('poe2'), name: 'Build B', level: 90 };
    const recA = await saveDraftSnapshot(a, 'manual');
    const recB = await saveDraftSnapshot(b, 'manual');
    expect(await listDraftSnapshots()).toHaveLength(2);

    await deleteDraftSnapshot(recA!.id);
    const afterDelete = await listDraftSnapshots();
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]!.id).toBe(recB!.id);

    await clearDraftSnapshots();
    expect(await listDraftSnapshots()).toHaveLength(0);
  });

  it('computes deterministic fingerprints sensitive to tree, items, skills, notes, and config', () => {
    const base = getSampleBuild('poe2');
    const fpBase = computeBuildFingerprint(base);
    expect(fpBase).toBe(computeBuildFingerprint(structuredClone(base)));

    const withNode = {
      ...base,
      tree: { ...base.tree, allocatedNodeIds: [...base.tree.allocatedNodeIds, 99999] },
    };
    const withWs2 = {
      ...base,
      tree: { ...base.tree, weaponSet2NodeIds: [12345] },
    };
    const withNotes = { ...base, notes: `${base.notes ?? ''}\nExtra note` };
    const withConfig = { ...base, config: { ...base.config, powerCharges: 9 } };

    expect(computeBuildFingerprint(withNode)).not.toBe(fpBase);
    expect(computeBuildFingerprint(withWs2)).not.toBe(fpBase);
    expect(computeBuildFingerprint(withNotes)).not.toBe(fpBase);
    expect(computeBuildFingerprint(withConfig)).not.toBe(fpBase);
  });

  it('reads, writes, and clears per-tab draft in sessionStorage safely', () => {
    const build = { ...createEmptyBuild('poe2'), id: 'draft-poe2-123', name: 'Mercenary Draft' };
    expect(readTabDraft()).toBeNull();

    expect(writeTabDraft(build, 'zh-CN', { storageFallback: true })).toBe(true);
    const loaded = readTabDraft();
    expect(loaded).not.toBeNull();
    expect(loaded?.build.id).toBe('draft-poe2-123');
    expect(loaded?.locale).toBe('zh-CN');
    expect(loaded?.storageFallback).toBe(true);
    expect(loaded?.savedAt).toBeGreaterThan(0);

    clearTabDraft();
    expect(readTabDraft()).toBeNull();
  });

  it('computes compact deterministic URL import signatures even for huge 6KB #pob hashes', () => {
    expect(computeUrlImportSignature('', '')).toBeNull();
    expect(computeUrlImportSignature('?lang=zh-CN&exp=all', '#notes')).toBeNull();

    const sigImport = computeUrlImportSignature('?lang=zh-CN&import=https%3A%2F%2Fpobb.in%2Fabc123', '');
    expect(sigImport).toBe('import:https://pobb.in/abc123');

    const hugeCodeA = `${'A'.repeat(3000)}X${'B'.repeat(3000)}`;
    const hugeCodeB = `${'A'.repeat(3000)}Y${'B'.repeat(3000)}`;
    const sigA = computeUrlImportSignature('', `#pob=${hugeCodeA}`);
    const sigB = computeUrlImportSignature('', `#pob=${hugeCodeB}`);
    expect(sigA).not.toBeNull();
    expect(sigA!.length).toBeLessThan(120);
    expect(sigA).not.toBe(sigB);
  });

  it('skips already-imported URL on reload while allowing a brand new URL import', () => {
    const searchA = '?import=https%3A%2F%2Fpobb.in%2FbuildA';
    const searchB = '?import=https%3A%2F%2Fpobb.in%2FbuildB';
    const build = { ...createEmptyBuild('poe2'), id: 'draft-poe2-url' };

    // Before marking imported: must NOT skip
    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(false);

    // Mark URL A imported + write tab draft
    const sigA = computeUrlImportSignature(searchA, '');
    markUrlImported(sigA);
    expect(getImportedUrlSignature()).toBe(sigA);
    writeTabDraft(build, 'zh-CN');

    // Same URL A -> skipped!
    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(true);
    // Brand new URL B -> allowed!
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(false);

    // Preserve-draft reload flag skips URL import once and is consumed cleanly
    markPreserveDraftAcrossReload();
    expect(hasPreserveDraftAcrossReload()).toBe(true);
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(true);
    expect(consumePreserveDraftAcrossReload()).toBe(true);
    // In-memory latch remains active for App.tsx loadFromUrl until explicitly cleared
    expect(hasPreserveDraftAcrossReload()).toBe(true);
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(true);
    clearPreserveDraftLatch();
    expect(hasPreserveDraftAcrossReload()).toBe(false);
    expect(consumePreserveDraftAcrossReload()).toBe(false);
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(false);
  });
});
