import { describe, expect, it } from 'vitest';
import { MaxrollPlannerImportError, RemoteBuildFetchError } from '@webpob/codec';
import { formatRemoteImportError } from './importErrors';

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
      'HTTP 502 fetching sample',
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
});
