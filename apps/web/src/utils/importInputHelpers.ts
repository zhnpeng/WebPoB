import {
  isMaxrollPoe2PlannerUrl,
  isPoe2BuildPlannerJson,
  isPoeNinjaUrl,
  isWeGamePoe2ShareUrl,
  parsePoeNinjaCharacterUrl,
  resolveShareUrl,
} from '@webpob/codec';
import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { decodeHashPobCode } from '../storage/draftAutosave';

export type BuildImportInputKind =
  | 'empty'
  | 'unknown'
  | 'webpob_url'
  | 'poe_ninja_character'
  | 'poe_ninja_pob'
  | 'pob_share_url'
  | 'wegame_poe2'
  | 'maxroll_poe2'
  | 'poe2_build_planner'
  | 'pob_xml'
  | 'pob_code'
  | 'remote_url';

function isPlausiblePobCode(trimmed: string): boolean {
  const compact = trimmed.replace(/[\r\n]+/g, '');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return false;
  // Standard zlib-compressed PoB codes begin with base64 "eJ" (0x78 header).
  if (/^eJ[A-Za-z0-9+/_-]{6,}={0,2}$/.test(compact)) return true;
  return compact.length >= 32 && /[A-Z]/.test(compact) && /[a-z]/.test(compact) && /[0-9+/_-]/.test(compact);
}

export function extractWebPobHashCode(raw: string): string | null {
  // Match the first fragment only. URLSearchParams would turn literal Base64 "+" into spaces.
  const hash = raw.trim().match(/^(?:https?:\/\/[^#\s]+)?(#pob=[^&#]*)/i)?.[1];
  if (!hash) return null;
  const code = decodeHashPobCode(hash);
  return code && !/^https?:\/\//i.test(code) ? code : null;
}

export function normalizeBuildImportInput(raw: string): string {
  const trimmed = raw.trim();
  return extractWebPobHashCode(trimmed) ?? trimmed;
}

export function classifyBuildImportInput(raw: string): { kind: BuildImportInputKind; detail?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'empty' };
  if (extractWebPobHashCode(trimmed)) return { kind: 'webpob_url' };
  if (isPoe2BuildPlannerJson(trimmed)) return { kind: 'poe2_build_planner' };
  if (isWeGamePoe2ShareUrl(trimmed)) return { kind: 'wegame_poe2' };
  if (isMaxrollPoe2PlannerUrl(trimmed)) return { kind: 'maxroll_poe2' };
  try {
    const info = parsePoeNinjaCharacterUrl(trimmed);
    if (info) return { kind: 'poe_ninja_character', detail: `${info.game.toUpperCase()} · ${info.character}` };
  } catch (error) {
    // A partial percent escape in a character name is normal while typing.
    if (!(error instanceof URIError)) throw error;
    return { kind: 'remote_url' };
  }
  if (resolveShareUrl(trimmed)) return { kind: isPoeNinjaUrl(trimmed) ? 'poe_ninja_pob' : 'pob_share_url' };
  if (/^https?:\/\//i.test(trimmed)) return { kind: 'remote_url' };
  if (/<PathOfBuilding2?\b|<Build\b/i.test(trimmed)) return { kind: 'pob_xml' };
  return { kind: isPlausiblePobCode(trimmed) ? 'pob_code' : 'unknown' };
}

const badgeLabels = {
  pob_code: ['emerald', 'PoB 分享码', 'PoB Share Code', 'PoB 分享碼'],
  pob_xml: ['emerald', 'PoB XML', 'PoB XML', 'PoB XML'],
  webpob_url: [
    'emerald', 'WebPoB 直达链接（将自动提取 PoB 码）',
    'WebPoB Share URL (auto-extracts PoB code)', 'WebPoB 直達連結（將自動擷取 PoB 碼）',
  ],
  poe_ninja_pob: ['sky', 'poe.ninja PoB 短链', 'poe.ninja PoB Link', 'poe.ninja PoB 短鏈'],
  pob_share_url: [
    'sky', 'PoB 分享短链（pobb.in / pob.codes / poe2db / maxroll）',
    'PoB Share Link (pobb.in / pob.codes / poe2db / maxroll)', 'PoB 分享短鏈（pobb.in / pob.codes / poe2db / maxroll）',
  ],
  wegame_poe2: ['sky', 'WeGame 国服角色分享链接', 'WeGame PoE 2 CN Share Link', 'WeGame 國服角色分享連結'],
  maxroll_poe2: ['sky', 'Maxroll PoE 2 Planner 链接', 'Maxroll PoE 2 Planner Link', 'Maxroll PoE 2 Planner 連結'],
  poe2_build_planner: [
    'emerald', 'PoE 2 游戏内构筑方案 (.build)', 'PoE 2 In-Game Build Planner (.build)', 'PoE 2 遊戲內構築方案 (.build)',
  ],
  remote_url: ['sky', '远程链接', 'Remote URL', '遠端連結'],
} as const;

export function formatBuildImportKindBadge(
  kind: BuildImportInputKind,
  locale: Locale,
  detail?: string,
): { text: string; tone: 'emerald' | 'sky' | 'amber' } | null {
  if (kind === 'empty' || kind === 'unknown') return null;
  if (kind === 'poe_ninja_character') {
    const zhDetail = detail ? `（${detail}）` : '';
    return {
      tone: 'amber',
      text: uiText(
        locale,
        `检测到 poe.ninja 角色页${zhDetail} · 请先在页面点「Copy PoB code」复制分享码`,
        `Detected poe.ninja character page${detail ? ` (${detail})` : ''} · Click "Copy PoB code" on the page first`,
        `偵測到 poe.ninja 角色頁${zhDetail} · 請先在頁面點「Copy PoB code」複製分享碼`,
      ),
    };
  }
  const [tone, zhCn, en, zhTw] = badgeLabels[kind];
  return { tone, text: uiText(locale, `已识别：${zhCn}`, `Detected: ${en}`, `已辨識：${zhTw}`) };
}

export function isCustomCorsProxyUrl(corsProxyUrl: string, origin?: string): boolean {
  const trimmed = corsProxyUrl.trim();
  if (!trimmed) return false;
  const effectiveOrigin = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  if (effectiveOrigin && trimmed === `${effectiveOrigin}/api/proxy`) return false;
  return true;
}

export interface ImportOpGuard {
  opId: number;
  expectedMutationSeq: number;
  expectedSessionEpoch: number;
  isCancelled: () => boolean;
}

export function createImportOpController() {
  let latestOpId = 0;
  return {
    begin(expectedMutationSeq: number, expectedSessionEpoch: number, isMounted: () => boolean): ImportOpGuard {
      const opId = ++latestOpId;
      return {
        opId,
        expectedMutationSeq,
        expectedSessionEpoch,
        isCancelled: () => !isMounted() || opId !== latestOpId,
      };
    },
    invalidateIfActive(opId: number | null): void {
      if (opId !== null && opId === latestOpId) {
        latestOpId += 1;
      }
    },
  };
}

export function formatImportReplaceRejectedMessage(locale: Locale): string {
  return uiText(
    locale,
    '未能替换当前构筑（本地草稿备份失败或操作已取消），原构筑保持不变。',
    'Could not replace the current build (local draft backup failed or import was cancelled). Your current build was kept.',
    '未能替換目前流派（本機草稿備份失敗或操作已取消），原流派維持不變。',
  );
}

export async function commitGuardedBuildImport<TOptions extends {
  expectedMutationSeq?: number;
  expectedSessionEpoch?: number;
  isCancelled?: () => boolean;
}>(
  replaceBuild: (options: TOptions) => Promise<boolean>,
  guard: ImportOpGuard,
  extraOptions: Omit<TOptions, 'expectedMutationSeq' | 'expectedSessionEpoch' | 'isCancelled'>,
): Promise<'applied' | 'rejected' | 'cancelled'> {
  if (guard.isCancelled()) return 'cancelled';
  const applied = await replaceBuild({
    ...extraOptions,
    expectedMutationSeq: guard.expectedMutationSeq,
    expectedSessionEpoch: guard.expectedSessionEpoch,
    isCancelled: guard.isCancelled,
  } as TOptions);
  if (guard.isCancelled()) return 'cancelled';
  return applied ? 'applied' : 'rejected';
}
