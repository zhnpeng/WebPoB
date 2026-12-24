export interface TreeCameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface WheelZoomTarget {
  targetZoom: number;
  anchorSx: number;
  anchorSy: number;
  anchorWorldX: number;
  anchorWorldY: number;
}

export interface TreeCullBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  padWorld: number;
}

export const MIN_TREE_ZOOM = 0.02;
export const MAX_TREE_ZOOM = 1.6;

function clampZoom(zoom: number, minZoom = MIN_TREE_ZOOM, maxZoom = MAX_TREE_ZOOM): number {
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

export function normalizeWheelDeltaPixels({
  deltaY,
  deltaMode,
  lineHeightPx = 16,
  pageHeightPx = 800,
}: {
  deltaY: number;
  deltaMode: number;
  lineHeightPx?: number;
  pageHeightPx?: number;
}): number {
  const unit = deltaMode === 1 ? lineHeightPx : deltaMode === 2 ? pageHeightPx : 1;
  const pixels = deltaY * unit;
  if (!Number.isFinite(pixels) || pixels === 0) return 0;
  return Math.max(-360, Math.min(360, pixels));
}

export function computeSymmetricZoomFactor(
  deltaPixels: number,
  sensitivity = Math.log(1.16) / 120,
): number {
  return Math.exp(-deltaPixels * sensitivity);
}

export function computeAnchoredCameraForZoom(params: {
  zoom: number;
  width: number;
  height: number;
  anchorSx: number;
  anchorSy: number;
  anchorWorldX: number;
  anchorWorldY: number;
  minZoom?: number;
  maxZoom?: number;
}): TreeCameraState {
  const zoom = clampZoom(params.zoom, params.minZoom, params.maxZoom);
  return {
    x: params.anchorSx - params.width / 2 - params.anchorWorldX * zoom,
    y: params.anchorSy - params.height / 2 - params.anchorWorldY * zoom,
    zoom,
  };
}

export function accumulateWheelZoomTarget(params: {
  currentCamera: TreeCameraState;
  currentTarget: WheelZoomTarget | null;
  width: number;
  height: number;
  cursorSx: number;
  cursorSy: number;
  deltaY: number;
  deltaMode: number;
  minZoom?: number;
  maxZoom?: number;
}): WheelZoomTarget {
  const { currentCamera, currentTarget, width, height, cursorSx, cursorSy, deltaY, deltaMode } = params;
  const pixels = normalizeWheelDeltaPixels({ deltaY, deltaMode, pageHeightPx: height });
  const targetZoom = clampZoom(
    (currentTarget?.targetZoom ?? currentCamera.zoom) * computeSymmetricZoomFactor(pixels),
    params.minZoom,
    params.maxZoom,
  );

  // Ignore cursor jitter relative to the original anchor throughout the burst.
  if (currentTarget && Math.hypot(cursorSx - currentTarget.anchorSx, cursorSy - currentTarget.anchorSy) <= 2) {
    return { ...currentTarget, targetZoom };
  }
  return {
    targetZoom,
    anchorSx: cursorSx,
    anchorSy: cursorSy,
    anchorWorldX: (cursorSx - width / 2 - currentCamera.x) / currentCamera.zoom,
    anchorWorldY: (cursorSy - height / 2 - currentCamera.y) / currentCamera.zoom,
  };
}

export function stepDampedWheelZoom(params: {
  currentCamera: TreeCameraState;
  target: WheelZoomTarget;
  width: number;
  height: number;
  dtMs: number;
  dampingLambda?: number;
  settleEpsilon?: number;
}): { camera: TreeCameraState; settled: boolean } {
  const { currentCamera, target, width, height, dampingLambda = 0.024, settleEpsilon = 0.0015 } = params;
  const dt = Math.max(1, Math.min(64, params.dtMs));
  const logDistance = Math.log(currentCamera.zoom / target.targetZoom);
  const nextZoom = target.targetZoom * Math.exp(logDistance * Math.exp(-dampingLambda * dt));
  const settled = Math.abs(Math.log(nextZoom / target.targetZoom)) <= settleEpsilon;
  const camera = computeAnchoredCameraForZoom({
    ...target,
    width,
    height,
    zoom: settled ? target.targetZoom : nextZoom,
    // The destination already accounts for caller-specific zoom limits.
    minZoom: Math.min(currentCamera.zoom, target.targetZoom),
    maxZoom: Math.max(currentCamera.zoom, target.targetZoom),
  });
  return { camera, settled };
}

export function computeViewportCenteredZoom(
  camera: TreeCameraState,
  nextZoom: number,
  minZoom?: number,
  maxZoom?: number,
): TreeCameraState {
  const zoom = clampZoom(nextZoom, minZoom, maxZoom);
  const ratio = zoom / camera.zoom;
  return { x: camera.x * ratio, y: camera.y * ratio, zoom };
}

export function computeViewportCullBounds(
  camera: TreeCameraState,
  width: number,
  height: number,
): TreeCullBounds {
  const { x, y, zoom } = camera;
  const padWorld = Math.max(180, 104 / Math.max(MIN_TREE_ZOOM, zoom));
  return {
    minX: (-width / 2 - x) / zoom - padWorld,
    maxX: (width / 2 - x) / zoom + padWorld,
    minY: (-height / 2 - y) / zoom - padWorld,
    maxY: (height / 2 - y) / zoom + padWorld,
    padWorld,
  };
}

export function circleIntersectsCullBounds(
  cx: number,
  cy: number,
  radius: number,
  bounds: Pick<TreeCullBounds, 'minX' | 'maxX' | 'minY' | 'maxY'>,
): boolean {
  const dx = Math.max(bounds.minX - cx, 0, cx - bounds.maxX);
  const dy = Math.max(bounds.minY - cy, 0, cy - bounds.maxY);
  const r = Math.max(0, radius);
  return dx * dx + dy * dy <= r * r;
}
