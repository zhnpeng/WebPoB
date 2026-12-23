import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SkippedGemsNotice } from '../components/poe2/Poe2BuildPlannerPanel';
import { readFileSync } from 'node:fs';
import { registerGemsData, registerLocaleOverlay } from '@webpob/data';
import { importBuildFromPoe2BuildPlanner, MaxrollPlannerImportError, RemoteBuildFetchError } from '@webpob/codec';
import { formatRemoteImportError, skippedGemLabel } from './importErrors';

describe('formatRemoteImportError', () => {
  it('formats POE_NINJA_CHALLENGE cleanly across zh-CN, zh-TW, and en', () => {
    const err = new RemoteBuildFetchError(
      'POE_NINJA_CHALLENGE',
      'poe.ninja blocked automated fetching (HTTP 403)',
      { status: 403, endpoint: 'https://poe.ninja/poe1/pob/raw/sample' },
    );

    const zhCn = formatRemoteImportError(err, 'zh-CN');
    expect(zhCn).toContain('Cloudflare 人机校验');
    expect(zhCn).toContain('Copy PoB code');
    expect(zhCn).toContain('粘贴导入');

    const zhTw = formatRemoteImportError(err, 'zh-TW');
    expect(zhTw).toContain('Cloudflare 人機驗證');
    expect(zhTw).toContain('Copy PoB code');
    expect(zhTw).toContain('貼上匯入');

    const en = formatRemoteImportError(err, 'en');
    expect(en).toContain('Cloudflare verification');
    expect(en).toContain('Copy PoB code');
  });

  it('formats UPSTREAM_HTML and falls back cleanly for generic errors', () => {
    const htmlErr = new RemoteBuildFetchError('UPSTREAM_HTML', 'Raw HTML error');
    expect(formatRemoteImportError(htmlErr, 'zh-CN')).toContain('网页 HTML');
    expect(formatRemoteImportError(htmlErr, 'zh-CN')).toContain('poe2db.tw');
    expect(formatRemoteImportError(htmlErr, 'zh-TW')).toContain('網頁 HTML');
    expect(formatRemoteImportError(htmlErr, 'zh-TW')).toContain('poe2db.tw');
    expect(formatRemoteImportError(htmlErr, 'en')).toContain('HTML webpage');
    expect(formatRemoteImportError(htmlErr, 'en')).toContain('poe2db.tw');

    expect(formatRemoteImportError(new Error('HTTP 502 fetching sample'), 'zh-CN')).toBe(
      '获取数据失败 (HTTP 502)，请检查网络和链接后重试。',
    );
  });

  it('formats typed MaxrollPlannerImportError codes across zh-CN, zh-TW, and en', () => {
    const cases: Array<[MaxrollPlannerImportError, string, string, string]> = [
      [
        new MaxrollPlannerImportError('MAXROLL_PLANNER_NOT_FOUND', 'HTTP 404', 404),
        'HTTP 404',
        'HTTP 404',
        'HTTP 404',
      ],
      [
        new MaxrollPlannerImportError('MAXROLL_PLANNER_HTTP_ERROR', 'HTTP 503', 503),
        '拉取 Maxroll PoE 2 Planner 失败 (HTTP 503)',
        '擷取 Maxroll PoE 2 Planner 失敗 (HTTP 503)',
        'request failed (HTTP 503)',
      ],
      [
        new MaxrollPlannerImportError('MAXROLL_PLANNER_NETWORK_ERROR', 'offline'),
        '无法连接到 Maxroll Planner',
        '無法連線到 Maxroll Planner',
        'Unable to reach the Maxroll Planner API',
      ],
      [
        new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_DATA', 'bad'),
        '无效或不含有效配置',
        '無效或不含有效配置',
        'invalid or empty profile data',
      ],
      [
        new MaxrollPlannerImportError('MAXROLL_PLANNER_CATALOG_UNAVAILABLE', 'catalogs'),
        '已中止导入',
        '已中止匯入',
        'Import was aborted',
      ],
    ];
    for (const [err, zhCnSub, zhTwSub, enSub] of cases) {
      expect(formatRemoteImportError(err, 'zh-CN')).toContain(zhCnSub);
      expect(formatRemoteImportError(err, 'zh-TW')).toContain(zhTwSub);
      expect(formatRemoteImportError(err, 'en')).toContain(enSub);
    }
  });

  it('formats POE_NINJA_CHARACTER_PAGE, HTTP_ERROR, and WeGame typed errors across zh-CN, zh-TW, and en', () => {
    const cases: Array<[RemoteBuildFetchError, string, string, string]> = [
      [
        new RemoteBuildFetchError('POE_NINJA_CHARACTER_PAGE', 'poe.ninja character webpage'),
        'poe.ninja 角色详情页',
        'poe.ninja 角色詳情頁',
        'poe.ninja character pages',
      ],
      [
        new RemoteBuildFetchError('HTTP_ERROR', 'HTTP 502 fetching sample', { status: 502 }),
        '远程拉取分享链接失败 (HTTP 502)',
        '遠端擷取分享連結失敗 (HTTP 502)',
        'Failed to fetch remote share link (HTTP 502)',
      ],
      [
        new RemoteBuildFetchError(
          'WEGAME_RATE_LIMITED',
          'WeGame GetTalentTree error: WG_COMM_ERR_SEND (retried 3 times; rate-limited or timed out)',
          { endpoint: 'GetTalentTree', attempts: 3, detail: 'WG_COMM_ERR_SEND' },
        ),
        '已自动重试 3 次',
        '已自動重試 3 次',
        'after 3 attempts',
      ],
      [
        new RemoteBuildFetchError('WEGAME_RPC_ERROR', 'WeGame GetSkills error: bad', {
          endpoint: 'GetSkills',
          detail: 'bad',
        }),
        'WeGame 接口返回错误 (GetSkills)',
        'WeGame 介面回傳錯誤 (GetSkills)',
        'WeGame API returned an error (GetSkills)',
      ],
      [
        new RemoteBuildFetchError('WEGAME_INVALID_LINK', 'Invalid WeGame PoE 2 share link.'),
        '无效的 WeGame PoE 2 分享链接',
        '無效的 WeGame PoE 2 分享連結',
        'Invalid WeGame PoE 2 share link',
      ],
      [
        new RemoteBuildFetchError(
          'WEGAME_EMPTY_ROLE',
          'WeGame share link did not return a valid character role.',
        ),
        '未返回有效角色信息',
        '未回傳有效角色資訊',
        'did not return a valid character role',
      ],
    ];
    for (const [err, zhCnSub, zhTwSub, enSub] of cases) {
      const zhCn = formatRemoteImportError(err, 'zh-CN');
      const zhTw = formatRemoteImportError(err, 'zh-TW');
      const en = formatRemoteImportError(err, 'en');
      expect(zhCn).toContain(zhCnSub);
      expect(zhTw).toContain(zhTwSub);
      expect(en).toContain(enSub);
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('localizes common untyped PoB, zlib, character JSON, and WeGame parse errors', () => {
    const parseCases: Array<[string, string, string, string]> = [
      [
        'Received an HTML webpage instead of a Path of Building XML/code.',
        '网页 HTML',
        '網頁 HTML',
        'HTML webpage',
      ],
      [
        'Invalid Path of Building XML: missing <PathOfBuilding> or <PathOfBuilding2> root element.',
        '无效的 Path of Building XML',
        '無效的 Path of Building XML',
        'Invalid Path of Building XML',
      ],
      [
        'zlib inflate failed (code -3)',
        '分享码解码或解压失败',
        '分享碼解碼或解壓失敗',
        'Failed to decode or decompress',
      ],
      [
        'Character JSON does not contain valid class, passive tree, equipment, jewel, or skill data.',
        '角色 JSON 不包含有效',
        '角色 JSON 不包含有效',
        'Character JSON does not contain valid',
      ],
      [
        'WeGame GetTalentTree error: WG_COMM_ERR_SEND (retried 3 times; rate-limited or timed out)',
        '已自动重试 3 次',
        '已自動重試 3 次',
        'after 3 attempts',
      ],
    ];
    for (const [raw, zhCnSub, zhTwSub, enSub] of parseCases) {
      expect(formatRemoteImportError(new Error(raw), 'zh-CN')).toContain(zhCnSub);
      expect(formatRemoteImportError(new Error(raw), 'zh-TW')).toContain(zhTwSub);
      const en = formatRemoteImportError(new Error(raw), 'en');
      expect(en).toContain(enSub);
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});

describe('Safe import diagnostics', () => {
  it.each([
    ['Malformed XML tag header: unterminated attribute quote.', '标签头', '標籤', 'Malformed XML'],
    ['XML tag exceeds maximum allowed attribute count (10).', '属性数量超过上限 (10)', '屬性數量超過上限 (10)', 'attribute count (10)'],
    ['PoB XML exceeds maximum allowed <Skill> group count (20).', '技能组数量超过上限 (20)', '技能群組數量超過上限 (20)', 'skill group count (20)'],
    ['Invalid PoE 2 BuildPlanner (.build) syntax.', '语法错误', '語法錯誤', 'syntax'],
    ['Failed to fetch', '获取数据失败', '取得資料失敗', 'Failed to fetch'],
  ])('translates %s', (message, cn, tw, en) => {
    expect(formatRemoteImportError(new Error(message), 'zh-CN')).toContain(cn);
    expect(formatRemoteImportError(new Error(message), 'zh-TW')).toContain(tw);
    expect(formatRemoteImportError(new Error(message), 'en')).toContain(en);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('omits remote prose and planner identifiers in %s', locale => {
    for (const err of ['Character JSON contains an API error: 无权访问', 'WeGame GetSkills error: 無權訪問',
      'unmapped failure', { code: 'WEGAME_RPC_ERROR', endpoint: '無權訪問', detail: 'bad data' }]) {
      expect(formatRemoteImportError(err, locale)).not.toMatch(/无权访问|無權訪問|unmapped failure|bad data/);
    }
    for (const kind of ['active', 'support'] as const) {
      const label = skippedGemLabel({ name: 'SkillGemExample', kind }, locale, 'poe2');
      expect(label).not.toContain('SkillGemExample');
      expect(label).toMatch(locale === 'en' ? /Unrecognized/ : /寶石|宝石/);
    }
  });
});

describe('Character item skill warnings', () => {
  it.each([
    ['en', 'Multiple items grant this skill', 'No equipped item grants this skill', 'Crater', 'Bone Shrapnel Explosion'],
    ['zh-CN', '多件装备赋予同一技能', '找不到赋予此技能的装备', '陨坑', '钙质碎片爆破'],
    ['zh-TW', '多件裝備賦予同一技能', '找不到賦予此技能的裝備', '隕石坑', '骨片爆炸'],
  ] as const)('explains missing and ambiguous support links in %s', (locale, ambiguous, missing, craterLabel, boneLabel) => {
    registerGemsData('poe2', JSON.parse(readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8')));
    const html = renderToStaticMarkup(createElement(SkippedGemsNotice, {
      game: 'poe2', locale, skippedGems: [
        { name: 'Crater', kind: 'active', itemGrantIssue: 'ambiguous', skippedSupportCount: 2 },
        { name: 'Bone Shrapnel Explosion', kind: 'active', itemGrantIssue: 'missing', skippedSupportCount: 1 },
      ],
    }));
    expect(html).toContain(ambiguous);
    expect(html).toContain(missing);
    expect(html).toContain(craterLabel);
    expect(html).toContain(boneLabel);
    expect(html).toContain('2');
    if (locale !== 'en') expect(html).not.toMatch(/Crater|Bone Shrapnel|supports/);
  });
});

describe('Skipped planner gems', () => {
  it('reformats retained diagnostics and known parent names in the active locale', () => {
    const data = (key: string) => JSON.parse(readFileSync(new URL('../../public/data/poe2-' + key + '.json', import.meta.url), 'utf8'));
    registerGemsData('poe2', data('gems'));
    registerLocaleOverlay('poe2', 'zh-TW', data('i18n-zh-TW'));
    const planner = {
      name: 'Test',
      skills: ['SkillGemExample', { id: 'Metadata/Items/Gems/SkillGemEarthquake', support_skills: ['SupportGemExample'] }],
    };
    const labels = {
      en: ['Unrecognized active gem', 'Unrecognized support gem (Earthquake)'],
      'zh-CN': ['未识别的主动技能宝石', '未识别的辅助宝石 (震地)'],
      'zh-TW': ['無法辨識的主動技能寶石', '無法辨識的輔助寶石 (震地)'],
    };
    const locales = ['en', 'zh-CN', 'zh-TW'] as const;
    for (const locale of locales) {
      const { diagnostics } = importBuildFromPoe2BuildPlanner(planner, { locale });
      for (const active of locales) {
        for (const testId of ['import-skipped-gems', undefined]) {
          const html = renderToStaticMarkup(createElement(SkippedGemsNotice, {
            testId, game: 'poe2', planner: true, skippedGems: diagnostics.skippedGems, locale: active,
          }));
          for (const label of labels[active]) expect(html).toContain(label);
          expect(html).not.toMatch(/SkillGemExample|SupportGemExample/);
        }
        for (const fromPlanner of [false, true]) {
          expect(diagnostics.skippedGems.map(gem => skippedGemLabel(gem, active, 'poe2', fromPlanner))).toEqual(labels[active]);
        }
      }
    }
    expect(skippedGemLabel({ name: '無法辨識的主動技能寶石', kind: 'active' }, 'en', 'poe2')).toBe(labels.en[0]);
    expect(skippedGemLabel({ name: '無法辨識的輔助寶石', kind: 'support', parentSkillName: 'Earthquake' }, 'en', 'poe2')).toBe(labels.en[1]);
  });

  it('keeps ordinary character names and hides planner identifiers', () => {
    const gem = { name: 'Imported Support', kind: 'support' } as const;
    expect(skippedGemLabel(gem, 'en', 'poe2')).toBe('Imported Support');
    expect(skippedGemLabel(gem, 'en', 'poe2', true)).toBe('Unrecognized support gem');
  });

  it('uses 流派 for Traditional Chinese Maxroll diagnostics', () => {
    for (const code of ['MAXROLL_PLANNER_UNSUPPORTED_GAME', 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE'] as const) {
      expect(formatRemoteImportError(new MaxrollPlannerImportError(code, 'test'), 'zh-TW')).toContain('流派');
    }
  });
});
