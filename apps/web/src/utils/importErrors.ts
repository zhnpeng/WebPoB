import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

function readRemoteErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Formats remote build-import failures into concise, actionable localized copy
 * for `zh-CN`, `zh-TW`, and `en`, avoiding raw upstream English errors when
 * `poe.ninja` gates share links behind Cloudflare verification.
 */
export function formatRemoteImportError(err: unknown, locale: Locale): string {
  const code = readRemoteErrorCode(err);
  if (code === 'POE_NINJA_CHALLENGE') {
    return uiText(
      locale,
      'poe.ninja 当前启用了 Cloudflare 人机校验，无法直接远程拉取该分享链接。请在浏览器中打开原链接，点击「Copy PoB code」复制 PoB 分享码后直接粘贴导入（或改用 pobb.in / maxroll.gg / WeGame 链接）。',
      'poe.ninja currently protects this share link with Cloudflare verification, so it cannot be fetched automatically. Open the link in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB (or use a pobb.in / maxroll.gg link).',
      'poe.ninja 目前啟用了 Cloudflare 人機驗證，無法直接遠端擷取該分享連結。請在瀏覽器中開啟原連結，點擊「Copy PoB code」複製 PoB 分享碼後直接貼上匯入（或改用 pobb.in / maxroll.gg / WeGame 連結）。',
    );
  }
  if (code === 'UPSTREAM_HTML') {
    return uiText(
      locale,
      '该链接返回的是网页 HTML 而非原始 PoB 分享码。请直接粘贴 PoB 分享码，或使用支持的分享链接（pobb.in / poe2db.tw / maxroll.gg / WeGame）。',
      'The URL returned an HTML webpage instead of a raw PoB share code. Please paste a raw PoB code or a supported share link (pobb.in / poe2db.tw / maxroll.gg / WeGame).',
      '該連結回傳的是網頁 HTML 而非原始 PoB 分享碼。請直接貼上 PoB 分享碼，或使用支援的分享連結（pobb.in / poe2db.tw / maxroll.gg / WeGame）。',
    );
  }
  return err instanceof Error ? err.message : String(err);
}
