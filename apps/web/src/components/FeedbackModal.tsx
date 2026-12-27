import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  ClipboardList,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  buildFallbackDiagnosticText,
  compressImageToDataUrl,
  createSanitizedBuildForFeedback,
  dismissMyFeedbackTickets,
  fetchFeedbackBoard,
  filterAndSortFeedbackBoard,
  formatFeedbackErrorMessage,
  getPendingMyTickets,
  getTurnstileSiteKey,
  loadMyFeedbackTickets,
  MAX_FEEDBACK_DESCRIPTION_LEN,
  MAX_FEEDBACK_IMAGES,
  MIN_FEEDBACK_DESCRIPTION_LEN,
  pruneExpiredMyFeedbackTickets,
  resolveLocalizedBoardText,
  saveMyFeedbackTicket,
  submitFeedbackToApi,
  type FeedbackAttachment,
  type FeedbackBoardFilter,
  type FeedbackCategory,
  type MyFeedbackTicketRecord,
  type PublicFeedbackBoardItem,
  type PublicFeedbackGame,
  type PublicFeedbackStatus,
} from '../utils/feedbackClient';

declare global {
  interface Window {
    turnstile?: {
      render(container: HTMLElement, options: Record<string, unknown>): string;
      remove?(widgetId: string): void;
      reset?(widgetId: string): void;
    };
  }
}

export type FeedbackModalTab = 'submit' | 'board';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  appVersion: string;
  gitSha: string;
  initialTab?: FeedbackModalTab;
}

const CATEGORIES: ReadonlyArray<{
  id: FeedbackCategory;
  zh: string;
  en: string;
  zhTw: string;
}> = [
  { id: 'calc', zh: '数值算错', en: 'Calc Bug', zhTw: '數值算錯' },
  { id: 'import', zh: '导入失败', en: 'Import Issue', zhTw: '匯入失敗' },
  { id: 'i18n-ui', zh: '翻译 / 显示', en: 'i18n / UI', zhTw: '翻譯 / 顯示' },
  { id: 'feature', zh: '功能建议', en: 'Suggestion', zhTw: '功能建議' },
];

const CATEGORY_LABEL_MAP = new Map(CATEGORIES.map((c) => [c.id, c]));

const STATUS_META: Record<
  PublicFeedbackStatus,
  { zh: string; en: string; zhTw: string; badgeClass: string }
> = {
  received: {
    zh: '已受理',
    en: 'Received',
    zhTw: '已受理',
    badgeClass: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
  },
  in_progress: {
    zh: '排查修复中',
    en: 'In Progress',
    zhTw: '排查修復中',
    badgeClass: 'border-amber-400/50 bg-amber-500/15 text-amber-200',
  },
  needs_info: {
    zh: '待补充信息',
    en: 'Needs Info',
    zhTw: '待補充資訊',
    badgeClass: 'border-violet-400/45 bg-violet-500/15 text-violet-200',
  },
  fixed: {
    zh: '已修复',
    en: 'Fixed',
    zhTw: '已修復',
    badgeClass: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200',
  },
};

function formatBoardGameLabel(game: PublicFeedbackGame, locale: Locale): string {
  if (game === 'poe1') return 'PoE 1';
  if (game === 'poe2') return 'PoE 2';
  return uiText(locale, '双游通用', 'PoE 1 & 2', '雙遊通用');
}

function formatKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface FeedbackBoardViewProps {
  locale: Locale;
  items: readonly PublicFeedbackBoardItem[];
  myTickets: readonly MyFeedbackTicketRecord[];
  loading: boolean;
  loadError: boolean;
  updatedAt: string;
  filter: FeedbackBoardFilter;
  searchQuery: string;
  onFilterChange: (next: FeedbackBoardFilter) => void;
  onSearchChange: (next: string) => void;
  onRefresh: () => void;
  onSwitchToSubmit: () => void;
  onDismissPending?: (ticketIds: string[]) => void;
}

export function FeedbackBoardView({
  locale,
  items,
  myTickets,
  loading,
  loadError,
  updatedAt,
  filter,
  searchQuery,
  onFilterChange,
  onSearchChange,
  onRefresh,
  onSwitchToSubmit,
  onDismissPending,
}: FeedbackBoardViewProps) {
  const pendingMyTickets = useMemo(
    () => getPendingMyTickets(myTickets, items, { boardUpdatedAt: updatedAt }),
    [myTickets, items, updatedAt],
  );
  const visibleEntries = useMemo(
    () => filterAndSortFeedbackBoard(items, myTickets, { filter, query: searchQuery, locale }),
    [items, myTickets, filter, searchQuery, locale],
  );

  const activeCount = useMemo(
    () => items.filter((item) => item.status !== 'fixed').length,
    [items],
  );
  const fixedCount = useMemo(
    () => items.filter((item) => item.status === 'fixed').length,
    [items],
  );

  const pendingIdText = pendingMyTickets.map((t) => `#${t.ticketId}`).join('、');
  const pendingIdTextEn = pendingMyTickets.map((t) => `#${t.ticketId}`).join(', ');
  const updatedDay = updatedAt ? updatedAt.slice(0, 10) : '';

  const filterOptions: ReadonlyArray<{
    id: FeedbackBoardFilter;
    zh: string;
    en: string;
    zhTw: string;
    count: number;
  }> = [
    { id: 'all', zh: '全部', en: 'All', zhTw: '全部', count: items.length },
    { id: 'active', zh: '排查修复中', en: 'In Progress', zhTw: '排查修復中', count: activeCount },
    { id: 'fixed', zh: '已修复', en: 'Fixed', zhTw: '已修復', count: fixedCount },
  ];

  return (
    <div data-testid="feedback-board-panel" className="min-w-0 space-y-3 text-xs">
      {/* Pending locally-submitted tickets reassurance banner */}
      {pendingMyTickets.length > 0 && (
        <div
          data-testid="feedback-pending-tickets-banner"
          className="flex items-start justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-950/25 px-3 py-2.5 text-[11px] leading-relaxed text-sky-100"
        >
          <p className="min-w-0 flex-1 break-words">
            {uiText(
              locale,
              `您的单号 ${pendingIdText} 已收到，审核归类后将同步显示于下方进展看板。`,
              `Your ticket(s) ${pendingIdTextEn} have been received and will appear on the public progress board below once triaged.`,
              `您的單號 ${pendingIdText} 已收到，審核歸類後將同步顯示於下方進展看板。`,
            )}
          </p>
          {onDismissPending && (
            <button
              type="button"
              data-testid="feedback-dismiss-pending-btn"
              aria-label={uiText(locale, '不再提示待审核单号', 'Dismiss pending ticket notice', '不再提示待審核單號')}
              onClick={() => onDismissPending(pendingMyTickets.map((t) => t.ticketId))}
              className="shrink-0 cursor-pointer rounded p-1 text-sky-200 hover:bg-sky-500/20 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Filter pills + search toolbar */}
      <div className="space-y-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {filterOptions.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`feedback-board-filter-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => onFilterChange(opt.id)}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                    active
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                      : 'border-[#293148] bg-[#121725] text-zinc-400 hover:border-[#3b4666] hover:text-zinc-200'
                  }`}
                >
                  <span>{uiText(locale, opt.zh, opt.en, opt.zhTw)}</span>
                  <span className="font-mono text-[10px] opacity-75">{opt.count}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            data-testid="feedback-board-refresh-btn"
            disabled={loading}
            onClick={onRefresh}
            aria-label={uiText(locale, '刷新进展', 'Refresh board', '重新整理進展')}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2d3650] bg-[#131928] px-2 py-1 text-[11px] text-zinc-300 hover:bg-[#1c253b] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{uiText(locale, '刷新', 'Refresh', '重新整理')}</span>
          </button>
        </div>

        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            data-testid="feedback-board-search-input"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={uiText(
              locale,
              '按单号（如 FB-2）或关键词搜索...',
              'Search by ticket ID (e.g. FB-2) or keyword...',
              '依單號（如 FB-2）或關鍵字搜尋...',
            )}
            className="pob-input w-full min-w-0 rounded-md py-1.5 pl-8 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label={uiText(locale, '清空搜索', 'Clear search', '清除搜尋')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Error state */}
      {loadError && (
        <div
          role="alert"
          data-testid="feedback-board-error"
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-950/25 px-3 py-2 text-[11px] text-rose-200"
        >
          <span className="break-words">
            {uiText(
              locale,
              '暂无法加载修复进展看板，请稍后点击重试。',
              'Unable to load the fix progress board right now. Please retry.',
              '暫時無法載入修復進展看板，請稍後點擊重試。',
            )}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="shrink-0 rounded border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-100 hover:bg-rose-500/25 cursor-pointer"
          >
            {uiText(locale, '重试', 'Retry', '重試')}
          </button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && items.length === 0 ? (
        <div
          data-testid="feedback-board-loading"
          className="flex items-center justify-center gap-2 rounded-lg border border-[#242c42] bg-[#0b0f18] py-8 text-zinc-400"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
          <span>{uiText(locale, '正在加载修复进展...', 'Loading fix progress...', '正在載入修復進展...')}</span>
        </div>
      ) : items.length === 0 ? (
        <div
          data-testid="feedback-board-empty"
          className="space-y-2.5 rounded-lg border border-[#242c42] bg-[#0b0f18] p-5 text-center"
        >
          <p className="text-xs text-zinc-300">
            {uiText(
              locale,
              '公开修复进展看板正在同步整理中，欢迎先提交您遇到的问题。',
              'The public fix progress board has no published items yet. Feel free to submit an issue!',
              '公開修復進展看板正在同步整理中，歡迎先提交您遇到的問題。',
            )}
          </p>
          <button
            type="button"
            onClick={onSwitchToSubmit}
            className="inline-flex items-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/30 cursor-pointer"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            {uiText(locale, '去提交反馈', 'Submit Feedback', '前往提交回饋')}
          </button>
        </div>
      ) : visibleEntries.length === 0 ? (
        <div
          data-testid="feedback-board-no-match"
          className="space-y-2 rounded-lg border border-[#242c42] bg-[#0b0f18] p-5 text-center"
        >
          <p className="text-xs text-zinc-400">
            {uiText(
              locale,
              '没有找到匹配的反馈记录。',
              'No feedback items match your current filter.',
              '找不到符合條件的回饋紀錄。',
            )}
          </p>
          <button
            type="button"
            onClick={() => {
              onFilterChange('all');
              onSearchChange('');
            }}
            className="rounded border border-[#2f3750] bg-[#161c2b] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-[#222a40] cursor-pointer"
          >
            {uiText(locale, '重置筛选', 'Reset Filters', '重設篩選')}
          </button>
        </div>
      ) : (
        <div data-testid="feedback-board-list" className="min-w-0 space-y-2">
          {visibleEntries.map(({ item, isMine }) => {
            const statusMeta = STATUS_META[item.status];
            const catMeta = CATEGORY_LABEL_MAP.get(item.category);
            const titleText = resolveLocalizedBoardText(item.title, locale);
            const noteText = item.note ? resolveLocalizedBoardText(item.note, locale) : '';

            return (
              <article
                key={item.ticketId}
                data-testid="feedback-board-item"
                data-ticket-id={item.ticketId}
                data-mine={isMine ? 'true' : 'false'}
                className={`min-w-0 space-y-1.5 rounded-lg border p-3 transition ${
                  isMine
                    ? 'border-amber-400/60 bg-amber-950/20 shadow-[0_0_0_1px_rgba(251,191,36,0.18)]'
                    : 'border-[#252d44] bg-[#0b0f18]'
                }`}
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-zinc-200">
                      #{item.ticketId}
                    </span>
                    {isMine && (
                      <span
                        data-testid="feedback-my-ticket-badge"
                        className="inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100"
                      >
                        <Sparkles className="h-2.5 w-2.5 shrink-0" />
                        {uiText(locale, '我提交的', 'Mine', '我提交的')}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                    >
                      {uiText(locale, statusMeta.zh, statusMeta.en, statusMeta.zhTw)}
                    </span>
                    {item.fixedInVersion && (
                      <span className="inline-flex items-center rounded border border-emerald-500/35 bg-emerald-950/40 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                        {item.fixedInVersion}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                    {item.updatedDate}
                  </span>
                </div>

                <h3 className="break-words text-xs font-medium leading-snug text-zinc-100">
                  {titleText}
                </h3>

                {noteText && (
                  <p className="break-words text-[11px] leading-relaxed text-zinc-400">
                    {noteText}
                  </p>
                )}

                <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-0.5 text-[10px] text-zinc-400">
                  <span className="rounded border border-[#2a334c] bg-[#121827] px-1.5 py-0.5">
                    {formatBoardGameLabel(item.game, locale)}
                  </span>
                  {catMeta && (
                    <span className="rounded border border-[#2a334c] bg-[#121827] px-1.5 py-0.5">
                      {uiText(locale, catMeta.zh, catMeta.en, catMeta.zhTw)}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Subtle footer note */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[#232a3e] pt-2.5 text-[10px] text-zinc-500">
        <span className="break-words">
          {uiText(
            locale,
            '仅展示经人工脱敏审核的公开问题进展，本机单号记录仅保存在当前浏览器。',
            'Only manually sanitized progress summaries are shown; your ticket IDs are stored locally in this browser.',
            '僅展示經人工脫敏審核的公開問題進展，本機單號紀錄僅儲存在目前瀏覽器。',
          )}
        </span>
        {updatedDay && (
          <span className="shrink-0 font-mono">
            {uiText(locale, `更新于 ${updatedDay}`, `Updated ${updatedDay}`, `更新於 ${updatedDay}`)}
          </span>
        )}
      </div>
    </div>
  );
}

export function FeedbackModal({
  open,
  onClose,
  appVersion,
  gitSha,
  initialTab = 'submit',
}: FeedbackModalProps) {
  const { locale, build } = useWebPobStore();
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const turnstileBoxRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<FeedbackModalTab>(initialTab);
  const [category, setCategory] = useState<FeedbackCategory>('calc');
  const [description, setDescription] = useState('');
  const [contact, setContact] = useState('');
  const [website, setWebsite] = useState(''); // hidden honeypot
  const [attachBuild, setAttachBuild] = useState(true);
  const [attachments, setAttachments] = useState<FeedbackAttachment[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [copiedTicket, setCopiedTicket] = useState(false);
  const [copiedFallback, setCopiedFallback] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');

  // Public fix-progress board state + local "My Tickets" history
  const [myTickets, setMyTickets] = useState<MyFeedbackTicketRecord[]>(() =>
    loadMyFeedbackTickets(),
  );
  const [boardItems, setBoardItems] = useState<PublicFeedbackBoardItem[]>([]);
  const [boardUpdatedAt, setBoardUpdatedAt] = useState('');
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardLoadError, setBoardLoadError] = useState(false);
  const [boardFilter, setBoardFilter] = useState<FeedbackBoardFilter>('all');
  const [boardQuery, setBoardQuery] = useState('');
  const boardReqSeqRef = useRef(0);
  const boardAbortRef = useRef<AbortController | null>(null);

  const boardLoaded = Boolean(boardUpdatedAt) && !boardLoadError;
  const myTicketCount = useMemo(() => {
    if (!boardLoaded) return myTickets.length;
    // Count published and current pending tickets without writing to storage during render.
    return pruneExpiredMyFeedbackTickets(myTickets, boardItems, boardUpdatedAt, null).length;
  }, [boardLoaded, myTickets, boardItems, boardUpdatedAt]);

  const turnstileSiteKey = getTurnstileSiteKey();

  const refreshBoard = useCallback(async () => {
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;
    const seq = ++boardReqSeqRef.current;
    setBoardLoading(true);
    setBoardLoadError(false);
    const result = await fetchFeedbackBoard(fetch, { signal: controller.signal });
    if (seq !== boardReqSeqRef.current || controller.signal.aborted) return;
    if (boardAbortRef.current === controller) {
      boardAbortRef.current = null;
    }
    setBoardLoading(false);
    if (result.ok) {
      const { items, updatedAt } = result.payload;
      setBoardItems(items);
      setBoardUpdatedAt(updatedAt);
      if (updatedAt) {
        setMyTickets((prev) => pruneExpiredMyFeedbackTickets(prev, items, updatedAt));
      }
    } else {
      setBoardLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setMyTickets(loadMyFeedbackTickets());
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || activeTab !== 'board') return;
    void refreshBoard();
    return () => {
      boardReqSeqRef.current += 1;
      boardAbortRef.current?.abort();
      boardAbortRef.current = null;
      setBoardLoading(false);
    };
  }, [open, activeTab, refreshBoard]);

  // Optional Cloudflare Turnstile widget (only loaded when VITE_TURNSTILE_SITE_KEY is configured)
  useEffect(() => {
    if (!open || activeTab !== 'submit' || ticketId || !turnstileSiteKey || !turnstileBoxRef.current) return;
    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !turnstileBoxRef.current || !window.turnstile) return;
      if (turnstileWidgetIdRef.current && window.turnstile.remove) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileBoxRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'dark',
        callback: (token: string) => {
          if (!cancelled) setTurnstileToken(token);
        },
        'expired-callback': () => {
          if (!cancelled) setTurnstileToken('');
        },
        'error-callback': () => {
          if (!cancelled) setTurnstileToken('');
        },
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-webpob-turnstile="1"]');
      if (existing) {
        existing.addEventListener('load', renderWidget, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.dataset.webpobTurnstile = '1';
        script.addEventListener('load', renderWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile?.remove) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [open, activeTab, ticketId, turnstileSiteKey]);

  const addImageFiles = useCallback(
    async (files: FileList | File[] | Blob[]) => {
      const list = Array.from(files);
      if (!list.length) return;
      setErrorMsg(null);
      const remaining = MAX_FEEDBACK_IMAGES - attachments.length;
      if (list.length > remaining) {
        setErrorMsg(formatFeedbackErrorMessage('too_many_images', locale));
        if (remaining <= 0) return;
      }

      setCompressing(true);
      try {
        const added: FeedbackAttachment[] = [];
        for (const blob of list.slice(0, remaining)) {
          const { dataUrl, sizeBytes } = await compressImageToDataUrl(blob);
          const name =
            'name' in blob && typeof blob.name === 'string' && blob.name
              ? blob.name
              : `screenshot-${Date.now()}.webp`;
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            dataUrl,
            sizeBytes,
          });
        }
        setAttachments((prev) => [...prev, ...added].slice(0, MAX_FEEDBACK_IMAGES));
      } catch (err) {
        const code = err instanceof Error ? err.message : 'unsupported_image_format';
        setErrorMsg(formatFeedbackErrorMessage(code, locale));
      } finally {
        setCompressing(false);
      }
    },
    [attachments.length, locale],
  );

  const handlePaste = useCallback(
    (event: React.ClipboardEvent) => {
      if (activeTab !== 'submit') return;
      const items = event.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        event.preventDefault();
        void addImageFiles(imageFiles);
      }
    },
    [activeTab, addImageFiles],
  );

  const encodeCurrentBuildCode = async (): Promise<string | undefined> => {
    if (!attachBuild) return undefined;
    try {
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      return encodeBuildToPobCode(createSanitizedBuildForFeedback(build));
    } catch {
      return undefined;
    }
  };

  const handleCopyFallback = async () => {
    try {
      const pobCode = await encodeCurrentBuildCode();
      const text = buildFallbackDiagnosticText({
        category,
        description,
        contact,
        pobCode,
        meta: {
          version: `v${appVersion}`,
          gitSha,
          game: build.game,
          treeVersion: build.tree.treeVersion,
          locale,
          url: typeof window !== 'undefined' ? window.location.href : '',
        },
      });
      await navigator.clipboard.writeText(text);
      setCopiedFallback(true);
      setTimeout(() => setCopiedFallback(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || compressing) return;
    const trimmed = description.trim();
    if (trimmed.length < MIN_FEEDBACK_DESCRIPTION_LEN) {
      setErrorMsg(formatFeedbackErrorMessage('description_too_short', locale));
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setErrorMsg(formatFeedbackErrorMessage('turnstile_failed', locale));
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const pobCode = await encodeCurrentBuildCode();
      const result = await submitFeedbackToApi({
        category,
        description: trimmed,
        contact: contact.trim() || undefined,
        images: attachments.map((a) => a.dataUrl),
        pobCode,
        website: website || undefined,
        turnstileToken: turnstileToken || undefined,
        meta: {
          version: `v${appVersion}`,
          gitSha,
          game: build.game,
          treeVersion: build.tree.treeVersion,
          locale,
          url: typeof window !== 'undefined' ? window.location.href : '',
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        },
      });
      if (result.ok) {
        const resolvedId = result.ticketId || 'FB-OK';
        setTicketId(resolvedId);
        if (result.ticketId) {
          setMyTickets(
            saveMyFeedbackTicket({
              ticketId: result.ticketId,
              category,
              game: build.game,
            }),
          );
        }
        setDescription('');
        setAttachments([]);
        setTurnstileToken('');
      } else {
        setErrorMsg(formatFeedbackErrorMessage(result.code, locale, result.retryAfterSec));
        if (turnstileWidgetIdRef.current && window.turnstile?.reset) {
          window.turnstile.reset(turnstileWidgetIdRef.current);
          setTurnstileToken('');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyTicket = async () => {
    if (!ticketId) return;
    try {
      await navigator.clipboard.writeText(`#${ticketId}`);
      setCopiedTicket(true);
      setTimeout(() => setCopiedTicket(false), 1800);
    } catch {
      // ignore
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-2 sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-modal-title"
        data-testid="feedback-modal"
        onPaste={handlePaste}
        className="flex max-h-[92dvh] w-full min-w-0 max-w-lg flex-col overflow-hidden rounded-xl border border-[#343b54] bg-[#0e121c] text-zinc-200 shadow-2xl"
      >
        {/* Sticky Header + Tab bar */}
        <div className="shrink-0 border-b border-[#232a3e] px-4 pt-4 pb-2.5 sm:px-5 sm:pt-5">
          <div className="mb-3 flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0">
              <h2
                id="feedback-modal-title"
                className="flex items-center gap-2 text-sm font-bold text-amber-200 sm:text-base"
              >
                <MessageSquarePlus className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="truncate">
                  {uiText(locale, '问题反馈与建议', 'Feedback & Bug Report', '問題回饋與建議')}
                </span>
              </h2>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                {uiText(
                  locale,
                  '免登录直提 · 支持 Ctrl+V 直接粘贴游戏面板截图 · 构筑自动剥离笔记',
                  'No login required · Press Ctrl+V to paste screenshots · Build notes stripped',
                  '免登入直提 · 支援 Ctrl+V 直接貼上遊戲面板截圖 · 流派自動剝離筆記',
                )}
              </p>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={uiText(locale, '关闭', 'Close', '關閉')}
              className="shrink-0 rounded border border-[#2f3750] bg-[#161c2b] p-1.5 text-zinc-300 hover:bg-[#222a40] hover:text-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label={uiText(locale, '反馈视图切换', 'Feedback sections', '回饋視圖切換')}
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#242c42] bg-[#0a0e17] p-1 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'submit'}
              data-testid="feedback-tab-submit"
              onClick={() => setActiveTab('submit')}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition cursor-pointer ${
                activeTab === 'submit'
                  ? 'border border-amber-400/50 bg-amber-500/20 text-amber-100'
                  : 'border border-transparent text-zinc-400 hover:bg-[#141a29] hover:text-zinc-200'
              }`}
            >
              <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {uiText(locale, '提交反馈', 'Submit Feedback', '提交回饋')}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'board'}
              data-testid="feedback-tab-board"
              onClick={() => setActiveTab('board')}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition cursor-pointer ${
                activeTab === 'board'
                  ? 'border border-amber-400/50 bg-amber-500/20 text-amber-100'
                  : 'border border-transparent text-zinc-400 hover:bg-[#141a29] hover:text-zinc-200'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {uiText(locale, '修复进展', 'Fix Progress', '修復進展')}
              </span>
              {myTicketCount > 0 && (
                <span
                  data-testid="feedback-tab-my-count"
                  className="shrink-0 rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] text-amber-200"
                >
                  {myTicketCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3.5 sm:px-5 sm:py-4">
          {activeTab === 'board' ? (
            <FeedbackBoardView
              locale={locale}
              items={boardItems}
              myTickets={myTickets}
              loading={boardLoading}
              loadError={boardLoadError}
              updatedAt={boardUpdatedAt}
              filter={boardFilter}
              searchQuery={boardQuery}
              onFilterChange={setBoardFilter}
              onSearchChange={setBoardQuery}
              onRefresh={() => void refreshBoard()}
              onDismissPending={
                boardLoaded && !boardLoading
                  ? (ids) => setMyTickets(dismissMyFeedbackTickets(ids))
                  : undefined
              }
              onSwitchToSubmit={() => {
                setTicketId(null);
                setActiveTab('submit');
              }}
            />
          ) : ticketId ? (
            <div
              data-testid="feedback-success-card"
              className="space-y-3 rounded-lg border border-emerald-500/35 bg-emerald-950/20 p-4 text-xs"
            >
              <div className="flex items-center gap-2 font-semibold text-emerald-300">
                <Check className="h-4 w-4 shrink-0" />
                <span>
                  {uiText(
                    locale,
                    '反馈已收到，感谢帮助 WebPoB 变得更好！',
                    'Feedback received! Thank you for helping improve WebPoB.',
                    '回饋已收到，感謝協助 WebPoB 變得更好！',
                  )}
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded border border-emerald-500/25 bg-[#0b1318] px-3 py-2">
                <span className="text-zinc-300">
                  {uiText(locale, '反馈单号：', 'Ticket ID: ', '回饋單號：')}
                  <strong data-testid="feedback-ticket-id" className="font-mono text-emerald-200">
                    #{ticketId}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyTicket()}
                  className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                >
                  {copiedTicket ? <Check className="h-3 w-3" /> : <ClipboardCopy className="h-3 w-3" />}
                  {copiedTicket
                    ? uiText(locale, '已复制', 'Copied', '已複製')
                    : uiText(locale, '复制单号', 'Copy ID', '複製單號')}
                </button>
              </div>
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-testid="feedback-view-board-btn"
                  onClick={() => setActiveTab('board')}
                  className="inline-flex items-center gap-1.5 rounded border border-sky-400/45 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                >
                  <ClipboardList className="h-3.5 w-3.5 shrink-0" />
                  {uiText(locale, '查看修复进展', 'View Fix Progress', '查看修復進展')}
                </button>
                <button
                  type="button"
                  onClick={() => setTicketId(null)}
                  className="rounded border border-[#2f3750] bg-[#161c2b] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#222a40] cursor-pointer"
                >
                  {uiText(locale, '再提一条', 'Submit Another', '再提一條')}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded border border-amber-500/40 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                >
                  {uiText(locale, '完成', 'Done', '完成')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="min-w-0 space-y-3 text-xs">
              {/* Hidden honeypot field for automated bots */}
              <input
                type="text"
                name="website"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="sr-only"
              />

              {/* Category selector */}
              <div className="space-y-1">
                <div className="font-medium text-zinc-300">
                  {uiText(locale, '问题分类', 'Category', '問題分類')}
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {CATEGORIES.map((item) => {
                    const active = category === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`feedback-category-${item.id}`}
                        aria-pressed={active}
                        onClick={() => setCategory(item.id)}
                        className={`rounded border px-2 py-1.5 text-center font-medium transition cursor-pointer ${
                          active
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                            : 'border-[#293148] bg-[#121725] text-zinc-400 hover:border-[#3b4666] hover:text-zinc-200'
                        }`}
                      >
                        {uiText(locale, item.zh, item.en, item.zhTw)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Description */}
              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-zinc-300">
                    {uiText(locale, '问题描述', 'Description', '問題描述')}
                    <span className="ml-1 text-rose-400">*</span>
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {description.length} / {MAX_FEEDBACK_DESCRIPTION_LEN}
                  </span>
                </div>
                <textarea
                  data-testid="feedback-description-input"
                  rows={4}
                  maxLength={MAX_FEEDBACK_DESCRIPTION_LEN}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={uiText(
                    locale,
                    '例如：PoE 2 副武器组钟鸣长杖的威能法印数值与游戏内面板不一致（可直接 Ctrl+V 粘贴截图）...',
                    'Describe what happened and what you expected (you can press Ctrl+V to paste screenshots directly)...',
                    '例如：PoE 2 副武器組鐘鳴長杖的威能法印數值與遊戲內面板不一致（可直接 Ctrl+V 貼上截圖）...',
                  )}
                  className="pob-input w-full min-w-0 resize-y rounded-md px-2.5 py-2 text-xs leading-relaxed"
                />
              </label>

              {/* Screenshot uploader & Ctrl+V dropzone */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-zinc-300">
                    {uiText(
                      locale,
                      `附带截图（选填，最多 ${MAX_FEEDBACK_IMAGES} 张，支持 Ctrl+V）`,
                      `Screenshots (optional, max ${MAX_FEEDBACK_IMAGES}, Ctrl+V supported)`,
                      `附帶截圖（選填，最多 ${MAX_FEEDBACK_IMAGES} 張，支援 Ctrl+V）`,
                    )}
                  </span>
                  <span className="shrink-0 text-[10px] text-zinc-500">
                    {attachments.length} / {MAX_FEEDBACK_IMAGES}
                  </span>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer?.files?.length) {
                      void addImageFiles(e.dataTransfer.files);
                    }
                  }}
                  className="rounded-lg border border-dashed border-[#333d58] bg-[#0a0e17] p-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-400">
                      {compressing
                        ? uiText(locale, '正在压缩截图...', 'Compressing image...', '正在壓縮截圖...')
                        : uiText(
                            locale,
                            '直接 Ctrl+V 粘贴、拖拽图片到此，或点击选择',
                            'Paste with Ctrl+V, drag & drop here, or browse',
                            '直接 Ctrl+V 貼上、拖曳圖片至此，或點擊選擇',
                          )}
                    </span>
                    <button
                      type="button"
                      disabled={compressing || attachments.length >= MAX_FEEDBACK_IMAGES}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded border border-[#343f5e] bg-[#161d2f] px-2.5 py-1 text-[11px] text-sky-200 hover:bg-[#1f2942] disabled:opacity-45 cursor-pointer"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      {uiText(locale, '选择图片', 'Add Image', '選擇圖片')}
                    </button>
                    <input
                      ref={fileInputRef}
                      data-testid="feedback-image-input"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          void addImageFiles(e.target.files);
                          e.target.value = '';
                        }
                      }}
                    />
                  </div>

                  {attachments.length > 0 && (
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {attachments.map((att) => (
                        <div
                          key={att.id}
                          data-testid="feedback-image-preview"
                          className="group relative overflow-hidden rounded border border-[#2d3650] bg-[#121725]"
                        >
                          <img
                            src={att.dataUrl}
                            alt={att.name}
                            className="h-16 w-full object-cover"
                          />
                          <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 text-[10px] text-zinc-400">
                            <span className="truncate">{formatKb(att.sizeBytes)}</span>
                            <button
                              type="button"
                              aria-label={uiText(locale, '移除截图', 'Remove image', '移除截圖')}
                              onClick={() =>
                                setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                              }
                              className="text-rose-300 hover:text-rose-200 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Optional contact */}
              <label className="block space-y-1">
                <span className="font-medium text-zinc-300">
                  {uiText(locale, '联系方式（选填）', 'Contact (optional)', '聯絡方式（選填）')}
                </span>
                <input
                  type="text"
                  data-testid="feedback-contact-input"
                  maxLength={120}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={uiText(
                    locale,
                    'B站昵称 / 邮箱等，方便修复后回复你（可留空）',
                    'Handle or email if you want a reply (optional)',
                    '社群暱稱 / 信箱等，方便修復後回覆你（可留空）',
                  )}
                  className="pob-input w-full min-w-0 rounded-md px-2.5 py-1.5 text-xs"
                />
              </label>

              {/* Attach current build toggle */}
              <label className="flex min-w-0 items-start gap-2 rounded-md border border-[#242c42] bg-[#0b0f18] px-2.5 py-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="feedback-attach-build-checkbox"
                  checked={attachBuild}
                  onChange={(e) => setAttachBuild(e.target.checked)}
                  className="mt-0.5 accent-amber-400 shrink-0"
                />
                <span className="min-w-0 text-[11px] leading-snug text-zinc-300">
                  {uiText(
                    locale,
                    `附带当前构筑（${build.game.toUpperCase()} / ${build.tree.treeVersion}）用于复现（自动剥离笔记并清理常见凭据，请勿在装备/名称中留存隐私）`,
                    `Include current build (${build.game.toUpperCase()} / ${build.tree.treeVersion}) for repro (strips Notes & scrubs common credentials; avoid private info)`,
                    `附帶目前流派（${build.game.toUpperCase()} / ${build.tree.treeVersion}）用於重現（自動剝離筆記並清理常見憑據，請勿在裝備/名稱中留存隱私）`,
                  )}
                </span>
              </label>

              {/* Optional Cloudflare Turnstile container */}
              {turnstileSiteKey && (
                <div ref={turnstileBoxRef} data-testid="feedback-turnstile-box" className="min-h-[65px]" />
              )}

              {/* Error banner + copy fallback */}
              {errorMsg && (
                <div
                  role="alert"
                  data-testid="feedback-error-alert"
                  className="space-y-2 rounded-md border border-rose-500/40 bg-rose-950/25 px-3 py-2 text-[11px] text-rose-200"
                >
                  <p className="break-words">{errorMsg}</p>
                  <button
                    type="button"
                    data-testid="feedback-copy-fallback-btn"
                    onClick={() => void handleCopyFallback()}
                    className="inline-flex items-center gap-1 rounded border border-rose-400/40 bg-rose-500/15 px-2 py-1 text-[11px] text-rose-100 hover:bg-rose-500/25 cursor-pointer"
                  >
                    {copiedFallback ? <Check className="h-3 w-3 text-emerald-300" /> : <ClipboardCopy className="h-3 w-3" />}
                    {copiedFallback
                      ? uiText(locale, '已复制脱敏诊断文本', 'Sanitized diagnostic copied', '已複製脫敏診斷文字')
                      : uiText(locale, '复制脱敏诊断文本', 'Copy Sanitized Diagnostic', '複製脫敏診斷文字')}
                  </button>
                </div>
              )}

              {/* Footer actions */}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[#232a3e] pt-3">
                <span className="text-[10px] font-mono text-zinc-500">
                  v{appVersion} · {build.game.toUpperCase()} · {build.tree.treeVersion}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded border border-[#2e364f] bg-[#151b2a] px-3 py-1.5 text-xs text-zinc-300 hover:bg-[#1f273c] cursor-pointer"
                  >
                    {uiText(locale, '取消', 'Cancel', '取消')}
                  </button>
                  <button
                    type="submit"
                    data-testid="feedback-submit-btn"
                    disabled={submitting || compressing}
                    className="inline-flex items-center gap-1.5 rounded border border-amber-400/60 bg-amber-500/25 px-3.5 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/35 disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    {submitting
                      ? uiText(locale, '提交中...', 'Sending...', '提交中...')
                      : uiText(locale, '发送反馈', 'Send Feedback', '送出回饋')}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
