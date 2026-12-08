import type { Build, CalcOutput } from '@webpob/core';
import { normalizeTreeVersion } from '@webpob/data';

/** Deterministic transport metadata for controlled lifecycle tests, not engine truth. */
export function withCandidateContext(output: CalcOutput, build: Build): CalcOutput {
  output.context = {
    requestedGame: build.game, resolvedGame: build.game,
    requestedTreeVersion: build.tree.treeVersion, resolvedTreeVersion: build.tree.treeVersion,
    status: 'ready', reasons: [], dataRevision: 'synthetic-candidate-revision',
    assets: [`${build.game}-tree-${normalizeTreeVersion(build.tree.treeVersion)}.json`,
      ...['classes', 'gems', 'bases', 'stat-matcher', 'passive-mods'].map(role => `${build.game}-${role}.json`)]
      .map(file => ({ file, required: true, status: 'ready' })),
  };
  return output;
}
