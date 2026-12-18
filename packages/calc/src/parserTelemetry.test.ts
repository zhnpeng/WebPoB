import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PassiveNode } from '@webpob/core';
import { parseModLineWithProvenance } from './modParser.js';
import { collectBuildModCoverage } from './calcCoverage.js';
import { runCalcSetup } from './calcSetup.js';
import { createSamplePoe2Build, registerStatMatcher, type CompactStatMatcherPayload } from '@webpob/data';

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

  it('keeps Sniper multiline "up to\\n50%" joined as 1 parsed line without joining colon bullet headers', () => {
    const sniperWrapped: PassiveNode = {
      id: 11526,
      name: { en: 'Sniper', zh: '狙击手' },
      stats: ['Arrows gain Critical Damage Bonus as they travel farther, up to\n50% increased Critical Damage Bonus after 7 metres'],
      kind: 'notable',
      adjacent: [],
      x: 0,
      y: 0,
    };
    const sniperSplit: PassiveNode = {
      id: 11527,
      name: { en: 'Sniper Legacy', zh: '狙击手' },
      stats: [
        'Arrows gain Critical Hit Chance as they travel farther, up to',
        '40% increased Critical Hit Chance after 7 metres',
      ],
      kind: 'notable',
      adjacent: [],
      x: 0,
      y: 0,
    };
    const bulletHeader: PassiveNode = {
      id: 11528,
      name: { en: 'Bullet Header Node', zh: '标题节点' },
      stats: ["Target: Cadigan's Forge\n• 10% increased Armour"],
      kind: 'notable',
      adjacent: [],
      x: 0,
      y: 0,
    };

    const build = createSamplePoe2Build();
    const setup = runCalcSetup(build);
    setup.tree = {
      ...setup.tree,
      nodes: {
        [sniperWrapped.id]: sniperWrapped,
        [sniperSplit.id]: sniperSplit,
        [bulletHeader.id]: bulletHeader,
      },
    };
    setup.activeTreeNodes = new Set([sniperWrapped.id, sniperSplit.id, bulletHeader.id]);
    setup.allAllocatedNodeDefs = [sniperWrapped, sniperSplit, bulletHeader];
    setup.nodeOverrides = {};

    const coverage = collectBuildModCoverage(build, setup);
    const entries = coverage.details!.entries;

    const wrappedEntries = entries.filter(e => e.sourceId === 'tree:11526');
    expect(wrappedEntries).toHaveLength(1);
    expect(wrappedEntries[0]).toMatchObject({
      original: 'Arrows gain Critical Damage Bonus as they travel farther, up to 50% increased Critical Damage Bonus after 7 metres',
      parserStatus: 'matched',
    });

    const splitEntries = entries.filter(e => e.sourceId === 'tree:11527');
    expect(splitEntries).toHaveLength(1);
    expect(splitEntries[0]).toMatchObject({
      original: 'Arrows gain Critical Hit Chance as they travel farther, up to 40% increased Critical Hit Chance after 7 metres',
      parserStatus: 'matched',
    });

    expect(coverage.unparsedMods.filter(u => u.source.startsWith('Sniper'))).toEqual([]);

    const bulletEntries = entries.filter(e => e.sourceId === 'tree:11528');
    expect(bulletEntries.map(e => e.original)).toEqual(["Target: Cadigan's Forge", '• 10% increased Armour']);
  });
});
