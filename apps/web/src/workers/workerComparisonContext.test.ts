import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item, PassiveTreeData } from '@webpob/core';

// Real public loaders, metadata, binary LUTs, calculation engine and message handler.
// Network failures are controlled; no numeric result or Oracle truth is supplied.
afterEach(() => vi.unstubAllGlobals());
async function fixture(game: GameId, failure = '') {
  vi.resetModules();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://example.test'); requests.push(url.pathname);
    const file = url.pathname.replace(/^\/data\//, '');
    if (url.pathname.includes('/api/timeless-lut/') || file === failure) return new Response('Unavailable', { status: 503 });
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
function timeless(game: GameId, family = 0): Item {
  const [name, line] = game === 'poe1'
    ? family === 0 ? ['Lethal Pride', 'Commanded leadership over 10000 warriors under Kaom']
      : ['Brutal Restraint', 'Denoted service of 500 dekhara in the akhara of Balbala']
    : family === 0 ? ['Heroic Tragedy', 'Remembrancing 421 songworthy deeds by the line of Vorana']
      : ['Undying Hate', 'Honouring 425 souls desecrated in the name of Amanamu'];
  return { id: `timeless-${family}`, name: name!, baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: [line!] };
}
function equip(build: Build, socket: number, item: Item): Build {
  const next = structuredClone(build); next.items[item.id] = item; next.tree.socketedJewels = { [socket]: item.id }; return next;
}

describe('actual worker comparison dependency generation and eligibility', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it(`${game} compares ordinary and different static Timeless subsets through both consumers`, async () => {
      const { build, socket, batch } = await fixture(game);
      const first = equip(build, socket, timeless(game));
      const second = equip(build, socket, timeless(game, 1));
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
      // The actual engine is applied to the corrected builds. This is paired
      // consistency evidence, not an independent upstream numeric golden.
      const firstResult = await batch([{ key: 'a', build: first }, { key: 'b', build: structuredClone(first) }]);
      expect(firstResult.a!.offence).toEqual(firstResult.b!.offence);
      expect(firstResult.a!.defence).toEqual(firstResult.b!.defence);
    }, 30000);
    it.each(['unallocated', 'wrong node', 'missing node', 'inactive weapon set', 'suppressed Historic', 'bricked rare', 'inactive spec', 'cluster child'] as const)(`${game} excludes %s Timeless residue from required data`, async mode => {
      const { build, tree, socket, batch, requests } = await fixture(game);
      const r2 = game === 'poe1'
        ? { ...timeless(game), name: 'Glorious Vanity', explicits: ['Bathed in the blood of 100 sacrificed in the name of Doryani'] }
        : timeless(game);
      let nodeId = socket;
      if (mode === 'wrong node') nodeId = tree.classStartNodeIds[build.classId]!;
      if (mode === 'missing node') nodeId = -1;
      if (mode === 'cluster child') {
        nodeId = 70001;
        tree.nodes[nodeId] = { ...tree.nodes[socket]!, id: nodeId }; build.tree.clusterNodeIds = [nodeId];
      }
      build.items[r2.id] = r2; build.tree.socketedJewels = { [nodeId]: r2.id };
      if (mode === 'unallocated') build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== socket);
      if (mode === 'inactive weapon set') { build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== socket); build.tree.weaponSet2NodeIds = [socket]; build.activeWeaponSet = 1; }
      if (mode === 'suppressed Historic') {
        // Explicit Historic on an earlier valid outer socket consumes the slot
        // even without a parseable Timeless transformation, exactly as the engine does.
        const earlier = Object.values(tree.nodes).filter(node => node.kind === 'jewel' && node.id < socket && !node.ascendancyId)[0];
        if (!earlier) {
          // Preserve a real socket ID and put the applicable jewel at the later real socket.
          const later = Object.values(tree.nodes).find(node => node.kind === 'jewel' && node.id > socket && !node.ascendancyId)!;
          build.tree.socketedJewels = { [socket]: 'first', [later.id]: r2.id }; build.tree.allocatedNodeIds.push(later.id);
        } else { build.tree.socketedJewels = { [earlier.id]: 'first', [socket]: r2.id }; build.tree.allocatedNodeIds.push(earlier.id); }
        build.items.first = { ...r2, id: 'first', name: 'Historic identity only', explicits: ['Historic'] };
      }
      if (mode === 'bricked rare') build.items[r2.id] = { ...r2, rarity: 'RARE', explicits: [] };
      if (mode === 'inactive spec') { build.treeSpecs = [structuredClone(build.tree)]; build.tree.socketedJewels = {}; }
      if (game === 'poe2' && mode === 'cluster child') { delete tree.nodes[nodeId]; }
      const outputs = await batch([{ key: 'test', build }]);
      expect(outputs.test!.context!.status, JSON.stringify(outputs.test!.context!.reasons)).toBe('ready');
      expect(outputs.test!.context!.assets.some(asset => /timeless|r2:/.test(asset.file))).toBe(false);
      expect(requests.some(file => /timeless-jewels|timeless-lut|\/timeless\//.test(file))).toBe(false);
    }, 30000);
  }
  it('active applicable R2 remains unknown and cannot produce a numeric candidate pair', async () => {
    const { build, socket, batch } = await fixture('poe1');
    const candidate = equip(build, socket, { ...timeless('poe1'), name: 'Glorious Vanity', explicits: ['Bathed in the blood of 100 sacrificed in the name of Doryani'] });
    const outputs = await batch([{ key: 'baseline', build }, { key: 'candidate', build: candidate }]);
    expect(outputs.candidate!.context).toMatchObject({ status: 'partial', dataRevision: null });
    expect(outputs.candidate!.context!.reasons).toContain('DATA_REVISION_UNKNOWN');
    const { candidateComparisonError } = await import('../utils/tradeCandidate');
    expect(candidateComparisonError(outputs.baseline!, build, outputs.candidate!, candidate, 'en')).toMatch(/unverified|incomplete/);
  }, 30000);
  it('a failed required static LUT cannot produce a successful batch', async () => {
    const { build, socket, batch } = await fixture('poe1', 'timeless/poe1-lethal-pride.bin');
    await expect(batch([{ key: 'test', build: equip(build, socket, timeless('poe1')) }])).rejects.toThrow(/Timeless Jewel asset/);
  }, 30000);
  it('node-power advisor preloads an allocated-path socket it can activate without adding ordinary context dependencies', async () => {
    const { build, socket, batch, requests, host } = await fixture('poe1');
    const candidate = equip(build, socket, timeless('poe1'));
    candidate.tree.allocatedNodeIds = candidate.tree.allocatedNodeIds.filter(id => id !== socket);
    expect((await batch([{ key: 'ordinary', build: candidate }])).ordinary!.context!.assets.some(asset => /timeless/.test(asset.file))).toBe(false);
    await host.onmessage!({ data: { type: 'NODE_POWER', requestId: 100, build: candidate, nodeId: socket } });
    expect(host.postMessage.mock.calls.at(-1)![0].type).toBe('NODE_POWER_RESULT');
    expect(requests).toContain('/data/timeless/poe1-lethal-pride.bin');
  }, 30000);
  it('best-skill selection preloads the alternate PoE 2 weapon-set jewel it evaluates', async () => {
    const { build, socket, batch, requests, host } = await fixture('poe2');
    const candidate = equip(build, socket, timeless('poe2'));
    candidate.tree.allocatedNodeIds = candidate.tree.allocatedNodeIds.filter(id => id !== socket);
    candidate.tree.weaponSet2NodeIds = [socket]; candidate.activeWeaponSet = 1;
    expect((await batch([{ key: 'ordinary', build: candidate }])).ordinary!.context!.assets.some(asset => /timeless/.test(asset.file))).toBe(false);
    await host.onmessage!({ data: { type: 'PICK_BEST_SKILL', requestId: 100, build: candidate } });
    expect(host.postMessage.mock.calls.at(-1)![0].type).toBe('PICK_BEST_SKILL_RESULT');
    expect(requests).toContain('/data/poe2-timeless-jewels.json');
  }, 30000);
  it('missing PoE 2 static metadata remains partial despite the engine fallback', async () => {
    const { build, socket, batch } = await fixture('poe2', 'poe2-timeless-jewels.json');
    const candidate = equip(build, socket, timeless('poe2'));
    const output = (await batch([{ key: 'test', build: candidate }])).test!;
    expect(output.context!.status).toBe('partial');
    expect(output.context!.reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
  }, 30000);
});
