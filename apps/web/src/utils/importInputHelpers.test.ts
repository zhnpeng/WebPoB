import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { ImportExportTab } from '../components/ImportExportTab';
import { useWebPobStore as store } from '../store/useWebPobStore';
import {
  classifyBuildImportInput,
  extractWebPobHashCode,
  formatBuildImportKindBadge,
  normalizeBuildImportInput,
} from './importInputHelpers';

// Use the selected test state for SSR instead of Zustand's startup snapshot.
vi.mock('../store/useWebPobStore', async original => {
  const { useWebPobStore } = await original<typeof import('../store/useWebPobStore')>();
  type State = ReturnType<typeof useWebPobStore.getState>;
  const read = (select?: (s: State) => unknown) => select ? select(useWebPobStore.getState()) : useWebPobStore.getState();
  return { useWebPobStore: Object.assign(read, useWebPobStore) };
});

describe('WebPoB share code extraction', () => {
  it.each([
    ['https://webpob.pages.dev/?lang=zh-CN#pob=eJy-abc_==', 'eJy-abc_=='],
    ['https://webpob.pages.dev/#pob=%20eJy%2B%2F%3D%3D%20&lang=en', 'eJy+/=='],
    ['\uFEFF  #pob=eJy+/==&view=items\n', 'eJy+/=='],
    ['#pob=eJy%ZZ', 'eJy%ZZ'],
  ])('extracts %s', (raw, expected) => {
    expect(extractWebPobHashCode(raw)).toBe(expected);
    expect(normalizeBuildImportInput(raw)).toBe(expected);
  });

  it.each(['', '#pob=%20', 'https://pobb.in/example', 'https://example.test/?pob=abc',
    'https://example.test/#other#pob=abc', '<Build notes="#pob=abc"/>', 'eJy-_=='])(
    'leaves non-share input %s intact apart from whitespace', raw => {
      expect(extractWebPobHashCode(raw)).toBeNull();
      expect(normalizeBuildImportInput(` \uFEFF${raw}\n`)).toBe(raw);
    },
  );

  it.each(['poe1', 'poe2'] as const)('round trips a real %s export as a local import', game => {
    const code = encodeBuildToPobCode(createEmptyBuild(game));
    const url = `https://webpob.pages.dev/?lang=zh-CN#pob=${encodeURIComponent(code)}&extra=1`;
    expect(importBuildFromCode(normalizeBuildImportInput(url)).build.game).toBe(game);
  });
});

const character = 'https://poe.ninja/poe2/builds/example/character/ExampleAccount/Example%20Hero';
const cases = [
  ['empty', ' ', null, '', '', ''],
  ['webpob_url', '#pob=eJyABC', 'emerald', 'WebPoB Share URL', 'WebPoB 直达链接', 'WebPoB 直達連結'],
  ['poe_ninja_character', character, 'amber', 'character page', '角色页', '角色頁'],
  ['poe_ninja_pob', 'https://poe.ninja/poe2/pob/abc', 'sky', 'poe.ninja PoB Link', 'poe.ninja PoB 短链', 'poe.ninja PoB 短鏈'],
  ['pob_share_url', 'https://pobb.in/example', 'sky', 'PoB Share Link', 'PoB 分享短链', 'PoB 分享短鏈'],
  ['wegame_poe2', 'https://www.wegame.com.cn/helper/poe2/#/share/Example123', 'sky', 'WeGame PoE 2 CN', '国服角色', '國服角色'],
  ['maxroll_poe2', 'https://maxroll.gg/poe2/planner/abcd', 'sky', 'Planner Link', 'Planner 链接', 'Planner 連結'],
  ['poe2_build_planner', '{"name":"Example","ascendancy":"Titan","passives":[]}', 'emerald', 'In-Game Build Planner', '游戏内构筑方案', '遊戲內構築方案'],
  ['pob_xml', '<PathOfBuilding2/>', 'emerald', 'PoB XML', 'PoB XML', 'PoB XML'],
  ['pob_code', 'eJy-abc_==', 'emerald', 'PoB Share Code', 'PoB 分享码', 'PoB 分享碼'],
  ['remote_url', 'https://example.test/build', 'sky', 'Remote URL', '远程链接', '遠端連結'],
] as const;

describe('live import recognition', () => {
  it.each(cases)('classifies %s and localizes its badge', (kind, input, tone, en, cn, tw) => {
    const result = classifyBuildImportInput(` \uFEFF${input}\n`);
    expect(result.kind).toBe(kind);
    for (const [locale, label, prefix] of [['en', en, 'Detected: '], ['zh-CN', cn, '已识别：'], ['zh-TW', tw, '已辨識：']] as const) {
      const badge = formatBuildImportKindBadge(kind, locale, result.detail);
      if (kind === 'empty') {
        expect(badge).toBeNull();
        continue;
      }
      expect(badge?.tone).toBe(tone);
      expect(badge?.text).toContain(label);
      if (kind === 'poe_ninja_character') {
        expect(badge?.text).toContain('POE2 · Example Hero');
        expect(badge?.text).toContain('Copy PoB code');
        expect(formatBuildImportKindBadge(kind, locale)?.text).not.toMatch(/undefined|\(\)|（）/);
      } else {
        expect(badge?.text.startsWith(prefix)).toBe(true);
      }
    }
  });

  it.each([
    ['https://poe.ninja/pob/raw/abc', 'poe_ninja_pob'],
    ['https://pob.codes/b/abc', 'pob_share_url'],
    ['https://poe2db.tw/us/pob/abc', 'pob_share_url'],
    ['https://maxroll.gg/poe/pob/abc', 'pob_share_url'],
    ['https://pastebin.com/raw/abc', 'pob_share_url'],
    [character + '%', 'remote_url'],
    ['<PathOfBuilding/>', 'pob_xml'],
    ['<Build level="1"/>', 'pob_xml'],
  ])('recognizes %s', (raw, kind) => {
    expect(classifyBuildImportInput(raw).kind).toBe(kind);
  });
});

describe('ImportExportTab', () => {
  afterEach(() => store.setState(store.getInitialState(), true));

  it.each([
    ['en', 'Import a build from poe.ninja', 'Paste &amp; Import', 'Import Build'],
    ['zh-CN', '从 poe.ninja 导入 BD', '粘贴并导入', '导入 BD'],
    ['zh-TW', '從 poe.ninja 匯入 BD', '貼上並匯入', '匯入 BD'],
  ] as const)('renders the %s import guide and actions before export', (locale, guide, paste, submit) => {
    for (const game of ['poe1', 'poe2'] as const) {
      store.setState({ locale, build: createEmptyBuild(game), corsProxyUrl: '' });
      const html = renderToStaticMarkup(createElement(ImportExportTab));
      const input = html.indexOf('data-testid="main-build-import-input"');
      const output = html.search(/<textarea\b[^>]*readonly/i);
      expect(input).toBeGreaterThan(0);
      expect(output).toBeGreaterThan(input);
      const card = html.slice(0, output);
      expect(card).toContain('data-testid="poe-ninja-import-guide"');
      expect(card).toContain(guide);
      expect(card.match(/<li>/g)).toHaveLength(3);
      expect(card).toContain('>Copy PoB code</strong>');
      expect(card).toContain(`>${submit}</button>`);
      expect(card).toContain('data-testid="import-paste-clipboard-btn"');
      expect(card).toContain(`>${paste}</button>`);
      expect(card).toContain('data-testid="import-proxy-toggle" aria-expanded="false"');
      expect(card).not.toContain('import-input-kind-badge');
      if (locale !== 'en') expect(card).not.toMatch(/Import a build|Paste &amp; Import|Advanced:|Open any|Import Build|Paste a PoB|import\.pasteCodePlaceholder/);
    }
  });

  it('shows an existing custom proxy by default', () => {
    store.setState({ corsProxyUrl: 'https://example.test/proxy' });
    const html = renderToStaticMarkup(createElement(ImportExportTab));
    expect(html).toContain('data-testid="import-proxy-toggle" aria-expanded="true"');
    expect(html).toContain('value="https://example.test/proxy"');
  });
});
