import { useEffect, useRef, type KeyboardEvent } from 'react';

const FOCUSABLE = 'summary, button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/** Scoped events prevent app shortcuts from competing with a modal. No global listener. */
export function handleTradeDialogKey(event: KeyboardEvent<HTMLElement>, close: () => void) {
  event.stopPropagation();
  if (event.key === 'Escape') { event.preventDefault(); close(); return; }
  if (event.key !== 'Tab') return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => !el.closest('[inert], [hidden]'));
  const first = controls[0];
  const last = controls.at(-1);
  if (!first) { event.preventDefault(); event.currentTarget.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) { event.preventDefault(); first.focus(); }
}

export function useTradeDialogFocus(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = ref.current;
    (root?.querySelector<HTMLElement>('[data-dialog-autofocus]') ?? root?.querySelector<HTMLElement>(FOCUSABLE) ?? root)?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, [active]);
  return ref;
}
