import type { GameId, Locale } from '@webpob/core';
import type { CharacterGemDiagnostic } from '@webpob/codec';
import { findGemByName, findPoe2ItemTriggeredSkill } from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';

const unrecognizedGemNames = new Set([
  'Unrecognized active gem', 'Unrecognized support gem',
  '未识别的主动技能宝石', '未识别的辅助宝石',
  '未識別的主動技能寶石', '未識別的輔助寶石',
  '無法辨識的主動技能寶石', '無法辨識的輔助寶石',
]);

export function skippedGemLabel(gem: CharacterGemDiagnostic, locale: Locale, game: GameId, planner = false): string {
  if (gem.itemGrantIssue) {
    const def = (game === 'poe2' ? findPoe2ItemTriggeredSkill(gem.name) : undefined) ?? findGemByName(game, gem.name);
    return def ? localizeText(def.name, locale) : uiText(locale, '装备技能', 'Item skill', '裝備技能');
  }
  if (!planner && gem.name && !unrecognizedGemNames.has(gem.name.trim()) && !/(?:^SkillGem|^SupportGem|^poe[12]_|[\\/]|^[A-Z][a-z]+[A-Z]\w*$)/.test(gem.name)) {
    return gem.name;
  }
  const label = gem.kind === 'active'
    ? uiText(locale, '未识别的主动技能宝石', 'Unrecognized active gem', '無法辨識的主動技能寶石')
    : uiText(locale, '未识别的辅助宝石', 'Unrecognized support gem', '無法辨識的輔助寶石');
  const parent = gem.parentSkillName && findGemByName(game, gem.parentSkillName);
  return parent ? `${label} (${localizeText(parent.name, locale)})` : label;
}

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

function readRemoteErrorNumber(err: unknown, key: string): number | undefined {
  if (typeof err === 'object' && err !== null && key in err) {
    const value = (err as Record<string, unknown>)[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }
  return undefined;
}

function readRemoteErrorString(err: unknown, key: string): string | undefined {
  if (typeof err === 'object' && err !== null && key in err) {
    const value = (err as Record<string, unknown>)[key];
    // Only protocol identifiers are safe to interpolate across languages.
    const pattern = key === 'endpoint' ? /^Get[A-Za-z0-9]{1,48}$/ : /^WG_[A-Z0-9_]{1,60}$/;
    return typeof value === 'string' && pattern.test(value.trim()) ? value.trim() : undefined;
  }
  return undefined;
}

/**
 * Formats remote build-import and PoB/character parse failures into concise,
 * actionable localized copy for `zh-CN`, `zh-TW`, and `en`, avoiding raw
 * upstream English or hardcoded Simplified Chinese errors across locales.
 */
export function formatRemoteImportError(err: unknown, locale: Locale): string {
  const code = readRemoteErrorCode(err);
  if (code === 'POE_NINJA_CHARACTER_PAGE') {
    return uiText(
      locale,
      '检测到 poe.ninja 角色详情页链接。poe.ninja 受 Cloudflare 人机校验防护，无法直接抓取网页；请在浏览器中打开该页面，点击「Copy PoB code」复制 PoB 分享码后直接粘贴导入。',
      'poe.ninja character pages are protected behind Cloudflare verification and cannot be fetched directly. Open the page in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB.',
      '偵測到 poe.ninja 角色詳情頁連結。poe.ninja 受 Cloudflare 人機驗證防護，無法直接擷取網頁；請在瀏覽器中開啟該頁面，點擊「Copy PoB code」複製 PoB 分享碼後直接貼上匯入。',
    );
  }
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
  if (code === 'HTTP_ERROR') {
    const status = readRemoteErrorStatus(err);
    const suffix = status ? ` (HTTP ${status})` : '';
    return uiText(
      locale,
      `远程拉取分享链接失败${suffix}，请检查链接是否有效或稍后重试。`,
      `Failed to fetch remote share link${suffix}. Please verify the URL is valid and try again later.`,
      `遠端擷取分享連結失敗${suffix}，請檢查連結是否有效或稍後重試。`,
    );
  }
  if (code === 'WEGAME_RATE_LIMITED') {
    const attempts = readRemoteErrorNumber(err, 'attempts');
    const detail = readRemoteErrorString(err, 'detail');
    const detailSuffix = detail ? ` (${detail})` : '';
    const retryCn = attempts ? `已自动重试 ${attempts} 次` : '多次重试后';
    const retryTw = attempts ? `已自動重試 ${attempts} 次` : '多次重試後';
    const retryEn = attempts ? `after ${attempts} attempts` : 'after retries';
    return uiText(
      locale,
      `WeGame 接口限流或超时${detailSuffix}（${retryCn}仍未成功），请等待 5–10 秒后重试，或改用 PoB 分享码导入。`,
      `WeGame API was rate-limited or timed out${detailSuffix} (${retryEn}). Please wait 5–10 seconds and try again, or import a PoB share code instead.`,
      `WeGame 介面限流或逾時${detailSuffix}（${retryTw}仍未成功），請等待 5–10 秒後重試，或改用 PoB 分享碼匯入。`,
    );
  }
  if (code === 'WEGAME_RPC_ERROR') {
    const endpoint = readRemoteErrorString(err, 'endpoint');
    const detail = readRemoteErrorString(err, 'detail');
    const ctxParts = [endpoint, detail].filter(Boolean).join(': ');
    const suffix = ctxParts ? ` (${ctxParts})` : '';
    return uiText(
      locale,
      `WeGame 接口返回错误${suffix}，请确认分享链接有效并稍后重试。`,
      `WeGame API returned an error${suffix}. Please verify the share link and try again later.`,
      `WeGame 介面回傳錯誤${suffix}，請確認分享連結有效並稍後重試。`,
    );
  }
  if (code === 'WEGAME_INVALID_LINK') {
    return uiText(
      locale,
      '无效的 WeGame PoE 2 分享链接，请确认链接包含完整的 share_code。',
      'Invalid WeGame PoE 2 share link. Please verify the URL includes a valid share_code.',
      '無效的 WeGame PoE 2 分享連結，請確認連結包含完整的 share_code。',
    );
  }
  if (code === 'WEGAME_EMPTY_ROLE') {
    return uiText(
      locale,
      '该 WeGame 分享链接未返回有效角色信息，可能已过期或被设为私密。',
      'The WeGame share link did not return a valid character role. It may have expired or been set to private.',
      '該 WeGame 分享連結未回傳有效角色資訊，可能已過期或設為私密。',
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
      '該 Maxroll Planner 連結不是 PoE 2 流派，暫不支援直接匯入。',
    );
  }
  if (code === 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE') {
    return uiText(
      locale,
      'PoE 2 基础数据或元数据索引加载失败，已中止导入以避免残缺构筑，请刷新后重试。',
      'Required PoE 2 data or metadata index failed to load. Import was aborted to avoid an incomplete build; please refresh and try again.',
      'PoE 2 基礎資料或中繼資料索引載入失敗，已中止匯入以避免殘缺流派，請重新整理後重試。',
    );
  }

  const rawMessage = err instanceof Error ? err.message : String(err);

  if (/Malformed XML tag header/i.test(rawMessage)) {
    return uiText(locale, 'XML 标签头格式错误，请检查属性引号是否闭合。', 'Malformed XML tag header. Check for an unterminated attribute quote.', 'XML 標籤開頭格式錯誤，請檢查屬性引號是否成對。');
  }
  const limit = rawMessage.match(/exceeds maximum allowed (attribute|<Skill> group) count(?: \((\d+)\))?/i);
  if (limit) {
    const suffix = limit[2] ? ` (${limit[2]})` : '';
    return (limit[1]!.toLowerCase() === 'attribute'
      ? uiText(locale, 'XML 标签属性数量超过上限', 'XML tag exceeds maximum allowed attribute count', 'XML 標籤屬性數量超過上限')
      : uiText(locale, 'PoB XML 技能组数量超过上限', 'PoB XML exceeds maximum allowed skill group count', 'PoB XML 技能群組數量超過上限')) + suffix;
  }
  if (/Invalid PoE 2 BuildPlanner \(\.build\) syntax/i.test(rawMessage)) {
    return uiText(locale, 'PoE 2 流派规划器文件 (.build) 语法错误。', 'Invalid PoE 2 BuildPlanner (.build) syntax.', 'PoE 2 流派規劃器檔案 (.build) 語法錯誤。');
  }
  const http = rawMessage.match(/^HTTP (\d{3})\b/);
  if (http || /Failed to fetch|NetworkError|Load failed/i.test(rawMessage)) {
    const status = http ? ` (HTTP ${http[1]})` : '';
    return uiText(locale, `获取数据失败${status}，请检查网络和链接后重试。`, `Failed to fetch data${status}. Check the connection and link, then try again.`, `取得資料失敗${status}，請檢查網路和連結後重試。`);
  }

  // Worker-boundary or untyped fallback mapping for common PoB / character / WeGame parse errors
  if (/Received an HTML webpage instead of a Path of Building XML/i.test(rawMessage)) {
    return uiText(
      locale,
      '收到的是网页 HTML 而非 PoB XML/分享码。如果这是 poe.ninja 角色页，请在页面上点击「Copy PoB code」复制 PoB 分享码后直接粘贴导入。',
      'Received an HTML webpage instead of a Path of Building XML or share code. For a poe.ninja character page, click "Copy PoB code" on the page and paste the PoB code directly.',
      '收到的是網頁 HTML 而非 PoB XML/分享碼。如果這是 poe.ninja 角色頁，請在頁面上點擊「Copy PoB code」複製 PoB 分享碼後直接貼上匯入。',
    );
  }
  if (/Invalid Path of Building XML/i.test(rawMessage)) {
    return uiText(
      locale,
      '无效的 Path of Building XML：缺少 <PathOfBuilding> 或 <PathOfBuilding2> 根节点。',
      'Invalid Path of Building XML: missing <PathOfBuilding> or <PathOfBuilding2> root element.',
      '無效的 Path of Building XML：缺少 <PathOfBuilding> 或 <PathOfBuilding2> 根節點。',
    );
  }
  if (
    /zlib inflate failed|incorrect header check|invalid block type|invalid distance|invalid stored block|unknown compression method|too many length or distance symbols|invalid bit length|invalid literal|unexpected end of file|The string to be decoded is not correctly encoded|Invalid character/i.test(
      rawMessage,
    )
  ) {
    return uiText(
      locale,
      'PoB 分享码解码或解压失败，请确认粘贴的分享码完整且未被截断。',
      'Failed to decode or decompress the PoB share code. Please verify the entire code was pasted without truncation.',
      'PoB 分享碼解碼或解壓失敗，請確認貼上的分享碼完整且未被截斷。',
    );
  }
  if (/exceeds maximum allowed (?:length|size|<[^>]+> count)/i.test(rawMessage)) {
    return uiText(
      locale,
      '构筑数据超过允许的最大体积或节点数量限制，已中止解析。',
      'Build payload exceeds the maximum allowed size or element count limit and was rejected.',
      '流派資料超過允許的最大體積或節點數量限制，已中止解析。',
    );
  }
  if (/At least one character JSON payload is required/i.test(rawMessage)) {
    return uiText(
      locale,
      '请至少提供一份角色天赋或装备 JSON 数据。',
      'At least one character passives or items JSON payload is required.',
      '請至少提供一份角色天賦或裝備 JSON 資料。',
    );
  }
  if (/Character passives JSON must be an object/i.test(rawMessage)) {
    return uiText(
      locale,
      '角色天赋 JSON 格式无效：顶层必须为 JSON 对象。',
      'Invalid character passives JSON: expected a JSON object.',
      '角色天賦 JSON 格式無效：頂層必須為 JSON 物件。',
    );
  }
  if (/Character items JSON must be an object/i.test(rawMessage)) {
    return uiText(
      locale,
      '角色装备 JSON 格式无效：顶层必须为 JSON 对象。',
      'Invalid character items JSON: expected a JSON object.',
      '角色裝備 JSON 格式無效：頂層必須為 JSON 物件。',
    );
  }
  if (/Character JSON contains an API error/i.test(rawMessage)) {
    return uiText(locale, '角色 JSON 包含官方接口错误，请检查角色的公开设置。', 'Character JSON contains an API error. Check character privacy settings.', '角色 JSON 包含官方介面錯誤，請檢查角色的公開設定。');
  }
  if (/Character JSON does not contain valid class, passive tree, equipment, jewel, or skill data/i.test(rawMessage)) {
    return uiText(
      locale,
      '角色 JSON 不包含有效的职业、天赋树、装备、珠宝或技能数据。',
      'Character JSON does not contain valid class, passive tree, equipment, jewel, or skill data.',
      '角色 JSON 不包含有效的職業、天賦樹、裝備、珠寶或技能資料。',
    );
  }
  if (/Invalid WeGame PoE 2 share link/i.test(rawMessage)) {
    return uiText(
      locale,
      '无效的 WeGame PoE 2 分享链接，请确认链接包含完整的 share_code。',
      'Invalid WeGame PoE 2 share link. Please verify the URL includes a valid share_code.',
      '無效的 WeGame PoE 2 分享連結，請確認連結包含完整的 share_code。',
    );
  }
  if (/WeGame share link did not return a valid character role/i.test(rawMessage)) {
    return uiText(
      locale,
      '该 WeGame 分享链接未返回有效角色信息，可能已过期或被设为私密。',
      'The WeGame share link did not return a valid character role. It may have expired or been set to private.',
      '該 WeGame 分享連結未回傳有效角色資訊，可能已過期或設為私密。',
    );
  }
  const wegameRetryMatch = rawMessage.match(
    /^WeGame\s+\S+\s+error:\s*(.+?)\s*\(retried\s+(\d+)\s+times;\s*rate-limited or timed out\)$/i,
  );
  if (wegameRetryMatch) {
    return formatRemoteImportError({
      code: 'WEGAME_RATE_LIMITED', detail: wegameRetryMatch[1], attempts: Number(wegameRetryMatch[2]),
    }, locale);
  }
  const wegameRpcMatch = rawMessage.match(/^WeGame\s+(\S+)\s+error:\s*(.+)$/i);
  if (wegameRpcMatch) {
    return formatRemoteImportError({
      code: 'WEGAME_RPC_ERROR', endpoint: wegameRpcMatch[1], detail: wegameRpcMatch[2],
    }, locale);
  }
  return uiText(locale, '无法读取构筑，请检查分享码、链接或文件是否完整。', 'Could not read the build. Check the share code, link or file for missing data.', '無法讀取流派，請檢查分享碼、連結或檔案是否完整。');
}

export const formatImportError = formatRemoteImportError;
