export type ActiveTreeRightDrawer = 'none' | 'power' | 'jump' | 'allocated' | 'compare';

export interface TreeRightDrawerState {
  heatmapEnabled: boolean;
  powerDrawerOpen: boolean;
  jumpDrawerOpen: boolean;
  allocatedDrawerOpen: boolean;
  compareDrawerOpen: boolean;
  hasCompareSpec: boolean;
}

/** Follow the canvas visibility gates, including a collapsed heatmap drawer. */
export function resolveActiveTreeRightDrawer(opts: TreeRightDrawerState): ActiveTreeRightDrawer {
  if (opts.jumpDrawerOpen) return 'jump';
  if (opts.allocatedDrawerOpen) return 'allocated';
  if (opts.heatmapEnabled) return opts.powerDrawerOpen ? 'power' : 'none';
  if (opts.compareDrawerOpen && opts.hasCompareSpec) return 'compare';
  return 'none';
}

export function getTreeCameraControlsRightClass(activeDrawer: ActiveTreeRightDrawer): string {
  if (activeDrawer === 'none') return 'md:right-3';
  // Drawer width + 0.75rem edge margin + 0.5rem clearance.
  return activeDrawer === 'power' ? 'md:right-[19.25rem]' : 'md:right-[21.25rem]';
}

export function getDesktopTreeTopDrawerClass(opts?: { hasCompactWarband?: boolean; mobileBottomDocked?: boolean }): string {
  if (opts?.mobileBottomDocked) {
    return opts.hasCompactWarband
      ? 'bottom-16 top-auto md:bottom-auto md:top-32 xl:top-14 right-2 md:right-3 max-h-[55%] md:max-h-[calc(100%-11.5rem)] xl:max-h-[calc(100%-7.5rem)]'
      : 'bottom-16 top-auto md:bottom-auto md:top-20 xl:top-14 right-2 md:right-3 max-h-[55%] md:max-h-[calc(100%-8.5rem)] xl:max-h-[calc(100%-7.5rem)]';
  }
  return opts?.hasCompactWarband
    ? 'top-32 xl:top-14 right-2 md:right-3 max-h-[calc(100%-11.5rem)] xl:max-h-[calc(100%-7.5rem)]'
    : 'top-20 xl:top-14 right-2 md:right-3 max-h-[calc(100%-8.5rem)] xl:max-h-[calc(100%-7.5rem)]';
}

/** Count configured tools, rather than all available menu actions, in either game. */
export function countActiveTreeToolsBadge(opts: { game: 'poe1' | 'poe2'; anointCount?: number }): number {
  return Number(Number.isFinite(opts.anointCount) && (opts.anointCount ?? 0) > 0);
}
