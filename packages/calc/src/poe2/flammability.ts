/** Pre-1.0 trees retain the single-hit ignite calculation. */
export function baseFlammabilityDuration(treeVersion: string): number | undefined {
  return /^[1-9]\d*[_.]\d+/.test(treeVersion) ? 8 : undefined;
}
