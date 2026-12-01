import { useEffect, useRef, type ReactNode } from 'react';
import { useWebPobStore } from '../store/useWebPobStore';

export function plannerText(locale: string, en: string, cn: string, tw: string): string {
  return locale === 'en' ? en : locale === 'zh-TW' ? tw : cn;
}

export function PlannerDialog({ testId, title, onClose, children }: { testId: string; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const locale = useWebPobStore(state => state.locale);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
      if (event.key === 'Tab') {
        const elements = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]') ?? []);
        const first = elements[0]; const last = elements[elements.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); previous?.focus(); };
  }, [onClose]);
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-2 sm:p-5" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} tabIndex={-1} data-testid={testId} role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[90dvh] w-[760px] max-w-full min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-600 bg-[#141824] p-3 text-zinc-100 shadow-xl sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-base font-bold text-amber-200">{title}</h2><button type="button" data-testid="planner-close-btn" onClick={onClose} className="rounded px-3 py-2 hover:bg-white/10" aria-label={plannerText(locale, 'Close', '关闭', '關閉')}>×</button></div>
      {children}
    </div>
  </div>;
}
