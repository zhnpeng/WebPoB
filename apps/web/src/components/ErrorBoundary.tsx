import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import type { Build, Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  clearImportedUrlSignature,
  clearTabDraft,
  markExplicitBuildReset,
  type AutosaveStatus,
} from '../storage/draftAutosave';
import { preserveBuildForExplicitReset, useWebPobStore } from '../store/useWebPobStore';
import {
  forceHardRefreshApp,
  formatCompactCrashSummary,
  formatStaleAssetBannerMessage,
  getStaleAssetFlushState,
  isChunkLoadError,
  isStaleAssetChunkError,
  subscribeStaleAssetFlushState,
  type StaleAssetFlushState,
} from '../utils/lazyWithRetry';
import { buildCleanReloadUrl, refreshAppPreservingBuild } from '../utils/updateChecker';

export interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'panel' | 'root' | 'workspace';
  locale?: Locale;
  activeTab?: string;
  game?: string;
  buildName?: string;
  resetKeys?: readonly unknown[];
  onResetBuild?: () => void | Promise<unknown>;
  onDismiss?: () => void;
}

export type ErrorBoundaryBusyAction = 'safe-refresh' | 'hard-refresh' | 'reset' | null;

interface ErrorBoundaryState {
  error: Error | null;
  retryEpoch: number;
  copied: boolean;
  copiedPob?: boolean;
  pobCopyFailed?: boolean;
  saveFailedBeforeRefresh?: boolean;
  resetFailed?: boolean;
  busyAction?: ErrorBoundaryBusyAction;
  staleFlushState?: StaleAssetFlushState;
}

function detectFallbackLocale(propLocale?: Locale): Locale {
  if (propLocale) return propLocale;
  if (typeof document !== 'undefined') {
    const lang = (document.documentElement.lang || '').toLowerCase();
    if (lang === 'zh-tw' || lang === 'zh-hk' || lang === 'zh-hant') return 'zh-TW';
    if (lang.startsWith('zh')) return 'zh-CN';
    if (lang.startsWith('en')) return 'en';
  }
  return 'zh-CN';
}

function resetKeysChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (prev === next) return false;
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private unsubscribeStaleFlush: (() => void) | null = null;
  private unmounted = false;

  state: ErrorBoundaryState = {
    error: null,
    retryEpoch: 0,
    copied: false,
    copiedPob: false,
    pobCopyFailed: false,
    saveFailedBeforeRefresh: false,
    resetFailed: false,
    busyAction: null,
    staleFlushState: getStaleAssetFlushState(),
  };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return {
      error: error instanceof Error ? error : new Error(String(error ?? 'Unknown error')),
      copied: false,
      copiedPob: false,
      pobCopyFailed: false,
      saveFailedBeforeRefresh: false,
      resetFailed: false,
      busyAction: null,
      staleFlushState: getStaleAssetFlushState(),
    };
  }

  componentDidMount(): void {
    this.unmounted = false;
    const current = getStaleAssetFlushState();
    if (this.state.error !== null && this.state.staleFlushState !== current) {
      this.setState({ staleFlushState: current });
    }
    this.unsubscribeStaleFlush = subscribeStaleAssetFlushState((staleFlushState) => {
      if (this.state.error !== null) {
        this.setState({ staleFlushState });
      }
    });
  }

  componentWillUnmount(): void {
    this.unmounted = true;
    this.unsubscribeStaleFlush?.();
    this.unsubscribeStaleFlush = null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[WebPoB ErrorBoundary:${this.props.scope ?? 'panel'}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && resetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState({
        error: null,
        copied: false,
        ...(this.state.copiedPob ? { copiedPob: false } : {}),
        ...(this.state.pobCopyFailed ? { pobCopyFailed: false } : {}),
        ...(this.state.saveFailedBeforeRefresh ? { saveFailedBeforeRefresh: false } : {}),
        ...(this.state.resetFailed ? { resetFailed: false } : {}),
        ...(this.state.busyAction ? { busyAction: null } : {}),
      });
    }
  }

  private handleRetry = () => {
    if (this.state.busyAction) return;
    this.setState((prev) => ({
      error: null,
      retryEpoch: prev.retryEpoch + 1,
      copied: false,
      copiedPob: false,
      pobCopyFailed: false,
      saveFailedBeforeRefresh: false,
      resetFailed: false,
      busyAction: null,
    }));
  };

  private handleDismiss = () => {
    if (this.state.busyAction) return;
    if (this.props.onDismiss) {
      try {
        this.props.onDismiss();
      } catch {
        // ignore dismiss callback errors
      }
    }
    this.setState((prev) => ({
      error: null,
      retryEpoch: prev.retryEpoch + 1,
      copied: false,
      copiedPob: false,
      pobCopyFailed: false,
      saveFailedBeforeRefresh: false,
      resetFailed: false,
      busyAction: null,
    }));
  };

  private handleSafeRefresh = async () => {
    if (this.state.busyAction) return;
    this.setState({ busyAction: 'safe-refresh', saveFailedBeforeRefresh: false, resetFailed: false });
    let build: Build | undefined;
    let locale: Locale | undefined = this.props.locale;
    try {
      const state = useWebPobStore.getState();
      build = state.build;
      locale = state.locale ?? locale;
    } catch {
      // fallback to registered flush hooks if store state cannot be read
    }
    try {
      const ok = await refreshAppPreservingBuild(build, locale);
      if (!ok && !this.unmounted) {
        this.setState({ saveFailedBeforeRefresh: true, busyAction: null });
      }
    } catch {
      if (!this.unmounted) {
        this.setState({ saveFailedBeforeRefresh: true, busyAction: null });
      }
    }
  };

  private handleHardRefresh = async () => {
    if (this.state.busyAction) return;
    this.setState({ busyAction: 'hard-refresh', saveFailedBeforeRefresh: false, resetFailed: false });
    try {
      const ok = await forceHardRefreshApp();
      if (!ok && !this.unmounted) {
        this.setState({ saveFailedBeforeRefresh: true, busyAction: null });
      }
    } catch {
      if (!this.unmounted) {
        this.setState({ saveFailedBeforeRefresh: true, busyAction: null });
      }
    }
  };

  private handleResetBuild = async () => {
    if (this.state.busyAction) return;
    this.setState({ busyAction: 'reset', saveFailedBeforeRefresh: false, resetFailed: false });

    if (this.props.onResetBuild) {
      try {
        const result = await Promise.resolve(this.props.onResetBuild());
        if (result === false) {
          if (!this.unmounted) {
            this.setState({
              resetFailed: true,
              saveFailedBeforeRefresh: false,
              busyAction: null,
            });
          }
          return;
        }
      } catch (err) {
        console.warn('[WebPoB] onResetBuild failed:', err);
        if (!this.unmounted) {
          this.setState({
            resetFailed: true,
            saveFailedBeforeRefresh: false,
            busyAction: null,
          });
        }
        return;
      }
      if (!this.unmounted) {
        this.setState((prev) => ({
          error: null,
          retryEpoch: prev.retryEpoch + 1,
          copied: false,
          copiedPob: false,
          pobCopyFailed: false,
          saveFailedBeforeRefresh: false,
          resetFailed: false,
          busyAction: null,
        }));
      }
      return;
    }

    if (typeof window === 'undefined') {
      if (!this.unmounted) {
        this.setState({ busyAction: null });
      }
      return;
    }

    // Root boundary: confirm a reset-surviving durable recovery snapshot (IDB or LS rescue)
    // BEFORE marking explicit reset, clearing tab draft/URL params/state, and reloading.
    let build: Build | undefined;
    let locale: Locale = detectFallbackLocale(this.props.locale);
    try {
      const state = useWebPobStore.getState();
      build = state.build;
      locale = state.locale ?? locale;
    } catch {
      build = undefined;
    }

    const preservedForReset = build ? await preserveBuildForExplicitReset(build, locale) : false;
    if (!preservedForReset) {
      if (!this.unmounted) {
        this.setState({ resetFailed: true, saveFailedBeforeRefresh: false, busyAction: null });
      }
      return;
    }

    markExplicitBuildReset();
    clearTabDraft();
    clearImportedUrlSignature();
    try {
      const cleanUrl = buildCleanReloadUrl(window.location.href);
      if (cleanUrl !== window.location.href) {
        window.history.replaceState(null, '', cleanUrl);
      }
    } catch {
      // ignore history errors
    }
    try {
      window.localStorage.removeItem('webpob_state_v1');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  private handleCopyPobCode = async () => {
    try {
      const build = useWebPobStore.getState().build;
      if (!build) {
        if (!this.unmounted) {
          this.setState({ copiedPob: false, pobCopyFailed: true });
        }
        return;
      }
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      const code = encodeBuildToPobCode(build);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!copied) throw new Error('execCommand copy failed');
      } else {
        throw new Error('Clipboard unavailable');
      }
      if (!this.unmounted) {
        this.setState({ copiedPob: true, pobCopyFailed: false });
      }
    } catch {
      if (!this.unmounted) {
        this.setState({ copiedPob: false, pobCopyFailed: true });
      }
    }
  };

  private handleCopySummary = async () => {
    const summary = formatCompactCrashSummary({
      error: this.state.error,
      scope: this.props.scope ?? 'panel',
      tab: this.props.activeTab,
      game: this.props.game,
      buildName: this.props.buildName,
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = summary;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      this.setState({ copied: true });
    } catch {
      // ignore clipboard errors in restricted browsers
    }
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.state.retryEpoch > 0 ? (
        <div key={this.state.retryEpoch} className="contents">
          {this.props.children}
        </div>
      ) : (
        this.props.children
      );
    }

    const locale = detectFallbackLocale(this.props.locale);
    const scope = this.props.scope ?? 'panel';
    const isStaleUpdate = isStaleAssetChunkError(this.state.error) || isChunkLoadError(this.state.error);
    const isBusy = Boolean(this.state.busyAction);

    let autosaveStatus: AutosaveStatus | undefined;
    let autosaveIdbConfirmed = false;
    try {
      const storeState = useWebPobStore.getState();
      autosaveStatus = storeState.autosaveStatus;
      autosaveIdbConfirmed = Boolean(storeState.autosaveIdbConfirmed);
    } catch {
      autosaveStatus = undefined;
      autosaveIdbConfirmed = false;
    }

    const isUnconfirmedFallback = autosaveStatus === 'fallback-idb' && !autosaveIdbConfirmed;
    const showEmergencyCopyPobBase =
      Boolean(this.state.saveFailedBeforeRefresh) ||
      Boolean(this.state.resetFailed) ||
      autosaveStatus === 'error' ||
      isUnconfirmedFallback;

    const emergencyCopyPobButton = (
      <button
        type="button"
        data-testid="error-boundary-copy-pob-btn"
        onClick={() => void this.handleCopyPobCode()}
        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/55 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 transition cursor-pointer"
      >
        {this.state.copiedPob ? (
          <Check className="w-3.5 h-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
        ) : (
          <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>
          {this.state.copiedPob
            ? uiText(locale, '已复制 PoB 分享码', 'PoB Code Copied', '已複製 PoB 分享碼')
            : this.state.pobCopyFailed
              ? uiText(locale, '复制失败，请重试', 'Copy Failed — Retry', '複製失敗，請重試')
              : uiText(locale, '复制 PoB 分享码', 'Copy PoB Code', '複製 PoB 分享碼')}
        </span>
      </button>
    );

    const outerClass =
      scope === 'root'
        ? 'min-h-[100dvh] w-full flex items-center justify-center bg-[#0b0d12] text-zinc-100 p-4'
        : 'h-full w-full flex items-center justify-center bg-[#0b0d12] text-zinc-100 p-3 sm:p-6 overflow-y-auto';

    if (isStaleUpdate) {
      const updateTitle = uiText(
        locale,
        '检测到 WebPoB 新版本',
        'WebPoB Update Available',
        '偵測到 WebPoB 新版本',
      );
      const effectiveStaleFlushState: StaleAssetFlushState = this.state.saveFailedBeforeRefresh
        ? 'failed'
        : (this.state.staleFlushState ?? getStaleAssetFlushState());
      const updateDesc = formatStaleAssetBannerMessage(effectiveStaleFlushState, locale);
      const showStaleEmergencyCopyPob =
        showEmergencyCopyPobBase || effectiveStaleFlushState === 'failed';

      return (
        <div className={outerClass} role="alert" data-testid={`error-boundary-${scope}`}>
          <div
            data-testid="error-boundary-stale-update"
            className="w-full max-w-lg min-w-0 rounded-xl border border-amber-500/40 bg-[#121624] p-4 sm:p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-amber-500/20 border border-amber-400/50 flex items-center justify-center text-amber-300 shrink-0 mt-0.5">
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1.5">
                <h2 className="text-sm font-bold text-amber-100 break-words">{updateTitle}</h2>
                <p className="text-xs text-zinc-300 leading-relaxed break-words">{updateDesc}</p>
              </div>
            </div>

            {this.state.saveFailedBeforeRefresh && (
              <div
                role="alert"
                data-testid="error-boundary-refresh-save-failed"
                className="rounded-md border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 leading-relaxed"
              >
                {uiText(
                  locale,
                  '已取消刷新：浏览器本地存储不可用或已满，无法确认当前构筑已保存。请先点击「复制 PoB 分享码」或「返回继续编辑」导出备份。',
                  'Refresh cancelled: browser storage is blocked or full, so draft preservation could not be confirmed. Copy your PoB code below or dismiss to export first.',
                  '已取消重新整理：瀏覽器本地儲存無法寫入或已滿，無法確認目前流派已儲存。請先點擊「複製 PoB 分享碼」或「返回繼續編輯」匯出備份。',
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 min-w-0">
              <button
                type="button"
                data-testid="error-boundary-safe-refresh-btn"
                disabled={isBusy}
                onClick={this.handleSafeRefresh}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-amber-950 transition cursor-pointer shadow-sm"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${this.state.busyAction === 'safe-refresh' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {uiText(locale, '安全刷新更新', 'Safe Refresh & Update', '安全重新整理更新')}
                </span>
              </button>

              {showStaleEmergencyCopyPob && emergencyCopyPobButton}

              <button
                type="button"
                data-testid="error-boundary-dismiss-btn"
                disabled={isBusy}
                onClick={this.handleDismiss}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#343d59] bg-[#181f33] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#202944] disabled:opacity-50 transition cursor-pointer"
              >
                <span>
                  {uiText(locale, '返回继续编辑', 'Dismiss', '返回繼續編輯')}
                </span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    const summary = formatCompactCrashSummary({
      error: this.state.error,
      scope,
      tab: this.props.activeTab,
      game: this.props.game,
      buildName: this.props.buildName,
    });

    const title =
      scope === 'root'
        ? uiText(
            locale,
            '页面渲染遇到异常',
            'Application encountered an unexpected error',
            '頁面渲染遇到異常',
          )
        : uiText(
            locale,
            '当前面板渲染遇到异常',
            'Current panel encountered an unexpected error',
            '目前面板渲染遇到異常',
          );

    const staleFlushState = this.state.staleFlushState ?? getStaleAssetFlushState();
    const hasStorageFailure =
      showEmergencyCopyPobBase || staleFlushState === 'failed';
    const isDurableBackupConfirmed =
      !hasStorageFailure &&
      (autosaveStatus === 'saved' ||
        (autosaveStatus === 'fallback-idb' && autosaveIdbConfirmed) ||
        staleFlushState === 'confirmed');

    const hint = hasStorageFailure
      ? uiText(
          locale,
          '当前浏览器存储空间受限，未能确认构筑草稿已保存。请勿直接清除数据，建议先复制 PoB 分享码或尝试「重试加载当前面板」后导出 PoB 分享码，或复制精简报错摘要反馈排查。',
          'Browser storage is restricted and your build draft could not be confirmed saved. Do not clear data directly — copy your PoB code below or try "Retry panel" to export your PoB code first, or copy the compact crash summary for bug reports.',
          '目前瀏覽器儲存空間受限，未能確認流派草稿已儲存。請勿直接清除資料，建議先複製 PoB 分享碼或嘗試「重試載入目前面板」後匯出 PoB 分享碼，或複製精簡報錯摘要回報排查。',
        )
      : isDurableBackupConfirmed
        ? uiText(
            locale,
            '当前构筑草稿已自动备份在本地。如果是导入了特殊/损坏的第三方 BD 导致的异常，可点击“重置为默认示例 BD”恢复（重置前会自动保留本地恢复快照），或复制精简报错摘要反馈排查。',
            'Your current build draft is automatically backed up locally. If triggered by a corrupted or non-standard imported build, click "Reset to sample build" to recover (a local recovery snapshot is preserved beforehand), or copy the compact crash summary for bug reports.',
            '目前流派草稿已自動備份在本地。如果是匯入了特殊/損毀的第三方 BD 導致異常，可點擊「重設為預設範例 BD」還原（重設前會自動保留本地還原快照），或複製精簡報錯摘要回報排查。',
          )
        : uiText(
            locale,
            '当前构筑尚未产生新修改；如因特殊第三方 BD 触发异常，可尝试重试或重置为示例 BD。',
            'No new unsaved edits have been made to the current build. If triggered by a non-standard imported build, try retrying the panel or resetting to a sample build.',
            '目前流派尚未產生新修改；如因特殊第三方 BD 觸發異常，可嘗試重試或重設為範例 BD。',
          );

    return (
      <div className={outerClass} role="alert" data-testid={`error-boundary-${scope}`}>
        <div className="w-full max-w-lg min-w-0 rounded-xl border border-rose-500/35 bg-[#121624] p-4 sm:p-5 shadow-2xl space-y-4">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-bold text-amber-100 break-words">{title}</h2>
              <p className="text-xs text-zinc-300 leading-relaxed break-words">{hint}</p>
            </div>
          </div>

          <pre
            data-testid="error-boundary-summary"
            className="w-full min-w-0 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-[#283047] bg-[#0b0e17] p-2.5 text-[11px] font-mono text-rose-200/90"
          >
            {summary}
          </pre>

          {this.state.saveFailedBeforeRefresh && (
            <div
              role="alert"
              data-testid="error-boundary-refresh-save-failed"
              className="rounded-md border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 leading-relaxed"
            >
              {uiText(
                locale,
                '已取消刷新：浏览器本地存储不可用或已满，无法确认当前构筑已保存。请先复制 PoB 分享码或重试加载面板后导出备份，或复制报错摘要反馈排查。',
                'Refresh cancelled: browser storage is blocked or full, so draft preservation could not be confirmed. Copy your PoB code below, retry the panel to export first, or copy the crash summary.',
                '已取消重新整理：瀏覽器本地儲存無法寫入或已滿，無法確認目前流派已儲存。請先複製 PoB 分享碼或重試載入面板後匯出備份，或複製報錯摘要回報排查。',
              )}
            </div>
          )}

          {this.state.resetFailed && (
            <div
              role="alert"
              data-testid="error-boundary-reset-save-failed"
              className="rounded-md border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 leading-relaxed"
            >
              {uiText(
                locale,
                '已取消重置：浏览器本地存储不可用或已满，无法先为当前构筑保留恢复快照。请先复制 PoB 分享码备份，或重试加载面板。',
                'Reset cancelled: browser storage is blocked or full, so a recovery snapshot could not be preserved first. Copy your PoB code below or retry the panel first.',
                '已取消重設：瀏覽器本地儲存無法寫入或已滿，無法先為目前流派保留還原快照。請先複製 PoB 分享碼備份，或重試載入面板。',
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 min-w-0">
            <button
              type="button"
              data-testid="error-boundary-retry-btn"
              disabled={isBusy}
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 disabled:opacity-50 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {uiText(locale, '重试加载当前面板', 'Retry panel', '重試載入目前面板')}
              </span>
            </button>

            <button
              type="button"
              data-testid="error-boundary-hard-refresh-btn"
              disabled={isBusy}
              onClick={this.handleHardRefresh}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 disabled:opacity-50 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${this.state.busyAction === 'hard-refresh' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {uiText(
                  locale,
                  '强制刷新获取最新版本',
                  'Hard refresh latest version',
                  '強制重新整理取得最新版本',
                )}
              </span>
            </button>

            <button
              type="button"
              data-testid="error-boundary-reset-build-btn"
              disabled={isBusy}
              onClick={this.handleResetBuild}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/25 disabled:opacity-50 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {uiText(
                  locale,
                  '重置为默认示例 BD',
                  'Reset to sample build',
                  '重設為預設範例 BD',
                )}
              </span>
            </button>

            {hasStorageFailure && emergencyCopyPobButton}

            <button
              type="button"
              data-testid="error-boundary-copy-btn"
              onClick={() => void this.handleCopySummary()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#343d59] bg-[#181f33] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#202944] transition cursor-pointer"
            >
              {this.state.copied ? (
                <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {this.state.copied
                  ? uiText(locale, '已复制报错摘要', 'Crash summary copied', '已複製報錯摘要')
                  : uiText(
                      locale,
                      '复制精简报错摘要',
                      'Copy crash summary',
                      '複製精簡報錯摘要',
                    )}
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
