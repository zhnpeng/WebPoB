export interface TimelessNodeAnnotation {
  /**
   * - 'replace': Passive node is conquered and replaced by a known keystone, notable, or small passive.
   * - 'add': Passive node keeps its original stats and gains deterministic Timeless / Desecrated bonus stats.
   * - 'conquered_pending': PoE 2 Notable passive is conquered by an active Timeless Jewel (`Heroic Tragedy` / `Undying Hate`),
   *   whose exact notable outcome is rolled server-side in PoE 2 until imported from character profile or selected by the player.
   */
  mode: 'replace' | 'add' | 'conquered_pending';
  jewelNodeId: number;
  jewelName: string;
  jewelNameZh?: string;
  jewelNameZhTw?: string;
  jewelType: string;
  conqueror?: string;
  seed?: number;
  isKeystone?: boolean;
  /** Replacement passive or keystone name (for `mode === 'replace'`). */
  newNameEn?: string;
  newNameZh?: string;
  newNameZhTw?: string;
  /** Canonical English stats added or replacing the node's original stats. */
  stats: string[];
  /** Optional pre-localized Simplified Chinese stats. */
  statsZh?: string[];
  /** Optional pre-localized Traditional Chinese stats. */
  statsZhTw?: string[];
}
