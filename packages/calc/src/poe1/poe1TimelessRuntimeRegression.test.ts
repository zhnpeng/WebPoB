import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, registerGemsData, registerTimelessJewelData, registerTimelessLutBuffer, getTimelessLutBuffer, type CompactTreePayload } from '@webpob/data';
import { createBinaryDatasetTimelessLutLookup, evaluateTimelessJewels, resolveTimelessZorathPath, runCalcSetup } from '../index.js';
import { runCalcDefence } from '../calcDefence.js';
import { computeOffence } from '../calcOffence.js';
import { parseModLines } from '../modParser.js';
import { ModDB } from '../modDb.js';
import { filterActiveHistoricJewels, parseTimelessJewel } from '../timelessTreeRuntime.js';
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
    registerGemsData('poe1', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')));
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

  it('excludes unconquered allocated small passives under Unnatural Instinct while preserving conquered allocated & unallocated passives (ModParser.lua:6689)', () => {
    const allocated = new Set([6230, 31683, 7903]);
    const common = { lutLookup: lookup(), useOfficialSmallNodeRules: true };
    const suppressed = evaluateTimelessJewels([{ nodeId: 6230, jewel: pride }], tree, allocated,
      { ...common, suppressedNodeIds: new Set([7903]) });
    expect(suppressed.addedStatLines).toEqual([]);
    const granted = evaluateTimelessJewels([{ nodeId: 6230, jewel: pride }], tree, new Set([6230, 31683]),
      { ...common, grantedNodeIds: new Set([7903]) });
    expect(granted.addedStatLines.flatMap(e => e.lines)).toContain('+4 to Strength');

    // Node 28330 (+10 Str) is inside Unnatural Instinct (31683) and OUTSIDE Lethal Pride (6230) -> suppressed when allocated.
    // Node 7903 is inside BOTH 6230 & 31683 -> conqueredBy makes it immune to Unnatural Instinct's allocated-small disable!
    const equipped = runCalcSetup(buildFor([6230, 31683, 7903, 28330], { 6230: pride.id, 31683: instinct.id }));
    const unallocated = runCalcSetup(buildFor([6230, 31683], { 6230: pride.id, 31683: instinct.id }));
    expect(equipped.allAllocatedNodeDefs.some(n => n.id === 28330)).toBe(false);
    expect(equipped.allAllocatedNodeDefs.some(n => n.id === 7903)).toBe(true);
    expect(unallocated.db.sum('BASE', 'Str') - equipped.db.sum('BASE', 'Str')).toBe(10);
  });

  it("grants a Glorious Vanity replacement without its original small passive stats for both unallocated and allocated conquered smalls", () => {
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
    const allocatedConquered = runCalcSetup(build);
    expect(allocatedConquered.timelessEval.suppressedNodeIds.has(7903)).toBe(true);
    expect(allocatedConquered.allAllocatedNodeDefs.some(n => n.id === 7903)).toBe(false);
    expect(allocatedConquered.timelessEval.addedStatLines.flatMap(e => e.lines)).toContain("9% increased Fire Damage");
  });

  it.each([
    ['致命的骄傲', 'Crimson Jewel'],
    ['Localized Jewel', '永恆珠寶'],
  ])('counts the unparsed Historic jewel %s (%s)', (name, baseName) => {
    const localized = { ...pride, name, baseName, explicits: [], rawText: undefined };
    expect(filterActiveHistoricJewels([{ nodeId: 6230, jewel: localized }, { nodeId: 31683, jewel: pride }], 'poe1'))
      .toEqual([{ nodeId: 6230, jewel: localized }]);
  });

  const socket = tree.nodes[6230]!;
  const keystoneId = 99999;
  const conquestTree = {
    ...tree,
    nodes: {
      ...tree.nodes,
      [keystoneId]: {
        ...socket, id: keystoneId, kind: 'keystone' as const,
        name: { en: 'Original Keystone', zh: 'Original Keystone' },
      },
    },
  };
  const allocated = new Set([socket.id, keystoneId]);
  const conquer = (line: string) => evaluateTimelessJewels([
    { nodeId: socket.id, jewel: { ...pride, explicits: [line], rawText: undefined } },
  ], conquestTree, allocated, { lutLookup: { affectedNodes: () => [keystoneId] } });

  it.each([
    ['Carved to glorify 3000 new faithful converted by High Templar Venarius', 'The Agnostic', 'TheAgnostic'],
    ['Bathed in the blood of 100 sacrificed in the name of Zerphi', 'Eternal Youth', 'EternalYouth'],
    ['Commanded leadership over 10000 warriors under Kiloava', 'Glancing Blows', 'GlancingBlows'],
    ['Denoted service of 500 dekhara in the akhara of Deshret', 'Wind Dancer', 'WindDancer'],
    ['Commissioned 2000 coins to commemorate Chitus', 'Supreme Ego', 'SupremeEgo'],
    ['Remembrancing 500 songworthy deeds by the line of Medved', 'The Unbreaking Circle', 'Unbreaking'],
  ])('replaces a keystone with %s', (line, name, flag) => {
    const result = conquer(line);
    expect(result.replacedKeystones.find(entry => entry.replacedNodeId === keystoneId)?.keystoneName).toBe(name);
    expect(result.addedMods).toContainEqual(expect.objectContaining({ name: flag, type: 'FLAG', value: true }));
  });

  it('preserves the original keystone when a conqueror has no replacement', () => {
    const result = conquer('Binding 100 souls to phylacteries to sustain Zorath');
    expect(result.details[0]?.conqueror).toBe('Zorath');
    expect(result.suppressedNodeIds.has(keystoneId)).toBe(false);
  });

  it('uses the selected structured variant', () => {
    const selected = {
      ...pride,
      rawText: undefined,
      variant: 2,
      explicits: [
        '{variant:2,3}Commanded leadership over 10000 warriors under Kaom',
        '{variant:3}Commanded leadership over 10001 warriors under Rakiata',
      ],
    };
    expect(parseTimelessJewel(selected, 'poe1')).toMatchObject({ seed: 10000, conqueror: 'Kaom' });
  });

  it('applies Weighted Exchange to non-critical max hits and critical effective hit pool', () => {
    const build = buildFor([], {});
    build.config.enemyIsBoss = 'None';
    build.config.rawInputs = { enemyCritChance: 100, enemyCritDamage: 30 };
    const baseline = runCalcDefence(build, runCalcSetup(build)).defence;
    const setup = runCalcSetup(build);
    const result = conquer('Subjugating 100 souls in the thrall of Ulaman');
    setup.db.addMods(result.addedMods);
    const weighted = runCalcDefence(build, setup).defence;
    expect(weighted.maxPhysHitTaken).toBeCloseTo(Math.round(baseline.maxPhysHitTaken / 1.15), 0);
    expect(weighted.effectiveHitPool).toBeCloseTo(Math.round(baseline.effectiveHitPool / 0.7), 0);
  });

  it('applies only Life increases and reductions to Maximum Rage before clamping active Rage', () => {
    const result = conquer('Subjugating 100 souls in the thrall of Tecrod');
    expect(result.addedMods).toContainEqual(expect.objectContaining({
      name: 'LifeIncAppliesToMaximumRagePct', type: 'BASE', value: 20,
    }));
    const build = buildFor([], {});
    build.config.rage = 50;
    const conversion = result.replacedKeystones[0]!.descriptionLines[1]!;
    build.config.customMods = [conversion, '+10 to Maximum Rage', '100% increased maximum Life',
      '25% reduced maximum Life', '20% less maximum Life'].join('\n');
    const setup = runCalcSetup(build);
    expect(setup.db.sum('BASE', 'MaximumRage')).toBe(16);
    expect(setup.db.getEvalContext().stats.Rage).toBe(46);
    expect(setup.db.getEvalContext().conditions.HaveMaximumRage).toBe(true);
  });

  it('copies Life Recoup to Mana and applies the recovery penalty to both', () => {
    const build = buildFor([], {});
    const setup = runCalcSetup(build);
    const result = conquer('Subjugating 100 souls in the thrall of Kurgal');
    setup.db.addMods([
      ...result.addedMods,
      ...parseModLines(['20% of Damage taken Recouped as Life', '10% of Damage taken Recouped as Mana'], 'Test', { game: 'poe1' }),
    ]);
    runCalcDefence(build, setup);
    expect(setup.db.getEvalContext().stats).toMatchObject({ LifeRecoupRecoveryPct: 10, ManaRecoupRecoveryPct: 15 });
  });

  it('caps all three raised minions and gates The Loyal Few bonuses on the matching minion', () => {
    const result = conquer('Subjugating 100 souls in the thrall of Amanamu');
    const db = new ModDB();
    db.addMods(result.addedMods);
    for (const kind of ['Spectre', 'Skeleton', 'Zombie']) expect(db.override('Active' + kind + 'Limit')).toBe(1);
    expect(db.more('MinionDamage')).toBe(1);
    expect(db.more('MinionDamageTaken')).toBe(1);
    expect(db.sum('BASE', 'MinionNonChaosDamageGainAsChaos')).toBe(0);
    db.setCondition('HaveSkeleton', true);
    db.setCondition('HaveZombie', true);
    db.setCondition('HaveSpectre', true);
    expect(db.more('MinionDamage')).toBeCloseTo(1.1);
    expect(db.more('MinionDamageTaken')).toBeCloseTo(0.9);
    expect(db.sum('BASE', 'MinionNonChaosDamageGainAsChaos')).toBe(10);
  });

  it('exposes the full Celestial Mathematics description and Ward contribution', () => {
    const result = conquer('Remembrancing 500 songworthy deeds by the line of Uhtred');
    expect(result.replacedKeystones.find(entry => entry.replacedNodeId === keystoneId)?.descriptionLines[0])
      .toContain('Added Cold Damage equal to 15% of Ward');
    expect(result.addedMods).toContainEqual(expect.objectContaining({ name: 'UnbrokenWardAsColdPct', type: 'BASE', value: 15 }));
  });

  it.each([
    ['poe1_heavystrike', true],
    ['poe1_cyclone', false],
    ['poe1_arc', false],
  ] as const)('applies Celestial Mathematics to eligible Ward-powered attacks (%s)', (gemId, addsCold) => {
    const build = buildFor([], {});
    build.mainSkillGroupId = 'test';
    build.skills = [{ id: 'test', label: 'Test', enabled: true, gems: [{
      instanceId: 'active', gemId, level: 20, quality: 0, enabled: true,
    }] }];
    build.items.weapon = {
      id: 'weapon', name: 'Driftwood Club', baseName: 'Driftwood Club',
      rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 6, physicalMax: 8, attacksPerSecond: 1.45, critChance: 5 },
    };
    build.equipped['Weapon 1'] = 'weapon';
    const setup = runCalcSetup(build);
    const defence = { ...runCalcDefence(build, setup).defence, ward: 100 };
    const baseline = computeOffence(build, setup.db, defence).averageHit;
    expect(baseline).toBeGreaterThan(0);
    setup.db.addMods(conquer('Remembrancing 500 songworthy deeds by the line of Uhtred').addedMods);
    // Upstream PoB 1 Data/ModCache.lua:22560 requires Condition:UnbrokenWard and NOT Condition:WardNotBreak
    expect(computeOffence(build, setup.db, defence).averageHit).toBe(baseline);
    setup.db.setCondition('UnbrokenWard', true);
    const ward = computeOffence(build, setup.db, defence).averageHit;
    if (addsCold) {
      expect(ward).toBeGreaterThan(baseline);
      setup.db.addMod({ name: 'WardAvoidBreakChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Test' });
      expect(computeOffence(build, setup.db, defence).averageHit).toBe(ward);
      build.items.flask = { id: 'flask', name: "Olroth's Resolve", baseName: 'Iron Flask', slotType: 'Flask 1',
        quality: 0, rarity: 'UNIQUE', implicits: [], explicits: ['Ward does not Break during Effect'] };
      build.equipped['Flask 1'] = 'flask';
      build.config.rawInputs = { conditionUnbrokenWard: true };
      for (const active of [false, true]) {
        build.activeFlaskSlots = { 'Flask 1': active };
        const flaskSetup = runCalcSetup(build);
        flaskSetup.db.addMod({ name: 'Ward', type: 'OVERRIDE', value: 100, flags: 0, keywordFlags: 0, source: 'Test' });
        const flaskDefence = runCalcDefence(build, flaskSetup).defence;
        flaskSetup.db.addMods(conquer('Remembrancing 500 songworthy deeds by the line of Uhtred').addedMods);
        expect(computeOffence(build, flaskSetup.db, flaskDefence).averageHit).toBe(active ? baseline : ward);
        flaskSetup.db.addMods(parseModLines(['Gain Added Chaos Damage equal to 12% of Ward'], 'Test', { game: 'poe1' }));
        expect(flaskSetup.db.sum('BASE', 'ChaosMin')).toBe(active ? 0 : 12);
      }
    } else {
      expect(ward).toBe(baseline);
    }
  });
});
