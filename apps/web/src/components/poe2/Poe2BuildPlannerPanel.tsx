import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Check, ChevronDown, Compass, Copy, Download, FolderOpen, LoaderCircle, NotebookPen, Upload } from 'lucide-react';
import {
  exportBuildToPoe2BuildPlanner,
  formatPoe2BuildPlannerItemHint,
  importBuildFromPoe2BuildPlanner,
  isPoe2BuildPlannerJson,
  type Poe2BuildPlannerExportOptions,
  type Poe2BuildPlannerExportResult,
  type CharacterGemDiagnostic,
  type Poe2BuildPlannerImportResult,
} from '@webpob/codec';
import {
  POE2_PLANNER_MAX_META_LENGTH,
  POE2_PLANNER_MAX_SLOT_TEXT_LENGTH,
  POE2_PLANNER_MAX_TEXT_LENGTH,
  POE2_PLANNER_SLOTS,
  POE2_PLANNER_SLOT_NOTE_MODES,
  combinePoe2PlannerSlotHint,
  parsePoe2BuildPlannerRichText,
  type Build,
  type EquipmentSlotId,
  type Locale,
  type LocalizedText,
  type Poe2BuildPlannerMetadata,
  type Poe2PlannerSlotNote,
  type Poe2PlannerSlotNoteMode,
  type SkippedGemDiagnostic,
} from '@webpob/core';
import { skippedGemLabel } from '../../utils/importErrors';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';

export const DEFAULT_WEBPOB_PLANNER_LINK = 'https://webpob.pages.dev';
export const POE2_BUILD_PLANNER_ENV_FOLDER =
  '%USERPROFILE%\\Documents\\My Games\\Path of Exile 2\\BuildPlanner\\';

export interface Poe2BuildPlannerPanelProps {
  locale: Locale;
  build: Build;
  shareUrl?: string;
  onUpdatePlannerMeta?: (patch: Partial<Pick<Poe2BuildPlannerMetadata, 'name' | 'author' | 'description'>>) => void;
  onSetPlannerSlotNote?: (slot: EquipmentSlotId, note: Poe2PlannerSlotNote | null) => void;
  onImportBuild: (imported: Build) => Promise<boolean | void>;
  ensurePoe2DataReady: (treeVersion?: string) => Promise<void>;
}

export interface Poe2BuildPlannerExportStatsLike {
  passiveCount: number;
  skippedPassives?: unknown;
  skillCount: number;
  supportCount: number;
  skippedGems?: unknown;
  slotCount: number;
}

export interface Poe2BuildPlannerImportDiagnosticsLike {
  treeVersion?: string;
  matchedPassives: number;
  skippedPassives?: unknown;
  matchedSkills: number;
  matchedSupports: number;
  skippedGems?: unknown;
  equippedUniqueCount?: number;
  socketedJewelCount?: number;
  slotHintCount?: number;
  warnings?: unknown;
}

export interface Poe2BuildPlannerGuideCopy {
  summary: string;
  folderLabel: string;
  folderDisplayPath: string;
  folderEnvPath: string;
  steps: readonly [string, string, string];
}

export interface Poe2BuildPlannerDownloadAnchor {
  href: string;
  download: string;
  style?: { display?: string };
  click: () => void;
  remove?: () => void;
}

export interface Poe2BuildPlannerDownloadDeps {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  createAnchor?: () => Poe2BuildPlannerDownloadAnchor;
  appendAnchor?: (anchor: Poe2BuildPlannerDownloadAnchor) => void;
  scheduleRevoke?: (fn: () => void, delayMs: number) => void;
}

export interface Poe2BuildPlannerDownloadResult {
  filename: string;
  blob: Blob;
  url: string;
}

function countOf(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
  if (Array.isArray(value)) return value.length;
  return 0;
}

function extractCleanHttpOrigin(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.origin &&
      parsed.origin !== 'null'
    ) {
      return parsed.origin;
    }
  } catch {
    // Ignore non-URL strings such as relative "#pob=..." hashes
  }
  return null;
}

/**
 * Resolves a short, clean HTTP(S) origin link for the `.build` file's `link`
 * field so the in-game "Open Link" button works reliably without embedding
 * huge `#pob=...` hashes.
 */
export function resolvePoe2BuildPlannerShareLink(
  shareUrl?: string,
  originOverride?: string,
): string {
  const browserOrigin =
    originOverride !== undefined
      ? originOverride
      : typeof window !== 'undefined' && window.location
        ? window.location.origin
        : undefined;
  return (
    extractCleanHttpOrigin(browserOrigin) ??
    extractCleanHttpOrigin(shareUrl) ??
    DEFAULT_WEBPOB_PLANNER_LINK
  );
}

export function formatPoe2BuildPlannerTreeVersion(treeVersion?: string): string {
  const trimmed = treeVersion?.trim();
  if (!trimmed) return '';
  return trimmed.replace(/_/g, '.');
}

export function formatPoe2BuildPlannerWarnings(warnings: unknown, locale: Locale): string[] {
  if (!Array.isArray(warnings)) return [];
  return warnings
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (entry && typeof entry === 'object' && 'message' in entry) {
        const message = (entry as { message?: unknown }).message;
        if (typeof message === 'string') return message.trim();
        if (message && typeof message === 'object' && 'en' in message && 'zh' in message) {
          return localizeText(message as LocalizedText, locale).trim();
        }
      }
      return '';
    })
    .filter(Boolean);
}

export function normalizePoe2BuildPlannerFilename(filename?: string): string {
  const cleaned = (filename ?? '').trim().replace(/[\\/:*?"<>|]+/g, '_');
  if (!cleaned) return 'webpob-build.build';
  return /\.build$/i.test(cleaned) ? cleaned : `${cleaned}.build`;
}

/**
 * Triggers a clean UTF-8 (no BOM) `.build` file download and schedules safe
 * object URL revocation after the browser initiates the save.
 */
export function downloadPoe2BuildPlannerFile(
  json: string,
  filename: string,
  deps: Poe2BuildPlannerDownloadDeps = {},
): Poe2BuildPlannerDownloadResult {
  const content = json.startsWith('\uFEFF') ? json.slice(1) : json;
  const safeFilename = normalizePoe2BuildPlannerFilename(filename);
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const createUrl = deps.createObjectURL ?? ((b: Blob) => URL.createObjectURL(b));
  const revokeUrl = deps.revokeObjectURL ?? ((u: string) => URL.revokeObjectURL(u));
  const createAnchor =
    deps.createAnchor ??
    (() => {
      if (typeof document === 'undefined') {
        throw new Error('Document is unavailable for file download');
      }
      return document.createElement('a');
    });
  const appendAnchor =
    deps.appendAnchor ??
    ((anchor: Poe2BuildPlannerDownloadAnchor) => {
      if (typeof document !== 'undefined' && document.body && anchor instanceof Node) {
        document.body.appendChild(anchor);
      }
    });
  const scheduleRevoke =
    deps.scheduleRevoke ??
    ((fn: () => void, delayMs: number) => {
      setTimeout(fn, delayMs);
    });

  const url = createUrl(blob);
  const anchor = createAnchor();
  anchor.href = url;
  anchor.download = safeFilename;
  if (anchor.style) {
    anchor.style.display = 'none';
  }
  appendAnchor(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove?.();
    scheduleRevoke(() => revokeUrl(url), 1000);
  }
  return { filename: safeFilename, blob, url };
}

export function formatPoe2BuildPlannerExportStatus(
  stats: Poe2BuildPlannerExportStatsLike,
  locale: Locale,
  mode: 'download' | 'copy',
  filename?: string,
): string {
  const passives = countOf(stats.passiveCount);
  const skippedPassives = countOf(stats.skippedPassives);
  const skills = countOf(stats.skillCount);
  const supports = countOf(stats.supportCount);
  const skippedGems = countOf(stats.skippedGems);
  const slots = countOf(stats.slotCount);

  const skippedPartsZh: string[] = [];
  const skippedPartsZhTw: string[] = [];
  const skippedPartsEn: string[] = [];
  if (skippedPassives > 0) {
    skippedPartsZh.push(`${skippedPassives} 点天赋`);
    skippedPartsZhTw.push(`${skippedPassives} 點天賦`);
    skippedPartsEn.push(`${skippedPassives} passive${skippedPassives === 1 ? '' : 's'}`);
  }
  if (skippedGems > 0) {
    skippedPartsZh.push(`${skippedGems} 颗宝石`);
    skippedPartsZhTw.push(`${skippedGems} 顆寶石`);
    skippedPartsEn.push(`${skippedGems} gem${skippedGems === 1 ? '' : 's'}`);
  }

  const skippedSuffixZh =
    skippedPartsZh.length > 0 ? `（跳过 ${skippedPartsZh.join('、')}）` : '';
  const skippedSuffixZhTw =
    skippedPartsZhTw.length > 0 ? `（略過 ${skippedPartsZhTw.join('、')}）` : '';
  const skippedSuffixEn =
    skippedPartsEn.length > 0 ? ` (skipped ${skippedPartsEn.join(', ')})` : '';

  const targetName = filename?.trim() || '.build';
  if (mode === 'copy') {
    return uiText(
      locale,
      `已复制 .build JSON：${passives} 点天赋 · ${skills} 组技能（${supports} 颗辅助）· ${slots} 个装备槽位提示${skippedSuffixZh}`,
      `Copied .build JSON: ${passives} passives · ${skills} skills (${supports} supports) · ${slots} gear hints${skippedSuffixEn}`,
      `已複製 .build JSON：${passives} 點天賦 · ${skills} 組技能（${supports} 顆輔助）· ${slots} 個裝備欄位提示${skippedSuffixZhTw}`,
    );
  }

  return uiText(
    locale,
    `已导出 ${targetName}：${passives} 点天赋 · ${skills} 组技能（${supports} 颗辅助）· ${slots} 个装备槽位提示${skippedSuffixZh}`,
    `Exported ${targetName}: ${passives} passives · ${skills} skills (${supports} supports) · ${slots} gear hints${skippedSuffixEn}`,
    `已匯出 ${targetName}：${passives} 點天賦 · ${skills} 組技能（${supports} 顆輔助）· ${slots} 個裝備欄位提示${skippedSuffixZhTw}`,
  );
}

export function formatPoe2BuildPlannerImportStatus(
  buildName: string,
  diagnostics: Poe2BuildPlannerImportDiagnosticsLike,
  locale: Locale,
): string {
  const safeName =
    buildName.trim() || uiText(locale, '未命名构筑', 'Untitled Build', '未命名流派');
  const treeVer = formatPoe2BuildPlannerTreeVersion(diagnostics.treeVersion);
  const matchedPassives = countOf(diagnostics.matchedPassives);
  const skippedPassives = countOf(diagnostics.skippedPassives);
  const matchedSkills = countOf(diagnostics.matchedSkills);
  const matchedSupports = countOf(diagnostics.matchedSupports);
  const skippedGems = countOf(diagnostics.skippedGems);
  const uniques = countOf(diagnostics.equippedUniqueCount);
  const jewels = countOf(diagnostics.socketedJewelCount);
  const slotHints = countOf(diagnostics.slotHintCount);

  const partsZh: string[] = [];
  const partsZhTw: string[] = [];
  const partsEn: string[] = [];

  if (treeVer) {
    partsZh.push(`天赋树 ${treeVer}`);
    partsZhTw.push(`天賦樹 ${treeVer}`);
    partsEn.push(`Tree ${treeVer}`);
  }
  partsZh.push(`${matchedPassives} 点天赋`);
  partsZhTw.push(`${matchedPassives} 點天賦`);
  partsEn.push(`${matchedPassives} passives`);

  partsZh.push(`${matchedSkills} 组技能 / ${matchedSupports} 颗辅助`);
  partsZhTw.push(`${matchedSkills} 組技能 / ${matchedSupports} 顆輔助`);
  partsEn.push(`${matchedSkills} skills / ${matchedSupports} supports`);

  if (uniques > 0) {
    partsZh.push(`${uniques} 件传奇装备`);
    partsZhTw.push(`${uniques} 件傳奇裝備`);
    partsEn.push(`${uniques} unique${uniques === 1 ? '' : 's'}`);
  }
  if (jewels > 0) {
    partsZh.push(`${jewels} 颗珠宝`);
    partsZhTw.push(`${jewels} 顆珠寶`);
    partsEn.push(`${jewels} jewel${jewels === 1 ? '' : 's'}`);
  }
  if (slotHints > 0) {
    partsZh.push(`${slotHints} 条装备提示`);
    partsZhTw.push(`${slotHints} 條裝備提示`);
    partsEn.push(`${slotHints} slot hint${slotHints === 1 ? '' : 's'}`);
  }
  if (skippedPassives > 0) {
    partsZh.push(`跳过 ${skippedPassives} 点未匹配天赋`);
    partsZhTw.push(`略過 ${skippedPassives} 點未匹配天賦`);
    partsEn.push(`${skippedPassives} skipped passive${skippedPassives === 1 ? '' : 's'}`);
  }
  if (skippedGems > 0) {
    partsZh.push(`跳过 ${skippedGems} 颗未识别宝石`);
    partsZhTw.push(`略過 ${skippedGems} 顆未識別寶石`);
    partsEn.push(`${skippedGems} skipped gem${skippedGems === 1 ? '' : 's'}`);
  }

  return uiText(
    locale,
    `已导入游戏内 BD 规划器：${safeName}（${partsZh.join(' · ')}）`,
    `Imported In-Game Build Planner: ${safeName} (${partsEn.join(' · ')})`,
    `已匯入遊戲內 BD 規劃器：${safeName}（${partsZhTw.join(' · ')}）`,
  );
}

export function getPoe2BuildPlannerGuideCopy(locale: Locale): Poe2BuildPlannerGuideCopy {
  return {
    summary: uiText(
      locale,
      '如何在 PoE 2 游戏中使用 .build 文件？（国服 / 国际服通用）',
      'How to use .build files in Path of Exile 2 (International & CN clients)',
      '如何在 PoE 2 遊戲中使用 .build 檔案？（國服 / 國際服通用）',
    ),
    folderLabel: uiText(
      locale,
      '放置目录（国服与国际服路径一致）：',
      'Planner folder (same on International & CN clients):',
      '放置目錄（國服與國際服路徑一致）：',
    ),
    folderDisplayPath: uiText(
      locale,
      '我的文档\\My Games\\Path of Exile 2\\BuildPlanner\\',
      'Documents\\My Games\\Path of Exile 2\\BuildPlanner\\',
      '文件\\My Games\\Path of Exile 2\\BuildPlanner\\',
    ),
    folderEnvPath: POE2_BUILD_PLANNER_ENV_FOLDER,
    steps: [
      uiText(
        locale,
        '将导出的 .build 文件放入上述目录（如目录尚未创建可手动新建，也可在资源管理器地址栏直接粘贴下方快捷路径直达）。',
        'Place the exported .build file into the folder above (create the folder if it does not exist yet, or paste the quick path below into File Explorer).',
        '將匯出的 .build 檔案放入上述目錄（若目錄尚未建立可手動新增，也可在檔案總管網址列直接貼上下方快捷路徑直達）。',
      ),
      uiText(
        locale,
        '在游戏内重新打开天赋树（快捷键 P），点击左上角「BD规划器」下拉菜单选择该构筑，即可在天赋树上高亮指引规划路线。',
        'Reopen the Passive Tree (P) in-game and select the build from the top-left "Build Planner" dropdown to highlight planned passive nodes.',
        '在遊戲內重新開啟天賦樹（快速鍵 P），點擊左上角「BD規劃器」下拉選單選擇該流派，即可在天賦樹上高亮指引規劃路線。',
      ),
      uiText(
        locale,
        '宝石切割界面会自动筛选并标记推荐技能与辅助宝石；打开背包（I）时，装备、药剂与护符槽位也会显示蓝色书签提示。',
        'Gemcutting automatically filters recommended skill and support gems, and your Inventory (I) highlights gear, flask, and charm slots with blue bookmark hints.',
        '寶石切割介面會自動篩選並標記推薦技能與輔助寶石；開啟背包（I）時，裝備、藥劑與護符欄位也會顯示藍色書籤提示。',
      ),
    ],
  };
}

export function formatPoe2BuildPlannerActionError(
  err: unknown,
  locale: Locale,
  action: 'export' | 'import' | 'copy',
): string {
  if (action === 'copy') {
    return uiText(
      locale,
      '复制 .build JSON 失败，请检查浏览器剪贴板权限或直接下载 .build 文件。',
      'Failed to copy .build JSON. Check browser clipboard permissions or download the .build file directly.',
      '複製 .build JSON 失敗，請檢查瀏覽器剪貼簿權限或直接下載 .build 檔案。',
    );
  }

  const rawMsg = err instanceof Error ? err.message.trim() : '';
  if (action === 'import') {
    if (
      err instanceof SyntaxError ||
      /Unexpected token|Unexpected end|Bad control character|Expected property name|JSON\.parse/i.test(
        rawMsg,
      )
    ) {
      return uiText(
        locale,
        '导入 .build 失败：文件内容不是有效的 JSON 格式，请确认选择了未损坏的 PoE 2 .build 文件。',
        'Failed to import .build: file is not valid JSON. Check that you selected an intact PoE 2 .build file.',
        '匯入 .build 失敗：檔案內容不是有效的 JSON 格式，請確認選擇了未損壞的 PoE 2 .build 檔案。',
      );
    }
    return uiText(
      locale,
      '导入 .build 失败：无法识别该文件，请确认选择了有效的 PoE 2 游戏内 BD 规划器 .build 文件。',
      `Failed to import .build${rawMsg ? `: ${rawMsg}` : '. Check that you selected a valid PoE 2 Build Planner .build file.'}`,
      '匯入 .build 失敗：無法識別該檔案，請確認選擇了有效的 PoE 2 遊戲內 BD 規劃器 .build 檔案。',
    );
  }

  return uiText(
    locale,
    '导出 .build 失败，请确认 PoE 2 官方数据已加载完成并稍后重试。',
    `Failed to export .build${rawMsg ? `: ${rawMsg}` : '. Please ensure PoE 2 data is loaded and try again.'}`,
    '匯出 .build 失敗，請確認 PoE 2 官方資料已載入完成並稍後重試。',
  );
}

export function SkippedGemsNotice({ skippedGems, locale, testId, game, planner = false }: {
  planner?: boolean;
  game: 'poe1' | 'poe2';
  skippedGems: CharacterGemDiagnostic[];
  locale: Locale;
  testId?: string;
}) {
  if (skippedGems.length === 0) return null;
  return (
    <div role="status" data-testid={testId} className="min-w-0 max-w-full rounded border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-200 break-words [overflow-wrap:anywhere]">
      <p>{skippedGems.some(gem => gem.itemGrantIssue)
        ? uiText(locale, '部分技能或辅助宝石未能导入', 'Some skills or supports could not be imported', '部分技能或輔助寶石未能匯入')
        : uiText(locale,
        `导入成功，但跳过了 ${skippedGems.length} 颗无法识别的宝石：`,
        `Import succeeded, but ${skippedGems.length} unrecognized gem${skippedGems.length === 1 ? ' was' : 's were'} skipped:`,
        `匯入成功，但略過了 ${skippedGems.length} 顆無法識別的寶石：`,
      )}</p>
      <ul className="mt-1 list-disc ps-4 space-y-1">
        {skippedGems.map((gem, index) => {
          const count = gem.skippedSupportCount ?? 0;
          if (gem.itemGrantIssue) {
            const supports = `${count} support${count === 1 ? '' : 's'}`;
            const reason = gem.itemGrantIssue === 'ambiguous'
              ? uiText(locale,
                `多件装备赋予同一技能，已保留各自的技能，跳过了 ${count} 颗无法确定归属的辅助宝石。`,
                `Multiple items grant this skill. Each grant was kept. Skipped ${supports} because the granting item was unclear.`,
                `多件裝備賦予同一技能，已保留各自的技能，略過了 ${count} 顆無法確定歸屬的輔助寶石。`)
              : uiText(locale,
                `找不到赋予此技能的装备，已跳过该技能及 ${count} 颗辅助宝石。`,
                `No equipped item grants this skill. Skipped the skill and ${supports}.`,
                `找不到賦予此技能的裝備，已略過該技能及 ${count} 顆輔助寶石。`);
            return <li key={index}>{skippedGemLabel(gem, locale, game)} — {reason}</li>;
          }
          const suffix = gem.kind === 'active' && count > 0
            ? uiText(locale, `（含 ${count} 颗已镶嵌辅助宝石）`, ` (and ${count} socketed support${count === 1 ? '' : 's'})`, `（含 ${count} 顆已鑲嵌輔助寶石）`)
            : '';
          return <li key={index}>{skippedGemLabel(gem, locale, game, planner)}{suffix}</li>;
        })}
      </ul>
    </div>
  );
}

const PLANNER_COLORS: Record<string, string> = {
  gold: '#e8c468', red: '#f87171', blue: '#7dd3fc', orange: '#fb923c',
  grey: '#a1a1aa', silver: '#d4d4d8', white: '#f4f4f5', green: '#4ade80',
  cyan: '#22d3ee', yellow: '#fde047', purple: '#c084fc', pink: '#f9a8d4',
};

export function Poe2BuildPlannerRichTextPreview({ text }: { text: string }) {
  return (
    <div className="min-w-0 whitespace-pre-wrap text-xs leading-relaxed text-zinc-200 [overflow-wrap:anywhere]">
      {parsePoe2BuildPlannerRichText(text).map(({ text, color, bold }, i) => (
        // The core parser validates custom RGB and hex values.
        <span key={i} style={{ color: color && (PLANNER_COLORS[color] ?? color), fontWeight: bold ? 700 : undefined }}>
          {text}
        </span>
      ))}
    </div>
  );
}

function plannerHighlights(locale: Locale) {
  return [
    { tag: 'red', label: uiText(locale, '【必选】', '[Must-Have]', '【必選】') },
    { tag: 'gold', label: uiText(locale, '【可妥协】', '[Flexible]', '【可妥協】') },
    { tag: 'blue', label: uiText(locale, '【平替】', '[Budget Swap]', '【平替】') },
  ];
}

export function getPoe2PlannerCompromiseTemplate(locale: Locale): string {
  return plannerHighlights(locale)
    .map(({ tag, label }) => `<${tag}>{${label}}${locale === 'en' ? ' ' : ''}`)
    .join('\n');
}

function PlannerTextEditor({ locale, kind, label, value, onChange }: {
  locale: Locale;
  kind: 'description' | 'slot-note';
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const isNote = kind === 'slot-note';
  const maxChars = isNote
    ? Math.min(POE2_PLANNER_MAX_SLOT_TEXT_LENGTH, Math.max(POE2_PLANNER_MAX_TEXT_LENGTH, value.length))
    : POE2_PLANNER_MAX_TEXT_LENGTH;
  const highlights = plannerHighlights(locale);
  if (!isNote) highlights.push({ tag: 'b', label: uiText(locale, '加粗', 'Bold', '粗體') });

  function insert(tag: string, label: string, rawTemplate?: string) {
    const field = input.current;
    if (!field) return;
    const { selectionStart, selectionEnd } = field;
    const selected = value.slice(selectionStart, selectionEnd);
    const markup = rawTemplate ?? (tag === 'b' && selected ? `<b>{${selected}}` : `<${tag}>{${label}}`);
    if (value.length + markup.length - (selectionEnd - selectionStart) > maxChars) return;
    field.setRangeText(markup, selectionStart, selectionEnd, 'end');
    field.focus();
    onChange(field.value);
  }

  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <label htmlFor={id} className="text-[11px] font-medium text-zinc-300">{label}</label>
        <span className="text-[10px] tabular-nums text-zinc-400">{value.length} / {maxChars}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {highlights.map(({ tag, label }) => (
          <button
            key={tag}
            type="button"
            className="cursor-pointer rounded border border-white/10 bg-white/5 px-1.5 py-1 text-[11px] font-semibold hover:bg-white/10"
            style={{ color: PLANNER_COLORS[tag] }}
            onClick={() => insert(tag, label)}
          >
            {label}
          </button>
        ))}
        {isNote && (
          <button
            type="button"
            data-testid="poe2-build-planner-insert-template"
            onClick={() => insert('', '', getPoe2PlannerCompromiseTemplate(locale))}
            className="cursor-pointer rounded border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/20"
          >
            {uiText(locale, '插入妥协模板', 'Insert trade-off template', '插入妥協範本')}
          </button>
        )}
      </div>
      <textarea
        id={id}
        ref={input}
        data-testid={`poe2-build-planner-${kind}-input`}
        className="pob-input block w-full min-w-0 resize-y rounded px-2.5 py-2 text-xs leading-relaxed"
        rows={isNote ? 5 : 3}
        maxLength={maxChars}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isNote
          ? uiText(locale, '例：优先补足抗性，再追求高生命值', 'Prioritize capped resistances, then look for high life.', '例：優先補足抗性，再追求高生命值')
          : uiText(locale, '例：核心思路、开荒到终局过渡、抗性与属性达标线…', 'Describe the core strategy, leveling path, and resistance or attribute targets…', '例：核心思路、拓荒到終局過渡、抗性與屬性門檻…')}
      />
      {isNote && (
        <button
          type="button"
          data-testid="poe2-build-planner-slot-note-clear"
          disabled={!value}
          onClick={() => onChange('')}
          className="cursor-pointer text-[11px] text-zinc-400 hover:text-rose-300 disabled:cursor-default disabled:opacity-50"
        >
          {uiText(locale, '清空此部位备注', 'Clear this note', '清除此部位備註')}
        </button>
      )}
    </div>
  );
}

function PlannerPreview({ locale, kind, text }: { locale: Locale; kind: 'description' | 'slot'; text?: string }) {
  return (
    <div data-testid={`poe2-build-planner-${kind}-preview`} className="min-w-0 rounded border border-[#594629] bg-[#090908] px-3 py-2 shadow-inner">
      <p className="mb-1.5 border-b border-[#594629]/70 pb-1 text-[10px] font-semibold tracking-wide text-[#e8c468]">
        {uiText(locale, '游戏内预览', 'In-game preview', '遊戲內預覽')}
      </p>
      {text ? <Poe2BuildPlannerRichTextPreview text={text} /> : (
        <p className="text-xs text-zinc-500">{uiText(locale, '输入备注即可预览', 'Type a note to preview it here.', '輸入備註即可預覽')}</p>
      )}
    </div>
  );
}


type SlotNotes = NonNullable<Poe2BuildPlannerMetadata['slotNotes']>;

function equippedItem(build: Build, slot: EquipmentSlotId) {
  const id = build.equipped[slot];
  return id ? build.items[id] : undefined;
}

function PlannerSlotNotes({ locale, build, notes, onChange }: {
  locale: Locale;
  build: Build;
  notes: SlotNotes;
  onChange: (slot: EquipmentSlotId, note: Poe2PlannerSlotNote | null) => void;
}) {
  const contentId = useId();
  const annotated = POE2_PLANNER_SLOTS.filter((slot) => Boolean(notes[slot]?.text.trim()));
  const [expanded, setExpanded] = useState<boolean>();
  const [selection, setSelection] = useState<EquipmentSlotId>();
  // A mode can be chosen before typing. Empty notes never enter the build.
  const [pendingMode, setPendingMode] = useState<Poe2PlannerSlotNoteMode>('prepend');
  useEffect(() => {
    setExpanded(undefined);
    setSelection(undefined);
    setPendingMode('prepend');
  }, [build.id]);

  const open = expanded ?? annotated.length > 0;
  const active = selection ?? annotated[0] ?? POE2_PLANNER_SLOTS.find((slot) => equippedItem(build, slot)) ?? 'Weapon 1';
  const note = notes[active];
  const mode = note ? note.mode ?? 'prepend' : pendingMode;
  const item = equippedItem(build, active);
  const autoHint = item ? formatPoe2BuildPlannerItemHint(item, locale) : undefined;
  const combined = combinePoe2PlannerSlotHint(autoHint, note);
  const modeLabels = {
    prepend: uiText(locale, '备注置顶 + 装备词缀', 'Note above item mods', '備註置頂 + 裝備詞綴'),
    append: uiText(locale, '装备词缀 + 备注置底', 'Note below item mods', '裝備詞綴 + 備註置底'),
    replace: uiText(locale, '仅显示自定义备注', 'Custom note only', '僅顯示自訂備註'),
  };
  const groups = [
    { label: uiText(locale, '核心装备', 'Core gear', '核心裝備'), slots: POE2_PLANNER_SLOTS.slice(0, 11) },
    { label: uiText(locale, '药剂与咒符', 'Flasks & charms', '藥劑與護符'), slots: POE2_PLANNER_SLOTS.slice(11, 19) },
    { label: uiText(locale, '备用武器组 2 / 3', 'Swap weapon sets II / III', '備用武器組 2 / 3'), slots: POE2_PLANNER_SLOTS.slice(19) },
  ];

  function update(text: string, nextMode: Poe2PlannerSlotNoteMode) {
    setExpanded(true);
    setSelection(active);
    setPendingMode('prepend');
    onChange(active, text ? { text, ...(nextMode === 'prepend' ? {} : { mode: nextMode }) } : null);
  }

  return (
    <section data-testid="poe2-build-planner-slot-notes-section" className="min-w-0 rounded-lg border border-[#293348] bg-[#0b0e15]">
      <button
        type="button"
        data-testid="poe2-build-planner-slot-notes-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setExpanded(!open)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs font-semibold text-cyan-200 hover:bg-cyan-500/5"
      >
        <NotebookPen className="size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {uiText(locale, '逐装备备注', 'Gear notes by slot', '逐裝備備註')}
          <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[10px] text-amber-200">
            {uiText(locale, `已写 ${annotated.length} 个部位`, `${annotated.length} slot${annotated.length === 1 ? '' : 's'} annotated`, `已寫 ${annotated.length} 個部位`)}
          </span>
        </span>
        <ChevronDown className={`size-4 shrink-0 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div
        id={contentId}
        inert={!open}
        className={`grid motion-safe:transition-[grid-template-rows] ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
      >
        <div className="min-h-0 min-w-0 overflow-hidden">
          <div className="space-y-3 px-3 pb-3">
            {groups.map(({ label, slots }) => (
              <div key={label} className="space-y-1">
                <h4 className="text-[10px] font-medium text-zinc-400">{label}</h4>
                <div className="flex flex-wrap gap-1">
                  {slots.map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      data-testid={`poe2-build-planner-slot-tab-${slot.toLowerCase().replaceAll(' ', '-')}`}
                      aria-pressed={active === slot}
                      onClick={() => {
                        setSelection(slot);
                        setPendingMode('prepend');
                      }}
                      className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:border-cyan-300/50 aria-pressed:border-cyan-400/60 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-100"
                    >
                      {equippedItem(build, slot) && (
                        <>
                          <Check className="size-3 shrink-0 text-emerald-300" />
                          <span className="sr-only">{uiText(locale, '已装备', 'Equipped', '已裝備')}</span>
                        </>
                      )}
                      {getSlotLabel(locale, slot)}
                      {notes[slot]?.text.trim() && (
                        <span className="size-1.5 shrink-0 rounded-full bg-amber-300">
                          <span className="sr-only">{uiText(locale, '已有备注', 'Has a note', '已有備註')}</span>
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div data-testid="poe2-build-planner-slot-editor" className="min-w-0 space-y-2 border-t border-zinc-800 pt-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-zinc-400 [overflow-wrap:anywhere]">
                <strong className="text-cyan-200">{getSlotLabel(locale, active)}</strong>
                {autoHint
                  ? <Poe2BuildPlannerRichTextPreview text={autoHint.split('\n', 1)[0]!} />
                  : uiText(locale, '当前未装备 · 导出 .build 时仍会显示此部位备注', 'Empty slot · Its note will still appear in the .build file.', '目前未裝備 · 匯出 .build 時仍會顯示此部位備註')}
              </div>
              {item && (
                <div className="flex flex-wrap gap-1">
                  {POE2_PLANNER_SLOT_NOTE_MODES.map((option) => (
                    <button
                      key={option}
                      type="button"
                      data-testid={`poe2-build-planner-slot-mode-${option}`}
                      aria-pressed={mode === option}
                      onClick={() => note ? update(note.text, option) : setPendingMode(option)}
                      className="cursor-pointer rounded border border-zinc-700 px-2 py-1.5 text-[11px] text-zinc-300 hover:border-cyan-300/50 aria-pressed:border-cyan-400/60 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-100"
                    >
                      {modeLabels[option]}
                    </button>
                  ))}
                </div>
              )}
              <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-2">
                <PlannerTextEditor
                  key={active}
                  kind="slot-note"
                  locale={locale}
                  label={uiText(locale, '部位备注', 'Slot note', '部位備註')}
                  value={note?.text ?? ''}
                  onChange={(text) => update(text, mode)}
                />
                <PlannerPreview locale={locale} kind="slot" text={combined} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}


export function Poe2BuildPlannerPanel({
  locale,
  build,
  shareUrl,
  onUpdatePlannerMeta,
  onSetPlannerSlotNote,
  onImportBuild,
  ensurePoe2DataReady,
}: Poe2BuildPlannerPanelProps) {
  const [nameInput, setNameInput] = useState(build.poe2Planner?.name ?? build.name);
  const [authorInput, setAuthorInput] = useState(build.poe2Planner?.author ?? '');
  const [descriptionInput, setDescriptionInput] = useState(build.poe2Planner?.description ?? '');
  const [slotNotes, setSlotNotes] = useState<SlotNotes>(build.poe2Planner?.slotNotes ?? {});
  const nameField = useRef<HTMLInputElement>(null);
  const [includeItemHints, setIncludeItemHints] = useState(true);
  const [embedLink, setEmbedLink] = useState(true);
  const [busy, setBusy] = useState<'export' | 'copy' | 'import' | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [status, setStatus] = useState<{
    ok: boolean;
    text: string;
    plannerSummary?: { name: string; diagnostics: Poe2BuildPlannerImportDiagnosticsLike };
  } | null>(null);
  const [skippedGems, setSkippedGems] = useState<SkippedGemDiagnostic[]>([]);
  const [rawWarnings, setRawWarnings] = useState<unknown[]>([]);
  const [warningsSource, setWarningsSource] = useState<'import' | 'export'>('import');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef<'export' | 'copy' | 'import' | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Keep a cleared override editable while its store update echoes back.
    const editingEmptyName = nameField.current?.matches(':focus') && nameField.current.value === '';
    setNameInput(build.poe2Planner?.name ?? (editingEmptyName ? '' : build.name));
  }, [build.id, build.name, build.poe2Planner?.name]);

  useEffect(() => {
    setAuthorInput(build.poe2Planner?.author ?? '');
    setDescriptionInput(build.poe2Planner?.description ?? '');
  }, [build.id, build.poe2Planner?.author, build.poe2Planner?.description]);

  useEffect(() => {
    setSlotNotes(build.poe2Planner?.slotNotes ?? {});
  }, [build.id, build.poe2Planner?.slotNotes]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (pathCopyTimerRef.current) clearTimeout(pathCopyTimerRef.current);
    };
  }, []);

  if (build.game !== 'poe2') {
    return null;
  }

  const guide = getPoe2BuildPlannerGuideCopy(locale);

  const buildExportOptions = (): Poe2BuildPlannerExportOptions => ({
    name: nameInput.trim() || build.name.trim() || undefined,
    author: authorInput.trim(),
    description: descriptionInput,
    slotNotes,
    link: embedLink ? resolvePoe2BuildPlannerShareLink(shareUrl) : undefined,
    includeItemHints,
    locale,
  });

  // Replace stored notes before the codec merges overrides, including deletions in standalone panels.
  const exportPlanner = (): Poe2BuildPlannerExportResult => exportBuildToPoe2BuildPlanner(
    { ...build, poe2Planner: { name: nameInput, author: authorInput, description: descriptionInput, slotNotes } },
    buildExportOptions(),
  );

  const handleExportDownload = async () => {
    if (busyRef.current !== null) return;
    busyRef.current = 'export';
    setBusy('export');
    setStatus(null);
    setSkippedGems([]);
    setRawWarnings([]);
    try {
      await ensurePoe2DataReady(build.tree.treeVersion || 'latest');
      const result = exportPlanner();
      const { filename } = downloadPoe2BuildPlannerFile(result.json, result.filename);
      setRawWarnings(result.warnings);
      setWarningsSource('export');
      setStatus({
        ok: true,
        text: formatPoe2BuildPlannerExportStatus(result.stats, locale, 'download', filename),
      });
    } catch (err) {
      setStatus({
        ok: false,
        text: formatPoe2BuildPlannerActionError(err, locale, 'export'),
      });
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const handleCopyJson = async () => {
    if (busyRef.current !== null) return;
    busyRef.current = 'copy';
    setBusy('copy');
    setStatus(null);
    setSkippedGems([]);
    setRawWarnings([]);
    try {
      await ensurePoe2DataReady(build.tree.treeVersion || 'latest');
      const result = exportPlanner();
      await navigator.clipboard.writeText(result.json);
      setRawWarnings(result.warnings);
      setWarningsSource('export');
      setCopiedJson(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedJson(false), 1800);
      setStatus({
        ok: true,
        text: formatPoe2BuildPlannerExportStatus(result.stats, locale, 'copy', result.filename),
      });
    } catch (err) {
      setStatus({
        ok: false,
        text: formatPoe2BuildPlannerActionError(err, locale, 'copy'),
      });
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const handleCopyFolderPath = async () => {
    try {
      await navigator.clipboard.writeText(guide.folderEnvPath);
      setCopiedPath(true);
      if (pathCopyTimerRef.current) clearTimeout(pathCopyTimerRef.current);
      pathCopyTimerRef.current = setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted browser contexts
    }
  };

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || busyRef.current !== null) return;

    busyRef.current = 'import';
    setBusy('import');
    setStatus(null);
    setSkippedGems([]);
    setRawWarnings([]);
    try {
      const rawText = await file.text();
      const trimmed = rawText.replace(/^\uFEFF/, '').trim();
      if (!trimmed) {
        setStatus({
          ok: false,
          text: uiText(
            locale,
            '所选 .build 文件为空，请重新选择有效的 PoE 2 规划器文件。',
            'The selected .build file is empty. Please choose a valid PoE 2 planner file.',
            '所選 .build 檔案為空，請重新選擇有效的 PoE 2 規劃器檔案。',
          ),
        });
        return;
      }

      // Validate JSON syntax first so malformed JSON gets a clear syntax message,
      // and non-.build JSON ({}, [], package.json, GGG character JSON) is rejected before replacing the build.
      JSON.parse(trimmed);
      if (!isPoe2BuildPlannerJson(rawText)) {
        throw new Error('Unrecognized PoE 2 BuildPlanner (.build) file structure.');
      }

      await ensurePoe2DataReady('latest');
      let result: Poe2BuildPlannerImportResult = importBuildFromPoe2BuildPlanner(rawText, { locale });
      if (result.diagnostics.skippedPassives.length > 0) {
        await ensurePoe2DataReady('0_5');
        result = importBuildFromPoe2BuildPlanner(rawText, { locale });
      }
      const applied = await onImportBuild(result.build);
      if (applied === false) {
        setStatus({
          ok: false,
          text: uiText(
            locale,
            '未能替换当前构筑（本地草稿备份失败或操作已取消），当前构筑与规划器备注保持不变。',
            'Could not replace the current build (local draft backup failed or import was cancelled). Your current build and planner notes were kept intact.',
            '未能替換目前流派（本機草稿備份失敗或操作已取消），目前流派與規劃器備註維持不變。',
          ),
        });
        return;
      }
      setNameInput(result.build.poe2Planner?.name ?? result.build.name);
      setAuthorInput(result.build.poe2Planner?.author ?? '');
      setDescriptionInput(result.build.poe2Planner?.description ?? '');
      setSlotNotes(result.build.poe2Planner?.slotNotes ?? {});
      setSkippedGems(
        Array.isArray(result.diagnostics.skippedGems) ? result.diagnostics.skippedGems : [],
      );
      setRawWarnings(result.diagnostics.warnings);
      setWarningsSource('import');
      setStatus({
        ok: true,
        text: formatPoe2BuildPlannerImportStatus(result.build.name, result.diagnostics, locale),
        plannerSummary: { name: result.build.name, diagnostics: result.diagnostics },
      });
    } catch (err) {
      setStatus({
        ok: false,
        text: formatPoe2BuildPlannerActionError(err, locale, 'import'),
      });
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  return (
    <div
      data-testid="poe2-build-planner-panel"
      className="pob-panel rounded-lg p-4 space-y-3 min-w-0 max-w-full"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="text-xs font-bold text-cyan-300 flex items-center gap-1.5 min-w-0">
          <Compass className="w-4 h-4 shrink-0" />
          <span className="break-words [overflow-wrap:anywhere]">
            {uiText(
              locale,
              'PoE 2 游戏内 BD 规划器 (.build)',
              'PoE 2 In-Game Build Planner (.build)',
              'PoE 2 遊戲內 BD 規劃器 (.build)',
            )}
          </span>
        </h3>
        <span className="text-[11px] px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 break-words [overflow-wrap:anywhere]">
          {uiText(
            locale,
            '支持双向导出 / 导入 · 国服与国际服通用',
            'Export & Import · International & CN clients',
            '支援雙向匯出 / 匯入 · 國服與國際服通用',
          )}
        </span>
      </div>

      {/* Export metadata & options */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
        <label className="block space-y-1 min-w-0">
          <span className="block text-[11px] font-medium text-zinc-300">
            {uiText(locale, '游戏内构筑名称', 'In-Game Build Name', '遊戲內流派名稱')}
          </span>
          <input
            type="text"
            data-testid="poe2-build-planner-name-input"
            ref={nameField}
            maxLength={POE2_PLANNER_MAX_META_LENGTH}
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              onUpdatePlannerMeta?.({ name: e.target.value });
            }}
            onBlur={() => { if (!nameInput) setNameInput(build.name); }}
            placeholder={
              build.name || uiText(locale, '输入简短构筑名称', 'Enter a concise build name', '輸入簡短流派名稱')
            }
            className="pob-input w-full min-w-0 rounded px-2.5 py-1.5 text-xs"
          />
          <span className="block text-[10px] text-zinc-400 break-words [overflow-wrap:anywhere]">
            {uiText(
              locale,
              '游戏内下拉列表展示此名称，建议简短清晰',
              'Shown in the in-game dropdown; concise names read best',
              '遊戲內下拉選單顯示此名稱，建議簡短清晰',
            )}
          </span>
        </label>

        <label className="block space-y-1 min-w-0">
          <span className="block text-[11px] font-medium text-zinc-300">
            {uiText(locale, '作者（可选）', 'Author (optional)', '作者（選填）')}
          </span>
          <input
            type="text"
            data-testid="poe2-build-planner-author-input"
            maxLength={POE2_PLANNER_MAX_META_LENGTH}
            value={authorInput}
            onChange={(e) => {
              setAuthorInput(e.target.value);
              onUpdatePlannerMeta?.({ author: e.target.value });
            }}
            placeholder={uiText(
              locale,
              '可选，如角色名或社区署名',
              'Optional (e.g. your handle)',
              '選填，如角色名或社群署名',
            )}
            className="pob-input w-full min-w-0 rounded px-2.5 py-1.5 text-xs"
          />
        </label>
      </div>

      <PlannerTextEditor
        kind="description"
        locale={locale}
        label={uiText(locale, '构筑说明（游戏内规划器简介，可选）', 'Build Description (In-Game Overview, optional)', '流派說明（遊戲內規劃器簡介，選填）')}
        value={descriptionInput}
        onChange={(description) => {
          setDescriptionInput(description);
          onUpdatePlannerMeta?.({ description });
        }}
      />
      {descriptionInput.trim() && <PlannerPreview locale={locale} kind="description" text={descriptionInput} />}
      <PlannerSlotNotes
        locale={locale}
        build={build}
        notes={slotNotes}
        onChange={(slot, note) => {
          const next = { ...slotNotes };
          if (note) next[slot] = note;
          else delete next[slot];
          setSlotNotes(next);
          onSetPlannerSlotNote?.(slot, note);
        }}
      />
      {!includeItemHints && POE2_PLANNER_SLOTS.some((slot) => Boolean(slotNotes[slot]?.text.trim())) && (
        <p role="status" className="text-[11px] text-amber-300">
          {uiText(locale, '未勾选槽位提示，导出时将跳过逐装备备注。', 'Slot hints are off. Gear notes will be skipped on export.', '未勾選欄位提示，匯出時將略過逐裝備備註。')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-300 min-w-0">
        <label className="inline-flex items-start gap-2 cursor-pointer min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
          <input
            type="checkbox"
            data-testid="poe2-build-planner-include-items"
            checked={includeItemHints}
            onChange={(e) => setIncludeItemHints(e.target.checked)}
            className="mt-0.5 shrink-0 accent-cyan-400 cursor-pointer"
          />
          <span>
            {uiText(
              locale,
              '包含装备 / 药剂 / 咒符槽位提示与备注',
              'Include gear, flask & charm slot hints & notes',
              '包含裝備 / 藥劑 / 護符欄位提示與備註',
            )}
          </span>
        </label>

        <label className="inline-flex items-start gap-2 cursor-pointer min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
          <input
            type="checkbox"
            data-testid="poe2-build-planner-embed-link"
            checked={embedLink}
            onChange={(e) => setEmbedLink(e.target.checked)}
            className="mt-0.5 shrink-0 accent-cyan-400 cursor-pointer"
          />
          <span>
            {uiText(
              locale,
              '附带 WebPoB 网页链接（游戏内可点击直达）',
              'Embed WebPoB link (opens cleanly in-game)',
              '附帶 WebPoB 網頁連結（遊戲內可點擊直達）',
            )}
          </span>
        </label>
      </div>

      {/* Primary Export / Copy / Import action bar */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button
          type="button"
          data-testid="poe2-build-planner-export-btn"
          disabled={busy !== null}
          onClick={() => void handleExportDownload()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-100 border border-cyan-400/50 cursor-pointer disabled:opacity-50"
        >
          {busy === 'export' ? (
            <LoaderCircle className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'export'
            ? uiText(locale, '正在导出...', 'Exporting...', '正在匯出...')
            : uiText(locale, '导出 .build 文件', 'Export .build File', '匯出 .build 檔案')}
        </button>

        <button
          type="button"
          data-testid="poe2-build-planner-copy-btn"
          disabled={busy !== null}
          onClick={() => void handleCopyJson()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer disabled:opacity-50"
        >
          {busy === 'copy' ? (
            <LoaderCircle className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : copiedJson ? (
            <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          ) : (
            <Copy className="w-3.5 h-3.5 shrink-0" />
          )}
          {copiedJson
            ? uiText(locale, '已复制 JSON', 'Copied JSON', '已複製 JSON')
            : uiText(locale, '复制 .build JSON', 'Copy .build JSON', '複製 .build JSON')}
        </button>

        <button
          type="button"
          data-testid="poe2-build-planner-import-btn"
          disabled={busy !== null}
          onClick={() => {
            if (busyRef.current !== null) return;
            fileInputRef.current?.click();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 cursor-pointer disabled:opacity-50"
        >
          {busy === 'import' ? (
            <LoaderCircle className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Upload className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'import'
            ? uiText(locale, '正在导入...', 'Importing...', '正在匯入...')
            : uiText(locale, '导入 .build 文件', 'Import .build File', '匯入 .build 檔案')}
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".build,.json,application/json"
          data-testid="poe2-build-planner-file-input"
          onChange={(e) => void handleImportFileChange(e)}
          className="hidden"
        />
      </div>

      {/* Status banner */}
      {status && (
        <div
          role="status"
          data-testid="poe2-build-planner-status"
          className={`min-w-0 max-w-full rounded border px-3 py-2 text-xs break-words [overflow-wrap:anywhere] ${
            status.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {status.plannerSummary
            ? formatPoe2BuildPlannerImportStatus(status.plannerSummary.name, status.plannerSummary.diagnostics, locale)
            : status.text}
        </div>
      )}

      {/* Warnings & skipped gems */}
      {status?.ok && rawWarnings.length > 0 && (
        <div
          data-testid="poe2-build-planner-warnings"
          role="status"
          className="min-w-0 max-w-full rounded border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-200 break-words [overflow-wrap:anywhere]"
        >
          <p className="font-semibold">
            {warningsSource === 'export'
              ? uiText(locale, '导出提示：', 'Export notices:', '匯出提示：')
              : uiText(locale, '导入提示：', 'Import notices:', '匯入提示：')}
          </p>
          <ul className="mt-1 list-disc ps-4 space-y-1">
            {formatPoe2BuildPlannerWarnings(rawWarnings, locale).map((warning, idx) => (
              <li key={idx}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {status?.ok && <SkippedGemsNotice game="poe2" planner skippedGems={skippedGems} locale={locale} />}

      {/* Collapsible In-Game Usage Guide */}
      <details
        data-testid="poe2-build-planner-guide"
        className="rounded bg-[#0b0e15] border border-[#22283a] p-3 space-y-2 min-w-0 max-w-full"
      >
        <summary className="text-[11px] font-semibold text-zinc-300 cursor-pointer break-words [overflow-wrap:anywhere]">
          <FolderOpen className="w-3.5 h-3.5 text-cyan-300 inline-block me-1.5 -mt-0.5 shrink-0" />
          {guide.summary}
        </summary>

        <div className="pt-2 space-y-2 min-w-0">
          <div className="space-y-1 min-w-0">
            <p className="text-[11px] text-zinc-400 break-words [overflow-wrap:anywhere]">
              {guide.folderLabel}
            </p>
            <code className="block w-full min-w-0 max-w-full rounded bg-[#07090f] border border-[#1f2637] px-2.5 py-1.5 text-[11px] font-mono text-cyan-200 break-all">
              {guide.folderDisplayPath}
            </code>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 min-w-0">
              <code className="flex-1 min-w-0 max-w-full rounded bg-[#07090f] border border-[#1f2637] px-2.5 py-1 text-[10px] font-mono text-zinc-300 break-all">
                {guide.folderEnvPath}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyFolderPath()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/35 cursor-pointer shrink-0"
              >
                {copiedPath ? (
                  <Check className="w-3 h-3 text-emerald-300" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copiedPath
                  ? uiText(locale, '已复制路径', 'Copied', '已複製路徑')
                  : uiText(locale, '复制快捷路径', 'Copy Path', '複製快捷路徑')}
              </button>
            </div>
          </div>

          <ol className="list-decimal ps-5 space-y-1.5 text-[11px] text-zinc-300 leading-relaxed break-words [overflow-wrap:anywhere]">
            {guide.steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        </div>
      </details>
    </div>
  );
}
