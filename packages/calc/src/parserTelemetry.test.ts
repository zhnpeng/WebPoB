import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseModLineWithProvenance } from './modParser.js';
import { registerStatMatcher, type CompactStatMatcherPayload } from '@webpob/data';

function data<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8')) as T;
}

type StatLines = { st?: string[] };
type UniqueLines = { i?: string[]; e?: string[] };

const cases = [
  ['poe1', 'poe1-tree-3_30', 403, () => data<{ nodes: StatLines[] }>('poe1-tree-3_30').nodes.flatMap(node => node.st ?? [])],
  ['poe2', 'poe2-tree-0_5', 459, () => data<{ nodes: StatLines[] }>('poe2-tree-0_5').nodes.flatMap(node => node.st ?? [])],
  ['poe1', 'poe1-clusters', 112, () => Object.values(data<{ notables: Record<string, StatLines> }>('poe1-clusters').notables).flatMap(node => node.st ?? [])],
  ['poe1', 'poe1-uniques', 1712, () => data<{ uniques: UniqueLines[] }>('poe1-uniques').uniques.flatMap(item => [...item.i ?? [], ...item.e ?? []])],
  ['poe2', 'poe2-uniques', 440, () => data<{ uniques: UniqueLines[] }>('poe2-uniques').uniques.flatMap(item => [...item.i ?? [], ...item.e ?? []])],
] as const;

describe('runtime parser coverage', () => {
  it.each(cases)('%s %s stays within %i unsupported occurrences', (game, dataset, ceiling, loadLines) => {
    registerStatMatcher(data<CompactStatMatcherPayload>(`${game}-stat-matcher`));
    const lines = loadLines();
    expect(lines.length).toBeGreaterThan(0);
    const unsupported = lines.filter(line => parseModLineWithProvenance(line, dataset, { game }).status === 'unsupported');
    expect(unsupported.length).toBeLessThanOrEqual(ceiling);
  });
});
