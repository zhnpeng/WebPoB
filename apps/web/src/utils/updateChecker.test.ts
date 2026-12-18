import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, Locale } from '@webpob/core';
import { UpdateNotesModal } from '../components/UpdateNotesModal';
import {
  PRESERVE_DRAFT_RELOAD_STORAGE_KEY,
  consumePreserveDraftAcrossReload,
  getImportedUrlSignature,
  markUrlImported,
} from '../storage/draftAutosave';
import {
  registerDraftFlushHook,
  resetStaleAssetRecoveryForTest,
} from './lazyWithRetry';
import {
  LAST_SEEN_VERSION_STORAGE_KEY,
  buildCleanReloadUrl,
  compareSemver,
  createManualCheckFeedbackGuard,
  detectAppUpdate,
  executeUpdateCheck,
  fetchLatestVersionPayload,
  getLocalizedReleaseNotes,
  hasUnseenCurrentVersion,
  markVersionSeen,
  normalizeRemoteVersionPayload,
  readLastSeenVersion,
  refreshAppPreservingBuild,
  resolveModalChangelogEntries,
  type AvailableUpdate,
  type ChangelogEntry,
  type RemoteVersionPayload,
  type UpdateCheckFeedback,
} from './updateChecker';

describe('updateChecker', () => {
  it('compares semver strings accurately including optional v prefix', () => {
    expect(compareSemver('0.5.2', '0.5.1')).toBe(1);
    expect(compareSemver('v0.5.1', '0.5.2')).toBe(-1);
    expect(compareSemver('v0.5.2', '0.5.2')).toBe(0);
    expect(compareSemver('0.10.0', '0.9.9')).toBe(1);
    expect(compareSemver('1.0.0', '0.99.99')).toBe(1);
  });

  it('normalizes valid /version.json payloads and rejects malformed responses', () => {
    expect(normalizeRemoteVersionPayload(null)).toBeNull();
    expect(normalizeRemoteVersionPayload({ version: 'not-a-semver' })).toBeNull();

    const parsed = normalizeRemoteVersionPayload({
      version: 'v0.5.2',
      gitSha: 'abc1234',
      builtAt: '2026-12-05T12:00:00Z',
      changelog: [
        {
          version: 'v0.5.2',
          date: '2026-12-05',
          notes: {
            'zh-CN': ['新增原生反馈弹窗'],
            'zh-TW': ['新增原生回饋彈窗'],
            en: ['Added native feedback modal'],
          },
        },
        { version: 'bad', notes: {} },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe('0.5.2');
    expect(parsed?.changelog).toHaveLength(1);
    expect(parsed?.changelog?.[0]?.version).toBe('0.5.2');
  });

  it('collects multi-version changelog entries between currentVersion and latestVersion (newest first)', () => {
    const remote: RemoteVersionPayload = {
      version: '0.5.2',
      gitSha: 'f00ba11',
      builtAt: '2026-12-05T12:00:00Z',
      changelog: [
        { version: '0.5.0', date: '2026-12-04', notes: { 'zh-CN': ['旧版本 0.5.0'] } },
        { version: '0.5.2', date: '2026-12-05', notes: { 'zh-CN': ['新版本 0.5.2'] } },
        { version: '0.5.1', date: '2026-12-05', notes: { 'zh-CN': ['中间版本 0.5.1'] } },
        { version: '0.5.3', date: '2026-12-06', notes: { 'zh-CN': ['未发布版本 0.5.3'] } },
      ],
    };

    const update = detectAppUpdate({ version: '0.5.0', gitSha: 'd936224' }, remote);
    expect(update).not.toBeNull();
    expect(update?.latestVersion).toBe('0.5.2');
    expect(update?.isSameVersionHotfix).toBe(false);
    expect(update?.entries.map((e) => e.version)).toEqual(['0.5.2', '0.5.1']);
  });

  it('detects same-version hotfixes via gitSha while ignoring dev builds and downgrades', () => {
    const remote: RemoteVersionPayload = {
      version: '0.5.2',
      gitSha: '2222222',
      changelog: [{ version: '0.5.2', notes: { en: ['Hotfix build'] } }],
    };

    // Same version + different real SHA -> detected as hotfix
    const hotfix = detectAppUpdate({ version: '0.5.2', gitSha: '1111111' }, remote);
    expect(hotfix).not.toBeNull();
    expect(hotfix?.isSameVersionHotfix).toBe(true);
    expect(hotfix?.entries).toHaveLength(1);

    // Same version + same SHA -> no update
    expect(detectAppUpdate({ version: '0.5.2', gitSha: '2222222' }, remote)).toBeNull();

    // Local dev placeholder SHA -> no false positive
    expect(detectAppUpdate({ version: '0.5.2', gitSha: 'dev' }, remote)).toBeNull();

    // Older remote version (e.g. stale edge cache) -> never prompt downgrade
    expect(detectAppUpdate({ version: '0.5.3', gitSha: '3333333' }, remote)).toBeNull();
  });

  it('resolves localized changelog bullets with graceful fallback across zh-CN / zh-TW / en', () => {
    const trilingual = {
      version: '0.5.2',
      notes: {
        'zh-CN': ['简体更新说明'],
        'zh-TW': ['繁體更新說明'],
        en: ['English release note'],
      },
    };
    expect(getLocalizedReleaseNotes(trilingual, 'zh-CN')).toEqual(['简体更新说明']);
    expect(getLocalizedReleaseNotes(trilingual, 'zh-TW')).toEqual(['繁體更新說明']);
    expect(getLocalizedReleaseNotes(trilingual, 'en')).toEqual(['English release note']);

    const enOnly = { version: '0.5.2', notes: { en: ['English fallback'] } };
    expect(getLocalizedReleaseNotes(enOnly, 'zh-CN')).toEqual(['English fallback']);
    expect(getLocalizedReleaseNotes(enOnly, 'zh-TW')).toEqual(['English fallback']);

    const cnOnly = { version: '0.5.2', notes: { 'zh-CN': ['仅简体'] } };
    expect(getLocalizedReleaseNotes(cnOnly, 'zh-TW')).toEqual(['仅简体']);
    expect(getLocalizedReleaseNotes(cnOnly, 'en')).toEqual(['仅简体']);
  });

  it('tracks last-seen version in storage and flags unseen releases accurately', () => {
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    expect(readLastSeenVersion(memoryStorage)).toBeNull();
    expect(hasUnseenCurrentVersion('0.8.0', null)).toBe(true);
    expect(hasUnseenCurrentVersion('0.8.0', '0.7.6')).toBe(true);
    expect(hasUnseenCurrentVersion('0.8.0', '0.8.0')).toBe(false);
    expect(hasUnseenCurrentVersion('0.8.0', '0.8.1')).toBe(false);
    expect(hasUnseenCurrentVersion('invalid', null)).toBe(false);

    markVersionSeen('v0.8.0', memoryStorage);
    expect(store.get(LAST_SEEN_VERSION_STORAGE_KEY)).toBe('0.8.0');
    expect(readLastSeenVersion(memoryStorage)).toBe('0.8.0');
    expect(hasUnseenCurrentVersion('0.8.0', readLastSeenVersion(memoryStorage))).toBe(false);
    expect(hasUnseenCurrentVersion('0.8.1', readLastSeenVersion(memoryStorage))).toBe(true);
  });

  it('resolves changelog entries cleanly for both live-update mode and current-version changelog mode', () => {
    const bundled: ChangelogEntry[] = [
      { version: '0.8.1', date: '2026-12-11', notes: { 'zh-CN': ['0.8.1 尚未发布'] } },
      { version: '0.8.0', date: '2026-12-11', notes: { 'zh-CN': ['PoE 2 1.0 上线'] } },
      { version: '0.7.6', date: '2026-12-11', notes: { 'zh-CN': ['顶栏秒开下拉'] } },
    ];
    expect(resolveModalChangelogEntries('0.8.0', bundled, null).map((e) => e.version)).toEqual([
      '0.8.0',
      '0.7.6',
    ]);
    expect(resolveModalChangelogEntries('0.8.1', bundled, null).map((e) => e.version)).toEqual([
      '0.8.1',
      '0.8.0',
      '0.7.6',
    ]);

    const pendingUpdate = detectAppUpdate(
      { version: '0.7.6', gitSha: 'aaa1111' },
      { version: '0.8.0', gitSha: 'bbb2222', changelog: bundled },
    );
    expect(pendingUpdate).not.toBeNull();
    expect(resolveModalChangelogEntries('0.7.6', bundled, pendingUpdate).map((e) => e.version)).toEqual([
      '0.8.0',
    ]);
  });

  it('keeps apps/web/changelog.json valid, descending, trilingual, and free of raw markup', () => {
    const changelogPath = path.resolve(__dirname, '../../changelog.json');
    const entries = JSON.parse(fs.readFileSync(changelogPath, 'utf8')) as ChangelogEntry[];
    expect(entries.length).toBeGreaterThanOrEqual(8);
    const versions = entries.map((e) => e.version);
    for (const required of ['0.8.0', '0.7.6', '0.7.5', '0.7.4', '0.7.3']) {
      expect(versions).toContain(required);
    }
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      if (i > 0) {
        expect(compareSemver(entries[i - 1]!.version, entry.version)).toBe(1);
      }
      for (const loc of ['zh-CN', 'zh-TW', 'en'] as Locale[]) {
        const bullets = entry.notes[loc];
        expect(Array.isArray(bullets) && bullets.length > 0).toBe(true);
        for (const line of bullets ?? []) {
          expect(line.trim().length).toBeGreaterThan(0);
          expect(line).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
        }
      }
    }
  });

  it('renders UpdateNotesModal cleanly in both changelog mode and live-update mode across all 3 locales', () => {
    const entries: ChangelogEntry[] = [
      {
        version: '0.8.0',
        date: '2026-12-11',
        notes: {
          'zh-CN': ['PoE 2 1.0 官方天赋树上线'],
          'zh-TW': ['PoE 2 1.0 官方天賦樹上線'],
          en: ['PoE 2 1.0 official passive tree'],
        },
      },
    ];
    const expectedByLocale: Record<Locale, string> = {
      'zh-CN': 'PoE 2 1.0 官方天赋树上线',
      'zh-TW': 'PoE 2 1.0 官方天賦樹上線',
      en: 'PoE 2 1.0 official passive tree',
    };
    for (const locale of ['zh-CN', 'zh-TW', 'en'] as Locale[]) {
      const changelogHtml = renderToStaticMarkup(
        createElement(UpdateNotesModal, {
          open: true,
          update: null,
          currentVersion: '0.8.0',
          currentGitSha: '459c787',
          builtAt: '2026-12-11T02:00:00.000Z',
          bundledEntries: entries,
          checkFeedback: 'up-to-date',
          locale,
          onCheckNow: () => {},
          onClose: () => {},
        }),
      );
      expect(changelogHtml).toContain('data-testid="update-notes-modal"');
      expect(changelogHtml).toContain('v0.8.0');
      expect(changelogHtml).toContain(expectedByLocale[locale]);
      expect(changelogHtml).toContain('data-testid="update-check-now-btn"');
      expect(changelogHtml).toContain('data-testid="update-close-btn"');
      expect(changelogHtml).toContain('data-testid="update-check-feedback"');
      expect(changelogHtml).not.toContain('data-testid="update-refresh-btn"');
    }

    const updateHtml = renderToStaticMarkup(
      createElement(UpdateNotesModal, {
        open: true,
        update: {
          currentVersion: '0.7.6',
          currentGitSha: '7224b08',
          latestVersion: '0.8.0',
          latestGitSha: '459c787',
          builtAt: '2026-12-11T02:00:00.000Z',
          isSameVersionHotfix: false,
          entries,
        },
        currentVersion: '0.7.6',
        locale: 'zh-CN',
        onClose: () => {},
      }),
    );
    expect(updateHtml).toContain('data-testid="update-refresh-btn"');
    expect(updateHtml).toContain('data-testid="update-later-btn"');
    expect(updateHtml).toContain('data-testid="update-autosave-hint"');
    expect(updateHtml).toContain('v0.8.0');
  });

  it('invalidates in-flight manual check feedback when modal closes before /version.json resolves', async () => {
    const createDeferred = () => {
      let resolve!: (value: RemoteVersionPayload | null) => void;
      const promise = new Promise<RemoteVersionPayload | null>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };

    // Case 1: Delayed up-to-date response resolves AFTER modal closes (invalidate) -> feedback stays idle
    const guard = createManualCheckFeedbackGuard();
    const deferredUpToDate = createDeferred();
    let feedback: UpdateCheckFeedback = 'idle';
    let checking = false;
    let detectedUpdate: AvailableUpdate | null = null;

    const req1 = executeUpdateCheck({
      current: { version: '0.8.0', gitSha: '459c787' },
      manual: true,
      fetchVersion: () => deferredUpToDate.promise,
      feedbackGuard: guard,
      isMounted: () => true,
      onUpdate: (u) => {
        detectedUpdate = u;
      },
      onFeedback: (f) => {
        feedback = f;
      },
      onCheckingChange: (c) => {
        checking = c;
      },
    });
    expect(checking).toBe(true);
    expect(feedback).toBe('idle');

    // Simulate modal close while request is still in-flight
    guard.invalidate();
    checking = false;
    feedback = 'idle';

    deferredUpToDate.resolve({ version: '0.8.0', gitSha: '459c787', changelog: [] });
    await req1;
    expect(feedback).toBe('idle');
    expect(checking).toBe(false);
    expect(detectedUpdate).toBeNull();

    // Case 2: Delayed network error resolves AFTER modal closes -> stale error does NOT leak into next open
    const deferredError = createDeferred();
    const req2 = executeUpdateCheck({
      current: { version: '0.8.0', gitSha: '459c787' },
      manual: true,
      fetchVersion: () => deferredError.promise,
      feedbackGuard: guard,
      isMounted: () => true,
      onUpdate: (u) => {
        detectedUpdate = u;
      },
      onFeedback: (f) => {
        feedback = f;
      },
      onCheckingChange: (c) => {
        checking = c;
      },
    });
    expect(checking).toBe(true);
    guard.invalidate();
    checking = false;
    feedback = 'idle';

    deferredError.resolve(null);
    await req2;
    expect(feedback).toBe('idle');
    expect(checking).toBe(false);

    // Case 3: Normal in-session check (not closed) applies 'up-to-date' and clears checking cleanly
    const deferredNormal = createDeferred();
    const req3 = executeUpdateCheck({
      current: { version: '0.8.0', gitSha: '459c787' },
      manual: true,
      fetchVersion: () => deferredNormal.promise,
      feedbackGuard: guard,
      isMounted: () => true,
      onUpdate: (u) => {
        detectedUpdate = u;
      },
      onFeedback: (f) => {
        feedback = f;
      },
      onCheckingChange: (c) => {
        checking = c;
      },
    });
    deferredNormal.resolve({ version: '0.8.0', gitSha: '459c787', changelog: [] });
    await req3;
    expect(feedback).toBe('up-to-date');
    expect(checking).toBe(false);
  });

  it('fetches /version.json with cache: no-store and returns null gracefully on non-JSON or network errors', async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ version: '0.5.2', gitSha: 'abcdef1', changelog: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const payload = await fetchLatestVersionPayload(okFetch);
    expect(payload?.version).toBe('0.5.2');
    expect(okFetch).toHaveBeenCalledWith(
      expect.stringMatching(/^\/version\.json\?_=\d+$/),
      expect.objectContaining({ cache: 'no-store' }),
    );

    const htmlFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html>502</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    expect(await fetchLatestVersionPayload(htmlFetch)).toBeNull();

    const failFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    expect(await fetchLatestVersionPayload(failFetch)).toBeNull();
  });

  describe('buildCleanReloadUrl & refreshAppPreservingBuild', () => {
    afterEach(() => {
      resetStaleAssetRecoveryForTest();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('strips stale ?import= and #pob= while preserving ?lang=, ?exp=, and non-pob hashes', () => {
      expect(
        buildCleanReloadUrl(
          'https://example.test/?import=https%3A%2F%2Fpobb.in%2Fabc&lang=zh-CN&exp=1#pob=eNrtSTALE',
        ),
      ).toBe('https://example.test/?lang=zh-CN&exp=1');

      expect(
        buildCleanReloadUrl(
          'https://example.test/poe2?lang=en&IMPORT=old_url&exp=tree&tab=items#POB=OLD_CODE',
        ),
      ).toBe('https://example.test/poe2?lang=en&exp=tree&tab=items');

      expect(
        buildCleanReloadUrl('https://example.test/?import=https://poe.ninja/builds/xyz#pob=12345'),
      ).toBe('https://example.test/');

      expect(
        buildCleanReloadUrl('https://example.test/?lang=zh-TW&exp=1#custom-section'),
      ).toBe('https://example.test/?lang=zh-TW&exp=1#custom-section');
    });

    it('flushes drafts, marks preserve-reload, clears imported URL signature, cleans URL, reloads, and never imports @webpob/codec', async () => {
      const makeStorage = () => {
        const map = new Map<string, string>();
        return {
          getItem: (k: string) => map.get(k) ?? null,
          setItem: (k: string, v: string) => {
            map.set(k, v);
          },
          removeItem: (k: string) => {
            map.delete(k);
          },
          clear: () => {
            map.clear();
          },
          key: (idx: number) => [...map.keys()][idx] ?? null,
          get length() {
            return map.size;
          },
        } as Storage;
      };

      const sessionStorage = makeStorage();
      const localStorage = makeStorage();
      const replaceStateSpy = vi.fn();
      const reloadSpy = vi.fn();

      vi.stubGlobal('window', {
        location: {
          href: 'https://example.test/?import=https%3A%2F%2Fpobb.in%2Fold&lang=zh-CN&exp=1#pob=OLD_BUILD',
          reload: reloadSpy,
        },
        history: {
          replaceState: replaceStateSpy,
        },
        sessionStorage,
        localStorage,
      });

      markUrlImported('import:https://pobb.in/old');
      expect(getImportedUrlSignature()).toBe('import:https://pobb.in/old');

      const flushHook = vi.fn(async () => true);
      registerDraftFlushHook(flushHook);

      const sampleBuild = { name: 'Edited Draft Build', game: 'poe1' } as unknown as Build;
      const refreshed = await refreshAppPreservingBuild(sampleBuild, 'zh-CN');

      expect(refreshed).toBe(true);
      expect(flushHook).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY)).not.toBeNull();
      expect(consumePreserveDraftAcrossReload()).toBe(true);
      expect(getImportedUrlSignature()).toBeNull();
      expect(JSON.parse(localStorage.getItem('webpob_state_v1')!)).toEqual({
        build: sampleBuild,
        locale: 'zh-CN',
      });
      expect(replaceStateSpy).toHaveBeenCalledWith(null, '', 'https://example.test/?lang=zh-CN&exp=1');
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      // Static regression guard: updateChecker.ts must NEVER dynamically import @webpob/codec
      const source = fs.readFileSync(path.resolve(__dirname, './updateChecker.ts'), 'utf8');
      expect(source).not.toMatch(/import\(\s*['"]@webpob\/codec['"]\s*\)/);
    });

    it('awaits delayed IDB flush when browser storage throws, and aborts reload if ALL persistence layers fail', async () => {
      const throwingStorage: Storage = {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        },
        removeItem: () => {},
        clear: () => {},
        key: () => null,
        length: 0,
      };
      const reloadSpy = vi.fn();
      vi.stubGlobal('window', {
        location: { href: 'https://example.test/', reload: reloadSpy },
        history: { replaceState: vi.fn() },
        sessionStorage: throwingStorage,
        localStorage: throwingStorage,
      });

      const sampleBuild = { name: 'Storage Blocked Build', game: 'poe2' } as unknown as Build;

      // Case 1: localStorage/sessionStorage throw, delayed IDB hook commits -> MUST wait for IDB before reloading
      let idbCommitted = false;
      const unregOk = registerDraftFlushHook(async () => {
        await new Promise((r) => setTimeout(r, 25));
        idbCommitted = true;
        return true;
      });
      const ok = await refreshAppPreservingBuild(sampleBuild, 'zh-CN');
      unregOk();
      expect(ok).toBe(true);
      expect(idbCommitted).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      // Case 2: localStorage/sessionStorage throw AND IDB hook also returns false -> MUST NOT reload
      reloadSpy.mockClear();
      const unregFail = registerDraftFlushHook(async () => false);
      const blocked = await refreshAppPreservingBuild(sampleBuild, 'zh-CN');
      unregFail();
      expect(blocked).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();

      // Case 3: Even when localStorage/sessionStorage initially succeeded, an explicit hook failure MUST veto reload (H2)
      const memLs = new Map<string, string>();
      const workingStorage: Storage = {
        getItem: (k) => memLs.get(k) ?? null,
        setItem: (k, v) => { memLs.set(k, v); },
        removeItem: (k) => { memLs.delete(k); },
        clear: () => { memLs.clear(); },
        key: (i) => [...memLs.keys()][i] ?? null,
        get length() { return memLs.size; },
      };
      vi.stubGlobal('window', {
        location: { href: 'https://example.test/', reload: reloadSpy },
        history: { replaceState: vi.fn() },
        sessionStorage: workingStorage,
        localStorage: workingStorage,
      });
      const unregVeto = registerDraftFlushHook(async () => false);
      const vetoed = await refreshAppPreservingBuild(sampleBuild, 'zh-CN');
      unregVeto();
      expect(vetoed).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    });

    it('strictly rejects unverified reload when called without build and no flush hook confirms persistence (H8)', async () => {
      const reloadSpy = vi.fn();
      vi.stubGlobal('window', {
        location: { href: 'https://example.test/', reload: reloadSpy },
        history: { replaceState: vi.fn() },
        sessionStorage: {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
          clear: () => {},
          key: () => null,
          length: 0,
        },
        localStorage: {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
          clear: () => {},
          key: () => null,
          length: 0,
        },
      });

      // No flush hook registered + no build arg -> hookResult is 'unverified' -> MUST refuse reload
      expect(await refreshAppPreservingBuild()).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();

      // Void-returning flush hook + no build arg -> hookResult is 'unverified' -> MUST refuse reload
      const unregVoid = registerDraftFlushHook(() => undefined);
      expect(await refreshAppPreservingBuild()).toBe(false);
      unregVoid();
      expect(reloadSpy).not.toHaveBeenCalled();

      // Confirmed flush hook + no build arg -> allowed
      const unregOk = registerDraftFlushHook(async () => true);
      expect(await refreshAppPreservingBuild()).toBe(true);
      unregOk();
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    });
  });
});
