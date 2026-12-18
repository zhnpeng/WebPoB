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
        'WeGame 接口返回错误 (GetSkills: bad)',
        'WeGame 介面回傳錯誤 (GetSkills: bad)',
        'WeGame API returned an error (GetSkills: bad)',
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
