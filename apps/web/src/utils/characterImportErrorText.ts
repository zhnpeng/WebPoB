import type { GameId, Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export interface CharacterImportErrorLike {
  code: string;
  realm: 'pc' | 'tencent';
  passivesStatus: number;
  itemsStatus: number;
  retryAfterSeconds?: number;
  message?: string;
}

export function getPoe2InternationalImportGuidance(locale: Locale) {
  return {
    explanation: uiText(
      locale,
      'GGG 的 PoE 2 角色接口需要 OAuth 2.1 登录。即使角色档案已公开，PoE 2 也不支持 PoE 1 的 /character-window/* 匿名查询，因此 WebPoB 网页无法通过账号名和角色名直接拉取。',
      'GGG requires OAuth 2.1 sign-in for PoE 2 character data. Even public PoE 2 profiles are unavailable through the anonymous PoE 1 /character-window/* endpoints, so WebPoB cannot fetch them by account and character name.',
      'GGG 的 PoE 2 角色介面需要 OAuth 2.1 登入。即使角色檔案已公開，PoE 2 也不支援 PoE 1 的 /character-window/* 匿名查詢，因此 WebPoB 網頁無法透過帳號和角色名稱直接擷取。',
    ),
    options: [
      uiText(
        locale,
        '在桌面版 PoB 2 中通过 OAuth 登录导入角色，导出 PoB 码或 pobb.in 分享链接，再粘贴到上方输入框。',
        'Import the character via OAuth in desktop PoB 2, export a PoB code or pobb.in share link, then paste it in the main import box above.',
        '在桌面版 PoB 2 中透過 OAuth 登入匯入角色，匯出 PoB 碼或 pobb.in 分享連結，再貼到上方輸入框。',
      ),
      uiText(
        locale,
        '打开 poe.ninja 的 PoE 2 角色详情页，点击「Copy PoB code」（复制 PoB 码），再粘贴到上方输入框。',
        'Open the PoE 2 character page on poe.ninja, click “Copy PoB code”, and paste the code in the box above.',
        '開啟 poe.ninja 的 PoE 2 角色詳情頁，點選「Copy PoB code」（複製 PoB 碼），再貼到上方輸入框。',
      ),
      uiText(
        locale,
        '将桌面版 PoB 2 的 poe_api_response.json 内容粘贴到下方「免代理直连」。',
        'Paste the contents of desktop PoB 2’s poe_api_response.json in Zero-Proxy Mode below.',
        '將桌面版 PoB 2 的 poe_api_response.json 內容貼到下方「免代理直連」。',
      ),
    ],
  };
}

export function formatCharacterImportError(
  err: CharacterImportErrorLike,
  locale: Locale,
  game: GameId,
): { text: string; openZeroProxy: boolean } {
  const status = `HTTP ${err.passivesStatus}/${err.itemsStatus}`;
  switch (err.code) {
    case 'POE2_OAUTH_REQUIRED': {
      const { explanation, options } = getPoe2InternationalImportGuidance(locale);
      return {
        text: `${explanation} ${options.map((option, index) => `${index + 1}. ${option}`).join(' ')}`,
        openZeroProxy: true,
      };
    }
    case 'RATE_LIMITED': {
      const seconds = err.retryAfterSeconds ?? 0;
      const wait = seconds > 0
        ? uiText(locale, `请等待约 ${seconds} 秒后重试，`, `Wait about ${seconds}s before retrying, `, `請等候約 ${seconds} 秒後重試，`)
        : uiText(locale, '请稍后重试，', 'Try again later, ', '請稍後重試，');
      return {
        text: uiText(
          locale,
          `官网返回 ${status}。HTTP 429 表示请求频率受限，与账号名或角色名的拼写无关。${wait}或使用下方「免代理直连」导入 JSON。`,
          `The official site returned ${status}. HTTP 429 means the request was rate limited and is unrelated to account or character spelling. ${wait}or use Zero-Proxy Mode below to import JSON.`,
          `官網回傳 ${status}。HTTP 429 表示請求頻率受限，與帳號或角色名稱的拼寫無關。${wait}或使用下方「免代理直連」匯入 JSON。`,
        ),
        openZeroProxy: true,
      };
    }
    case 'UPSTREAM_CHALLENGE':
      return {
        text: uiText(
          locale,
          `官网返回 ${status}。HTTP 403 表示触发了官网的 Cloudflare 防机器人验证，公开档案也可能遇到这种情况。请在已登录官网的浏览器中打开下方「免代理直连」的官方 JSON 链接，完成验证后粘贴数据。`,
          `The official site returned ${status}. Its Cloudflare anti-bot check (HTTP 403) can also affect public profiles. Open the official JSON links under Zero-Proxy Mode in a browser signed into the official site, complete the verification, and paste the data.`,
          `官網回傳 ${status}。HTTP 403 表示觸發了官網的 Cloudflare 防機器人驗證，公開檔案也可能遇到這種情況。請在已登入官網的瀏覽器中開啟下方「免代理直連」的官方 JSON 連結，完成驗證後貼上資料。`,
        ),
        openZeroProxy: true,
      };
    case 'TENCENT_AUTH_REQUIRED':
      return {
        text: game === 'poe2'
          ? uiText(
              locale,
              '请将 WeGame 降临助手的 PoE 2 国服角色分享链接粘贴到上方输入框。',
              'Paste the PoE 2 Tencent CN character share link from WeGame PoE 2 Helper in the main import box above.',
              '請將 WeGame 降臨助手的 PoE 2 國服角色分享連結貼到上方輸入框。',
            )
          : uiText(
              locale,
              `腾讯国服官网返回 ${status}。即使档案公开，也需要先在浏览器登录 QQ，再使用下方「免代理直连」的链接复制 JSON 导入。`,
              `Tencent CN returned ${status}. Public profiles also require QQ sign-in. Sign in on the official site, then use the links under Zero-Proxy Mode to copy and import the JSON.`,
              `騰訊國服官網回傳 ${status}。即使檔案公開，也需要先在瀏覽器登入 QQ，再使用下方「免代理直連」的連結複製 JSON 匯入。`,
            ),
        openZeroProxy: true,
      };
    case 'PROFILE_PRIVATE_OR_AUTH':
      return {
        text: uiText(
          locale,
          `官网返回 ${status}。角色档案可能未公开，或需要登录才能查看。请检查官网隐私设置，或登录后使用下方「免代理直连」导入 JSON。`,
          `The official site returned ${status}. The profile may be private or require sign-in. Check the official privacy settings, or sign in and import JSON using Zero-Proxy Mode below.`,
          `官網回傳 ${status}。角色檔案可能未公開，或需要登入才能查看。請檢查官網的隱私設定，或登入後使用下方「免代理直連」匯入 JSON。`,
        ),
        openZeroProxy: true,
      };
    case 'CHARACTER_NOT_FOUND': {
      const text = uiText(
        locale,
        `官网返回 ${status}。未找到该账号或角色，请确认账号名（含 #编号）和角色名的拼写完全一致。`,
        `The official site returned ${status}. Account or character not found. Check the exact spelling of the account (including #tag) and character name.`,
        `官網回傳 ${status}。找不到該帳號或角色，請確認帳號（含 #編號）和角色名稱的拼寫完全相符。`,
      );
      const poe2Note = uiText(
        locale,
        ' PoE 2 角色需要 OAuth 登录，无法通过 /character-window/ 查询。你也可以在上方粘贴 PoB 码导入。',
        ' PoE 2 requires OAuth sign-in and cannot use /character-window/. You can also import a PoB code above.',
        ' PoE 2 角色需要 OAuth 登入，無法透過 /character-window/ 查詢。你也可以在上方貼上 PoB 碼匯入。',
      );
      return { text: game === 'poe2' ? text + poe2Note : text, openZeroProxy: false };
    }
    default:
      return {
        text: uiText(
          locale,
          `官网返回 ${status}。在线拉取失败，请稍后重试或使用下方「免代理直连」导入 JSON。`,
          `The official site returned ${status}. Character fetch failed. Try again later or use Zero-Proxy Mode below to import JSON.`,
          `官網回傳 ${status}。線上擷取失敗，請稍後重試或使用下方「免代理直連」匯入 JSON。`,
        ),
        openZeroProxy: true,
      };
  }
}
