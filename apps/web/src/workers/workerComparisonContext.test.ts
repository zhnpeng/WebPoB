import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item } from '@webpob/core';

// Real public loaders, metadata, calculation engine and message handler.
// Network failures are controlled; no numeric result or Oracle truth is supplied.
afterEach(() => vi.unstubAllGlobals());
async function fixture(game: GameId, failure = '') {
  vi.resetModules();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://example.test'); requests.push(url.pathname);
    const file = url.pathname.replace(/^\/data\//, '');
    if (file === failure) return new Response('Unavailable', { status: 503 });
    const local = path.join('apps/web/public/data', file);
    if (!url.pathname.startsWith('/data/') || !fs.existsSync(local)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(local), { headers: { 'Content-Type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
  }));
  const data = await import('@webpob/data');
  const version = game === 'poe1' ? '3_30' : '0_5';
  const tree = data.hydrateCompactTree(JSON.parse(fs.readFileSync(`apps/web/public/data/${game}-tree-${version}.json`, 'utf8')));
  data.registerTreeData(tree);
  const build = data.createEmptyBuild(game); build.tree.treeVersion = version;
  build.classId = game === 'poe1' ? 'Witch' : 'Sorceress'; build.ascendancyId = '';
  const start = tree.classStartNodeIds[build.classId]!;
  const socket = Object.values(tree.nodes).find(node => node.kind === 'jewel' && !node.ascendancyId
    && data.findShortestPathToNode(tree, new Set([start]), node.id).length > 0)!.id;
  build.tree.allocatedNodeIds = [start, ...data.findShortestPathToNode(tree, new Set([start]), socket)];
  if (!build.tree.allocatedNodeIds.includes(socket)) build.tree.allocatedNodeIds.push(socket);
  build.tree.socketedJewels = {}; build.treeSpecs = [];
  const host = { onmessage: null as null | ((event: { data: unknown }) => Promise<void>), postMessage: vi.fn() };
  vi.stubGlobal('self', host); await import('./calc.worker');
  let seq = 0;
  const batch = async (entries: Array<{ key: string; build: Build }>): Promise<Record<string, CalcOutput>> => {
    await host.onmessage!({ data: { type: 'CALC_BATCH', requestId: ++seq, builds: entries, locale: 'en' } });
    const message = host.postMessage.mock.calls.at(-1)![0];
    if (message.type === 'ERROR') throw new Error(message.message);
    expect(message.type).toBe('CALC_BATCH_RESULT'); return message.outputs;
  };
  return { build, tree, socket, batch, requests, host };
}
function sampleJewel(game: GameId, variant = 0): Item {
  const baseName = game === 'poe1' ? 'Crimson Jewel' : 'Ruby';
  const line = variant === 0 ? '7% increased maximum Life' : '12% increased Spell Damage';
  return { id: `jewel-${variant}`, name: `Synthetic Jewel ${variant}`, baseName, rarity: 'RARE', slotType: 'Any', quality: 0, implicits: [], explicits: [line] };
}
function equip(build: Build, socket: number, item: Item): Build {
  const next = structuredClone(build); next.items[item.id] = item; next.tree.socketedJewels = { [socket]: item.id }; return next;
}

describe('actual worker comparison dependency generation and eligibility', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it(`${game} compares ordinary and socketed-jewel builds through both consumers`, async () => {
      const { build, socket, batch } = await fixture(game);
      const first = equip(build, socket, sampleJewel(game, 0));
      const second = equip(build, socket, sampleJewel(game, 1));
      const { candidateComparisonError } = await import('../utils/tradeCandidate');
      const { ReferenceComparisonController, defaultReferenceServices } = await import('../utils/referenceComparison');
      for (const [baseline, candidate] of [[build, first], [first, build], [first, second]]) {
        const outputs = await batch([{ key: 'baseline', build: baseline! }, { key: 'candidate', build: candidate! }]);
        expect(outputs.baseline!.context!.status).toBe('ready'); expect(outputs.candidate!.context!.status).toBe('ready');
        expect(outputs.baseline!.context!.dataRevision).toBe(outputs.candidate!.context!.dataRevision);
        expect(candidateComparisonError(outputs.baseline!, baseline!, outputs.candidate!, candidate!, 'en')).toBeNull();
        const controller = new ReferenceComparisonController({ ...defaultReferenceServices, available: () => true,
          batch: async () => ({ current: outputs.baseline!, reference: outputs.candidate! }) });
        expect((await controller.resolve(candidate!, baseline!, 'en', ''))!.pair).not.toBeNull();
      }
      const firstResult = await batch([{ key: 'a', build: first }, { key: 'b', build: structuredClone(first) }]);
      expect(firstResult.a!.offence).toEqual(firstResult.b!.offence);
      expect(firstResult.a!.defence).toEqual(firstResult.b!.defence);
    }, 30000);
  }
  it('computes node-power and best-skill responses through the real worker message handler', async () => {
    const { build, socket, host } = await fixture('poe1');
    const candidate = equip(build, socket, sampleJewel('poe1', 0));
    candidate.tree.allocatedNodeIds = candidate.tree.allocatedNodeIds.filter(id => id !== socket);
    await host.onmessage!({ data: { type: 'NODE_POWER', requestId: 100, build: candidate, nodeId: socket } });
    expect(host.postMessage.mock.calls.at(-1)![0].type).toBe('NODE_POWER_RESULT');
    await host.onmessage!({ data: { type: 'PICK_BEST_SKILL', requestId: 101, build: candidate } });
    expect(host.postMessage.mock.calls.at(-1)![0].type).toBe('PICK_BEST_SKILL_RESULT');
  }, 30000);
});
