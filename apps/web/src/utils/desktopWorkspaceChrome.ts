export const DESKTOP_STATS_COLLAPSED_STORAGE_KEY = 'webpob:desktop-stats-collapsed';

export function readDesktopStatsCollapsed(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const source = storage === undefined && typeof window !== 'undefined' ? window.localStorage : storage;
    const value = source?.getItem(DESKTOP_STATS_COLLAPSED_STORAGE_KEY);
    return value === '1' || value === 'true';
  } catch {
    return false;
  }
}

export function writeDesktopStatsCollapsed(collapsed: boolean, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage === undefined && typeof window !== 'undefined' ? window.localStorage : storage;
    target?.setItem(DESKTOP_STATS_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // The current session remains usable when browser storage is unavailable.
  }
}

export function formatCompactChromeDps(dps: number): string {
  if (!Number.isFinite(dps) || dps < 0) return '0';
  const rounded = Math.round(dps);
  if (rounded >= 1_000_000) return `${(rounded / 1_000_000).toFixed(1)}M`;
  if (rounded >= 1_000) return `${(rounded / 1_000).toFixed(1)}k`;
  return String(rounded);
}

export function shouldHandleTreeFocusShortcut(
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    repeat?: boolean;
    targetTagName?: string | null;
    isContentEditable?: boolean;
  },
  opts: { activeTab: string; commandPaletteOpen: boolean; hasOpenModal: boolean },
): 'toggle' | 'exit' | null {
  if (opts.activeTab !== 'tree' || opts.commandPaletteOpen || opts.hasOpenModal) return null;
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isContentEditable) return null;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.targetTagName?.toUpperCase() ?? '')) return null;
  if (event.key === 'f' || event.key === 'F') return 'toggle';
  return event.key === 'Escape' ? 'exit' : null;
}
