import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, RefreshCw, Sparkles, X } from 'lucide-react';
import { uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  getLocalizedReleaseNotes,
  normalizeVersionString,
  refreshAppPreservingBuild,
  resolveModalChangelogEntries,
  type AvailableUpdate,
  type ChangelogEntry,
  type UpdateCheckFeedback,
} from '../utils/updateChecker';

interface UpdateNotesModalProps {
  open: boolean;
  update: AvailableUpdate | null;
  currentVersion: string;
  currentGitSha?: string;
  builtAt?: string;
  bundledEntries?: readonly ChangelogEntry[];
  checking?: boolean;
  checkFeedback?: UpdateCheckFeedback;
  locale?: import('@webpob/core').Locale;
  onCheckNow?: () => void | Promise<unknown>;
  onClose: () => void;
}

export function UpdateNotesModal({
  open,
  update,
  currentVersion,
  currentGitSha,
  builtAt,
  bundledEntries = [],
  checking = false,
  checkFeedback = 'idle',
  locale: localeProp,
  onCheckNow,
  onClose,
}: UpdateNotesModalProps) {
  const { locale: storeLocale, build } = useWebPobStore();
  const locale = localeProp ?? storeLocale;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !refreshing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, refreshing]);

  if (!open) return null;

  const isUpdateMode = update !== null;
  const normalizedCurrent = normalizeVersionString(update?.currentVersion ?? currentVersion);
  const rawBuiltAt = update?.builtAt || builtAt || '';
  const builtDate = (() => {
    if (!rawBuiltAt) return '';
    const d = new Date(rawBuiltAt);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  })();
  const entries = resolveModalChangelogEntries(normalizedCurrent, bundledEntries, update);

  const handleRefreshNow = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshFailed(false);
    const ok = await refreshAppPreservingBuild(build, locale);
    if (!ok) {
      setRefreshing(false);
      setRefreshFailed(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !refreshing) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-notes-modal-title"
      data-testid="update-notes-modal"
    >
      <div className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-xl bg-[#101420] border border-amber-500/45 shadow-2xl overflow-hidden text-zinc-100">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-[#252c40] bg-gradient-to-r from-amber-500/12 via-[#121827] to-[#121827] shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-amber-500/20 border border-amber-400/50 flex items-center justify-center text-amber-300 shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="update-notes-modal-title" className="text-sm font-bold text-amber-100">
                {isUpdateMode
                  ? uiText(locale, '发现 WebPoB 新版本', 'New WebPoB Version Available', '發現 WebPoB 新版本')
                  : uiText(locale, 'WebPoB 版本更新日志', 'WebPoB Release Notes', 'WebPoB 版本更新日誌')}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                {isUpdateMode ? (
                  <>
                    <span className="font-mono px-1.5 py-0.5 rounded bg-[#0a0d16] border border-[#2a3248] text-zinc-400">
                      v{update.currentVersion}
                      {update.isSameVersionHotfix && update.currentGitSha ? ` (${update.currentGitSha})` : ''}
                    </span>
                    <ArrowRight className="w-3 h-3 text-amber-400 shrink-0" />
                    <span
                      data-testid="update-latest-version-badge"
                      className="font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200"
                    >
                      v{update.latestVersion}
                      {update.isSameVersionHotfix && update.latestGitSha ? ` (${update.latestGitSha})` : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      data-testid="update-latest-version-badge"
                      className="font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200"
                    >
                      v{normalizedCurrent}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 leading-none">
                      {uiText(locale, '当前版本', 'Current', '目前版本')}
                    </span>
                    {currentGitSha && currentGitSha !== 'dev' && (
                      <span className="font-mono text-zinc-500">{currentGitSha}</span>
                    )}
                  </>
                )}
                {builtDate && <span className="text-zinc-500 font-mono">{builtDate}</span>}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={refreshing}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#1e2538] transition cursor-pointer disabled:opacity-50"
            aria-label={uiText(locale, '关闭', 'Close', '關閉')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 text-xs">
          {/* Release Notes */}
          <div className="space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              {isUpdateMode
                ? uiText(locale, '本次更新内容', "What's New", '本次更新內容')
                : uiText(locale, '近期版本更新', 'Recent Releases', '近期版本更新')}
            </div>

            {entries.length > 0 ? (
              <div className="space-y-2.5" data-testid="update-changelog-list">
                {entries.map((entry, idx) => {
                  const bullets = getLocalizedReleaseNotes(entry, locale);
                  if (bullets.length === 0) return null;
                  return (
                    <div
                      key={entry.version}
                      className="rounded-lg bg-[#0b0e17] border border-[#232b40] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-amber-200 text-xs">v{entry.version}</span>
                          {idx === 0 && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 leading-none">
                              {uiText(locale, '最新', 'Latest', '最新')}
                            </span>
                          )}
                        </div>
                        {entry.date && <span className="text-[10px] font-mono text-zinc-500">{entry.date}</span>}
                      </div>
                      <ul className="space-y-1.5 text-zinc-200 leading-relaxed">
                        {bullets.map((line, lineIdx) => (
                          <li key={lineIdx} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg bg-[#0b0e17] border border-[#232b40] p-3 text-zinc-300 leading-relaxed">
                {isUpdateMode
                  ? uiText(
                      locale,
                      '已发布最新改进与问题修复，刷新页面即可切换到最新版本。',
                      'New improvements and bug fixes are live. Refresh the page whenever ready to switch to the latest version.',
                      '已發布最新改進與問題修正，重新整理頁面即可切換至最新版本。',
                    )
                  : uiText(
                      locale,
                      '当前版本已包含最新改进与问题修复。',
                      'You are running the latest build with recent improvements and fixes.',
                      '目前版本已包含最新改進與問題修正。',
                    )}
              </div>
            )}
          </div>

          {refreshFailed && (
            <div
              role="alert"
              data-testid="update-refresh-save-failed"
              className="rounded-lg bg-rose-500/15 border border-rose-400/50 px-3 py-2 text-[11px] text-rose-200 leading-relaxed"
            >
              {uiText(
                locale,
                '已取消刷新：浏览器本地存储不可用或已满，无法确认草稿保存。请先复制分享链接或导出 PoB 码备份后再手动刷新。',
                'Refresh cancelled: browser storage is unavailable or full, so draft preservation could not be confirmed. Copy a share URL or export your PoB code first.',
                '已取消重新整理：瀏覽器本地儲存無法寫入或已滿，無法確認草稿已保存。請先複製分享連結或匯出 PoB 碼備份後再手動重新整理。',
              )}
            </div>
          )}

          {isUpdateMode ? (
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2.5 flex items-start gap-2 text-[11px] text-emerald-200/95 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                {uiText(
                  locale,
                  '刷新页面即可立即使用新版本（当前正在编辑的构筑会自动保留，不会丢失）。不会自动强制刷新，您也可以先继续编辑，随时再点右上角更新。',
                  'Refresh whenever you are ready to load the new version — your current build is preserved automatically. We will never auto-refresh or interrupt your work.',
                  '重新整理頁面即可立即使用新版本（目前正在編輯的流派會自動保留，不會遺失）。不會自動強制重新整理，您也可以先繼續編輯，隨時再點右上角更新。',
                )}
              </div>
            </div>
          ) : checkFeedback === 'up-to-date' ? (
            <div
              data-testid="update-check-feedback"
              className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center gap-2 text-[11px] text-emerald-200"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {uiText(
                  locale,
                  `当前已是最新版本 v${normalizedCurrent}，不会在后台自动刷新或打断编辑，随时可在此手动检查更新。`,
                  `You are up to date on v${normalizedCurrent}. WebPoB never probes or reloads in the background — check here manually anytime.`,
                  `目前已是最新版本 v${normalizedCurrent}，不會在背景自動重新整理或中斷編輯，隨時可在此手動檢查更新。`,
                )}
              </span>
            </div>
          ) : checkFeedback === 'error' ? (
            <div
              data-testid="update-check-feedback"
              className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200"
            >
              {uiText(
                locale,
                '暂时无法连接更新服务，请稍后重试。',
                'Could not reach the version check endpoint right now. Please try again later.',
                '暫時無法連線至更新服務，請稍後重試。',
              )}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[#252c40] bg-[#0c101a] shrink-0">
          {isUpdateMode ? (
            <>
              <span
                data-testid="update-autosave-hint"
                className="text-[11px] text-zinc-400 leading-snug min-w-0"
              >
                {uiText(
                  locale,
                  '当前编辑已自动保存在本地，刷新后自动恢复',
                  'Edits are auto-saved locally and preserved across refresh',
                  '目前編輯已自動儲存在本地，重新整理後自動恢復',
                )}
              </span>
              <div className="flex items-center justify-end gap-2 ml-auto shrink-0">
                <button
                  type="button"
                  data-testid="update-later-btn"
                  onClick={onClose}
                  disabled={refreshing}
                  className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#181e2f] hover:bg-[#232b42] border border-[#2d3650] transition cursor-pointer disabled:opacity-50"
                >
                  {uiText(locale, '稍后再说', 'Later', '稍後再說')}
                </button>
                <button
                  type="button"
                  data-testid="update-refresh-btn"
                  onClick={handleRefreshNow}
                  disabled={refreshing}
                  className="flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 transition cursor-pointer shadow-sm disabled:opacity-70"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>
                    {refreshing
                      ? uiText(locale, '正在刷新...', 'Refreshing...', '正在重新整理...')
                      : uiText(locale, '立即刷新更新', 'Refresh Now', '立即重新整理更新')}
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-end gap-2 ml-auto">
              {onCheckNow && (
                <button
                  type="button"
                  data-testid="update-check-now-btn"
                  onClick={() => void onCheckNow()}
                  disabled={checking}
                  className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 transition cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                  <span>
                    {checking
                      ? uiText(locale, '正在检查...', 'Checking...', '正在檢查...')
                      : uiText(locale, '检查更新', 'Check for Updates', '檢查更新')}
                  </span>
                </button>
              )}
              <button
                type="button"
                data-testid="update-close-btn"
                onClick={onClose}
                className="rounded-md px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-400 hover:bg-amber-300 transition cursor-pointer shadow-sm"
              >
                {uiText(locale, '知道了', 'Got it', '知道了')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
