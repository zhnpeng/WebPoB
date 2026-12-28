import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POE2_PLANNER_MAX_META_LENGTH,
  POE2_PLANNER_MAX_TEXT_LENGTH,
  POE2_PLANNER_SLOTS,
  type Build,
  type Locale,
} from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { getSlotLabel } from '@webpob/i18n';
import { formatPoe2BuildPlannerItemHint } from '@webpob/codec';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { useWebPobStore } from '../../store/useWebPobStore';

const panelHooks = vi.hoisted(() => ({ active: false, cursor: 0, slots: [] as unknown[] }));
vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useState(initial: unknown) {
      if (!panelHooks.active) return react.useState(initial);
      const index = panelHooks.cursor++;
      if (!(index in panelHooks.slots)) {
        panelHooks.slots[index] = typeof initial === 'function' ? initial() : initial;
      }
      return [panelHooks.slots[index], (value: unknown) => {
        panelHooks.slots[index] = typeof value === 'function' ? value(panelHooks.slots[index]) : value;
      }];
    },
    useRef(initial: unknown) {
      if (!panelHooks.active) return react.useRef(initial);
      const index = panelHooks.cursor++;
      if (!(index in panelHooks.slots)) panelHooks.slots[index] = { current: initial };
      return panelHooks.slots[index];
    },
    useEffect(...args: Parameters<typeof react.useEffect>) {
      if (!panelHooks.active) react.useEffect(...args);
    },
  };
});

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  warmCalcWorker: vi.fn(),
}));

import {
  DEFAULT_WEBPOB_PLANNER_LINK,
  POE2_BUILD_PLANNER_ENV_FOLDER,
  Poe2BuildPlannerPanel,
  Poe2BuildPlannerRichTextPreview,
  getPoe2PlannerCompromiseTemplate,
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
  'Build Description',
  'In-game preview',
  'Gear notes by slot',
  'Core gear',
  'Flasks &amp; charms',
  'Swap weapon sets',
  'Note above',
  'Note below',
  'Custom note',
  'Slot note',
  'Clear this note',
  'Must-Have',
  'Flexible',
  'Budget Swap',
  'Insert trade-off template',
] as const;

describe('Planner description and slot notes', () => {
  it('inserts localized highlights with the intended spaces and line breaks', () => {
    expect(getPoe2PlannerCompromiseTemplate('zh-CN')).toBe('<red>{【必选】}\n<gold>{【可妥协】}\n<blue>{【平替】}');
    expect(getPoe2PlannerCompromiseTemplate('zh-TW')).toBe('<red>{【必選】}\n<gold>{【可妥協】}\n<blue>{【平替】}');
    expect(getPoe2PlannerCompromiseTemplate('en')).toBe('<red>{[Must-Have]} \n<gold>{[Flexible]} \n<blue>{[Budget Swap]} ');
  });

  it('formats validated rich text as safe spans and escapes unknown HTML', () => {
    const text = '<red>{<b>{[Life|生命]}}<gold>{B}<blue>{C}<rgb(4,12,255)>{D}<#abc>{E}\n<img onerror="alert(1)">';
    const html = renderToStaticMarkup(createElement(Poe2BuildPlannerRichTextPreview, { text }));
    expect(html).toContain('<span style="color:#f87171;font-weight:700">生命</span>');
    expect(html).toContain('color:#e8c468">B</span>');
    expect(html).toContain('color:#7dd3fc">C</span>');
    expect(html).toContain('color:rgb(4, 12, 255)">D</span>');
    expect(html).toContain('color:#abc">E</span>');
    expect(html).toContain('&lt;img onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toMatch(/<img|<red>|&lt;red&gt;\{|\[Life\|/);
  });

  it.each(LOCALES)('renders every slot, populated fields and combined preview in %s', (locale) => {
    const build = createEmptyBuild('poe2');
    build.poe2Planner = {
      name: '迅捷', author: '白雪', description: '<b>{起步指南}',
      slotNotes: { Boots: { text: '<red>{速度}', mode: 'append' }, 'Charm 6': { text: '防御' } },
    };
    const boots: Build['items'][string] = {
      id: 'boots', name: 'Swift Steps', nameZh: '疾步', nameZhTw: '疾步', baseName: 'Boots',
      baseNameZh: '鞋子', baseNameZhTw: '鞋子', rarity: 'RARE', slotType: 'Boots', quality: 0,
      implicits: [], explicits: ['+42'],
    };
    build.items.boots = boots;
    build.equipped.Boots = boots.id;
    const html = renderToStaticMarkup(createElement(Poe2BuildPlannerPanel, {
      locale, build, onImportBuild: async () => {}, ensurePoe2DataReady: async () => {},
    }));
    expect(html).toContain('value="迅捷"');
    expect(html).toContain('value="白雪"');
    expect(html).toContain('data-testid="poe2-build-planner-description-preview"');
    expect(html).toContain('font-weight:700">起步指南</span>');
    expect(html).toContain('data-testid="poe2-build-planner-slot-notes-toggle" aria-expanded="true"');
    expect(html).toContain({ en: '2 slots annotated', 'zh-CN': '已写 2 个部位', 'zh-TW': '已寫 2 個部位' }[locale]);
    for (const suffix of ['slot-editor', 'slot-note-input', 'slot-note-clear', 'insert-template', 'slot-mode-prepend', 'slot-mode-replace']) {
      expect(html).toContain(`data-testid="poe2-build-planner-${suffix}"`);
    }
    expect(html).toContain('data-testid="poe2-build-planner-slot-mode-append" aria-pressed="true"');
    expect(html).toContain('data-testid="poe2-build-planner-slot-tab-boots" aria-pressed="true"');
    const tooltip = html.split('data-testid="poe2-build-planner-slot-preview"')[1]!;
    const auto = formatPoe2BuildPlannerItemHint(boots, locale);
    const rendered = renderToStaticMarkup(createElement(Poe2BuildPlannerRichTextPreview, { text: auto + '\n\n<red>{速度}' }));
    expect(tooltip).toContain(rendered);
    expect(tooltip).toContain(locale === 'en' ? 'Swift Steps' : '疾步');
    expect(tooltip).toContain('+42');
    expect(POE2_PLANNER_SLOTS).toHaveLength(23);
    expect(html.match(/data-testid="poe2-build-planner-slot-tab-/g)).toHaveLength(23);
    for (const slot of POE2_PLANNER_SLOTS) {
      const label = getSlotLabel(locale, slot);
      expect(label).toMatch(locale === 'en' ? /[A-Za-z]/ : /[\u3400-\u9fff]/);
      if (locale !== 'en') expect(label).not.toMatch(/[A-Za-z]/);
      const button = html.split(`data-testid="poe2-build-planner-slot-tab-${slot.toLowerCase().replaceAll(' ', '-')}"`)[1];
      expect(button?.split('</button>')[0]).toContain(label);
    }
    expect(html).not.toMatch(RAW_POE2_MARKUP_RE);
    for (const path of [FORBIDDEN_WIN_USERS_PATH, FORBIDDEN_MAC_USERS_PATH, FORBIDDEN_LINUX_HOME_PATH]) {
      expect(html).not.toContain(path);
    }
    if (locale !== 'en') {
      for (const term of [...FORBIDDEN_ZH_ENGLISH_UI_TERMS, 'Swift Steps']) expect(html).not.toContain(term);
    }
  });

  it.each(LOCALES)('previews notes on empty slots without combine controls in %s', (locale) => {
    const build = createEmptyBuild('poe2');
    build.poe2Planner = { slotNotes: { 'Ring 3': { text: '<blue>{戒指}' } } };
    const html = renderToStaticMarkup(createElement(Poe2BuildPlannerPanel, {
      locale, build, onImportBuild: async () => {}, ensurePoe2DataReady: async () => {},
    }));
    expect(html).toContain('slot-tab-ring-3" aria-pressed="true"');
    expect(html).toContain('color:#7dd3fc">戒指</span>');
    expect(html).not.toContain('poe2-build-planner-slot-mode-');
    expect(html).toContain({ en: 'Empty slot', 'zh-CN': '当前未装备', 'zh-TW': '目前未裝備' }[locale]);
  });
});

describe('Planner store edits', () => {
  const state = useWebPobStore.getState;
  const planner = () => state().build.poe2Planner;

  beforeEach(() => {
    registerTreeData({
      game: 'poe2', version: '1_0', isOfficialFull: true, classStartNodeIds: { Sorceress: 1 },
      nodes: { 1: { id: 1, name: { en: 'Start', zh: '起点' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [] } },
    });
    useWebPobStore.setState({ build: createEmptyBuild('poe2'), past: [], future: [], canUndo: false, canRedo: false });
  });

  it('keeps trailing spaces and newlines, prunes cleared keys and restores edits with undo/redo', () => {
    const meta = { name: 'Name ', author: 'Author ', description: 'Start \n\n' };
    state().updatePoe2PlannerMeta(meta);
    expect(planner()).toEqual(meta);
    state().setPoe2PlannerSlotNote('Helmet', { text: 'Life \n', mode: 'prepend' });
    expect(planner()).toEqual({ ...meta, slotNotes: { Helmet: { text: 'Life \n' } } });
    state().updatePoe2PlannerMeta({ author: undefined, name: '', description: '' });
    expect(planner()).toEqual({ slotNotes: { Helmet: { text: 'Life \n' } } });
    state().setPoe2PlannerSlotNote('Helmet', null);
    expect(planner()).toBeUndefined();
    state().undo();
    expect(planner()?.slotNotes?.Helmet?.text).toBe('Life \n');
    state().undo();
    expect(planner()).toMatchObject(meta);
    state().redo();
    state().redo();
    expect(planner()).toBeUndefined();
  });

  it('changes mode independently, preserves sibling notes and prunes empty sections', () => {
    state().updatePoe2PlannerMeta({ name: 'X' });
    state().setPoe2PlannerSlotNote('Belt', { text: ' ' });
    for (const mode of ['append', 'replace', 'prepend'] as const) {
      state().setPoe2PlannerSlotNote('Boots', { text: 'Speed', mode });
      expect(planner()?.slotNotes?.Boots).toEqual(mode === 'prepend' ? { text: 'Speed' } : { text: 'Speed', mode });
    }
    state().setPoe2PlannerSlotNote('Boots', { text: '' });
    expect(planner()?.slotNotes).toEqual({ Belt: { text: ' ' } });
    state().setPoe2PlannerSlotNote('Belt', null);
    expect(planner()).toEqual({ name: 'X' });
    state().updatePoe2PlannerMeta({ name: '' });
    expect(planner()).toBeUndefined();
  });

  it('caps fields and skips equivalent edits without adding history', () => {
    const text = 'x'.repeat(POE2_PLANNER_MAX_TEXT_LENGTH + 1);
    const meta = { name: text, author: text, description: text };
    state().updatePoe2PlannerMeta(meta);
    state().setPoe2PlannerSlotNote('Charm 6', { text });
    expect(planner()?.name).toHaveLength(POE2_PLANNER_MAX_META_LENGTH);
    expect(planner()?.author).toHaveLength(POE2_PLANNER_MAX_META_LENGTH);
    expect(planner()?.description).toHaveLength(POE2_PLANNER_MAX_TEXT_LENGTH);
    expect(planner()?.slotNotes?.['Charm 6']?.text).toHaveLength(POE2_PLANNER_MAX_TEXT_LENGTH);
    const before = state().getBuildMutationSeq();
    state().updatePoe2PlannerMeta(meta);
    state().setPoe2PlannerSlotNote('Charm 6', { text, mode: 'prepend' });
    state().setPoe2PlannerSlotNote('Helmet', null);
    expect(state().getBuildMutationSeq()).toBe(before);
    expect(state().past).toHaveLength(2);
  });

  it('ignores unsupported slots and PoE 1 builds', () => {
    const before = state().getBuildMutationSeq();
    state().setPoe2PlannerSlotNote('Flask 5', { text: 'X' });
    expect(planner()).toBeUndefined();
    useWebPobStore.setState({ build: createEmptyBuild('poe1') });
    state().setPoe2PlannerSlotNote('Belt', { text: 'X' });
    state().updatePoe2PlannerMeta({ description: 'X' });
    expect(planner()).toBeUndefined();
    expect(state().getBuildMutationSeq()).toBe(before);
    expect(state().past).toHaveLength(0);
  });
});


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
        'poe2-build-planner-description-input',
        'poe2-build-planner-slot-notes-section',
        'poe2-build-planner-slot-notes-toggle',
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
      expect(html).toContain('data-testid="poe2-build-planner-slot-notes-toggle" aria-expanded="false"');
      expect(html).not.toContain('data-testid="poe2-build-planner-description-preview"');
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

    it.each([
      ['en', 'Export notices:', 'Unknown unique item. The hint shows its base type.'],
      ['zh-CN', '导出提示：', '未识别的传奇物品，提示中显示其底材名称。'],
      ['zh-TW', '匯出提示：', '未識別的傳奇物品，提示中顯示其基底名稱。'],
    ] as const)('shows localized warnings after downloading and copying an export in %s', async (locale, heading, message) => {
      const build = createEmptyBuild('poe2');
      build.items.boots = {
        id: 'boots', name: 'FourUniqueBoots999999', baseName: 'Rawhide Boots', rarity: 'UNIQUE',
        baseNameZh: '生皮短靴', baseNameZhTw: '生皮短靴', slotType: 'Boots', quality: 0, implicits: [], explicits: [],
      };
      build.equipped.Boots = 'boots';
      const click = vi.fn();
      const writeText = vi.fn(async () => {});
      class DownloadAnchor {
        click = click;
        remove = vi.fn();
        style = {};
      }
      const find = (node: ReactNode, id: string): ReactNode => {
        if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string }>(node)) return undefined;
        if (node.props['data-testid'] === id) return node;
        for (const child of Children.toArray(node.props.children)) {
          const match = find(child, id);
          if (match) return match;
        }
        return undefined;
      };
      const render = () => {
        panelHooks.cursor = 0;
        return Poe2BuildPlannerPanel({ locale, build, onImportBuild: async () => {}, ensurePoe2DataReady: async () => {} });
      };
      const warningId = 'poe2-build-planner-warnings';

      panelHooks.active = true;
      panelHooks.slots = [];
      vi.useFakeTimers();
      vi.stubGlobal('Node', DownloadAnchor);
      vi.stubGlobal('document', { createElement: () => new DownloadAnchor(), body: { appendChild: vi.fn() } });
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      try {
        expect(find(render(), warningId)).toBeUndefined();
        for (const action of ['export', 'copy']) {
          const button = find(render(), `poe2-build-planner-${action}-btn`);
          if (!isValidElement<{ onClick: () => void }>(button)) throw new Error(`Missing ${action} button`);
          button.props.onClick();
          expect(find(render(), warningId)).toBeUndefined();
          await vi.waitFor(() => {
            const panel = render();
            const warning = find(panel, warningId);
            expect(warning, renderToStaticMarkup(find(panel, 'poe2-build-planner-status'))).toBeDefined();
            const html = renderToStaticMarkup(warning);
            expect(html).toContain(heading);
            expect(html).toContain(message);
            expect(html).not.toMatch(RAW_POE2_MARKUP_RE);
          });
        }
        expect(click).toHaveBeenCalledOnce();
        expect(writeText).toHaveBeenCalledOnce();
      } finally {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        panelHooks.active = false;
        panelHooks.slots = [];
      }
    });

    it('treats whitespace-only description and slot notes as unannotated in UI badges and previews', () => {
      const poe2Build = createEmptyBuild('poe2');
      poe2Build.poe2Planner = {
        description: '   \n  ',
        slotNotes: { 'Ring 2': { text: '   \t  ' } },
      };
      const html = renderToStaticMarkup(
        createElement(Poe2BuildPlannerPanel, {
          locale: 'zh-CN',
          build: poe2Build,
          onImportBuild: async () => {},
          ensurePoe2DataReady: async () => {},
        }),
      );
      expect(html).toContain('已写 0 个部位');
      expect(html).toContain('data-testid="poe2-build-planner-slot-notes-toggle" aria-expanded="false"');
      expect(html).not.toContain('data-testid="poe2-build-planner-description-preview"');
    });

    it('keeps lone-surrogate emojis intact when store truncates planner fields and checks rejected import guard', async () => {
      const { useWebPobStore } = await import('../../store/useWebPobStore');
      const base = createEmptyBuild('poe2');
      await useWebPobStore.getState().replaceBuild(base, { skipBeforeReplaceBackup: true });
      useWebPobStore.getState().updatePoe2PlannerMeta({
        name: `${'x'.repeat(159)}🔥`,
        description: `${'d'.repeat(3999)}🔥`,
      });
      useWebPobStore.getState().setPoe2PlannerSlotNote('Helmet', { text: `${'s'.repeat(3999)}🔥` });
      const planner = useWebPobStore.getState().build.poe2Planner;
      expect(planner?.name).toBe('x'.repeat(159));
      expect(planner?.description).toBe('d'.repeat(3999));
      expect(planner?.slotNotes?.Helmet?.text).toBe('s'.repeat(3999));

      // Verify both ImportExportTab and Poe2BuildPlannerPanel check false returns from replaceBuild/onImportBuild.
      const fs = await import('node:fs');
      const path = await import('node:path');
      const importTabSrc = fs.readFileSync(path.resolve(process.cwd(), 'apps/web/src/components/ImportExportTab.tsx'), 'utf8');
      const panelSrc = fs.readFileSync(path.resolve(process.cwd(), 'apps/web/src/components/poe2/Poe2BuildPlannerPanel.tsx'), 'utf8');
      expect(importTabSrc).toMatch(/return (?:await )?replaceBuild\(imported, \{ autoPickBestSkill: true \}\);/);
      expect(panelSrc).toMatch(/const applied = await onImportBuild\(result\.build\);\s*if \(applied === false\)/);
    });
  });
});
