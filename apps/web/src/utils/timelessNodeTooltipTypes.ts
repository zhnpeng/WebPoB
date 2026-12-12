export interface TimelessNodeAnnotation {
  mode: 'replace' | 'add';
  jewelNodeId: number;
  jewelName: string;
  jewelNameZh?: string;
  jewelType: string;
  conqueror?: string;
  seed?: number;
  isKeystone?: boolean;
  /** Replacement passive or keystone name (for `mode === 'replace'`). */
  newNameEn?: string;
  newNameZh?: string;
  /** Canonical English stats added or replacing the node's original stats. */
  stats: string[];
  /** Optional pre-localized Simplified Chinese stats (Traditional is derived via `toTraditionalZh`). */
  statsZh?: string[];
}
