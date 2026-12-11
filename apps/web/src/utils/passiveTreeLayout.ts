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

export function getDesktopTreeTopDrawerClass(): string {
  return 'top-14 md:top-14 right-2 md:right-3';
}

/** Count configured tools, rather than all available menu actions, in either game. */
export function countActiveTreeToolsBadge(opts: { game: 'poe1' | 'poe2'; anointCount?: number }): number {
  return Number(Number.isFinite(opts.anointCount) && (opts.anointCount ?? 0) > 0);
}
