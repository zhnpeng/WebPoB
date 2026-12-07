import type { Locale } from '@webpob/core';
import { describe, expect, it } from 'vitest';
import { formatCharacterImportError } from './characterImportErrorText';

const locales = [
  {
    locale: 'zh-CN', oauth: '登录', rateLimit: '请求频率受限', challenge: '防机器人验证',
    publicProfile: '档案已公开', privateProfile: '档案可能未公开', zeroProxy: '免代理直连',
    notFound: '未找到该账号或角色', accountTag: '#编号', shareLink: '分享链接',
    later: '稍后重试', wait: '30 秒', failed: '在线拉取失败',
  },
  {
    locale: 'zh-TW', oauth: '登入', rateLimit: '請求頻率受限', challenge: '防機器人驗證',
    publicProfile: '檔案已公開', privateProfile: '檔案可能未公開', zeroProxy: '免代理直連',
    notFound: '找不到該帳號或角色', accountTag: '#編號', shareLink: '分享連結',
    later: '稍後重試', wait: '30 秒', failed: '線上擷取失敗',
  },
  {
    locale: 'en', oauth: 'sign-in', rateLimit: 'rate limited', challenge: 'anti-bot check',
    publicProfile: 'public PoE 2 profiles', privateProfile: 'profile may be private', zeroProxy: 'Zero-Proxy Mode',
    notFound: 'Account or character not found', accountTag: '#tag', shareLink: 'share link',
    later: 'again later', wait: '30s', failed: 'Character fetch failed',
  },
] satisfies { locale: Locale; [key: string]: string }[];

describe.each(locales)('character import errors in $locale', (copy) => {
  const upstreamMessage = 'Raw upstream error [Key|Display]';
  const format = (code: string, { game = 'poe1', realm = 'pc', retryAfterSeconds, passivesStatus = 403, itemsStatus = 404 }: {
    game?: 'poe1' | 'poe2';
    realm?: 'pc' | 'tencent';
    retryAfterSeconds?: number;
    passivesStatus?: number;
    itemsStatus?: number;
  } = {}) => {
    const result = formatCharacterImportError({
      code, realm, passivesStatus, itemsStatus, retryAfterSeconds, message: upstreamMessage,
    }, copy.locale, game);
    expect(result.text.trim()).not.toBe('');
    expect(result.text).not.toMatch(/Raw upstream error|\[[^\]]+\|[^\]]+\]/);
    return result;
  };

  it('gives three import options for OAuth-only PoE 2 characters', () => {
    const result = format('POE2_OAUTH_REQUIRED', { game: 'poe2' });
    for (const phrase of [
      'OAuth 2.1', copy.oauth, copy.publicProfile, '/character-window/*',
      'PoB 2', 'pobb.in', 'poe.ninja', 'Copy PoB code', 'poe_api_response.json', copy.zeroProxy,
    ]) expect(result.text).toContain(phrase);
    expect(result.openZeroProxy).toBe(true);
  });

  it.each([undefined, 0, -1, 30])('reports HTTP 429/404 as rate limiting (retry seconds %s)', (retryAfterSeconds) => {
    const result = format('RATE_LIMITED', { passivesStatus: 429, retryAfterSeconds });
    expect(result.text).toContain('HTTP 429/404');
    expect(result.text).toContain(copy.rateLimit);
    expect(result.text).toContain(retryAfterSeconds === 30 ? copy.wait : copy.later);
    expect(result.text).toContain(copy.zeroProxy);
    expect(result.text).not.toMatch(/未找到该账号|未找到該帳號|找不到該帳號|not found/i);
    expect(result.openZeroProxy).toBe(true);
  });

  it('explains the Cloudflare challenge and points to the direct JSON links', () => {
    const result = format('UPSTREAM_CHALLENGE');
    for (const phrase of ['HTTP 403/404', 'Cloudflare', copy.challenge, copy.zeroProxy]) {
      expect(result.text).toContain(phrase);
    }
    expect(result.openZeroProxy).toBe(true);
  });

  it('sends PoE 1 Tencent players to QQ sign-in and direct JSON import', () => {
    const result = format('TENCENT_AUTH_REQUIRED', { realm: 'tencent' });
    expect(result.text).toContain('QQ');
    expect(result.text).toContain(copy.zeroProxy);
    expect(result.openZeroProxy).toBe(true);
  });

  it('sends PoE 2 Tencent players to the WeGame share-link import', () => {
    const result = format('TENCENT_AUTH_REQUIRED', { realm: 'tencent', game: 'poe2' });
    expect(result.text).toContain('WeGame');
    expect(result.text).toContain(copy.shareLink);
    expect(result.openZeroProxy).toBe(true);
  });

  it('explains profile privacy and authentication', () => {
    const result = format('PROFILE_PRIVATE_OR_AUTH');
    expect(result.text).toContain(copy.privateProfile);
    expect(result.text).toContain(copy.zeroProxy);
    expect(result.openZeroProxy).toBe(true);
  });

  it('explains missing characters and adds the OAuth note for PoE 2', () => {
    const poe1 = format('CHARACTER_NOT_FOUND', { passivesStatus: 404 });
    const poe2 = format('CHARACTER_NOT_FOUND', { game: 'poe2', passivesStatus: 404 });
    expect(poe1.text).toContain(copy.notFound);
    expect(poe1.text).toContain(copy.accountTag);
    expect(poe1.text).not.toContain('OAuth');
    expect(poe2.text).toContain(poe1.text);
    expect(poe2.text).toContain('OAuth');
    expect(poe2.text).toContain('/character-window/');
    expect(poe2.text).toContain('PoB');
    expect(poe1.openZeroProxy).toBe(false);
    expect(poe2.openZeroProxy).toBe(false);
  });

  it.each(['PROXY_OR_HTTP_ERROR', 'UNKNOWN_CODE'])('formats %s with both upstream statuses', (code) => {
    const result = format(code, { passivesStatus: 502, itemsStatus: 504 });
    expect(result.text).toContain('HTTP 502/504');
    expect(result.text).toContain(copy.failed);
    expect(result.text).toContain(copy.zeroProxy);
    expect(result.openZeroProxy).toBe(true);
  });
});
