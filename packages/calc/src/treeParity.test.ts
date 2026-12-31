import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import { hydrateCompactTree, registerLocaleOverlay, type CompactTreePayload, type LocaleOverlayPack } from '@webpob/data';
import { registerOracleWorkerData } from './oracleTestFixtures.js';
import { parseModLines } from './modParser.js';

const fixture = new URL('../../../fixtures/oracle/tree-parity-baseline.json', import.meta.url);
const load = (file: string) => JSON.parse(readFileSync(new URL('../../../apps/web/public/data/' + file, import.meta.url), 'utf8'));
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function createScan(game: GameId, version: string) {
  registerOracleWorkerData(game);
  const pack: LocaleOverlayPack = load(game + '-i18n-zh-TW.json');
  registerLocaleOverlay(game, 'zh-TW', pack);
  const raw: CompactTreePayload = load(`${game}-tree-${version}.json`);
  const tree = hydrateCompactTree(raw);
  const cache = new Map<string, string>();
  function signature(lines: string[], source: string) {
    const key = JSON.stringify([lines, source]);
    if (!cache.has(key)) {
      const mods = parseModLines(lines, source, { game });
      cache.set(key, JSON.stringify(mods.map(m => JSON.stringify([
        m.name, m.type, m.value, m.flags, m.keywordFlags, m.tags, m.target, m.condition, m.omniDiv,
      ])).sort()));
    }
    return cache.get(key)!;
  }
  return async (locale: 'zh-CN' | 'zh-TW') => {
    const counts = { entries: 0, paired: 0, enHas_locEmpty: 0, structMismatch: 0, locOnly: 0, bothEmpty: 0,
      nodes: 0, nodeMismatch: 0, reordered: 0 };
    const exceptions: Record<string, string> = {};
    const inputs: unknown[] = [];
    for (const original of raw.nodes) {
      // Let the test runner process worker messages during a full-tree scan.
      if (inputs.length % 128 === 0) await setImmediate();
      const node = tree.nodes[original.id]!;
      const source = 'Tree: ' + node.name.en;
      const translated = locale === 'zh-CN' ? node.statsZh : node.statsZhTw;
      // Only official translations count. UI display fallback is not a translation.
      const official = locale === 'zh-CN' ? original.sz : pack.treeOverlays?.[version]?.nodeStats[node.id]
        ?? (game === 'poe1' ? pack.nodeStats[node.id] : undefined) ?? original.stz;
      inputs.push([node.id, original.k, node.stats, official]);
      let complete = true, differing = false;
      for (const [index, line] of node.stats.entries()) {
        counts.entries++;
        const localized = translated?.[index];
        if (!official?.[index]?.trim() || !localized) {
          complete = false;
          exceptions[node.id + '/' + index] = 'missing';
          continue;
        }
        counts.paired++;
        const en = signature([line], source), loc = signature([localized], source);
        if (en === loc) {
          if (en === '[]') counts.bothEmpty++;
          continue;
        }
        differing = true;
        const kind = en === '[]' ? 'locOnly' : loc === '[]' ? 'enHas_locEmpty' : 'structMismatch';
        counts[kind]++;
        exceptions[node.id + '/' + index] = kind;
      }
      if (!complete || !node.stats.length) continue;
      counts.nodes++;
      if (signature(node.stats, source) !== signature(translated!, source)) {
        counts.nodeMismatch++;
        exceptions[String(node.id)] = 'nodeMismatch';
      } else if (differing) counts.reordered++;
    }
    return { game, version, locale, inputs: fingerprint(inputs), counts, exceptions };
  };
}

describe('original passive entries and whole-node semantic multisets', () => {
  it('limits translation corrections to the affected node, version and line', () => {
    const raw: CompactTreePayload = load('poe1-tree-3_30.json');
    const node = raw.nodes.find(n => n.id === 18335)!;
    const original = node.sz![0]!;
    expect(hydrateCompactTree(raw).nodes[18335]!.statsZh![0]).toContain('非低血');
    expect(hydrateCompactTree({ ...raw, version: '3_29' }).nodes[18335]!.statsZh![0]).toBe(original);
    const other = raw.nodes.find(n => n.id === 12415)!;
    const copy = { ...other, sz: [original, original] };
    const tree = hydrateCompactTree({ ...raw, nodes: raw.nodes.map(n => n === other ? copy : n) });
    expect(tree.nodes[12415]!.statsZh).toEqual([original, original]);
    expect(node.sz![0]).toBe(original);
  });

  it('uses the exact PoE 2 version and never fills missing 1.0 nodes from the legacy pack', () => {
    const pack: LocaleOverlayPack = load('poe2-i18n-zh-TW.json');
    const tree: CompactTreePayload = load('poe2-tree-1_0.json');
    const old = { nodes: {}, nodeStats: { '901': ['legacy'] } };
    try {
      registerLocaleOverlay('poe2', 'zh-TW', { ...pack, nodeStats: old.nodeStats, treeOverlays: {
        '0_5': old, '1.0': old, '1_0': pack.treeOverlays!['1_0']!,
      } });
      expect(hydrateCompactTree(tree).nodes[901]!.statsZhTw).toEqual(['產生裂隙的技能傷害提高 12%']);
      registerLocaleOverlay('poe2', 'zh-TW', { ...pack, nodeStats: old.nodeStats, treeOverlays: { '0_5': old } });
      expect(hydrateCompactTree(tree).nodes[901]!.statsZhTw).toBeUndefined();
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', pack);
    }
  });

  type Row = Awaited<ReturnType<ReturnType<typeof createScan>>>;
  const update = process.env.UPDATE_TREE_PARITY === '1';
  const baseline: Row[] = JSON.parse(readFileSync(fixture, 'utf8'));
  const current: Row[] = [];
  // Share the English signature cache across locales, while reporting each scan independently.
  for (const [game, version] of [['poe1', '3_30'], ['poe2', '1_0']] as const) {
    let scan: ReturnType<typeof createScan> | undefined;
    it.each(['zh-CN', 'zh-TW'] as const)(game + ' ' + version + ' %s stays within the measured gaps', async locale => {
      scan ??= createScan(game, version);
      const row = await scan(locale);
      const index = (game === 'poe1' ? 0 : 2) + (locale === 'zh-CN' ? 0 : 1);
      const old = update ? row : baseline[index]!;
      expect(baseline).toHaveLength(4);
      expect(old).toMatchObject({ game, version, locale, inputs: row.inputs });
      expect(row.counts).toMatchObject({ enHas_locEmpty: 0, structMismatch: 0, locOnly: 0, nodeMismatch: 0 });
      const label = row.game + ' ' + row.locale;
      for (const field of ['enHas_locEmpty', 'structMismatch', 'locOnly', 'nodeMismatch', 'bothEmpty'] as const) {
        expect(row.counts[field], label + ' ' + field).toBeLessThanOrEqual(old.counts[field]);
      }
      expect(row.counts.paired).toBeGreaterThanOrEqual(old.counts.paired);
      // An improvement on another node cannot buy a new exception.
      expect(Object.keys(row.exceptions).filter(id => !old.exceptions[id]), label).toEqual([]);
      current[index] = row;
    }, 60_000);
  }
  afterAll(() => {
    // A filtered or failed run cannot replace the complete fixture.
    if (update && current.filter(Boolean).length === 4) writeFileSync(fixture, JSON.stringify(current, null, 2) + '\n');
  });
});
