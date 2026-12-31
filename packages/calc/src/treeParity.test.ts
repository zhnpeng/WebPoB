import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import { hydrateCompactTree, registerLocaleOverlay, type CompactTreePayload, type LocaleOverlayPack } from '@webpob/data';
import { registerOracleWorkerData } from './oracleTestFixtures.js';
import { parseModLines } from './modParser.js';

const fixture = new URL('../../../fixtures/oracle/tree-parity-baseline.json', import.meta.url);
const load = (file: string) => JSON.parse(readFileSync(new URL('../../../apps/web/public/data/' + file, import.meta.url), 'utf8'));
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function scan(game: GameId, version: string) {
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
  return (['zh-CN', 'zh-TW'] as const).map(locale => {
    const counts = { entries: 0, paired: 0, enHas_locEmpty: 0, structMismatch: 0, locOnly: 0, bothEmpty: 0,
      nodes: 0, nodeMismatch: 0, reordered: 0 };
    const exceptions: Record<string, string> = {};
    const inputs: unknown[] = [];
    for (const original of raw.nodes) {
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
  });
}

describe('original passive entries and whole-node semantic multisets', () => {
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

  it('keeps both Chinese locales at or below the measured gaps in each tree', () => {
    const current = [...scan('poe1', '3_30'), ...scan('poe2', '1_0')];
    if (process.env.UPDATE_TREE_PARITY === '1') writeFileSync(fixture, JSON.stringify(current, null, 2) + '\n');
    const baseline: typeof current = JSON.parse(readFileSync(fixture, 'utf8'));
    expect(current.map(r => [r.game, r.version, r.locale, r.inputs]))
      .toEqual(baseline.map(r => [r.game, r.version, r.locale, r.inputs]));
    for (const [index, row] of current.entries()) {
      const old = baseline[index]!;
      const label = row.game + ' ' + row.locale;
      for (const field of ['enHas_locEmpty', 'structMismatch', 'locOnly', 'nodeMismatch', 'bothEmpty'] as const) {
        expect(row.counts[field], label + ' ' + field).toBeLessThanOrEqual(old.counts[field]);
      }
      expect(row.counts.paired).toBeGreaterThanOrEqual(old.counts.paired);
      // An improvement on another node cannot buy a new exception.
      expect(Object.keys(row.exceptions).filter(id => !old.exceptions[id]), label).toEqual([]);
    }
  }, 60_000);
});
