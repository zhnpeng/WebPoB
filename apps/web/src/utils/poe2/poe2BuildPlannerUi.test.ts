import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';

vi.mock('@webpob/codec', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    exportBuildToPoe2BuildPlanner: actual.exportBuildToPoe2BuildPlanner ?? vi.fn(),
    importBuildFromPoe2BuildPlanner: actual.importBuildFromPoe2BuildPlanner ?? vi.fn(),
    isPoe2BuildPlannerJson: actual.isPoe2BuildPlannerJson ?? vi.fn(() => false),
  };
});

import {
  DEFAULT_WEBPOB_PLANNER_LINK,
  POE2_BUILD_PLANNER_ENV_FOLDER,
  Poe2BuildPlannerPanel,
  downloadPoe2BuildPlannerFile,
  formatPoe2BuildPlannerActionError,
  formatPoe2BuildPlannerExportStatus,
  formatPoe2BuildPlannerImportStatus,
  formatPoe2BuildPlannerTreeVersion,
  formatPoe2BuildPlannerWarnings,
  getPoe2BuildPlannerGuideCopy,
  normalizePoe2BuildPlannerFilename,
  resolvePoe2BuildPlannerShareLink,
  type Poe2BuildPlannerDownloadAnchor,
} from '../../components/poe2/Poe2BuildPlannerPanel';

const LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en'];
const FORBIDDEN_WIN_USERS_PATH = ['C:', 'Users', ''].join('\\');
const FORBIDDEN_MAC_USERS_PATH = ['', 'Users', ''].join('/');
const FORBIDDEN_LINUX_HOME_PATH = ['', 'home', ''].join('/');
const RAW_POE2_MARKUP_RE = /\[[^\]|]+\|[^\]]+\]/;
const FORBIDDEN_ZH_ENGLISH_UI_TERMS = [
  'Build Planner',
  'Gemcutting',
  'Inventory',
  'Export .build',
  'Import .build',
  'Open Link',
  'In-Game Build Name',
  'Author (optional)',
  'Include equipped',
  'Embed WebPoB',
] as const;

describe('PoE 2 In-Game Build Planner (.build) UI helpers & panel', () => {
  describe('resolvePoe2BuildPlannerShareLink', () => {
    it('strips giant #pob hashes and paths to a clean HTTP(S) origin', () => {
      const hugeShareUrl = `https://webpob.pages.dev/app?lang=zh-CN#pob=${'A'.repeat(20_000)}`;
      expect(resolvePoe2BuildPlannerShareLink(hugeShareUrl, '')).toBe('https://webpob.pages.dev');
      expect(resolvePoe2BuildPlannerShareLink(hugeShareUrl, 'https://preview.example.test/sub#pob=abc')).toBe(
        'https://preview.example.test',
      );
      expect(resolvePoe2BuildPlannerShareLink(undefined, 'http://127.0.0.1:4173')).toBe(
        'http://127.0.0.1:4173',
      );
    });

    it('falls back to the canonical WebPoB origin for non-HTTP, empty, or relative inputs', () => {
      expect(resolvePoe2BuildPlannerShareLink(undefined, '')).toBe(DEFAULT_WEBPOB_PLANNER_LINK);
      expect(resolvePoe2BuildPlannerShareLink('#pob=eJx1234', '')).toBe(DEFAULT_WEBPOB_PLANNER_LINK);
      expect(resolvePoe2BuildPlannerShareLink(undefined, 'null')).toBe(DEFAULT_WEBPOB_PLANNER_LINK);
      expect(resolvePoe2BuildPlannerShareLink(undefined, 'file://')).toBe(DEFAULT_WEBPOB_PLANNER_LINK);
      expect(resolvePoe2BuildPlannerShareLink('javascript:alert(1)', '')).toBe(DEFAULT_WEBPOB_PLANNER_LINK);
    });
  });

  describe('trilingual guide & status copy hygiene', () => {
    it.each(LOCALES)('provides privacy-safe, markup-free guide copy in %s', (locale) => {
      const guide = getPoe2BuildPlannerGuideCopy(locale);
      const combined = [
        guide.summary,
        guide.folderLabel,
        guide.folderDisplayPath,
        guide.folderEnvPath,
        ...guide.steps,
      ].join('\n');

      expect(guide.folderEnvPath).toBe(POE2_BUILD_PLANNER_ENV_FOLDER);
      expect(guide.folderDisplayPath).toContain('My Games\\Path of Exile 2\\BuildPlanner\\');
      expect(combined).not.toContain(FORBIDDEN_WIN_USERS_PATH);
      expect(combined).not.toContain(FORBIDDEN_MAC_USERS_PATH);
      expect(combined).not.toContain(FORBIDDEN_LINUX_HOME_PATH);
      expect(combined).not.toMatch(RAW_POE2_MARKUP_RE);

      if (locale === 'zh-CN') {
        expect(guide.folderDisplayPath).toContain('我的文档');
        expect(combined).toContain('BD规划器');
        expect(combined).toContain('宝石切割');
        for (const term of FORBIDDEN_ZH_ENGLISH_UI_TERMS) {
          expect(combined).not.toContain(term);
        }
      } else if (locale === 'zh-TW') {
        expect(guide.folderDisplayPath).toContain('文件');
        expect(combined).toContain('BD規劃器');
        expect(combined).toContain('寶石切割');
        for (const term of FORBIDDEN_ZH_ENGLISH_UI_TERMS) {
          expect(combined).not.toContain(term);
        }
      } else {
        expect(guide.folderDisplayPath).toBe('Documents\\My Games\\Path of Exile 2\\BuildPlanner\\');
        expect(combined).toContain('Build Planner');
        expect(combined).toContain('Gemcutting');
      }
    });

    it.each(LOCALES)('formats export and import status messages cleanly in %s', (locale) => {
      const downloadText = formatPoe2BuildPlannerExportStatus(
        {
          passiveCount: 92,
          skippedPassives: 1,
          skillCount: 6,
          supportCount: 20,
          skippedGems: ['Unknown Gem'],
          slotCount: 11,
        },
        locale,
        'download',
        'stormweaver.build',
      );
      const copyText = formatPoe2BuildPlannerExportStatus(
        {
          passiveCount: 92,
          skippedPassives: 0,
          skillCount: 6,
          supportCount: 20,
          skippedGems: 0,
          slotCount: 11,
        },
        locale,
        'copy',
      );
      const importText = formatPoe2BuildPlannerImportStatus(
        '闪电电球',
        {
          treeVersion: '1_0',
          matchedPassives: 88,
          skippedPassives: ['legacy_node_1'],
          matchedSkills: 5,
          matchedSupports: 16,
          skippedGems: [{ name: 'Mystery Gem', kind: 'active' }],
          equippedUniqueCount: 3,
          socketedJewelCount: 2,
          slotHintCount: 8,
        },
        locale,
      );

      for (const text of [downloadText, copyText, importText]) {
        expect(text.length).toBeGreaterThan(10);
        expect(text).not.toMatch(RAW_POE2_MARKUP_RE);
        expect(text).not.toContain(FORBIDDEN_WIN_USERS_PATH);
        if (locale !== 'en') {
          for (const term of FORBIDDEN_ZH_ENGLISH_UI_TERMS) {
            expect(text).not.toContain(term);
          }
        }
      }

      expect(downloadText).toContain('stormweaver.build');
      expect(downloadText).toContain('92');
      expect(downloadText).toContain('11');
      expect(importText).toContain('1.0');
      expect(importText).toContain('88');
      expect(importText).toContain('3');
      expect(importText).toContain('2');
      expect(formatPoe2BuildPlannerTreeVersion('0_5')).toBe('0.5');
    });

    it('normalizes both plain string and localized warning entries across all 3 locales', () => {
      const sample = [
        'Plain warning',
        { code: 'ascendancy_defaulted', message: { en: 'English notice', zh: '简体提示', zhTw: '繁體提示' } },
        { message: 'Direct message' },
      ];
      expect(formatPoe2BuildPlannerWarnings(sample, 'zh-CN')).toEqual([
        'Plain warning',
        '简体提示',
        'Direct message',
      ]);
      expect(formatPoe2BuildPlannerWarnings(sample, 'zh-TW')).toEqual([
        'Plain warning',
        '繁體提示',
        'Direct message',
      ]);
      expect(formatPoe2BuildPlannerWarnings(sample, 'en')).toEqual([
        'Plain warning',
        'English notice',
        'Direct message',
      ]);
    });

    it.each(LOCALES)('distinguishes JSON syntax errors from unrecognized non-.build payloads in %s', (locale) => {
      const syntaxMsg = formatPoe2BuildPlannerActionError(
        new SyntaxError('Unexpected token } in JSON'),
        locale,
        'import',
      );
      const structMsg = formatPoe2BuildPlannerActionError(
        new Error('Unrecognized PoE 2 BuildPlanner (.build) payload: expected an object.'),
        locale,
        'import',
      );
      expect(syntaxMsg).not.toBe(structMsg);
      if (locale === 'zh-CN') {
        expect(syntaxMsg).toContain('不是有效的 JSON');
        expect(structMsg).toContain('无法识别该文件');
      } else if (locale === 'zh-TW') {
        expect(syntaxMsg).toContain('不是有效的 JSON');
        expect(structMsg).toContain('無法識別該檔案');
      } else {
        expect(syntaxMsg).toContain('not valid JSON');
        expect(structMsg).toContain('Unrecognized PoE 2 BuildPlanner');
      }
    });
  });

  describe('downloadPoe2BuildPlannerFile', () => {
    it('normalizes filenames safely to .build', () => {
      expect(normalizePoe2BuildPlannerFilename('Titan Warrior')).toBe('Titan Warrior.build');
      expect(normalizePoe2BuildPlannerFilename('titan.BUILD')).toBe('titan.BUILD');
      expect(normalizePoe2BuildPlannerFilename('bad/name:test*.build')).toBe('bad_name_test_.build');
      expect(normalizePoe2BuildPlannerFilename('   ')).toBe('webpob-build.build');
    });

    it('downloads clean UTF-8 (no BOM) JSON and revokes object URL after delay', async () => {
      const clicked = vi.fn();
      const removed = vi.fn();
      const appended = vi.fn();
      const revoked = vi.fn();
      const scheduled: Array<{ fn: () => void; delayMs: number }> = [];
      let createdBlob: Blob | null = null;
      const anchor: Poe2BuildPlannerDownloadAnchor = {
        href: '',
        download: '',
        style: {},
        click: clicked,
        remove: removed,
      };

      const res = downloadPoe2BuildPlannerFile('\uFEFF{"name":"Titan"}', 'titan-build', {
        createObjectURL: (blob) => {
          createdBlob = blob;
          return 'blob:webpob-test-url';
        },
        revokeObjectURL: revoked,
        createAnchor: () => anchor,
        appendAnchor: appended,
        scheduleRevoke: (fn, delayMs) => {
          scheduled.push({ fn, delayMs });
        },
      });

      expect(res.filename).toBe('titan-build.build');
      expect(createdBlob).not.toBeNull();
      expect(createdBlob!.type).toBe('application/json;charset=utf-8');
      const text = await createdBlob!.text();
      expect(text).toBe('{"name":"Titan"}');
      expect(text.charCodeAt(0)).not.toBe(0xfeff);

      expect(anchor.href).toBe('blob:webpob-test-url');
      expect(anchor.download).toBe('titan-build.build');
      expect(anchor.style?.display).toBe('none');
      expect(appended).toHaveBeenCalledWith(anchor);
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(removed).toHaveBeenCalledTimes(1);
      expect(revoked).not.toHaveBeenCalled();
      expect(scheduled).toHaveLength(1);
      expect(scheduled[0]!.delayMs).toBe(1000);
      scheduled[0]!.fn();
      expect(revoked).toHaveBeenCalledWith('blob:webpob-test-url');
    });

    it('still cleans up anchor and revokes URL if click throws', () => {
      const removed = vi.fn();
      const revoked = vi.fn();
      const scheduled: Array<() => void> = [];
      const anchor: Poe2BuildPlannerDownloadAnchor = {
        href: '',
        download: '',
        click: () => {
          throw new Error('click blocked');
        },
        remove: removed,
      };

      expect(() =>
        downloadPoe2BuildPlannerFile('{"name":"Test"}', 'test.build', {
          createObjectURL: () => 'blob:fail-test',
          revokeObjectURL: revoked,
          createAnchor: () => anchor,
          appendAnchor: vi.fn(),
          scheduleRevoke: (fn) => {
            scheduled.push(fn);
          },
        }),
      ).toThrow('click blocked');

      expect(removed).toHaveBeenCalledTimes(1);
      expect(scheduled).toHaveLength(1);
      scheduled[0]!();
      expect(revoked).toHaveBeenCalledWith('blob:fail-test');
    });
  });

  describe('Poe2BuildPlannerPanel rendering', () => {
    it('renders nothing for PoE 1 builds', () => {
      const poe1Build = createEmptyBuild('poe1');
      const html = renderToStaticMarkup(
        createElement(Poe2BuildPlannerPanel, {
          locale: 'zh-CN',
          build: poe1Build,
          onImportBuild: async () => {},
          ensurePoe2DataReady: async () => {},
        }),
      );
      expect(html).toBe('');
    });

    it.each(LOCALES)('renders all required controls cleanly in %s for PoE 2 builds', (locale) => {
      const poe2Build = createEmptyBuild('poe2');
      poe2Build.name = '风暴电球';
      const html = renderToStaticMarkup(
        createElement(Poe2BuildPlannerPanel, {
          locale,
          build: poe2Build,
          shareUrl: 'https://webpob.pages.dev/#pob=HUGE_SHARE_CODE',
          onImportBuild: async () => {},
          ensurePoe2DataReady: async () => {},
        }),
      );

      for (const testId of [
        'poe2-build-planner-panel',
        'poe2-build-planner-name-input',
        'poe2-build-planner-author-input',
        'poe2-build-planner-include-items',
        'poe2-build-planner-embed-link',
        'poe2-build-planner-export-btn',
        'poe2-build-planner-copy-btn',
        'poe2-build-planner-import-btn',
        'poe2-build-planner-file-input',
        'poe2-build-planner-guide',
      ]) {
        expect(html).toContain(`data-testid="${testId}"`);
      }

      expect(html).toContain('accept=".build,.json,application/json"');
      expect(html).not.toContain('HUGE_SHARE_CODE');
      expect(html).not.toContain(FORBIDDEN_WIN_USERS_PATH);
      expect(html).not.toContain(FORBIDDEN_MAC_USERS_PATH);
      expect(html).not.toContain(FORBIDDEN_LINUX_HOME_PATH);
      expect(html).not.toMatch(RAW_POE2_MARKUP_RE);

      if (locale !== 'en') {
        for (const term of FORBIDDEN_ZH_ENGLISH_UI_TERMS) {
          expect(html).not.toContain(term);
        }
      }
    });
  });
});
