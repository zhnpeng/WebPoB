export const HOVER_NODE_POWER_DEBOUNCE_MS = 70;

export interface CanvasHoverMoveInput {
  isDragging: boolean;
  hasClusterHit: boolean;
  hitNodeId: number | null;
  tooltipOverflowing: boolean;
  currentHoveredNodeId: number | null;
}

export interface CanvasHoverMoveAction {
  updateMousePos: boolean;
  mode: 'drag' | 'cluster' | 'node' | 'grace' | 'empty';
  clearHoveredNode: boolean;
}

/**
 * Decides whether a canvas mousemove event needs to update React tooltip coordinates
 * (`mousePos`). Empty-space moves and canvas drags must never trigger `setMousePos`
 * so sweeping the pointer across the passive tree stays at zero React re-renders.
 */
export function resolveCanvasHoverMoveAction(
  input: CanvasHoverMoveInput,
): CanvasHoverMoveAction {
  if (input.isDragging) {
    return { updateMousePos: false, mode: 'drag', clearHoveredNode: false };
  }
  if (input.hasClusterHit) {
    return {
      updateMousePos: true,
      mode: 'cluster',
      clearHoveredNode: input.currentHoveredNodeId !== null,
    };
  }
  if (input.hitNodeId !== null) {
    return { updateMousePos: true, mode: 'node', clearHoveredNode: false };
  }
  if (input.tooltipOverflowing && input.currentHoveredNodeId !== null) {
    return { updateMousePos: false, mode: 'grace', clearHoveredNode: false };
  }
  return {
    updateMousePos: false,
    mode: 'empty',
    clearHoveredNode: input.currentHoveredNodeId !== null,
  };
}
