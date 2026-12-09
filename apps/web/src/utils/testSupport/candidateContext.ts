import type { Build, CalcOutput } from '@webpob/core';
import { normalizeTreeVersion } from '@webpob/data';

/** Deterministic transport metadata for controlled lifecycle tests, not engine truth. */
export function withCandidateContext(output: CalcOutput, build: Build): CalcOutput {
  output.context = {
    requestedGame: build.game, resolvedGame: build.game,
    requestedTreeVersion: build.tree.treeVersion, resolvedTreeVersion: build.tree.treeVersion,
    status: 'ready', reasons: [], dataRevision: null,
    assets: [`${build.game}-tree-${normalizeTreeVersion(build.tree.treeVersion)}.json`,
      ...['classes', 'gems', 'bases', 'stat-matcher', 'passive-mods'].map(role => `${build.game}-${role}.json`)]
      .map(file => ({ file, hash: 'synthetic-hash', required: true, status: 'ready' })),
  };
  output.context.dataRevision = JSON.stringify(['manifest-v1', 1,
    output.context.assets.map(asset => [asset.file, asset.hash]).sort(([a], [b]) => a!.localeCompare(b!))]);
  return output;
}
