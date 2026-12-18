import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface TopBarSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  group?: string;
}

export interface TopBarMenuRect {
  left: number;
  top: number;
  bottom: number;
  width: number;
}

export interface TopBarMenuPosition {
  placement: 'bottom' | 'top';
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

export interface TopBarSelectProps {
  testId: string;
  ariaLabel: string;
  value: string;
  options: readonly TopBarSelectOption[];
  onChange: (value: string) => void;
  prefixLabel?: string;
  prefixClassName?: string;
  containerClassName?: string;
  buttonClassName?: string;
  menuMinWidth?: number;
  menuMaxWidth?: number;
  fullWidth?: boolean;
  accent?: 'amber' | 'rose';
}

export interface TopBarSelectKeyDecisionInput {
  open: boolean;
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  focusWithin: boolean;
}

export type TopBarSelectKeyAction =
  | { type: 'ignore' }
  | { type: 'open'; direction: 'down' | 'up' }
  | { type: 'move'; key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End' }
  | { type: 'commit' }
  | { type: 'close'; restoreFocus: boolean; preventDefault: boolean };

export function getTopBarOptionTestId(testId: string, optionValue: string): string {
  return `${testId}-option-${optionValue === '' ? 'none' : optionValue}`;
}

export interface FocusScopeContainer {
  contains: (node: Node | null) => boolean;
}

export function isTopBarSelectFocusWithin(
  target: EventTarget | null,
  triggerEl: FocusScopeContainer | null,
  menuEl: FocusScopeContainer | null,
): boolean {
  if (!target) return false;
  if (triggerEl && target === (triggerEl as unknown)) return true;
  if (menuEl && target === (menuEl as unknown)) return true;
  if (typeof Node !== 'undefined' && !(target instanceof Node)) return false;
  const node = target as Node;
  if (triggerEl?.contains(node)) return true;
  if (menuEl?.contains(node)) return true;
  return false;
}

export function resolveTopBarSelectKeyAction(
  input: TopBarSelectKeyDecisionInput,
): TopBarSelectKeyAction {
  if (!input.focusWithin) {
    return input.open
      ? { type: 'close', restoreFocus: false, preventDefault: false }
      : { type: 'ignore' };
  }
  if (input.ctrlKey || input.metaKey || input.altKey) {
    return input.open
      ? { type: 'close', restoreFocus: false, preventDefault: false }
      : { type: 'ignore' };
  }
  if (!input.open) {
    if (input.key === 'ArrowDown') return { type: 'open', direction: 'down' };
    if (input.key === 'ArrowUp') return { type: 'open', direction: 'up' };
    return { type: 'ignore' };
  }
  if (input.key === 'Escape') {
    return { type: 'close', restoreFocus: true, preventDefault: true };
  }
  if (input.key === 'Tab') {
    return { type: 'close', restoreFocus: false, preventDefault: false };
  }
  if (input.key === 'Enter' || input.key === ' ') {
    return { type: 'commit' };
  }
  if (
    input.key === 'ArrowDown' ||
    input.key === 'ArrowUp' ||
    input.key === 'Home' ||
    input.key === 'End'
  ) {
    return { type: 'move', key: input.key };
  }
  if (input.key === '?') {
    return { type: 'close', restoreFocus: false, preventDefault: false };
  }
  return { type: 'ignore' };
}

export function resolveTopBarSelectNextIndex(
  currentIndex: number,
  total: number,
  key: string,
): number | null {
  if (total <= 0) return null;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % total;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0 ? total - 1 : (currentIndex - 1 + total) % total;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  return null;
}

export function computeTopBarMenuPosition(
  triggerRect: TopBarMenuRect,
  viewportWidth: number,
  viewportHeight: number,
  opts?: {
    minWidth?: number;
    maxWidth?: number;
    margin?: number;
    gap?: number;
    maxMenuHeight?: number;
  },
): TopBarMenuPosition {
  const margin = opts?.margin ?? 8;
  const gap = opts?.gap ?? 4;
  const maxMenuHeight = opts?.maxMenuHeight ?? 360;
  const minWidth = opts?.minWidth ?? 168;
  const maxWidth = opts?.maxWidth ?? 320;
  const safeViewportW = Math.max(160, viewportWidth);
  const safeViewportH = Math.max(160, viewportHeight);
  const availableWidth = Math.max(120, safeViewportW - margin * 2);
  const desiredWidth = Math.min(maxWidth, Math.max(minWidth, Math.ceil(triggerRect.width)));
  const width = Math.min(availableWidth, desiredWidth);
  const left = Math.max(margin, Math.min(triggerRect.left, safeViewportW - width - margin));
  const spaceBelow = Math.max(0, safeViewportH - triggerRect.bottom - margin - gap);
  const spaceAbove = Math.max(0, triggerRect.top - margin - gap);
  const placement: 'bottom' | 'top' =
    spaceBelow < 180 && spaceAbove > spaceBelow ? 'top' : 'bottom';
  const availableHeight = placement === 'bottom' ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(120, Math.min(maxMenuHeight, availableHeight));

  if (placement === 'top') {
    return {
      placement,
      left: Math.round(left),
      bottom: Math.max(margin, Math.round(safeViewportH - triggerRect.top + gap)),
      width: Math.round(width),
      maxHeight: Math.round(maxHeight),
    };
  }

  return {
    placement,
    left: Math.round(left),
    top: Math.max(margin, Math.round(triggerRect.bottom + gap)),
    width: Math.round(width),
    maxHeight: Math.round(maxHeight),
  };
}

export function TopBarSelect({
  testId,
  ariaLabel,
  value,
  options,
  onChange,
  prefixLabel,
  prefixClassName,
  containerClassName,
  buttonClassName,
  menuMinWidth = 176,
  menuMaxWidth = 320,
  fullWidth = false,
  accent = 'amber',
}: TopBarSelectProps) {
  const triggerId = useId();
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<TopBarMenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const focusTrigger = useCallback(() => {
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const closeMenu = useCallback(
    (restoreFocus: boolean) => {
      setOpen(false);
      if (restoreFocus) {
        focusTrigger();
      }
    },
    [focusTrigger],
  );

  const openMenu = useCallback(
    (initialIndex?: number) => {
      if (options.length === 0) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect && typeof window !== 'undefined') {
        setMenuPos(
          computeTopBarMenuPosition(rect, window.innerWidth, window.innerHeight, {
            minWidth: menuMinWidth,
            maxWidth: menuMaxWidth,
          }),
        );
      } else {
        setMenuPos({
          placement: 'bottom',
          left: 8,
          top: 52,
          width: menuMinWidth,
          maxHeight: 320,
        });
      }
      const nextIndex =
        initialIndex !== undefined
          ? Math.max(0, Math.min(options.length - 1, initialIndex))
          : selectedIndex >= 0
            ? selectedIndex
            : 0;
      setActiveIndex(nextIndex);
      setOpen(true);
      focusTrigger();
    },
    [focusTrigger, menuMaxWidth, menuMinWidth, options.length, selectedIndex],
  );

  const commitValue = useCallback(
    (nextValue: string, restoreFocus: boolean) => {
      closeMenu(restoreFocus);
      if (nextValue !== value) {
        onChange(nextValue);
      }
    },
    [closeMenu, onChange, value],
  );

  const handleTriggerClick = useCallback(() => {
    if (open) {
      closeMenu(true);
    } else {
      openMenu();
    }
  }, [closeMenu, open, openMenu]);

  const handleScopedKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      const focusTarget =
        typeof document !== 'undefined' && document.activeElement
          ? document.activeElement
          : e.target;
      const focusWithin = isTopBarSelectFocusWithin(
        focusTarget,
        triggerRef.current,
        menuRef.current,
      );
      const action = resolveTopBarSelectKeyAction({
        open,
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        focusWithin,
      });
      if (action.type === 'ignore') return;
      if (action.type === 'open') {
        e.preventDefault();
        e.stopPropagation();
        const fallback =
          selectedIndex >= 0
            ? selectedIndex
            : action.direction === 'down'
              ? 0
              : Math.max(0, options.length - 1);
        openMenu(fallback);
        return;
      }
      if (action.type === 'close') {
        if (action.preventDefault) {
          e.preventDefault();
          e.stopPropagation();
        }
        closeMenu(action.restoreFocus);
        return;
      }
      if (action.type === 'commit') {
        e.preventDefault();
        e.stopPropagation();
        const target = options[activeIndex] ?? selectedOption;
        if (target) {
          commitValue(target.value, true);
        } else {
          closeMenu(true);
        }
        return;
      }
      if (action.type === 'move') {
        const nextIndex = resolveTopBarSelectNextIndex(activeIndex, options.length, action.key);
        if (nextIndex !== null) {
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex(nextIndex);
        }
      }
    },
    [activeIndex, closeMenu, commitValue, open, openMenu, options, selectedIndex, selectedOption],
  );

  useEffect(() => {
    if (!open) return;
    if (options.length === 0) {
      setOpen(false);
      return;
    }
    setActiveIndex((prev) => {
      if (prev >= 0 && prev < options.length) return prev;
      return selectedIndex >= 0 ? selectedIndex : 0;
    });
  }, [open, options.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const menuEl = menuRef.current;
    if (!menuEl) return;
    const targetOption = menuEl.querySelector<HTMLElement>('[data-active="true"]');
    if (targetOption && typeof targetOption.scrollIntoView === 'function') {
      targetOption.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;

    const handleDismiss = () => closeMenu(false);
    const handleFocusIn = (e: FocusEvent) => {
      if (!isTopBarSelectFocusWithin(e.target, triggerRef.current, menuRef.current)) {
        closeMenu(false);
      }
    };
    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      closeMenu(false);
    };

    document.addEventListener('focusin', handleFocusIn, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('blur', handleDismiss);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('focusin', handleFocusIn, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('blur', handleDismiss);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [closeMenu, open]);

  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < options.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const selectedStyle =
    accent === 'rose'
      ? 'bg-rose-500/18 text-rose-100'
      : 'bg-amber-500/18 text-amber-100';
  const checkStyle = accent === 'rose' ? 'text-rose-400' : 'text-amber-400';
  const openTriggerBorder =
    accent === 'rose'
      ? 'border-rose-400/70 bg-[#141826]'
      : 'border-amber-400/70 bg-[#141826]';

  const triggerButton = (
    <button
      id={triggerId}
      ref={triggerRef}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      aria-activedescendant={activeOptionId}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-testid={testId}
      data-value={value}
      onClick={handleTriggerClick}
      onKeyDown={handleScopedKeyDown}
      className={`pob-input rounded inline-flex items-center justify-between gap-1.5 text-left transition-colors cursor-pointer hover:border-[#475375] hover:bg-[#131724] ${
        fullWidth ? 'w-full min-w-0' : ''
      } ${open ? openTriggerBorder : ''} ${buttonClassName ?? ''}`}
    >
      <span className="truncate">{selectedOption?.label ?? value}</span>
      <ChevronDown
        aria-hidden="true"
        className={`w-3 h-3 shrink-0 opacity-75 transition-transform duration-100 ${
          open ? 'rotate-180 opacity-100' : ''
        }`}
      />
    </button>
  );

  const portalMenu =
    open && menuPos && typeof document !== 'undefined'
      ? createPortal(
          <>
            <div
              data-testid={`${testId}-backdrop`}
              className="fixed inset-0 z-[89]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                closeMenu(false);
              }}
            />
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              data-testid={`${testId}-menu`}
              onKeyDown={handleScopedKeyDown}
              className="fixed z-[90] overflow-y-auto rounded-md border border-[#343d58] bg-[#101420] py-1 shadow-[0_14px_36px_rgba(0,0,0,0.72)] select-none"
              style={{
                left: menuPos.left,
                top: menuPos.top,
                bottom: menuPos.bottom,
                width: menuPos.width,
                maxHeight: menuPos.maxHeight,
              }}
            >
              {options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                const prevGroup = idx > 0 ? options[idx - 1]?.group : undefined;
                const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);
                return (
                  <div key={`${opt.group ?? ''}:${opt.value}`}>
                    {showGroupHeader && (
                      <div
                        role="presentation"
                        className={`px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-zinc-500 ${
                          idx > 0 ? 'mt-1 border-t border-[#1e2436]' : ''
                        }`}
                      >
                        {opt.group}
                      </div>
                    )}
                    <button
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isSelected}
                      data-active={isActive ? 'true' : undefined}
                      data-option-value={opt.value}
                      data-testid={getTopBarOptionTestId(testId, opt.value)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        commitValue(opt.value, true);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? selectedStyle
                          : isActive
                            ? 'bg-[#1c2336] text-zinc-100'
                            : 'text-zinc-200 hover:bg-[#1c2336]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium leading-snug truncate">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="text-[10px] text-zinc-400 leading-snug truncate mt-0.5">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check className={`w-3.5 h-3.5 shrink-0 ${checkStyle}`} aria-hidden="true" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </>,
          document.body,
        )
      : null;

  if (!prefixLabel) {
    return (
      <div className={containerClassName}>
        {triggerButton}
        {portalMenu}
      </div>
    );
  }

  return (
    <div
      className={
        containerClassName ?? 'flex items-center gap-1 text-xs shrink-0 whitespace-nowrap'
      }
    >
      <label
        htmlFor={triggerId}
        className={`shrink-0 cursor-pointer transition-colors ${
          prefixClassName ?? 'text-zinc-400 hover:text-zinc-200'
        }`}
      >
        {prefixLabel}
      </label>
      <div className={fullWidth ? 'flex-1 min-w-0' : 'shrink-0'}>{triggerButton}</div>
      {portalMenu}
    </div>
  );
}
