import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy, ImagePlus, Loader2, MessageSquarePlus, Send, Trash2, X } from 'lucide-react';
import { uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  buildFallbackDiagnosticText,
  compressImageToDataUrl,
  createSanitizedBuildForFeedback,
  formatFeedbackErrorMessage,
  getTurnstileSiteKey,
  MAX_FEEDBACK_DESCRIPTION_LEN,
  MAX_FEEDBACK_IMAGES,
  MIN_FEEDBACK_DESCRIPTION_LEN,
  submitFeedbackToApi,
  type FeedbackAttachment,
  type FeedbackCategory,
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

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  appVersion: string;
  gitSha: string;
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

function formatKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function FeedbackModal({ open, onClose, appVersion, gitSha }: FeedbackModalProps) {
  const { locale, build } = useWebPobStore();
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const turnstileBoxRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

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

  const turnstileSiteKey = getTurnstileSiteKey();

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Optional Cloudflare Turnstile widget (only loaded when VITE_TURNSTILE_SITE_KEY is configured)
  useEffect(() => {
    if (!open || !turnstileSiteKey || !turnstileBoxRef.current) return;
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
  }, [open, turnstileSiteKey]);

  const addImageFiles = useCallback(
    async (files: FileList | File[] | Blob[]) => {
      const list = Array.from(files);
      if (!list.length) return;
      setErrorMsg(null);
      const remaining = MAX_FEEDBACK_IMAGES - attachments.length;
      if (remaining <= 0) {
        setErrorMsg(
          uiText(
            locale,
            `最多只能附带 ${MAX_FEEDBACK_IMAGES} 张截图。`,
            `Up to ${MAX_FEEDBACK_IMAGES} screenshots allowed.`,
            `最多只能附帶 ${MAX_FEEDBACK_IMAGES} 張截圖。`,
          ),
        );
        return;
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
    [addImageFiles],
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
        setTicketId(result.ticketId || 'FB-OK');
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
        className="max-h-[92dvh] w-full min-w-0 max-w-lg overflow-y-auto rounded-xl border border-[#343b54] bg-[#0e121c] p-4 text-zinc-200 shadow-2xl sm:p-5"
      >
        {/* Header */}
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
                '免登录直提 · 支持 Ctrl+V 直接粘贴游戏面板截图 · 自动脱敏当前构筑',
                'No login required · Press Ctrl+V to paste screenshots · Auto-sanitized build info',
                '免登入直提 · 支援 Ctrl+V 直接貼上遊戲面板截圖 · 自動脫敏目前流派',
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

        {ticketId ? (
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
                {uiText(locale, '反馈单号', 'Ticket ID', '回饋單號')}：
                <strong data-testid="feedback-ticket-id" className="ml-1 font-mono text-emerald-200">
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
            <div className="flex justify-end gap-2 pt-1">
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
                <span className="text-[10px] text-zinc-500">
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
                  <div className="mt-2 grid grid-cols-3 gap-2">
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
      </section>
    </div>
  );
}
