import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw, RotateCcw } from 'lucide-react';
import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  forceHardRefreshApp,
  formatCompactCrashSummary,
  isChunkLoadError,
} from '../utils/lazyWithRetry';

export interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'panel' | 'root' | 'workspace';
  locale?: Locale;
  activeTab?: string;
  game?: string;
  buildName?: string;
  resetKeys?: readonly unknown[];
  onResetBuild?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
  retryEpoch: number;
  copied: boolean;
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
  state: ErrorBoundaryState = {
    error: null,
    retryEpoch: 0,
    copied: false,
  };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return {
      error: error instanceof Error ? error : new Error(String(error ?? 'Unknown error')),
      copied: false,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[WebPoB ErrorBoundary:${this.props.scope ?? 'panel'}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && resetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState({ error: null, copied: false });
    }
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      error: null,
      retryEpoch: prev.retryEpoch + 1,
      copied: false,
    }));
  };

  private handleHardRefresh = () => {
    void forceHardRefreshApp();
  };

  private handleResetBuild = () => {
    if (this.props.onResetBuild) {
      try {
        this.props.onResetBuild();
      } catch (err) {
        console.warn('[WebPoB] onResetBuild failed, clearing persisted state:', err);
      }
    } else if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('webpob_state_v1');
      } catch {
        // ignore storage errors
      }
      window.location.reload();
      return;
    }
    this.setState((prev) => ({
      error: null,
      retryEpoch: prev.retryEpoch + 1,
      copied: false,
    }));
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
    const isChunkErr = isChunkLoadError(this.state.error);
    const summary = formatCompactCrashSummary({
      error: this.state.error,
      scope,
      tab: this.props.activeTab,
      game: this.props.game,
      buildName: this.props.buildName,
    });

    const title = isChunkErr
      ? uiText(
          locale,
          '面板资源加载失败（可能刚发布新版本或网络波动）',
          'Failed to load panel resources (new version deployed or network hiccup)',
          '面板資源載入失敗（可能剛發布新版本或網路波動）',
        )
      : scope === 'root'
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

    const hint = isChunkErr
      ? uiText(
          locale,
          '顶部栏与其它页面仍可正常切换。点击下方“重试加载”或“强制刷新获取最新版本”即可恢复。',
          'Navigation remains available. Click "Retry panel" or "Hard refresh latest version" below to recover.',
          '頂部欄與其他分頁仍可正常切換。點擊下方「重試載入」或「強制重新整理取得最新版本」即可恢復。',
        )
      : uiText(
          locale,
          '如果是导入了特殊/损坏的第三方 BD 导致的异常，可点击“重置为默认示例 BD”一键恢复，或复制精简报错摘要反馈排查。',
          'If triggered by a corrupted or non-standard imported build, click "Reset to sample build" to recover, or copy the compact crash summary for bug reports.',
          '如果是匯入了特殊/損毀的第三方 BD 導致異常，可點擊「重設為預設範例 BD」一鍵恢復，或複製精簡報錯摘要回報排查。',
        );

    const outerClass =
      scope === 'root'
        ? 'min-h-[100dvh] w-full flex items-center justify-center bg-[#0b0d12] text-zinc-100 p-4'
        : 'h-full w-full flex items-center justify-center bg-[#0b0d12] text-zinc-100 p-3 sm:p-6 overflow-y-auto';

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

          <div className="flex flex-wrap gap-2 min-w-0">
            <button
              type="button"
              data-testid="error-boundary-retry-btn"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {uiText(locale, '重试加载当前面板', 'Retry panel', '重試載入目前面板')}
              </span>
            </button>

            <button
              type="button"
              data-testid="error-boundary-hard-refresh-btn"
              onClick={this.handleHardRefresh}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/25 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
              onClick={this.handleResetBuild}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/25 transition cursor-pointer"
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
