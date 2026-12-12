import type { Build, PassiveTreeData } from '@webpob/core';
import {
  buildPoe1TimelessNodeAnnotations,
  collectPoe1TimelessLutFilesForBuild,
} from './poe1/poe1TimelessNodeTooltip';
import { buildPoe2TimelessNodeAnnotations } from './poe2/poe2TimelessNodeTooltip';
import type { TimelessNodeAnnotation } from './timelessNodeTooltipTypes';

export type { TimelessNodeAnnotation };

/**
 * Thin dual-game dispatcher computing Timeless Jewel node tooltip annotations
 * for the active build's passive tree (PoE 1 -> `poe1/`, PoE 2 -> `poe2/`).
 */
export function buildTimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
): Map<number, TimelessNodeAnnotation> {
  if (build.game === 'poe2') {
    return buildPoe2TimelessNodeAnnotations(build, tree);
  }
  return buildPoe1TimelessNodeAnnotations(build, tree);
}

/**
 * Returns any binary LUT files that should be preloaded for socketed PoE 1 Timeless Jewels.
 */
export function collectTimelessLutFilesForBuild(
  build: Build,
  tree: PassiveTreeData,
): string[] {
  if (build.game !== 'poe1') return [];
  return collectPoe1TimelessLutFilesForBuild(build, tree);
}
