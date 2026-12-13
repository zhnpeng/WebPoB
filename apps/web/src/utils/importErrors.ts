import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

function readRemoteErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function readRemoteErrorStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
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
  if (code === 'MAXROLL_PLANNER_INVALID_URL') {
    return uiText(
      locale,
      '无效的 Maxroll PoE 2 Planner 链接或 ID，请确认链接格式为 maxroll.gg/poe2/planner/<id>。',
      'Invalid Maxroll PoE 2 Planner URL or ID. Expected format: maxroll.gg/poe2/planner/<id>.',
      '無效的 Maxroll PoE 2 Planner 連結或 ID，請確認連結格式為 maxroll.gg/poe2/planner/<id>。',
    );
  }
  if (code === 'MAXROLL_PLANNER_NOT_FOUND') {
    return uiText(
      locale,
      '未找到该 Maxroll PoE 2 Planner（HTTP 404），请确认链接未被删除或设为私密。',
      'Maxroll PoE 2 Planner not found (HTTP 404). Please verify the build is public and still exists.',
      '找不到該 Maxroll PoE 2 Planner（HTTP 404），請確認連結未被刪除或設為私密。',
    );
  }
  if (code === 'MAXROLL_PLANNER_HTTP_ERROR') {
    const status = readRemoteErrorStatus(err);
    const suffix = status ? ` (HTTP ${status})` : '';
    return uiText(
      locale,
      `拉取 Maxroll PoE 2 Planner 失败${suffix}，请稍后重试。`,
      `Maxroll PoE 2 Planner request failed${suffix}. Please try again later.`,
      `擷取 Maxroll PoE 2 Planner 失敗${suffix}，請稍後重試。`,
    );
  }
  if (code === 'MAXROLL_PLANNER_NETWORK_ERROR') {
    return uiText(
      locale,
      '无法连接到 Maxroll Planner 接口，请检查网络或代理设置后重试。',
      'Unable to reach the Maxroll Planner API. Check your network or proxy settings and try again.',
      '無法連線到 Maxroll Planner 介面，請檢查網路或代理設定後重試。',
    );
  }
  if (code === 'MAXROLL_PLANNER_INVALID_JSON' || code === 'MAXROLL_PLANNER_INVALID_DATA') {
    return uiText(
      locale,
      'Maxroll PoE 2 Planner 返回了无效或不含有效配置的数据，无法解析。',
      'Maxroll PoE 2 Planner returned invalid or empty profile data and could not be parsed.',
      'Maxroll PoE 2 Planner 回傳了無效或不含有效配置的資料，無法解析。',
    );
  }
  if (code === 'MAXROLL_PLANNER_UNSUPPORTED_GAME') {
    return uiText(
      locale,
      '该 Maxroll Planner 链接不是 PoE 2 构筑，暂不支持直接导入。',
      'This Maxroll Planner link is not a PoE 2 build and is not supported for direct import.',
      '該 Maxroll Planner 連結不是 PoE 2 構築，暫不支援直接匯入。',
    );
  }
  if (code === 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE') {
    return uiText(
      locale,
      'PoE 2 基础数据或元数据索引加载失败，已中止导入以避免残缺构筑，请刷新后重试。',
      'Required PoE 2 data or metadata index failed to load. Import was aborted to avoid an incomplete build; please refresh and try again.',
      'PoE 2 基礎資料或中繼資料索引載入失敗，已中止匯入以避免殘缺構築，請重新整理後重試。',
    );
  }
  return err instanceof Error ? err.message : String(err);
}
