import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, registerTimelessJewelData, registerTimelessLutBuffer, getTimelessLutBuffer, type CompactTreePayload } from '@webpob/data';
import { createBinaryDatasetTimelessLutLookup, evaluateTimelessJewels, resolveTimelessZorathPath, runCalcSetup } from '../index.js';
import { buildTimelessJewelItemText, type SearchableTimelessJewelKey } from './timelessJewelFinder.js';

const dataDir = path.resolve(__dirname, '../../../../apps/web/public/data');
const data = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-timeless-jewels.json'), 'utf8'));
const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload);
const jewel = (id: string, key: SearchableTimelessJewelKey, seed: number, conqueror: string) =>
  parseItemText(buildTimelessJewelItemText({ jewelKey: key, seed, conqueror }), id, 'poe1')!;
registerTimelessJewelData("poe1", data);
const pride = jewel('pride', 'lethalPride', 10000, 'Kaom');
const second = jewel('second', 'lethalPride', 10001, 'Kaom');
const instinct = parseItemText('Rarity: UNIQUE\nUnnatural Instinct\nViridian Jewel\nRadius: Small\nImplicits: 0\nAllocated Small Passive Skills in Radius grant nothing\nGrants all bonuses of Unallocated Small Passive Skills in Radius', 'instinct', 'poe1')!;
const le16 = (n: number) => [n & 255, n >> 8 & 255];
function bytes(parts: Array<number[] | string>): Uint8Array {
  return Uint8Array.from(parts.flatMap(p => typeof p === "string" ? [...new TextEncoder().encode(p)] : p));
}
const lookup = () => createBinaryDatasetTimelessLutLookup(data, getTimelessLutBuffer);
function buildFor(allocated: number[], sockets: Record<number, string>) {
  const build = createEmptyBuild('poe1');
  build.classId = 'Witch';
  build.tree = { ...build.tree, treeVersion: '3_30', allocatedNodeIds: allocated, socketedJewels: sockets };
  build.items = { pride, second, instinct };
  return build;
}

describe('PoE 1 equipped Timeless runtime', () => {
  beforeAll(() => {
    registerTreeData(tree);
    registerTimelessJewelData('poe1', data);
    const file = data.jewels.lethalPride.file;
    registerTimelessLutBuffer(file, inflateRawSync(fs.readFileSync(path.join(dataDir, file))));
  });

  it('enables only the first Historic jewel including its item mods', () => {
    const build = buildFor([6230, 31683, 918], { 6230: pride.id, 31683: second.id });
    second.explicits.push('+100 to maximum Life');
    const both = runCalcSetup(build);
    const single = runCalcSetup(buildFor([6230, 31683, 918], { 6230: pride.id }));
    expect(both.timelessEval.details.map(d => d.seed)).toEqual([10000]);
    expect(both.timelessEval.addedStatLines).toEqual(single.timelessEval.addedStatLines);
    expect(both.db.sum('BASE', 'Life')).toEqual(single.db.sum('BASE', 'Life'));
  });

  it('requires a connected allocation for equipped Zorath path passives', () => {
    const allocated = new Set([26725, 57264]);
    expect(resolveTimelessZorathPath(tree, 26725, 'Witch', allocated)).toContain(57264);
    expect(resolveTimelessZorathPath(tree, 26725, 'Witch', allocated, { requireAllocatedPath: true })).toEqual([]);
    const meta = data.jewels.reclaimedMalevolence;
    const region = meta.nodeRegions["57264"];
    const local = Number(Object.entries(meta.localToGlobal).find(([, global]) => global === 525)![0]);
    const file = `r2:${meta.regionShardTemplate.replace("{region}", String(region))}`;
    registerTimelessLutBuffer(file, bytes(["ABZR", [region, 0], le16(100), le16(8000), le16(1), le16(1), le16(57264),
      [1, 1, local, 1, ...le16(1)], Array(meta.numSeeds - 1).fill(0)]));
    expect(lookup()!.lookupNode!("Reclaimed Malevolence", 100, 57264, 26725)?.stats.length).toBeGreaterThan(0);
    const zorath = jewel('zorath', 'reclaimedMalevolence', 100, 'Zorath');
    const result = evaluateTimelessJewels([{ nodeId: 26725, jewel: zorath }], tree, allocated, { lutLookup: lookup(), classId: 'Witch' });
    expect(result.details[0]?.nodesInRadius).toBe(0);
    expect(result.addedStatLines).toEqual([]);
  });

  it('excludes allocated suppressed passives while granting unallocated conquered passives', () => {
    const allocated = new Set([6230, 31683, 7903]);
    const common = { lutLookup: lookup(), useOfficialSmallNodeRules: true };
    const suppressed = evaluateTimelessJewels([{ nodeId: 6230, jewel: pride }], tree, allocated,
      { ...common, suppressedNodeIds: new Set([7903]) });
    expect(suppressed.addedStatLines).toEqual([]);
    const granted = evaluateTimelessJewels([{ nodeId: 6230, jewel: pride }], tree, new Set([6230, 31683]),
      { ...common, grantedNodeIds: new Set([7903]) });
    expect(granted.addedStatLines.flatMap(e => e.lines)).toContain('+4 to Strength');

    const equipped = runCalcSetup(buildFor([...allocated], { 6230: pride.id, 31683: instinct.id }));
    const unallocated = runCalcSetup(buildFor([6230, 31683], { 6230: pride.id, 31683: instinct.id }));
    expect(equipped.allAllocatedNodeDefs.some(n => n.id === 7903)).toBe(false);
    expect(unallocated.db.sum('BASE', 'Str') - equipped.db.sum('BASE', 'Str')).toBe(4);
  });

  it("grants a Glorious Vanity replacement without its original small passive stats", () => {
    const meta = data.jewels.gloriousVanity;
    const local = Number(Object.entries(meta.localToGlobal).find(([, global]) => global === 0)![0]);
    const file = `r2:${meta.shardTemplate.replace("{socketId}", "6230")}`;
    registerTimelessLutBuffer(file, bytes(["GVS1", le16(1), le16(meta.numSeeds), le16(7903),
      Array(meta.numSeeds).fill(2), Array.from({ length: meta.numSeeds }, () => [local, 9]).flat()]));
    const vanity = jewel("vanity", "gloriousVanity", 100, "Doryani");
    const build = buildFor([6230, 31683], { 6230: vanity.id, 31683: instinct.id });
    build.items[vanity.id] = vanity;
    const result = runCalcSetup(build);
    expect(result.timelessEval.suppressedNodeIds.has(7903)).toBe(true);
    expect(result.timelessEval.addedStatLines.flatMap(e => e.lines)).toContain("9% increased Fire Damage");
    build.tree.allocatedNodeIds.push(7903);
    const suppressed = runCalcSetup(build);
    expect(suppressed.timelessEval.addedStatLines.flatMap(e => e.lines)).not.toContain("9% increased Fire Damage");
  });
});
