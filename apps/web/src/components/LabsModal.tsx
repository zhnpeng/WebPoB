import { useEffect, useRef, useState } from 'react';
import { t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { EXPERIMENT_REGISTRY, experimentIds, type ExperimentId } from '../utils/experiments';

export function LabsModal({ onClose }: { onClose: () => void }) {
  const { locale, experiments, setExperimentEnabled, resetExperiments } = useWebPobStore();
  const dialog = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<ExperimentId | null>(null);
  const text = (zh: string, en: string, tw?: string) => uiText(locale, zh, en, tw);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const elements = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled)');
        const first = elements?.[0],
          last = elements?.[elements.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      previous?.focus();
    };
  }, [onClose]);
  const clearQuery = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('exp');
    window.history.replaceState(null, '', url);
  };
  return (
    <div
      className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        data-testid="labs-modal"
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="labs-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-xl border border-zinc-700 bg-[#0e121c] p-4 text-zinc-200 shadow-2xl"
      >
        <div className="flex justify-between items-center gap-3 mb-3">
          <h2 id="labs-title" className="font-semibold">
            {text('实验功能', 'Experimental Labs', '實驗功能')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={text('关闭', 'Close')}
            className="px-2 py-1"
          >
            ×
          </button>
        </div>
        <p className="text-xs text-zinc-400 mb-4">
          {text(
            '提前体验开发中的功能，可随时关闭。实验设置仅保存在此浏览器。',
            'Try features in development and turn them off at any time. Settings stay in this browser.',
          )}
        </p>
        <div className="space-y-3">
          {experimentIds.map((id) => {
            const definition = EXPERIMENT_REGISTRY[id];
            return (
              <section key={id} className="rounded-lg border border-zinc-700 p-3 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm break-words">
                      {definition.title[locale]}
                    </h3>
                    <span className="inline-block text-[10px] text-amber-200 mt-1">{t(locale, 'craft.experimentalTag')}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={experiments[id]}
                    aria-label={definition.title[locale]}
                    data-testid={`exp-toggle-${id}`}
                    onClick={() => {
                      setExperimentEnabled(id, !experiments[id]);
                      clearQuery();
                    }}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs border ${experiments[id] ? 'border-amber-500 bg-amber-500/20 text-amber-200' : 'border-zinc-600 text-zinc-400'}`}
                  >
                    {experiments[id] ? text('开启', 'On') : text('关闭', 'Off')}
                  </button>
                </div>
                <p className="text-xs text-zinc-400 mt-2 break-words">
                  {definition.description[locale]}
                </p>
                <button
                  type="button"
                  className="text-xs text-sky-300 mt-3"
                  onClick={async () => {
                    const url = new URL(window.location.href);
                    url.searchParams.set('exp', id);
                    try {
                      await navigator.clipboard.writeText(url.href);
                      setCopied(id);
                    } catch {
                      setCopied(null);
                    }
                  }}
                >
                  {copied === id
                    ? text('链接已复制', 'Link copied')
                    : text('复制体验链接', 'Copy experiment link')}
                </button>
              </section>
            );
          })}
        </div>
        <button
          type="button"
          data-testid="labs-reset-btn"
          className="mt-4 rounded border border-zinc-700 px-3 py-2 text-xs"
          onClick={() => {
            resetExperiments();
            clearQuery();
          }}
        >
          {text('重置全部实验功能', 'Reset all')}
        </button>
      </div>
    </div>
  );
}
