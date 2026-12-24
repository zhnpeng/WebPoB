import { describe, expect, it } from 'vitest';
import {
  MAX_TREE_ZOOM,
  MIN_TREE_ZOOM,
  accumulateWheelZoomTarget,
  circleIntersectsCullBounds,
  computeAnchoredCameraForZoom,
  computeSymmetricZoomFactor,
  computeViewportCenteredZoom,
  computeViewportCullBounds,
  normalizeWheelDeltaPixels,
  stepDampedWheelZoom,
  type TreeCameraState,
} from './treeCameraController';

const viewport = { width: 1440, height: 860 };
const initial = { x: 125.75, y: -43.5, zoom: 0.08 };
const wheel = {
  ...viewport,
  currentCamera: initial,
  currentTarget: null,
  cursorSx: 1167.5,
  cursorSy: 131.25,
  deltaY: -120,
  deltaMode: 0,
};

function worldAt(camera: TreeCameraState, sx: number, sy: number) {
  return {
    x: (sx - viewport.width / 2 - camera.x) / camera.zoom,
    y: (sy - viewport.height / 2 - camera.y) / camera.zoom,
  };
}

describe('wheel input', () => {
  it('converts lines and pages to pixels before limiting spikes in both directions', () => {
    expect(normalizeWheelDeltaPixels({ deltaY: -3, deltaMode: 1 })).toBe(-48);
    expect(normalizeWheelDeltaPixels({ deltaY: 3, deltaMode: 1, lineHeightPx: 20 })).toBe(60);
    expect(normalizeWheelDeltaPixels({ deltaY: 0.25, deltaMode: 2 })).toBe(200);
    expect(normalizeWheelDeltaPixels({ deltaY: -0.5, deltaMode: 2, pageHeightPx: 480 })).toBe(-240);
    expect(normalizeWheelDeltaPixels({ deltaY: 1, deltaMode: 2 })).toBe(360);
    expect(normalizeWheelDeltaPixels({ deltaY: -1000, deltaMode: 0 })).toBe(-360);
    for (const deltaY of [0, NaN, Infinity, -Infinity]) {
      expect(normalizeWheelDeltaPixels({ deltaY, deltaMode: 0 })).toBe(0);
    }
  });

  it('cancels opposite notches and scales fractional trackpad motion proportionally', () => {
    const factor = computeSymmetricZoomFactor(-120);
    expect(factor).toBeGreaterThanOrEqual(1.15);
    expect(factor).toBeLessThanOrEqual(1.18);
    const out = accumulateWheelZoomTarget({ ...wheel, deltaY: 120 });
    const back = accumulateWheelZoomTarget({ ...wheel, currentTarget: out });
    expect(Math.abs(back.targetZoom - initial.zoom)).toBeLessThan(1e-12);
    for (const deltaY of [-8, -2, 2, 8]) {
      const tick = computeSymmetricZoomFactor(deltaY);
      expect(Math.abs(tick - 1)).toBeLessThan(0.012);
      expect(tick ** (-120 / deltaY)).toBeCloseTo(factor, 12);
    }
  });
});

describe('cursor-anchored camera', () => {
  it.each([60, 144])('keeps the original world point pinned throughout a burst at %i Hz', (hz) => {
    const anchor = worldAt(initial, wheel.cursorSx, wheel.cursorSy);
    let camera = initial;
    let target = accumulateWheelZoomTarget(wheel);
    let settled = false;
    for (let frame = 0; frame < hz && !settled; frame++) {
      if (frame === 1 || frame === 2) {
        target = accumulateWheelZoomTarget({
          ...wheel,
          currentCamera: camera,
          currentTarget: target,
          cursorSx: wheel.cursorSx + (frame === 1 ? 2 : -1),
        });
      }
      const step = stepDampedWheelZoom({ ...viewport, currentCamera: camera, target, dtMs: 1000 / hz });
      expect(step.camera.zoom).toBeGreaterThan(camera.zoom);
      camera = step.camera;
      settled = step.settled;
      const point = worldAt(camera, wheel.cursorSx, wheel.cursorSy);
      expect(Math.hypot(point.x - anchor.x, point.y - anchor.y)).toBeLessThan(1e-9);
    }
    expect(settled).toBe(true);
    expect(camera.zoom).toBe(target.targetZoom);
    expect(camera.zoom).toBeCloseTo(initial.zoom * computeSymmetricZoomFactor(-120) ** 3, 12);
  });

  it('samples the visible camera after diagonal movement beyond 2px and retains pending zoom', () => {
    const currentTarget = accumulateWheelZoomTarget(wheel);
    const currentCamera = stepDampedWheelZoom({
      ...viewport, currentCamera: initial, target: currentTarget, dtMs: 16,
    }).camera;
    const cursorSx = wheel.cursorSx + 1.5;
    const cursorSy = wheel.cursorSy - 1.5;
    const anchor = worldAt(currentCamera, cursorSx, cursorSy);
    const next = accumulateWheelZoomTarget({ ...wheel, currentTarget, currentCamera, cursorSx, cursorSy });
    expect(next).toEqual({
      anchorSx: cursorSx,
      anchorSy: cursorSy,
      anchorWorldX: anchor.x,
      anchorWorldY: anchor.y,
      targetZoom: currentTarget.targetZoom * computeSymmetricZoomFactor(-120),
    });
  });

  it('damps by elapsed time, caps long pauses and snaps within the log threshold', () => {
    const target = accumulateWheelZoomTarget(wheel);
    const step = (dtMs: number, currentCamera = initial) =>
      stepDampedWheelZoom({ ...viewport, currentCamera, target, dtMs });
    expect(step(0)).toEqual(step(1));
    expect(step(500)).toEqual(step(64));
    expect(step(32).camera.zoom).toBeCloseTo(step(16, step(16).camera).camera.zoom, 14);
    const remaining = Math.log(target.targetZoom / step(1000 / 60).camera.zoom);
    expect(remaining / Math.log(target.targetZoom / initial.zoom)).toBeCloseTo(0.67, 2);
    expect(step(64, step(64).camera).settled).toBe(false);
    expect(step(64, step(64, step(64).camera).camera).settled).toBe(true);
  });

  it('applies limits before computing offsets and respects custom limits through settling', () => {
    const target = accumulateWheelZoomTarget({
      ...wheel, currentCamera: { ...initial, zoom: 2 }, maxZoom: 2.2,
    });
    expect(target.targetZoom).toBe(2.2);
    const clamped = computeAnchoredCameraForZoom({ ...viewport, ...target, zoom: 3 });
    expect(clamped.zoom).toBe(MAX_TREE_ZOOM);
    const anchor = worldAt(clamped, target.anchorSx, target.anchorSy);
    expect(anchor.x).toBeCloseTo(target.anchorWorldX, 9);
    expect(anchor.y).toBeCloseTo(target.anchorWorldY, 9);
    const step = stepDampedWheelZoom({
      ...viewport, target, currentCamera: { ...initial, zoom: 2.1999 }, dtMs: 16,
    });
    expect(step.settled).toBe(true);
    expect(step.camera.zoom).toBe(2.2);
  });
});

describe('viewport geometry', () => {
  it('keeps the toolbar zoom centered even at the zoom limits', () => {
    const center = worldAt(initial, viewport.width / 2, viewport.height / 2);
    for (const [next, expected] of [[0, MIN_TREE_ZOOM], [0.1, 0.1], [3, MAX_TREE_ZOOM]] as const) {
      const camera = computeViewportCenteredZoom(initial, next);
      expect(camera.zoom).toBe(expected);
      const point = worldAt(camera, viewport.width / 2, viewport.height / 2);
      expect(Math.hypot(point.x - center.x, point.y - center.y)).toBeLessThan(1e-9);
    }
  });

  it('pads the translated view by 104 pixels with a 180 world-unit minimum', () => {
    const camera = { x: 40, y: -20, zoom: 0.25 };
    expect(computeViewportCullBounds(camera, 800, 600)).toEqual({
      minX: -2176, maxX: 1856, minY: -1536, maxY: 1696, padWorld: 416,
    });
    expect(computeViewportCullBounds({ ...camera, zoom: 1 }, 800, 600).padWorld).toBe(180);
    expect(computeViewportCullBounds({ ...camera, zoom: 0.01 }, 800, 600).padWorld).toBe(5200);
  });

  it('includes touching circles and rejects corner misses and negative-radius overshoot', () => {
    const bounds = { minX: -10, maxX: 10, minY: -20, maxY: 20 };
    expect(circleIntersectsCullBounds(0, 0, -1, bounds)).toBe(true);
    expect(circleIntersectsCullBounds(11, 0, -1, bounds)).toBe(false);
    expect(circleIntersectsCullBounds(-14, 0, 4, bounds)).toBe(true);
    expect(circleIntersectsCullBounds(0, -25, 4, bounds)).toBe(false);
    expect(circleIntersectsCullBounds(13, 24, 5, bounds)).toBe(true);
    expect(circleIntersectsCullBounds(13, 24, 4.99, bounds)).toBe(false);
  });
});
