import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, FileText, Loader2, Monitor, Smartphone, X } from 'lucide-react';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  buildSummaryToMarkdown,
  renderBuildCardCanvas,
  type BuildCardLayout,
} from '../utils/exportBuildCard';
import { containDialog } from '../utils/experienceDialog';

interface BuildCardModalProps {
  open: boolean;
  onClose: () => void;
  build: Build;
  calc: CalcOutput;
  locale: Locale;
}

export function BuildCardModal({ open, onClose, build, calc, locale }: BuildCardModalProps) {
  const [layout, setLayout] = useState<BuildCardLayout>('landscape');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [copiedImg, setCopiedImg] = useState<'idle' | 'ok' | 'unsupported'>('idle');
  const [copiedMd, setCopiedMd] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const copyImgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyMdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyImgTimerRef.current) clearTimeout(copyImgTimerRef.current);
      if (copyMdTimerRef.current) clearTimeout(copyMdTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open || !dialogRef.current) return;
    return containDialog(dialogRef.current, onClose);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRendering(true);
    setCopiedImg('idle');

    void renderBuildCardCanvas(build, calc, locale, { layout })
      .then((canvas) => {
        if (cancelled) return;
        canvasRef.current = canvas;
        if (!canvas) {
          setPreviewUrl(null);
          return;
        }
        try {
          setPreviewUrl(canvas.toDataURL('image/png'));
        } catch {
          setPreviewUrl(null);
        }
      })
      .catch(() => {
        if (cancelled) return;
        canvasRef.current = null;
        setPreviewUrl(null);
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, build, calc, locale, layout]);

  if (!open) return null;

  const scheduleCopiedImgReset = (ms: number) => {
    if (copyImgTimerRef.current) clearTimeout(copyImgTimerRef.current);
    copyImgTimerRef.current = setTimeout(() => setCopiedImg('idle'), ms);
  };

  const handleDownload = () => {
    if (!previewUrl) return;
    const link = document.createElement('a');
    const safeName =
      (build.name || '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 40) || 'WebPoB_Build';
    link.download = `WebPoB_${safeName}${layout === 'portrait' ? '_portrait' : ''}.png`;
    link.href = previewUrl;
    link.click();
  };

  const handleCopyImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setCopiedImg('unsupported');
      scheduleCopiedImgReset(2400);
      return;
    }
    try {
      const blob = await new Promise<Blob | null>((resolve, reject) => {
        try {
          canvas.toBlob((b) => resolve(b), 'image/png');
        } catch (err) {
          reject(err);
        }
      });
      if (!blob) {
        setCopiedImg('unsupported');
        scheduleCopiedImgReset(2400);
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedImg('ok');
      scheduleCopiedImgReset(2000);
    } catch {
      setCopiedImg('unsupported');
      scheduleCopiedImgReset(2400);
    }
  };

  const handleCopyMarkdown = async () => {
    try {
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      const code = encodeBuildToPobCode(build);
      const url = `${window.location.origin}${window.location.pathname}#pob=${code}`;
      const md = buildSummaryToMarkdown(build, calc, locale, url);
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      if (copyMdTimerRef.current) clearTimeout(copyMdTimerRef.current);
      copyMdTimerRef.current = setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 md:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={uiText(locale, '构筑战报卡片预览', 'Build Showcase Card Preview', '流派戰報卡片預覽')}
        data-testid="build-card-modal"
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl bg-[#0e121e] border border-amber-500/30 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#252c40] bg-[#121727]">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-sm font-bold text-amber-200 truncate">
              {uiText(locale, '构筑战报卡片', 'Build Showcase Card', '流派戰報卡片')}
            </h2>
            <div className="inline-flex items-center rounded-md bg-[#090c14] border border-[#252c40] p-0.5 text-xs">
              <button
                type="button"
                data-testid="card-layout-landscape"
                onClick={() => setLayout('landscape')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition cursor-pointer ${
                  layout === 'landscape'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>{uiText(locale, '横版海报', 'Landscape', '橫版海報')}</span>
              </button>
              <button
                type="button"
                data-testid="card-layout-portrait"
                onClick={() => setLayout('portrait')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition cursor-pointer ${
                  layout === 'portrait'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>{uiText(locale, '竖版长图', 'Portrait', '豎版長圖')}</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={uiText(locale, '关闭', 'Close', '關閉')}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#1e2538] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preview Stage */}
        <div className="flex-1 min-h-[260px] overflow-auto flex items-center justify-center p-3 md:p-5 bg-[#070a12]">
          {rendering && !previewUrl ? (
            <div className="flex items-center gap-2 text-xs text-zinc-400 py-16">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>{uiText(locale, '正在渲染高清构筑卡片…', 'Rendering high-DPI card…', '正在渲染高畫質流派卡片…')}</span>
            </div>
          ) : previewUrl ? (
            <div className="relative flex items-center justify-center max-w-full">
              <img
                src={previewUrl}
                alt={uiText(locale, '构筑战报卡片预览', 'Build showcase card preview', '流派戰報卡片預覽')}
                data-testid="build-card-preview-img"
                className={`max-h-[62vh] max-w-full w-auto h-auto rounded-xl border border-amber-500/20 shadow-[0_20px_60px_rgba(0,0,0,0.65)] transition-opacity ${
                  rendering ? 'opacity-60' : 'opacity-100'
                }`}
              />
              {rendering && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="rounded-full bg-[#090c14]/90 border border-amber-500/30 px-3 py-1.5 flex items-center gap-2 text-xs text-amber-200">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{uiText(locale, '切换版式中…', 'Updating…', '切換版式中…')}</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-zinc-500 py-12">
              {uiText(locale, '无法生成预览图', 'Unable to generate preview', '無法產生預覽圖')}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[#252c40] bg-[#121727]">
          <span className="text-[11px] text-zinc-400 hidden sm:inline">
            {layout === 'landscape'
              ? uiText(locale, '2400×1350 高清 PNG · 适合论坛、贴吧、B站封面', '2400×1350 Retina PNG · Ideal for forums & video', '2400×1350 高畫質 PNG · 適合論壇、貼吧、影片封面')
              : uiText(locale, '1500×2400 高清 PNG · 适合微信、QQ 群聊手机一屏阅读', '1500×2400 Retina PNG · Ideal for mobile sharing', '1500×2400 高畫質 PNG · 適合行動端群組分享')}
          </span>
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#1a2033] hover:bg-[#232b42] border border-[#2f3954] text-sky-200 transition cursor-pointer"
            >
              {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <FileText className="w-3.5 h-3.5" />}
              <span>
                {copiedMd
                  ? uiText(locale, '已复制 MD', 'Copied MD', '已複製 MD')
                  : uiText(locale, '复制 Markdown', 'Copy Markdown', '複製 Markdown')}
              </span>
            </button>
            <button
              type="button"
              disabled={!previewUrl || rendering}
              onClick={() => void handleCopyImage()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#1a2033] hover:bg-[#232b42] border border-[#2f3954] text-zinc-100 disabled:opacity-50 transition cursor-pointer"
            >
              {copiedImg === 'ok' ? (
                <Check className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedImg === 'ok'
                  ? uiText(locale, '已复制图片', 'Image Copied', '已複製圖片')
                  : copiedImg === 'unsupported'
                    ? uiText(locale, '请使用下载', 'Use Download', '請使用下載')
                    : uiText(locale, '复制图片', 'Copy Image', '複製圖片')}
              </span>
            </button>
            <button
              type="button"
              data-testid="card-download-png"
              disabled={!previewUrl || rendering}
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-amber-500/25 hover:bg-amber-500/35 border border-amber-500/55 text-amber-100 disabled:opacity-50 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{uiText(locale, '下载 PNG', 'Download PNG', '下載 PNG')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
