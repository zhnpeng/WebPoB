import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { KeywordFlag, type Build, type CalcOutput, type Item, type TimelessJewelDataset } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import { getTreeForGame, setLatestTreeVersion } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { createEmptyEvalContext, evaluateModTags } from '../modTagEval.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { evaluateTimelessJewels, parseTimelessJewel } from '../timelessTreeRuntime.js';
import { extractPoe2DesecratedOverrideNames, Poe2TinyMt32, solvePoe2TimelessSocket } from './poe2TimelessSolver.js';

const dataset: TimelessJewelDataset = JSON.parse(readFileSync(new URL(
  '../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url,
), 'utf8'));
const overrideLines = dataset.poe2SolverByTree!['1_0']!.desecratedOverrides
  .flatMap(({ dn, sd }) => sd.map(stat => ({ name: dn, stat })));

function oracleBuild(id: string): Build {
  return xmlToBuild(snapshots.find(snapshot => snapshot.id === `poe2-timeless-${id}`)!.xml);
}

function socketedJewel(build: Build, socket: number): Item {
  return build.items[build.tree.socketedJewels![socket]!]!;
}

function overrideLine(name: string): string {
  return `One Conquered Notable Passive Skill becomes ${name}`;
}

function allocateConnectedNode(build: Build, target: number) {
  const tree = getTreeForGame('poe2', '1_0');
  const allocated = new Set(build.tree.allocatedNodeIds);
  const queue = [target];
  const towardTarget = new Map<number, number>();
  for (const id of queue) {
    if (allocated.has(id)) {
      for (let step = towardTarget.get(id); step !== undefined; step = towardTarget.get(step)) {
        build.tree.allocatedNodeIds.push(step);
      }
      return;
    }
    for (const neighbor of tree.nodes[id]!.adjacent) {
      if (neighbor === target || towardTarget.has(neighbor) || !tree.nodes[neighbor] || tree.nodes[neighbor]!.ascendancyId) continue;
      towardTarget.set(neighbor, id);
      queue.push(neighbor);
    }
  }
  throw new Error(`No path to node ${target}`);
}

beforeAll(() => {
  registerOracleData();
  setLatestTreeVersion('poe2', '1_0');
});

describe('PoE 2 1.0 Timeless Jewel seeds', () => {
  it.each([
    [26725, 12545], [60735, 32675], [61834, -21986],
    [7960, -7487], [55190, -32132], [26196, 3179],
  ])('rolls the Heroic Tragedy 5998 break value at socket %i', (socketNodeId, breakValue) => {
    expect(solvePoe2TimelessSocket({
      jewelType: 'Heroic Tragedy', seed: 5998, socketNodeId, treeVersion: '1_0', dataset,
    })?.breakValue).toBe(breakValue);
  });

  it.each(['structured', 'raw'] as const)('applies all active variants independently per %s physical line', source => {
    const jewel = socketedJewel(oracleBuild('undying-hate-15242-60735-desecrated-override'), 60735);
    jewel.selectedVariant = 1;
    jewel.variantAlts = [2];
    const first = `{variant:1}${overrideLine('Certain Hand')}\r\n{variant:3}${overrideLine('Kingslayer')}`;
    const second = `{variant:2}${overrideLine('Unburdened Shadow')}`;
    jewel.implicits = source === 'structured' ? [first] : [];
    jewel.explicits = source === 'structured' ? [second] : [];
    jewel.rawText = [first, second].join('\n');
    expect(extractPoe2DesecratedOverrideNames(jewel)).toEqual(['Certain Hand', 'Unburdened Shadow']);
    jewel.variant = 3;
    expect(extractPoe2DesecratedOverrideNames(jewel)).toEqual(['Kingslayer', 'Unburdened Shadow']);
  });

  it.each(['structured', 'raw'] as const)('solves a seed on an alternate variant in %s item text', source => {
    const build = oracleBuild('undying-hate-15242-60735-desecrated-override');
    const jewel = socketedJewel(build, 60735);
    const seedLine = '{variant:2}Glorifying the defilement of 20173 souls in tribute to Amanamu';
    const overrideAndSeed = `{variant:1}${overrideLine('Certain Hand')}\r\n${seedLine}`;
    const staleSeed = 'Honouring 15242 souls desecrated in the name of Amanamu';
    jewel.selectedVariant = 1;
    jewel.variantAlts = [2];
    jewel.implicits = [];
    jewel.explicits = source === 'structured' ? [overrideAndSeed] : [];
    jewel.rawText = source === 'structured' ? staleSeed : overrideAndSeed;
    allocateConnectedNode(build, 9472);

    expect(parseTimelessJewel(jewel, 'poe2')).toMatchObject({ seed: 20173, conqueror: 'Amanamu' });
    const { nodeOverrides, timelessEval } = runCalcSetup(build);
    expect(timelessEval.details).toMatchObject([{ nodeId: 60735, seed: 20173 }]);
    expect(nodeOverrides[9472]?.name).toBe('Certain Hand');
  });

  it('conquers Staggering Wounds as Natural Energies at Heroic Tragedy 5998 socket 60735', () => {
    expect(solvePoe2TimelessSocket({
      jewelType: 'Heroic Tragedy', seed: 5998, socketNodeId: 60735, treeVersion: '1_0', dataset,
    })?.notables.get(61104)).toMatchObject({
      nameEn: 'Natural Energies', stats: ['40% increased maximum Energy Shield', '+10% to Lightning Resistance'],
    });
  });

  it.each([
    [60735, 9986, 63086, 7449], [26725, 16946, 4331, 5410], [61834, -6322, 27417, 52245],
    [7960, -24555, 64139, 46384], [55190, -25917, 5580, 4331], [26196, -30562, 20289, 32148],
  ])('places single and dual desecrated overrides at Undying Hate 15242 socket %i', (socketNodeId, breakValue, first, second) => {
    const params = { jewelType: 'Undying Hate' as const, seed: 15242, socketNodeId, treeVersion: '1_0', dataset };
    const single = solvePoe2TimelessSocket({ ...params, desecratedOverrideNames: ['Kingslayer'] })!;
    const dual = solvePoe2TimelessSocket({ ...params, desecratedOverrideNames: ['Kingslayer', 'Twisted Steel'] })!;
    expect(single.breakValue).toBe(breakValue);
    expect(dual.breakValue).toBe(breakValue);
    expect(single.desecratedOverrides.map(override => override.targetNodeId)).toEqual([first]);
    expect(dual.desecratedOverrides.map(override => override.targetNodeId)).toEqual([first, second]);
    expect(new Set(dual.desecratedOverrides.map(override => override.targetNodeId)).size).toBe(2);
    expect(dual.notables.get(first)).toMatchObject({ nameEn: 'Kingslayer', overrideSlot: 1 });
    expect(dual.notables.get(second)).toMatchObject({ nameEn: 'Twisted Steel', overrideSlot: 2 });
  });

  it.each([
    ['{desecrated}一个被抑制的核心天赋变为 弑君者', '一个被抑制的核心天赋变为 异形钢铁'],
    ['{desecrated}一個被征服的核心天賦技能變為 弒君者', '一個被征服的核心天賦技能變為 扭曲堅鋼'],
  ])('recognizes localized desecrated modifiers %s', (first, second) => {
    const jewel = socketedJewel(oracleBuild('undying-hate-15242-60735-desecrated-override'), 60735);
    jewel.explicits = [first, second];
    expect(solvePoe2TimelessSocket({
      jewelType: 'Undying Hate', seed: 15242, socketNodeId: 60735, treeVersion: '1_0', dataset, jewel,
    })?.desecratedOverrides.map(({ targetNodeId, override }) => [targetNodeId, override.dn]))
      .toEqual([[63086, 'Kingslayer'], [7449, 'Twisted Steel']]);
  });

  it('rejects the upper tail of an uneven roll and accepts the last in-range draw', () => {
    const rng = new Poe2TinyMt32([5998, 6, 1, 4, 0]);
    const draw = vi.spyOn(rng, 'nextUint32')
      .mockReturnValueOnce(0xffffffff).mockReturnValueOnce(0xfffffffc).mockReturnValueOnce(0xfffffffb);
    expect(rng.roll(1)).toBe(0);
    expect(draw).not.toHaveBeenCalled();
    expect(rng.roll(6)).toBe(5);
    expect(draw).toHaveBeenCalledTimes(3);
    draw.mockReturnValueOnce(0xffffffff);
    expect(rng.roll(65536)).toBe(65535);
  });

  it('rejects seeds outside each jewel domain and unavailable socket or tree metadata', () => {
    const params = { jewelType: 'Heroic Tragedy' as const, seed: 5998, socketNodeId: 60735, treeVersion: '1_0', dataset };
    for (const seed of [99, 8001, 5998.5, NaN]) {
      expect(solvePoe2TimelessSocket({ ...params, seed })).toBeNull();
    }
    for (const seed of [78, 30978]) {
      expect(solvePoe2TimelessSocket({ ...params, jewelType: 'Undying Hate', seed })).toBeNull();
    }
    expect(solvePoe2TimelessSocket({ ...params, socketNodeId: 11184 })).toBeNull();
    for (const treeVersion of ['0_5', 'constructor', '__proto__', 'toString', '9_9']) {
      expect(solvePoe2TimelessSocket({ ...params, treeVersion }), treeVersion).toBeNull();
    }
    const sockets = Object.create({ [params.socketNodeId]: dataset.poe2SolverByTree!['1_0']!.sockets[60735] });
    const inheritedSocketDataset = { ...dataset, poe2SolverByTree: { '1_0': { ...dataset.poe2SolverByTree!['1_0']!, sockets } } };
    expect(solvePoe2TimelessSocket({ ...params, dataset: inheritedSocketDataset })).toBeNull();
    const nearSinister = solvePoe2TimelessSocket({ ...params, socketNodeId: 33631 })!;
    expect(nearSinister.candidateNodeIds).not.toContain(11184);
    expect(nearSinister.notables.has(11184)).toBe(false);
  });
});

describe('PoE 2 desecrated notable Tribute thresholds', () => {
  it('covers all 25 notables and their 27 stat lines', () => {
    expect(new Set(overrideLines.map(line => line.name)).size).toBe(25);
    expect(overrideLines).toHaveLength(27);
  });

  it.each(overrideLines)('gates $name — $stat at its exact Tribute threshold', ({ name, stat }) => {
    const { 1: clause, 2: thresholdText } = stat.match(/^(.+) (?:if|while) you have at least (\d+) Tribute$/i)!;
    const threshold = Number(thresholdText);
    expect([100, 200]).toContain(threshold);
    const mods = parseModLines([stat], name, { game: 'poe2' });
    const tag = { type: 'StatThreshold', stat: 'Tribute', threshold };
    expect(mods).not.toHaveLength(0);
    expect(mods).toEqual(parseModLines([clause!], name, { game: 'poe2' })
      .map(mod => ({ ...mod, tags: [...(mod.tags ?? []), tag] })));

    const base = Math.ceil(threshold / 1.2);
    for (const [baseTribute, active] of [[base - 1, false], [base, true]] as const) {
      const db = new ModDB();
      db.addMods(parseModLines([`+${baseTribute} to Tribute`, '20% increased Tribute'], 'Disciple of Darkness', { game: 'poe2' }));
      const context = createEmptyEvalContext();
      context.stats.Tribute = Math.floor(db.calcStat('Tribute').total);
      context.conditions.EnemyRareOrUnique = true;
      context.skillTypes = { Cooldown: true };
      expect(context.stats.Tribute).toBe(active ? threshold : threshold - 1);
      for (const mod of mods) expect(evaluateModTags(mod, context).active).toBe(active);
    }
  });

  it('keeps Kingslayer scoped to hits against rare or unique enemies', () => {
    const mod = parseModLines([overrideLines.find(line => line.name === 'Kingslayer')!.stat], 'Kingslayer', { game: 'poe2' })[0]!;
    expect(mod).toMatchObject({ name: 'Damage', type: 'INC', value: 50, keywordFlags: KeywordFlag.Hit });
    const context = createEmptyEvalContext();
    context.stats.Tribute = 100;
    context.conditions.EnemyRareOrUnique = false;
    expect(evaluateModTags(mod, context).active).toBe(false);
  });

  it('rejects nested Tribute threshold suffixes', () => {
    expect(parseModLines(['8% increased Spirit if you have at least 100 Tribute if you have at least 200 Tribute'],
      'Nested Tribute', { game: 'poe2' })).toEqual([]);
  });

  it.each([
    ['Toll of Agony', 200, 'unmodeled-non-melee-thorns-retaliation'],
    ['Grand Tribute', 100, 'unmodeled-remnant-collection-range'],
    ['Stratified Wards', 200, 'unmodeled-charm-charge-regeneration'],
  ])('reports the simulation limit of %s at Tribute 99, 100, 199 and 200', (name, threshold, reason) => {
    const build = oracleBuild('undying-hate-15242-60735-desecrated-override');
    const jewel = socketedJewel(build, 60735);
    const modifiers = ['Glorifying the defilement of 15242 souls in tribute to Amanamu', overrideLine(name)];
    jewel.explicits = modifiers;
    const solved = solvePoe2TimelessSocket({ jewelType: 'Undying Hate', seed: 15242, socketNodeId: 60735, treeVersion: '1_0', jewel })!;
    const { targetNodeId } = solved.desecratedOverrides[0]!;
    allocateConnectedNode(build, targetNodeId);
    const base = runCalcSetup(build).db.sum('BASE', 'Tribute');

    for (const tribute of [99, 100, 199, 200]) {
      jewel.explicits = [...modifiers, `+${tribute - base} to Tribute`];
      const { db } = runCalcSetup(build);
      expect(db.getEvalContext().stats.Tribute).toBe(tribute);
      const result = calculateBuild(build);
      const utility = result.coverage?.details?.entries.find(entry => entry.sourceId === `tree:${targetNodeId}` && entry.reason === reason);
      expect(utility).toMatchObject({ source: name, status: tribute >= threshold ? 'ignored' : 'inactive', parserStatus: 'matched' });
      expect(result.coverage?.unparsedMods.some(entry => entry.text === utility!.original)).toBe(false);
      if (name === 'Stratified Wards') {
        expect(db.getEvalContext().stats.CharmLimit).toBe(tribute >= 100 ? 1 : 0);
        const withBeltlessCharm: Build = {
          ...build,
          equipped: { ...build.equipped },
          items: {
            ...build.items,
            fallCharm1: {
              id: 'fallCharm1',
              name: 'The Fall of the Axe',
              baseName: 'Silver Charm',
              rarity: 'UNIQUE',
              slotType: 'Charm 1',
              quality: 0,
              implicits: ['Used when you are Slowed'],
              explicits: ['Grants Onslaught during Effect'],
            },
          },
          activeFlaskSlots: { 'Charm 1': true },
          config: { ...build.config, onslaught: false },
        };
        delete withBeltlessCharm.equipped.Belt;
        withBeltlessCharm.equipped['Charm 1'] = 'fallCharm1';
        const charmSetup = runCalcSetup(withBeltlessCharm);
        const charmOut = calculateBuild(withBeltlessCharm);
        expect(charmSetup.db.getEvalContext().stats.CharmLimit).toBe(tribute >= 100 ? 1 : 0);
        expect(Boolean(charmSetup.db.getEvalContext().conditions.UsingCharm)).toBe(tribute >= 100);
        expect(Boolean(charmSetup.db.getEvalContext().conditions.Onslaught)).toBe(tribute >= 100);
        expect(charmOut.defence.movementSpeedPct).toBe(tribute >= 100 ? 110 : 100);
      }
    }
  });
});

describe('PoE 2 calculateBuild Timeless conquest', () => {
  it('removes the empty Charm slot when Hunter’s Talisman becomes Furs and Leather', () => {
    const build = oracleBuild('heroic-tragedy-medved-38615');
    const jewel = socketedJewel(build, 38615);
    build.equipped = {};
    build.tree.socketedJewels = {};
    allocateConnectedNode(build, 34483);
    allocateConnectedNode(build, 33099);
    const vanilla = runCalcSetup(build).db.getEvalContext();
    expect(vanilla.stats.CharmLimit).toBe(1);
    expect(vanilla.multipliers.EmptyCharmSlot).toBe(1);

    build.tree.socketedJewels[34483] = jewel.id;
    const conquered = runCalcSetup(build);
    expect(conquered.nodeOverrides[33099]?.name).toBe('Furs and Leather');
    expect(conquered.db.getEvalContext().stats.CharmLimit).toBe(0);
    expect(conquered.db.getEvalContext().multipliers.EmptyCharmSlot).toBe(0);

    const belt: Item = { id: 'belt', name: 'Rawhide Belt', baseName: 'Rawhide Belt', rarity: 'NORMAL',
      slotType: 'Belt', quality: 0, implicits: ['Has 2 Charm Slots'], explicits: [] };
    build.items[belt.id] = belt;
    build.equipped.Belt = belt.id;
    expect(runCalcSetup(build).db.getEvalContext().stats.CharmLimit).toBe(2);
    belt.implicits = [];
    expect(runCalcSetup(build).db.getEvalContext().stats.CharmLimit).toBe(1);

    const fallOfTheAxe: Item = {
      id: 'charm2',
      name: 'The Fall of the Axe',
      baseName: 'Silver Charm',
      rarity: 'UNIQUE',
      slotType: 'Charm 2',
      quality: 0,
      implicits: ['Used when you are Slowed'],
      explicits: ['Grants Onslaught during Effect'],
    };
    build.items[fallOfTheAxe.id] = fallOfTheAxe;
    build.equipped['Charm 2'] = fallOfTheAxe.id;
    build.activeFlaskSlots = { 'Charm 2': true };
    build.config.onslaught = false;

    // With Heroic Tragedy Medved socketed at 34483, Hunter's Talisman (33099) is conquered
    // into Furs and Leather, so CharmLimit is 1 and Charm 2 activates neither Onslaught nor UsingCharm.
    const conqueredSetup = runCalcSetup(build);
    const conqueredOut = calculateBuild(build);
    const conqueredInactiveCharmOut = calculateBuild({ ...build, activeFlaskSlots: {} });
    expect(conqueredSetup.db.getEvalContext().stats.CharmLimit).toBe(1);
    expect(conqueredSetup.db.getEvalContext().conditions.Onslaught).toBeFalsy();
    expect(conqueredSetup.db.getEvalContext().conditions.UsingCharm).toBeFalsy();
    expect(conqueredOut.defence.movementSpeedPct).toBe(100);
    expect(conqueredOut.defence.movementSpeedPct).toBe(conqueredInactiveCharmOut.defence.movementSpeedPct);

    // Removing the Timeless Jewel restores Hunter's Talisman (+1 Charm Slot -> CharmLimit 2),
    // activating The Fall of the Axe in Charm 2 (+10% Onslaught + 6% Lucky Rabbit Foot = 116%, or 110% without 59303).
    delete build.tree.socketedJewels[34483];
    const unconqueredSetup = runCalcSetup(build);
    const unconqueredOut = calculateBuild(build);
    expect(unconqueredSetup.db.getEvalContext().stats.CharmLimit).toBe(2);
    expect(unconqueredSetup.db.getEvalContext().conditions.Onslaught).toBe(true);
    expect(unconqueredSetup.db.getEvalContext().conditions.UsingCharm).toBe(true);
    expect(unconqueredOut.defence.movementSpeedPct).toBe(116);
    const withoutLuckyRabbitFoot = {
      ...build,
      tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 59303) },
    };
    expect(calculateBuild(withoutLuckyRabbitFoot).defence.movementSpeedPct).toBe(110);
  });

  it('uses the other weapon set’s effective Oaken Form for Infernal Cry uptime', () => {
    const fixture = snapshots.find(snapshot => snapshot.id === 'poe2_p95_warrior_warcry_cooldown_recovery')!;
    const build = xmlToBuild(fixture.xml.replace(/treeVersion="[^"]+"/, 'treeVersion="1_0"'));
    // Connected Warrior paths to Urgent Call and its jewel socket.
    build.tree.allocatedNodeIds = [47175, 38646, 23570, 41031, 54232, 16168, 25374, 53589, 48670, 51299,
      35265, 31903, 37258, 28304, 21762, 51561, 17999, 63979, 9750];
    build.tree.weaponSet1NodeIds = [];
    build.tree.weaponSet2NodeIds = [1169, 39047];
    build.activeWeaponSet = 1;
    build.skills[0]!.weaponSets = [1];
    build.skills[1]!.weaponSets = [2];
    const vanilla = calculateBuild(build).offence;

    const jewel = socketedJewel(oracleBuild('heroic-tragedy-medved-38615'), 38615);
    build.items[jewel.id] = jewel;
    build.tree.socketedJewels = { 39047: jewel.id };
    const setTwo = runCalcSetup({ ...build, activeWeaponSet: 2 });
    const oakenForm = setTwo.nodeOverrides[1169]!;
    expect(oakenForm.name).toBe('Oaken Form');
    const automatic = calculateBuild(build).offence;
    expect(automatic.totalDps).toBeLessThan(vanilla.totalDps);

    build.tree.nodeOverrides = { 1169: { ...oakenForm, conqueredBy: 'Heroic Tragedy:Medved:100:39047' } };
    const manual = calculateBuild(build).offence;
    expect(automatic.totalDps).toBe(manual.totalDps);
    expect(automatic.averageHit).toBe(manual.averageHit);
  });

  it.each([false, true])('assigns overlapped Tribute, keystones and Desecrated grants once (ignoreJewelLimits=%s)', ignoreJewelLimits => {
    const build = oracleBuild('heroic-tragedy-medved-38615');
    build.tree.allocatedNodeIds.push(16820, 27980, 270, 56219, 52764, 17820);
    const abyss = socketedJewel(oracleBuild('undying-hate-amanamu-38615'), 38615);
    const first = { ...abyss, id: 'first', explicits: [...abyss.explicits] };
    const second = { ...abyss, id: 'second', explicits: [...abyss.explicits] };
    build.items = { ...build.items, first, second };
    build.tree.socketedJewels = { 38615: second.id, 17820: first.id };
    build.config.rawInputs = { ignoreJewelLimits };
    const { db, timelessEval } = runCalcSetup(build);
    expect(db.sum('BASE', 'Tribute')).toBe(ignoreJewelLimits ? 33 : 18);
    expect(db.getEvalContext().multipliers.Tribute).toBe(db.getEvalContext().stats.Tribute);
    for (const id of [33722, 27980, 270, 55048, 16820]) expect(timelessEval.poe2ConquestOwners.get(id)).toBe(17820);
    expect(timelessEval.poe2ConquestOwners.get(28267)).toBe(ignoreJewelLimits ? 38615 : undefined);
    expect(timelessEval.replacedKeystones.map(keystone => [keystone.jewelNodeId, keystone.replacedNodeId])).toEqual([[17820, 55048]]);

    first.explicits.push('Conquered Small Passive Skills also grant +1 to Strength',
      'Conquered Attribute Passive Skills also grant +1 to Strength',
      'Conquered Notable Passive Skills also grant +1 to maximum Life');
    second.explicits.push('Conquered Small Passive Skills also grant +1 to Dexterity',
      'Conquered Attribute Passive Skills also grant +1 to Dexterity',
      'Conquered Notable Passive Skills also grant +1 to maximum Life');
    const withGrants = runCalcSetup(build).db;
    expect(withGrants.sum('BASE', 'Str') - db.sum('BASE', 'Str')).toBe(4);
    expect(withGrants.sum('BASE', 'Dex') - db.sum('BASE', 'Dex')).toBe(ignoreJewelLimits ? 3 : 0);
    expect(withGrants.sum('BASE', 'Life') - db.sum('BASE', 'Life')).toBe(ignoreJewelLimits ? 3 : 2);
  });

  it.each([false, true])('applies conquest in disjoint sockets according to the Historic limit (%s)', ignoreJewelLimits => {
    const tree = getTreeForGame('poe2', '1_0');
    const jewels = [
      { nodeId: 38615, jewel: socketedJewel(oracleBuild('undying-hate-amanamu-38615'), 38615) },
      { nodeId: 34483, jewel: socketedJewel(oracleBuild('heroic-tragedy-medved-38615'), 38615) },
    ];
    const active = new Set([38615, 33722, 28267, 34483, 48462, 33099]);
    const result = evaluateTimelessJewels(jewels, tree, active, { ignoreJewelLimits });
    expect(result.poe2ConquestOwners.get(48462)).toBe(34483);
    expect(result.poe2SolvedNotables.get(33099)?.nameEn).toBe('Furs and Leather');
    expect(result.poe2ConquestOwners.get(33722)).toBe(ignoreJewelLimits ? 38615 : undefined);
    expect(result.poe2SolvedNotables.get(28267)?.nameEn).toBe(ignoreJewelLimits ? 'Arcane Ascension' : undefined);
    expect(result.addedMods.filter(mod => mod.name === 'Tribute').map(mod => mod.value)).toEqual(ignoreJewelLimits ? [3] : []);
  });

  it('recalculates DPS, EHP and Intelligence on a seed edit and discards stale owned overrides', () => {
    const build = oracleBuild('heroic-tragedy-medved-38615');
    build.tree.allocatedNodeIds.push(16820);
    build.config.customMods += '\n+100 to maximum Energy Shield\n100% of Lightning Damage Converted to Fire Damage';
    const original = calculateBuild(build);
    expect(build.tree.nodeOverrides).toBeUndefined();
    expect(original.defence.energyShield).toBe(140);

    build.tree.nodeOverrides = { 16820: {
      name: 'Manual', stats: ['+3 to Intelligence'], conqueredBy: 'Heroic Tragedy:Medved:100:38615',
    } };
    expect(calculateBuild(build).defence.int).toBe(original.defence.int + 3);
    const jewel = socketedJewel(build, 38615);
    jewel.explicits = ['Remembrancing 101 songworthy deeds by the line of Medved'];
    const changed = calculateBuild(build);
    expect(runCalcSetup(build).nodeOverrides[16820]?.name).toBe('Scorched Earth');
    expect(changed.defence.int).toBe(original.defence.int + 15);
    expect(changed.offence.totalDps).toBeGreaterThan(original.offence.totalDps);
    expect(changed.defence.effectiveHitPool).toBeLessThan(original.defence.effectiveHitPool);
  });

  it.each<[string, number, number[], (out: CalcOutput) => number | undefined]>([
    ['Kingslayer', 63086, [], out => out.offence.totalDps],
    ['Twisted Steel', 36630, [21280, 30047, 18882, 29941, 60829, 36630], out => out.defence.maxFireHitTaken],
    ['Spiritkeeper', 7449, [26068, 37389, 37644, 46874, 7449], out => out.defence.spirit],
    ['Calloused Marrow', 46182, [], out => out.defence.life],
    ['Ephemeral Contact', 63585, [21280, 30047, 18882, 26786, 64352, 44345, 48833, 5564, 63585], out => out.defence.fireMaxResist],
    ['Certain Hand', 19442, [21280, 30047, 18882, 26786, 30820, 25170, 19442], out => out.defence.blockChance],
  ])('activates %s only when Disciple of Darkness brings Tribute to 100', (name, target, path, metric) => {
    const build = oracleBuild('undying-hate-15242-60735-desecrated-override');
    build.tree.allocatedNodeIds.push(...path, 26068, 37389, 28061, 35878, 50884);
    build.tree.allocatedNodeIds = [...new Set(build.tree.allocatedNodeIds)];
    build.config.customMods += '\n+1000 to Armour\n+20% Chance to Block';
    const jewel = socketedJewel(build, 60735);
    const seed = 'Glorifying the defilement of 15242 souls in tribute to Amanamu';
    jewel.explicits = [seed, overrideLine(name)];
    const setup = runCalcSetup(build);
    expect(setup.nodeOverrides[target]?.name).toBe(name);
    expect(setup.nodeOverrides[50884]?.name).toBe('Disciple of Darkness');
    const baseTribute = setup.db.sum('BASE', 'Tribute');
    jewel.explicits.push(`+${83 - baseTribute} to Tribute`);
    expect(runCalcSetup(build).db.getEvalContext().stats.Tribute).toBe(99);
    const low = calculateBuild(build);
    jewel.explicits[2] = `+${84 - baseTribute} to Tribute`;
    expect(runCalcSetup(build).db.getEvalContext().stats.Tribute).toBe(100);
    const high = calculateBuild(build);
    expect(metric(high)).toBeGreaterThan(metric(low)!);
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 50884);
    expect(runCalcSetup(build).db.getEvalContext().stats.Tribute).toBe(84);
    expect(metric(calculateBuild(build))).toBe(metric(low));
  });

  it('scales auto-conquered Kingslayer with Time-Lost effect and adds Undying Hate grants once', () => {
    const build = oracleBuild('undying-hate-15242-60735-desecrated-override');
    build.tree.allocatedNodeIds.push(27500, 42658, 63566, 30871, 12208, 13619, 23685, 48768);
    const before = calculateBuild(build);
    socketedJewel(build, 60735).explicits.push('Conquered Notable Passive Skills also grant +2 to Intelligence');
    build.tree.socketedJewels![48768] = 'time-lost';
    build.items['time-lost'] = {
      id: 'time-lost', name: 'Test Sapphire', baseName: 'Time-Lost Sapphire', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: ['Upgrades Radius to Large', '50% increased Effect of Notable Passive Skills in Radius'],
    };
    const { db } = runCalcSetup(build);
    const damageMods = db.entriesByPrefix('Damage').flatMap(([, mods]) => mods)
      .filter(mod => mod.sourceNodeId === 63086);
    const tags = expect.arrayContaining([{ type: 'StatThreshold', stat: 'Tribute', threshold: 100 }]);
    expect(damageMods).toHaveLength(2);
    expect(damageMods).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 50, tags, source: 'Tree: Kingslayer' }),
      expect.objectContaining({ value: 25, tags, source: 'Radius Jewel (48768): Test Sapphire' }),
    ]));
    const after = calculateBuild(build);
    expect(after.defence.int).toBe(before.defence.int + 6);
    expect(after.offence.totalDps).toBeGreaterThan(before.offence.totalDps);
  });

  it('requires allocated connected sockets, applies Historic limits and refreshes on weapon swap', () => {
    const build = oracleBuild('heroic-tragedy-medved-38615');
    build.tree.allocatedNodeIds.push(16820, 27980, 270, 56219, 52764);
    const abyss = oracleBuild('undying-hate-amanamu-38615');
    build.items.abyss = { ...socketedJewel(abyss, 38615), id: 'abyss' };
    build.tree.socketedJewels![17820] = 'abyss';
    const names = () => runCalcSetup(build).timelessEval.details.map(detail => detail.jewelType);
    expect(names()).toEqual(['Heroic Tragedy']);
    build.tree.allocatedNodeIds.push(17820);
    expect(names()).toEqual(['Undying Hate']);
    expect(runCalcSetup(build).nodeOverrides[16820]?.name).toBe('Fast Rot');
    build.config.rawInputs = { ignoreJewelLimits: true };
    expect(names()).toEqual(['Undying Hate', 'Heroic Tragedy']);
    const both = runCalcSetup(build);
    expect(both.nodeOverrides[28267]?.name).toBe('Druidic Alliance');
    expect(both.timelessEval.poe2ConquestOwners.get(16820)).toBe(17820);
    expect(both.timelessEval.poe2ConquestOwners.get(28267)).toBe(38615);
    build.tree.nodeOverrides = { 16820: {
      name: 'Scorched Earth', stats: ['40% increased Fire Damage'], conqueredBy: 'Heroic Tragedy:Medved:100:38615',
    } };
    expect(runCalcSetup(build).nodeOverrides[16820]?.name).toBe('Fast Rot');
    delete build.tree.nodeOverrides;
    delete build.config.rawInputs.ignoreJewelLimits;
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 17820 && id !== 38615);
    build.tree.weaponSet1NodeIds = [38615];
    build.tree.weaponSet2NodeIds = [17820];
    for (const [set, name] of [[1, 'Natural Energies'], [2, 'Fast Rot'], [1, 'Natural Energies']] as const) {
      build.activeWeaponSet = set;
      expect(runCalcSetup(build).nodeOverrides[16820]?.name).toBe(name);
    }
    build.tree.allocatedNodeIds = [getTreeForGame('poe2', '1_0').classStartNodeIds.Witch!, 38615, 17820];
    build.tree.weaponSet1NodeIds = [];
    build.tree.weaponSet2NodeIds = [];
    expect(names()).toEqual([]);
    expect(runCalcSetup(build).nodeOverrides).toEqual({});
  });

  it('resolves raw-only Selected Variant, Selected Alt Variant and legacy variantAlt consistently across solver and calc', () => {
    const base = oracleBuild('undying-hate-amanamu-38615');
    base.tree.allocatedNodeIds.push(16820);
    const baselineInt = calculateBuild(base).defence.int;

    const rawBody = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
      '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      '{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
    ].join('\n');

    // Case 1: structured selectedVariant: 1 + Selected Alt Variant: 2 in rawText (and legacy variantAlt: 2)
    for (const variantCase of [
      {
        label: 'raw Selected Alt Variant',
        item: {
          id: 'uh-raw-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
          slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1,
          rawText: 'Selected Variant: 1\nSelected Alt Variant: 2\n' + rawBody,
        },
      },
      {
        label: 'legacy variantAlt',
        item: {
          id: 'uh-legacy-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
          slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1, variantAlt: 2,
          rawText: rawBody,
        },
      },
      {
        label: 'raw Selected Variant only',
        item: {
          id: 'uh-raw-primary', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
          slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
          rawText: 'Selected Variant: 2\n' + rawBody,
        },
      },
    ]) {
      const solved = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: variantCase.item,
      });
      expect(solved?.desecratedOverrides.map(o => o.override.dn), variantCase.label).toEqual(['Certain Hand']);
      const b = structuredClone(base);
      b.items[variantCase.item.id] = variantCase.item;
      b.tree.socketedJewels![38615] = variantCase.item.id;
      // 2 allocated conquered notables (28267 & 16820): +13 each = +26 Int, NEVER +99 (+198)!
      // Note Certain Hand may replace one of the two; check exact Int delta without +99 leakage.
      const out = calculateBuild(b);
      expect(out.defence.int, variantCase.label).toBe(baselineInt + 26);
    }

    // Padded trailing spaces + codec-accepted alternate headers (Selected Alt Variant 2 / Selected Alt VariantTwo)
    for (const [label, header] of [
      ['padded Selected Variant', 'Selected Variant: 2  \n'],
      ['Selected Alt Variant 2', 'Selected Variant: 1  \nSelected Alt Variant 2: 2  \n'],
      ['Selected Alt VariantTwo', 'Selected Variant: 1\nSelected Alt VariantTwo: 2\n'],
    ] as const) {
      const rawItem = {
        id: 'uh-raw-hdr', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: header + rawBody,
      };
      const solved = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: rawItem,
      });
      expect(solved?.desecratedOverrides.map(o => o.override.dn), label).toEqual(['Certain Hand']);
      const b = structuredClone(base);
      b.items[rawItem.id] = rawItem;
      b.tree.socketedJewels![38615] = rawItem.id;
      expect(calculateBuild(b).defence.int, label).toBe(baselineInt + 26);
    }

    // Slot overwrite parity (Selected Alt Variant 2 vs Selected Alt VariantTwo), Variant: list default, and Selected Variant Group:
    for (const [label, header] of [
      ['duplicate slot 2 alias overwrite', 'Selected Variant: 1\nSelected Alt Variant 2: 2\nSelected Alt VariantTwo: 3\n'],
      ['Variant list implicit default', 'Variant: A\nVariant: B\nVariant: C\n'],
      ['Selected Variant Group', 'Selected Variant Group: 1 = 3\n'],
    ] as const) {
      const rawItem = {
        id: 'uh-raw-slot', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: header + rawBody,
      };
      const solved = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: rawItem,
      });
      expect(solved?.desecratedOverrides, label).toEqual([]);
      const b = structuredClone(base);
      b.items[rawItem.id] = rawItem;
      b.tree.socketedJewels![38615] = rawItem.id;
      expect(calculateBuild(b).defence.int, label).toBe(baselineInt + 198);
    }

    // Mixed legacy variantAlt: 2 + raw Selected Alt VariantTwo: 3 preserves BOTH alternates (13 + 99 = 112 per notable = +224)
    const mixedLegacy = {
      id: 'uh-mixed-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      selectedVariant: 1, variantAlt: 2,
      rawText: 'Selected Alt VariantTwo: 3\n' + rawBody,
    };
    expect(solvePoe2TimelessSocket({
      jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: mixedLegacy,
    })?.desecratedOverrides.map(o => o.override.dn)).toEqual(['Certain Hand']);
    const bMixed = structuredClone(base);
    bMixed.items[mixedLegacy.id] = mixedLegacy;
    bMixed.tree.socketedJewels![38615] = mixedLegacy.id;
    expect(calculateBuild(bMixed).defence.int).toBe(baselineInt + 224);

    // Group-scoped, version-gated, and no-selection raw-only items match codec per-line gating (zero inactive Certain Hand!)
    for (const [label, rawText, expectedDelta] of [
      [
        'group-scoped inactive Certain Hand',
        [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
          'Selected Variant Group: 1 = 2', 'Selected Variant Group: 2 = 3',
          'Limited to: 1 Historic',
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{group:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{group:2}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
          '{group:2}{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
        ].join('\n'),
        224,
      ],
      [
        'version-gated inactive Certain Hand',
        [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
          'Version: 1', 'Version: 2', 'Selected Version: 2', 'Selected Variant: 2',
          'Limited to: 1 Historic',
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{version:1}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
          '{version:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{version:2}{variant:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
        ].join('\n'),
        198,
      ],
      [
        'no-selection raw-only tagged modifiers',
        rawBody,
        0,
      ],
    ] as const) {
      const item = {
        id: 'uh-gate', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], rawText,
      };
      expect(solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: item,
      })?.desecratedOverrides, label).toEqual([]);
      const bg = structuredClone(base);
      bg.items[item.id] = item;
      bg.tree.socketedJewels![38615] = item.id;
      expect(calculateBuild(bg).defence.int, label).toBe(baselineInt + expectedDelta);
    }

    // Allow Duplicate Variants: true preserves modifier multiplicity (+26 per notable = +52 across 2 notables)
    const dupAllowed = {
      id: 'uh-dup-allowed', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
        'Allow Duplicate Variants: true', 'Selected Variant: 2', 'Selected Alt Variant: 2',
        'Limited to: 1 Historic',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const bDup = structuredClone(base);
    bDup.items[dupAllowed.id] = dupAllowed;
    bDup.tree.socketedJewels![38615] = dupAllowed.id;
    expect(calculateBuild(bDup).defence.int).toBe(baselineInt + 52);

    // Structured {base:...} without headers still defaults to base 1 (matches codec), never activating {base:2} Certain Hand
    const structuredBaseImplicit = {
      id: 'uh-struct-base-implicit', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{base:1}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{base:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{base:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ],
    };
    expect(solvePoe2TimelessSocket({
      jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: structuredBaseImplicit,
    })?.desecratedOverrides).toEqual([]);
    const bBaseImp = structuredClone(base);
    bBaseImp.items[structuredBaseImplicit.id] = structuredBaseImplicit;
    bBaseImp.tree.socketedJewels![38615] = structuredBaseImplicit.id;
    expect(calculateBuild(bBaseImp).defence.int).toBe(baselineInt + 26);

    // Structured {group:...} without rawText still gates by group selection
    const structuredGroupOnly = {
      id: 'uh-struct-group', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [],
      selectedVariant: 2, variantAlts: [3],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{group:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{group:2}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{group:2}{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ],
    };
    expect(solvePoe2TimelessSocket({
      jewelType: 'Undying Hate', seed: 100, socketNodeId: 38615, treeVersion: '1_0', jewel: structuredGroupOnly,
    })?.desecratedOverrides).toEqual([]);
    const bStructGroup = structuredClone(base);
    bStructGroup.items[structuredGroupOnly.id] = structuredGroupOnly;
    bStructGroup.tree.socketedJewels![38615] = structuredGroupOnly.id;
    expect(calculateBuild(bStructGroup).defence.int).toBe(baselineInt + 224);
  });
});
