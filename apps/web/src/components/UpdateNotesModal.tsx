import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, RefreshCw, Sparkles, X } from 'lucide-react';
import { uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  getLocalizedReleaseNotes,
  refreshAppPreservingBuild,
  type AvailableUpdate,
} from '../utils/updateChecker';

interface UpdateNotesModalProps {
  open: boolean;
  update: AvailableUpdate;
  onClose: () => void;
}

export function UpdateNotesModal({ open, update, onClose }: UpdateNotesModalProps) {
  const { locale, build } = useWebPobStore();
  const [refreshing, setRefreshing] = useState(false);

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

  const builtDate = (() => {
    if (!update.builtAt) return '';
    const d = new Date(update.builtAt);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  })();

  const handleRefreshNow = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await refreshAppPreservingBuild(build, locale);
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
                {uiText(locale, '发现 WebPoB 新版本', 'New WebPoB Version Available', '發現 WebPoB 新版本')}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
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
              {uiText(locale, '本次更新内容', "What's New", '本次更新內容')}
            </div>

            {update.entries.length > 0 ? (
              <div className="space-y-2.5" data-testid="update-changelog-list">
                {update.entries.map((entry, idx) => {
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
                {uiText(
                  locale,
                  '已发布最新改进与问题修复，刷新页面即可切换到最新版本。',
                  'New improvements and bug fixes are live. Refresh the page whenever ready to switch to the latest version.',
                  '已發布最新改進與問題修正，重新整理頁面即可切換至最新版本。',
                )}
              </div>
            )}
          </div>

          {/* Non-intrusive refresh reassurance */}
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2.5 flex items-start gap-2 text-[11px] text-emerald-200/95 leading-relaxed">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              {uiText(
                locale,
                '刷新页面即可立即使用新版本（当前正在编辑的构筑会自动保留，不会丢失）。不会自动强制刷新，您也可以先继续编辑，随时再点右上角更新。',
                'Refresh whenever you are ready to load the new version — your current build is preserved automatically. We will never auto-refresh or interrupt your work.',
                '重新整理頁面即可立即使用新版本（目前正在編輯的構築會自動保留，不會遺失）。不會自動強制重新整理，您也可以先繼續編輯，隨時再點右上角更新。',
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[#252c40] bg-[#0c101a] shrink-0">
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
            onClick={() => void handleRefreshNow()}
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
      </div>
    </div>
  );
}
