import { describe, expect, it } from 'vitest';
import { resolveCanvasHoverMoveAction } from './canvasHoverPolicy';

const input = {
  isDragging: false,
  hasClusterHit: false,
  hitNodeId: null,
  tooltipOverflowing: false,
  currentHoveredNodeId: 42,
};

describe('canvas hover policy', () => {
  it.each([
    { isDragging: true, isZooming: false, mode: 'drag' },
    { isDragging: false, isZooming: true, mode: 'zoom' },
    { isDragging: true, isZooming: true, mode: 'drag' },
  ])('preserves hover while dragging=$isDragging and zooming=$isZooming', ({ mode, ...motion }) => {
    for (const hit of [{}, { hasClusterHit: true }, { hitNodeId: 7 }, { tooltipOverflowing: true }]) {
      expect(resolveCanvasHoverMoveAction({ ...input, ...hit, ...motion })).toEqual({
        mode, updateMousePos: false, clearHoveredNode: false,
      });
    }
  });

  it.each([
    { hit: { hasClusterHit: true }, mode: 'cluster', updateMousePos: true, clearHoveredNode: true },
    { hit: { hitNodeId: 7 }, mode: 'node', updateMousePos: true, clearHoveredNode: false },
    { hit: { tooltipOverflowing: true }, mode: 'grace', updateMousePos: false, clearHoveredNode: false },
    { hit: {}, mode: 'empty', updateMousePos: false, clearHoveredNode: true },
  ])('preserves $mode behavior when zoom is omitted or inactive', ({ hit, ...expected }) => {
    expect(resolveCanvasHoverMoveAction({ ...input, ...hit })).toEqual(expected);
    expect(resolveCanvasHoverMoveAction({ ...input, ...hit, isZooming: false })).toEqual(expected);
  });
});
