export interface TimelessNodeAnnotation {
  /**
   * - 'replace': Passive node is conquered and replaced by a known keystone, notable, or small passive.
   * - 'add': Passive node keeps its original stats and gains deterministic Timeless / Desecrated bonus stats.
   * - 'conquered_pending': PoE 2 Notable passive is conquered by an active Timeless Jewel (`Heroic Tragedy` / `Undying Hate`),
   *   whose outcome is unavailable without solver data or a manual replacement.
   */
  mode: 'replace' | 'add' | 'conquered_pending';
  resolutionSource?: 'solved' | 'desecrated_override' | 'manual_override';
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
  /** Optional official game sprite icon key for replaced PoE 2 Timeless passives. */
  iconKey?: string;
  /** Canonical English stats added or replacing the node's original stats. */
  stats: string[];
  /** Optional pre-localized Simplified Chinese stats. */
  statsZh?: string[];
  /** Optional pre-localized Traditional Chinese stats. */
  statsZhTw?: string[];
}
