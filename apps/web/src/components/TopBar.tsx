import { Suspense, useMemo, useState } from 'react';
import { Check, ChevronDown, Download, FileText, FolderOpen, Globe, Image as ImageIcon, Link2, Menu, MessageSquarePlus, PlusCircle, Redo2, RotateCcw, Search, Sparkles, Swords, Undo2, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import { getAvailableBloodlinesForTree, getClassesForGame, getTreeForGame, type BloodlineAscendancyDef } from '@webpob/data';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { useAppUpdateChecker } from '../utils/updateChecker';
import { GitHubStarButton } from './GitHubStarButton';

const BuildLibraryModal = lazyWithRetry(() =>
  import('./BuildLibraryModal').then((m) => ({ default: m.BuildLibraryModal })),
);
const FeedbackModal = lazyWithRetry(() =>
  import('./FeedbackModal').then((m) => ({ default: m.FeedbackModal })),
);
const UpdateNotesModal = lazyWithRetry(() =>
  import('./UpdateNotesModal').then((m) => ({ default: m.UpdateNotesModal })),
);

const LOCALE_OPTIONS: ReadonlyArray<{ id: Locale; shortLabel: string; label: string; sub: string }> = [
  { id: 'zh-CN', shortLabel: '简中', label: '简体中文', sub: '国服' },
  { id: 'zh-TW', shortLabel: '繁中', label: '繁體中文', sub: '國際服' },
  { id: 'en', shortLabel: 'EN', label: 'English', sub: 'Global' },
];

interface TopBarProps {
  onOpenCommandPalette?: () => void;
  onOpenLabs?: () => void;
}

const APP_VERSION = __APP_VERSION__;
const GIT_SHA = __GIT_SHA__;
const BUILT_AT = __BUILT_AT__;
const BUILD_DATE = (() => {
  const d = new Date(BUILT_AT);
  return Number.isNaN(d.getTime()) ? BUILT_AT : d.toISOString().slice(0, 10);
})();

export function TopBar({ onOpenCommandPalette, onOpenLabs }: TopBarProps = {}) {
  const {
    locale,
    experiments,
    build,
    calc,
    calcReady,
    dataLoading,
    treeRevision,
    canUndo,
    canRedo,
    undo,
    redo,
    setLocale,
    switchGame,
    setBuildMeta,
    loadSampleBuild,
    createNewBuild,
  } = useWebPobStore();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const availableUpdate = useAppUpdateChecker({
    currentVersion: APP_VERSION,
    currentGitSha: GIT_SHA,
  });
  const currentLocaleOption = LOCALE_OPTIONS.find((o) => o.id === locale) ?? LOCALE_OPTIONS[0]!;

  const classes = getClassesForGame(build.game);
  const currentClass = classes.find((c) => c.id === build.classId) ?? classes[0]!;
  const currentAsc = currentClass.ascendancies.find((a) => a.id === build.ascendancyId);
  const availableBloodlines = useMemo(
    () =>
      build.game === 'poe1'
        ? getAvailableBloodlinesForTree(getTreeForGame('poe1', build.tree.treeVersion))
        : [],
    [build.game, build.tree.treeVersion, treeRevision],
  );
  const activeBloodlines = useMemo(
    () => availableBloodlines.filter((b) => b.group === 'bloodline'),
    [availableBloodlines],
  );
  const wildwoodBloodlines = useMemo(
    () => availableBloodlines.filter((b) => b.group === 'wildwood'),
    [availableBloodlines],
  );
  const bloodlineLabel = (b: BloodlineAscendancyDef) =>
    locale === 'zh-TW' ? b.nameZhTw : localizeText(b.name, locale);

  const handleCopyShareUrl = async () => {
    try {
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      const code = encodeBuildToPobCode(build);
      const url = `${window.location.origin}${window.location.pathname}#pob=${code}`;
      window.history.replaceState(null, '', `#pob=${code}`);
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyMarkdown = async () => {
    if (!calcReady || dataLoading) return;
    try {
      const [{ encodeBuildToPobCode }, { buildSummaryToMarkdown }] = await Promise.all([
        import('@webpob/codec'),
        import('../utils/exportBuildCard'),
      ]);
      const current = useWebPobStore.getState();
      if (current.build !== build || current.calc !== calc || !current.calcReady || current.dataLoading) return;
      const code = encodeBuildToPobCode(build);
      const url = `${window.location.origin}${window.location.pathname}#pob=${code}`;
      const md = buildSummaryToMarkdown(build, calc, locale, url);
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
    setCardMenuOpen(false);
    setMobileMenuOpen(false);
  };

  const handleDownloadPng = async () => {
    if (!calcReady || dataLoading) return;
    const { downloadBuildSummaryPng } = await import('../utils/exportBuildCard');
    const current = useWebPobStore.getState();
    if (current.build !== build || current.calc !== calc || !current.calcReady || current.dataLoading) return;
    downloadBuildSummaryPng(build, calc, locale);
  };

  const betaBadge = Object.values(experiments).some(Boolean) ? (
    <button data-testid="active-experiments-badge" type="button" onClick={onOpenLabs}
      title={uiText(locale, '实验功能 (Beta)', 'Experimental Labs')}
      className="shrink-0 rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">Beta</button>
  ) : null;
  return (
    <header className="h-12 md:h-14 shrink-0 border-b border-[#252b3d] bg-[#10131c] px-2.5 md:px-3 xl:px-4 flex items-center justify-between gap-2 md:gap-2.5 select-none relative z-30">
      {/* Mobile Compact Header (< md) */}
      <div className="flex md:hidden items-center justify-between gap-2 w-full min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="h-7 w-7 rounded-md bg-gradient-to-br from-amber-500/30 to-amber-900/50 border border-amber-500/50 flex items-center justify-center text-amber-300 shadow-inner shrink-0">
            <Swords className="w-3.5 h-3.5" />
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="min-w-0 flex-1 flex items-center gap-1.5 rounded-md bg-[#0a0c12] hover:bg-[#141824] border border-[#252b3d] px-2 py-1 text-left cursor-pointer"
            title={uiText(locale, '点击编辑 BD 信息或展开菜单', 'Tap to edit build info or open menu')}
          >
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 leading-none ${
                build.game === 'poe2'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/35'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
              }`}
            >
              {build.game === 'poe2' ? 'PoE2' : 'PoE1'}
            </span>
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {localizeText(currentAsc?.name ?? currentClass.name, locale)}
            </span>
            <span className="text-[11px] font-mono text-zinc-400 shrink-0">
              Lv.{build.level}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {betaBadge}
          <button
            type="button"
            data-testid="mobile-topbar-feedback-btn"
            onClick={() => setFeedbackOpen(true)}
            title={uiText(locale, '问题反馈与建议（免登录直提，支持贴图）', 'Feedback & Bug Report', '問題回饋與建議（免登入直提，支援貼圖）')}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 border border-emerald-300/80 shadow-[0_0_10px_rgba(52,211,153,0.28)] transition cursor-pointer whitespace-nowrap"
            aria-label={uiText(locale, '问题反馈', 'Feedback', '問題回饋')}
          >
            <MessageSquarePlus className="w-3 h-3 shrink-0" />
            <span>{uiText(locale, '反馈', 'Bug', '回饋')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyShareUrl()}
            title={uiText(locale, '复制直达分享链接', 'Copy Shareable URL')}
            className="p-1.5 rounded text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 transition cursor-pointer"
            aria-label={uiText(locale, '分享链接', 'Share build URL')}
          >
            {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Link2 className="w-3.5 h-3.5" />}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setLangMenuOpen((v) => !v)}
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 transition cursor-pointer whitespace-nowrap"
              aria-label="Toggle language"
              aria-expanded={langMenuOpen}
            >
              <Globe className="w-3 h-3" />
              <span>{currentLocaleOption.shortLabel}</span>
              <ChevronDown className="w-2.5 h-2.5 opacity-75" />
            </button>
            {langMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setLangMenuOpen(false)} />
                <div className="absolute right-0 top-8 z-50 w-40 rounded-md bg-[#121623] border border-[#2d3650] shadow-2xl p-1 space-y-0.5 text-xs">
                  {LOCALE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setLocale(opt.id);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left cursor-pointer ${
                        locale === opt.id
                          ? 'bg-amber-500/20 text-amber-200 font-semibold'
                          : 'text-zinc-200 hover:bg-[#1d2438]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="text-[10px] text-zinc-400">{opt.sub}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {availableUpdate && (
            <button
              type="button"
              data-testid="mobile-update-btn"
              onClick={() => setUpdateModalOpen(true)}
              title={uiText(
                locale,
                `发现新版本 v${availableUpdate.latestVersion}，点击查看更新内容`,
                `New version v${availableUpdate.latestVersion} available — tap to view changes`,
                `發現新版本 v${availableUpdate.latestVersion}，點擊查看更新內容`,
              )}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/75 shadow-[0_0_10px_rgba(245,158,11,0.28)] transition cursor-pointer whitespace-nowrap"
              aria-label={uiText(locale, '发现新版本，查看更新内容', 'New version available, view release notes', '發現新版本，查看更新內容')}
            >
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" />
              </span>
              <span>{uiText(locale, '更新', 'New', '更新')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`p-1.5 rounded border transition cursor-pointer ${
              mobileMenuOpen
                ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                : 'bg-[#1a1f2e] border-[#2c3348] text-zinc-200 hover:bg-[#242b3f]'
            }`}
            aria-label={uiText(locale, '打开菜单', 'Open menu')}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Slide-Down Sheet (< md) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 top-12 z-40 md:hidden flex flex-col">
          <div className="relative z-10 bg-[#10131c] border-b border-[#2a3147] shadow-2xl p-3 space-y-3 max-h-[calc(100dvh-3rem)] overflow-y-auto">
            <button type="button" data-testid="mobile-labs-btn" onClick={() => { setMobileMenuOpen(false); onOpenLabs?.(); }} className="text-xs text-amber-200 rounded border border-zinc-700 px-3 py-2">
              {uiText(locale, '实验功能 (Beta)', 'Experimental Labs')}
            </button>
            {/* Game Toggle + Undo/Redo */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center rounded-md bg-[#0a0c12] p-0.5 border border-[#252b3d]">
                <button
                  type="button"
                  onClick={() => switchGame('poe1')}
                  className={`px-3 py-1 text-xs font-semibold rounded transition cursor-pointer ${
                    build.game === 'poe1'
                      ? 'bg-amber-600/25 text-amber-200 border border-amber-500/40'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  PoE 1
                </button>
                <button
                  type="button"
                  onClick={() => switchGame('poe2')}
                  className={`px-3 py-1 text-xs font-semibold rounded transition cursor-pointer ${
                    build.game === 'poe2'
                      ? 'bg-sky-600/25 text-sky-200 border border-sky-500/40'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  PoE 2
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="flex items-center rounded bg-[#0a0c12] p-0.5 border border-[#252b3d]">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={undo}
                    className="p-1.5 rounded text-zinc-300 hover:bg-[#1a1f2e] disabled:opacity-35 cursor-pointer"
                    aria-label="Undo"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={redo}
                    className="p-1.5 rounded text-zinc-300 hover:bg-[#1a1f2e] disabled:opacity-35 cursor-pointer"
                    aria-label="Redo"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Build Meta Editors */}
            <div className="space-y-2 rounded-md bg-[#0b0e15] border border-[#22283a] p-2.5">
              <input
                type="text"
                value={build.name}
                onChange={(e) => setBuildMeta({ name: e.target.value })}
                className="pob-input rounded px-2.5 py-1.5 text-xs font-medium w-full"
                aria-label="Build Name"
              />
              <div className="grid grid-cols-12 gap-1.5">
                <select
                  value={build.classId}
                  onChange={(e) => setBuildMeta({ classId: e.target.value })}
                  className="col-span-5 pob-input rounded px-2 py-1.5 text-xs"
                  aria-label={t(locale, 'topbar.class')}
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {localizeText(c.name, locale)}
                    </option>
                  ))}
                </select>
                <select
                  value={build.ascendancyId}
                  onChange={(e) => setBuildMeta({ ascendancyId: e.target.value })}
                  className="col-span-5 pob-input rounded px-2 py-1.5 text-xs"
                  aria-label={t(locale, 'topbar.ascendancy')}
                >
                  <option value="">{t(locale, 'topbar.none')}</option>
                  {currentClass.ascendancies.map((a) => (
                    <option key={a.id} value={a.id}>
                      {localizeText(a.name, locale)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={build.level}
                  onChange={(e) =>
                    setBuildMeta({ level: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
                  }
                  className="col-span-2 pob-input rounded px-1.5 py-1.5 text-xs text-center font-mono"
                  aria-label={t(locale, 'topbar.level')}
                />
              </div>

              {build.game === 'poe1' && availableBloodlines.length > 0 && (
                <div className="flex items-center gap-2 pt-0.5 text-xs">
                  <span className="text-rose-300/90 shrink-0">{t(locale, 'topbar.bloodline')}</span>
                  <select
                    data-testid="mobile-bloodline-ascendancy-select"
                    value={build.secondaryAscendancyId ?? ''}
                    onChange={(e) => setBuildMeta({ secondaryAscendancyId: e.target.value })}
                    className={`flex-1 min-w-0 pob-input rounded px-2 py-1.5 text-xs ${
                      build.secondaryAscendancyId ? 'border-rose-500/50 text-rose-200' : ''
                    }`}
                    aria-label={t(locale, 'topbar.bloodline')}
                  >
                    <option value="">{t(locale, 'topbar.none')}</option>
                    {activeBloodlines.length > 0 && (
                      <optgroup label={uiText(locale, '血脉升华', 'Bloodlines', '血脈昇華')}>
                        {activeBloodlines.map((b) => (
                          <option key={b.id} value={b.id}>
                            {bloodlineLabel(b)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {wildwoodBloodlines.length > 0 && (
                      <optgroup label={uiText(locale, '荒林次升华', 'Wildwood', '荒林次昇華')}>
                        {wildwoodBloodlines.map((b) => (
                          <option key={b.id} value={b.id}>
                            {bloodlineLabel(b)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              )}

              {build.game === 'poe2' && (
                <div className="flex items-center justify-between pt-0.5 text-xs">
                  <span className="text-zinc-400">{t(locale, 'topbar.weaponSet')}</span>
                  <div className="flex items-center gap-1 bg-[#0a0c12] p-0.5 rounded border border-[#252b3d]">
                    <button
                      type="button"
                      onClick={() => setBuildMeta({ activeWeaponSet: 1 })}
                      className={`px-3 py-0.5 text-xs rounded font-semibold cursor-pointer ${
                        build.activeWeaponSet === 1
                          ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                          : 'text-zinc-400'
                      }`}
                    >
                      Set I
                    </button>
                    <button
                      type="button"
                      onClick={() => setBuildMeta({ activeWeaponSet: 2 })}
                      className={`px-3 py-0.5 text-xs rounded font-semibold cursor-pointer ${
                        build.activeWeaponSet === 2
                          ? 'bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/40'
                          : 'text-zinc-400'
                      }`}
                    >
                      Set II
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions Grid */}
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setLibraryOpen(true);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-200 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">{uiText(locale, '本地 BD 库', 'Saved Builds')}</span>
              </button>
              {onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenCommandPalette();
                  }}
                  className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-200 cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="truncate">{uiText(locale, '快速搜索', 'Command Search')}</span>
                </button>
              )}
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => {
                  void handleDownloadPng();
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-amber-200 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiText(locale, '导出 PNG 卡片', 'Export PNG Card')}</span>
              </button>
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => void handleCopyMarkdown()}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-sky-200 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiText(locale, '复制 MD 摘要', 'Copy Markdown')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  loadSampleBuild(build.game);
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-300 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t(locale, 'topbar.resetSample')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  createNewBuild(build.game);
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-300 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t(locale, 'topbar.newBuild')}</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="mobile-feedback-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                setFeedbackOpen(true);
              }}
              className="w-full flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{uiText(locale, '问题反馈 / 建议', 'Feedback / Report Bug', '問題回饋 / 建議')}</span>
            </button>

            <GitHubStarButton
              locale={locale}
              variant="mobile"
              onClick={() => setMobileMenuOpen(false)}
            />

            {/* Version footer — mobile bug-report info */}
            <div
              className="pt-2 mt-1 border-t border-[#22283a] flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono text-zinc-500"
              title={`WebPoB v${APP_VERSION} (${GIT_SHA}) · ${BUILT_AT}`}
            >
              <span className="truncate">
                {t(locale, 'app.title')} v{APP_VERSION} · {GIT_SHA}
              </span>
              <span className="shrink-0">
                {uiText(locale, '构建', 'Build')} {BUILD_DATE}
              </span>
            </div>
          </div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Desktop Header (md+) */}
      <div className="hidden md:flex items-center justify-between gap-2 xl:gap-2.5 w-full min-w-0">
      {betaBadge}
      {/* Left: Brand & Game Selector */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
          <div className="h-7 w-7 xl:h-8 xl:w-8 rounded-md bg-gradient-to-br from-amber-500/30 to-amber-900/50 border border-amber-500/50 flex items-center justify-center text-amber-300 shadow-inner shrink-0">
            <Swords className="w-4 h-4" />
          </div>
          <div className="whitespace-nowrap flex items-center gap-1">
            <div>
              <div className="text-sm font-bold tracking-wide text-amber-200 leading-tight">
                {t(locale, 'app.title')}
              </div>
              <div className="text-[10px] text-zinc-400 leading-tight hidden 2xl:block">
                {t(locale, 'app.subtitle')}
              </div>
            </div>
            <span
              className="hidden 2xl:inline text-[10px] font-mono text-zinc-500 leading-none self-start mt-0.5"
              title={`WebPoB v${APP_VERSION} (${GIT_SHA}) · ${BUILT_AT}`}
            >
              v{APP_VERSION}
            </span>
          </div>
        </div>

        {/* PoE 1 / PoE 2 Dual-Game Toggle */}
        <div className="flex items-center rounded-md bg-[#0a0c12] p-0.5 border border-[#252b3d] shrink-0">
          <button
            type="button"
            onClick={() => switchGame('poe1')}
            className={`px-2 xl:px-2.5 py-1 text-xs font-semibold rounded transition cursor-pointer whitespace-nowrap ${
              build.game === 'poe1'
                ? 'bg-amber-600/25 text-amber-200 border border-amber-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {uiText(locale, 'PoE 1', 'PoE 1')}
          </button>
          <button
            type="button"
            onClick={() => switchGame('poe2')}
            className={`px-2 xl:px-2.5 py-1 text-xs font-semibold rounded transition cursor-pointer whitespace-nowrap ${
              build.game === 'poe2'
                ? 'bg-sky-600/25 text-sky-200 border border-sky-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {uiText(locale, 'PoE 2', 'PoE 2')}
          </button>
        </div>
      </div>

      {/* Center: Build Meta (Name, Class, Ascendancy, Level, PoE 2 Weapon Set) */}
      <div
        data-testid="topbar-build-meta"
        className="flex-1 flex items-center gap-1.5 xl:gap-2 overflow-x-auto min-w-0"
      >
        <input
          type="text"
          data-testid="topbar-build-name"
          value={build.name}
          onChange={(e) => setBuildMeta({ name: e.target.value })}
          className="pob-input rounded px-2 py-1 text-xs font-medium min-w-[60px] max-w-[164px] 2xl:max-w-[196px] flex-1"
          aria-label="Build Name"
        />

        <div className="flex items-center gap-1 text-xs shrink-0 whitespace-nowrap">
          <span className="text-zinc-400 shrink-0">{t(locale, 'topbar.class')}</span>
          <select
            data-testid="topbar-class-select"
            value={build.classId}
            onChange={(e) => setBuildMeta({ classId: e.target.value })}
            className="pob-input rounded px-1.5 2xl:px-2 py-1 text-xs shrink-0"
            aria-label={t(locale, 'topbar.class')}
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {localizeText(c.name, locale)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 text-xs shrink-0 whitespace-nowrap">
          <span className="text-zinc-400 shrink-0">{t(locale, 'topbar.ascendancy')}</span>
          <select
            data-testid="topbar-ascendancy-select"
            value={build.ascendancyId}
            onChange={(e) => setBuildMeta({ ascendancyId: e.target.value })}
            className="pob-input rounded px-1.5 2xl:px-2 py-1 text-xs shrink-0"
            aria-label={t(locale, 'topbar.ascendancy')}
          >
            <option value="">{t(locale, 'topbar.none')}</option>
            {currentClass.ascendancies.map((a) => (
              <option key={a.id} value={a.id}>
                {localizeText(a.name, locale)}
              </option>
            ))}
          </select>
        </div>

        {build.game === 'poe1' && availableBloodlines.length > 0 && (
          <div className="flex items-center gap-1 text-xs shrink-0 whitespace-nowrap">
            <span className="text-rose-300/90 shrink-0">{t(locale, 'topbar.bloodline')}</span>
            <select
              data-testid="bloodline-ascendancy-select"
              value={build.secondaryAscendancyId ?? ''}
              onChange={(e) => setBuildMeta({ secondaryAscendancyId: e.target.value })}
              className={`pob-input rounded px-1.5 2xl:px-2 py-1 text-xs shrink-0 max-w-[108px] 2xl:max-w-[132px] ${
                build.secondaryAscendancyId ? 'border-rose-500/50 text-rose-200' : ''
              }`}
              aria-label={t(locale, 'topbar.bloodline')}
            >
              <option value="">{t(locale, 'topbar.none')}</option>
              {activeBloodlines.length > 0 && (
                <optgroup label={uiText(locale, '血脉升华', 'Bloodlines', '血脈昇華')}>
                  {activeBloodlines.map((b) => (
                    <option key={b.id} value={b.id}>
                      {bloodlineLabel(b)}
                    </option>
                  ))}
                </optgroup>
              )}
              {wildwoodBloodlines.length > 0 && (
                <optgroup label={uiText(locale, '荒林次升华', 'Wildwood', '荒林次昇華')}>
                  {wildwoodBloodlines.map((b) => (
                    <option key={b.id} value={b.id}>
                      {bloodlineLabel(b)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )}

        <div className="flex items-center gap-1 text-xs shrink-0 whitespace-nowrap">
          <span className="text-zinc-400 shrink-0">{t(locale, 'topbar.level')}</span>
          <input
            type="number"
            min={1}
            max={100}
            value={build.level}
            onChange={(e) =>
              setBuildMeta({ level: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
            }
            className="pob-input rounded px-1.5 py-1 text-xs w-12 xl:w-14 text-center shrink-0"
          />
        </div>

        {build.game === 'poe2' && (
          <div className="flex items-center gap-1 bg-[#0a0c12] p-0.5 rounded border border-[#252b3d] shrink-0 whitespace-nowrap">
            <span className="text-[11px] text-zinc-400 px-1">{t(locale, 'topbar.weaponSet')}</span>
            <button
              type="button"
              onClick={() => setBuildMeta({ activeWeaponSet: 1 })}
              className={`px-2 py-0.5 text-xs rounded font-semibold cursor-pointer ${
                build.activeWeaponSet === 1
                  ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              I
            </button>
            <button
              type="button"
              onClick={() => setBuildMeta({ activeWeaponSet: 2 })}
              className={`px-2 py-0.5 text-xs rounded font-semibold cursor-pointer ${
                build.activeWeaponSet === 2
                  ? 'bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              II
            </button>
          </div>
        )}
      </div>

      {/* Right: Actions & Bilingual Language Switch */}
      <div className="flex items-center gap-1 xl:gap-1.5 shrink-0 whitespace-nowrap">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title={uiText(locale, '打开命令面板 (Ctrl/Cmd+K)', 'Open Command Palette (Ctrl/Cmd+K)')}
            className="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-zinc-300 bg-[#0a0c12] hover:bg-[#171d2b] border border-[#2c3348] hover:border-amber-500/40 transition cursor-pointer shrink-0"
          >
            <Search className="w-3.5 h-3.5 text-amber-300" />
            <span className="hidden 2xl:inline">{uiText(locale, '搜索', 'Search')}</span>
            <kbd className="hidden 2xl:inline rounded border border-[#333c55] bg-[#121724] px-1 py-0.5 text-[9px] font-mono text-zinc-400 leading-none">
              {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>
        )}
        <div className="flex items-center rounded bg-[#0a0c12] p-0.5 border border-[#252b3d]">
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title={uiText(locale, '撤销 (Ctrl/Cmd+Z)', 'Undo (Ctrl/Cmd+Z)')}
            className="p-1 rounded text-zinc-300 hover:bg-[#1a1f2e] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title={uiText(locale, '重做 (Ctrl/Cmd+Y)', 'Redo (Ctrl/Cmd+Y)')}
            className="p-1 rounded text-zinc-300 hover:bg-[#1a1f2e] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => setLibraryOpen(true)}
          title={uiText(locale, '本地 BD 库', 'Saved Builds')}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-200 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] transition cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
          <span className="hidden 2xl:inline">{uiText(locale, 'BD库', 'Builds')}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleCopyShareUrl()}
          title={uiText(locale, '复制直达分享链接 (#pob=...)', 'Copy Shareable URL (#pob=...)')}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 transition cursor-pointer"
        >
          {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Link2 className="w-3.5 h-3.5" />}
          <span className="hidden 2xl:inline">
            {copiedUrl
              ? uiText(locale, '已复制', 'Copied')
              : uiText(locale, '分享', 'Share')}
          </span>
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setCardMenuOpen((v) => !v)}
            title={uiText(locale, '导出 PNG 构筑卡片 / Markdown 摘要', 'Export Build Card (PNG / Markdown)')}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 transition cursor-pointer"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <ImageIcon className="w-3.5 h-3.5" />}
            <span className="hidden 2xl:inline">
              {copiedMd
                ? uiText(locale, '已复制MD', 'Copied MD')
                : uiText(locale, '卡片', 'Card')}
            </span>
          </button>
          {cardMenuOpen && (
            <div className="absolute right-0 top-9 z-50 w-52 rounded-md bg-[#121623] border border-[#2d3650] shadow-2xl p-1.5 space-y-1 text-xs">
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => {
                  void handleDownloadPng();
                  setCardMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[#1d2438] text-amber-200 cursor-pointer text-left"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                {uiText(locale, '下载 PNG 构筑卡片', 'Download PNG Card')}
              </button>
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => void handleCopyMarkdown()}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-[#1d2438] text-sky-200 cursor-pointer text-left"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                {uiText(locale, '复制 Markdown 摘要', 'Copy Markdown Summary')}
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => loadSampleBuild(build.game)}
          title={t(locale, 'topbar.resetSample')}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-300 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] transition cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">{t(locale, 'topbar.resetSample')}</span>
        </button>
        <button
          type="button"
          onClick={() => createNewBuild(build.game)}
          title={t(locale, 'topbar.newBuild')}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-300 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] transition cursor-pointer"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          <span className="hidden 2xl:inline">{t(locale, 'topbar.newBuild')}</span>
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setLangMenuOpen((v) => !v)}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 transition cursor-pointer whitespace-nowrap"
            aria-label="Language switcher"
            aria-expanded={langMenuOpen}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{currentLocaleOption.shortLabel}</span>
            <ChevronDown className="w-3 h-3 opacity-75" />
          </button>
          {langMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setLangMenuOpen(false)} />
              <div className="absolute right-0 top-9 z-50 w-44 rounded-md bg-[#121623] border border-[#2d3650] shadow-2xl p-1 space-y-0.5 text-xs">
                {LOCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLocale(opt.id);
                      setLangMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left cursor-pointer ${
                      locale === opt.id
                        ? 'bg-amber-500/20 text-amber-200 font-semibold'
                        : 'text-zinc-200 hover:bg-[#1d2438]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {locale === opt.id ? <Check className="w-3 h-3 text-amber-300" /> : <span className="w-3" />}
                      {opt.label}
                    </span>
                    <span className="text-[10px] text-zinc-400">{opt.sub}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="topbar-feedback-btn"
          onClick={() => setFeedbackOpen(true)}
          title={uiText(locale, '问题反馈与建议（免登录直提，支持贴图）', 'Feedback & Bug Report (no login, screenshot paste)', '問題回饋與建議（免登入直提，支援貼圖）')}
          className="flex items-center gap-1 rounded-md px-2 xl:px-2.5 py-1 text-xs font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 border border-emerald-300/80 shadow-[0_0_12px_rgba(52,211,153,0.35)] transition cursor-pointer whitespace-nowrap"
        >
          <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden 2xl:inline">{uiText(locale, '问题反馈', 'Feedback', '問題回饋')}</span>
          <span className="2xl:hidden">{uiText(locale, '反馈', 'Bug', '回饋')}</span>
        </button>

        <GitHubStarButton locale={locale} />

        {availableUpdate && (
          <button
            type="button"
            data-testid="topbar-update-btn"
            onClick={() => setUpdateModalOpen(true)}
            title={uiText(
              locale,
              `发现新版本 v${availableUpdate.latestVersion}，点击查看更新内容与刷新`,
              `New version v${availableUpdate.latestVersion} available — click to view changes`,
              `發現新版本 v${availableUpdate.latestVersion}，點擊查看更新內容與重新整理`,
            )}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-amber-100 bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/80 shadow-[0_0_14px_rgba(245,158,11,0.3)] transition cursor-pointer whitespace-nowrap"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-400" />
            </span>
            <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>
              {uiText(locale, '有更新', 'Update', '有更新')}
              <span className="hidden xl:inline font-mono ml-1 text-amber-200">
                v{availableUpdate.latestVersion}
              </span>
            </span>
          </button>
        )}
      </div>
      </div>
      {libraryOpen && (
        <Suspense fallback={null}>
          <BuildLibraryModal open={libraryOpen} onClose={() => setLibraryOpen(false)} />
        </Suspense>
      )}
      {feedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackModal
            open={feedbackOpen}
            onClose={() => setFeedbackOpen(false)}
            appVersion={APP_VERSION}
            gitSha={GIT_SHA}
          />
        </Suspense>
      )}
      {updateModalOpen && availableUpdate && (
        <Suspense fallback={null}>
          <UpdateNotesModal
            open={updateModalOpen}
            update={availableUpdate}
            onClose={() => setUpdateModalOpen(false)}
          />
        </Suspense>
      )}
    </header>
  );
}
