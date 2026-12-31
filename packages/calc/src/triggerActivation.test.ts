import { beforeAll, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { prepareTriggerActivation } from './calcOffence.js';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';
import { calculateBuild, prepareBuildOffenceRunner } from './engine.js';
import { registerOracleData } from './oracleTestFixtures.js';
import { activationKey, settleReservations, solveTriggerActivation, type Action, type Edge } from './triggerActivation.js';

beforeAll(registerOracleData);

function action(instance: string, useHz?: number): Action {
  return { game: 'poe2', treeVersion: '1_0', weaponSet: 1, groupId: 'group', instance,
    effectId: 'effect', sourceId: instance, slot: 1, executor: 'player', linked: useHz === undefined,
    cadence: useHz === undefined ? { kind: 'trigger', triggerHz: 0 } : { kind: 'native', useHz } };
}
function edge(from: Action, to: Action): Edge {
  return { from: activationKey(from), to: activationKey(to), kind: 'triggers', accepted: true };
}

it('separates grant, variant, weapon set and actor identities', () => {
  const a = action('a');
  const identities = [a, ...[{ slot: 2 }, { executor: 'minion' }, { part: 2 }, { statSet: 2 }, { variant: 'b' },
    { supportInstanceId: 'secondary' }, { weaponSet: 2 }, { weaponSet: 3 }].map(change => ({ ...a, ...change } as Action))];
  expect(new Set(identities.map(activationKey)).size).toBe(identities.length);
});

it('rejects unseeded cycles and preserves tiny external event rates through a seeded cycle', () => {
  const a = action('a'), b = action('b'), source = action('source', 0.000459317585);
  const edges = [edge(a, b), edge(b, a)];
  const input = { game: 'poe2' as const, activeSet: 1 as const, actions: [a, b], edges };
  const cycle = solveTriggerActivation(input);
  for (const key of cycle.order) {
    expect(cycle.byKey[key]).toMatchObject({ reason: 'cycle', count: 0, events: { hits: 0 }, cadence: { triggerHz: 0 } });
  }
  expect(structuredClone(cycle)).toEqual(cycle);
  for (const actions of [[b, a, source], [source, a, b]]) {
    const seeded = solveTriggerActivation({ ...input, actions, edges: [...edges, edge(source, a)] });
    expect(seeded.byKey[activationKey(b)]?.events.hits).toBe(0.000459317585);
    expect(seeded.edges.find(e => e.from === activationKey(b))?.reason).toBe('cycle');
  }
  expect(edges.every(e => e.accepted)).toBe(true);
});

it('keeps previews independent of hard reservation gates and zero counts', () => {
  const seed = action('seed', 2);
  const ally: Action = { ...action('ally'), executor: 'minion', temporary: true, count: 20 };
  const disabled = { ...action('empty', 1), count: 0 };
  for (const blocks of [false, true]) {
    const reservation = { owner: activationKey(seed), resource: 'spirit' as const, units: 2, free: 1,
      requested: 100, paid: 80, deficit: 20, blocks };
    const result = solveTriggerActivation({ game: 'poe2', activeSet: 1, actions: [seed, ally, disabled],
      edges: [edge(seed, ally)], reservations: [reservation, reservation] });
    expect(Object.keys(result.reservations)).toHaveLength(1);
    expect(result.byKey[activationKey(ally)]?.nearby).toBe(blocks ? 0 : 20);
    expect(result.byKey[activationKey(disabled)]?.canGenerate).toBe(false);
  }
});

it('rounds pooled reservation once and reports preview deficits without prioritizing socket order', () => {
  const rows = ['b', 'a'].map(owner => ({ owner, resource: 'mana' as const,
    units: 1, free: 0, requested: 30.25, blocks: false }));
  const pools = { mana: 40, spirit: 0, life: 0 };
  const ledger = settleReservations(rows, pools);
  expect(ledger).toEqual(settleReservations([...rows].reverse(), pools));
  expect(ledger.map(r => r.requested)).toEqual([31, 30]);
  expect(ledger.map(r => r.paid)).toEqual([20, 20]);
  expect(ledger.map(r => r.deficit)).toEqual([11, 10]);
});

function probe(id: string) {
  return xmlToBuild(`<PathOfBuilding><Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Body Armour" includeInFullDPS="true">
    <Gem gemId="poe1_${id}" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
    <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items><Config/></PathOfBuilding>`);
}

it.each([
  ['stormblastmine', 1260.892], ['icetrap', 1361.115], ['lightningtrap', 1131.713],
  ['explosivetrap', 425.762], ['firetrap', 2573.805], ['pyroclastmine', 1165.119],
] as const)('matches the no-cooldown PoB 1 CombinedDPS for %s without multiplying twice', (id, expected) => {
  const build = probe(id);
  const { offence } = calculateBuild(build);
  if (id === 'stormblastmine') expect(offence.averageHit).toBe(378.27);
  expect(Math.abs(offence.totalDps / expected - 1)).toBeLessThan(0.005);
  expect(offence.fullDps).toBeCloseTo(offence.totalDps, 1);
  expect(prepareBuildOffenceRunner(build).baseline.offence.totalDps).toBe(offence.totalDps);
});

it('requires both a payload and a wand attack for PoE 1 Spellslinger', () => {
  const build = probe('spellslinger');
  expect(calculateBuild(build).offence).toMatchObject({ speed: 0, hitDps: 0, totalDps: 0 });
  const group = build.skills[0]!;
  group.gems.unshift({ ...group.gems[0]!, instanceId: 'arc', gemId: 'poe1_arc' });
  expect(calculateBuild(build).offence).toMatchObject({ speed: 0, hitDps: 0, totalDps: 0 });
  build.items.wand = { id: 'wand', name: 'Wand', baseName: 'Prophecy Wand', rarity: 'NORMAL',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 40, physicalMax: 80,
      attacksPerSecond: 1.5, critChance: 8 } };
  build.equipped['Weapon 1'] = 'wand';
  expect(calculateBuild(build).offence.speed).toBe(0);
  build.skills.push({ id: 'attack', label: '', enabled: true,
    gems: [{ ...group.gems[0]!, instanceId: 'frenzy', gemId: 'poe1_frenzy' }] });
  const setup = runCalcSetup(build);
  const graph = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
  const linked = graph.byKey[graph.groups[group.id]![0]!]!;
  expect(linked.cadence).toMatchObject({ kind: 'trigger', clock: 'spellslinger', source: graph.groups.attack![0] });
  expect(calculateBuild(build).offence.triggerRate).toBeCloseTo(linked.events.uses, 2);
  build.skills[1]!.slot = 'Weapon 1 Swap';
  expect(calculateBuild(build).offence.triggerRate).toBe(0);
});

it('keeps independent clocks and excludes blocked mirrors before selecting an item grant', () => {
  const blocked = { ...action('a', 2), sourceItemId: 'wand' };
  const live = { ...action('b', 3), sourceItemId: 'wand', cooldownKey: 'shared' };
  const second = { ...live, instance: 'c', slot: 2 };
  const subscriber = action('d');
  const summary = solveTriggerActivation({ game: 'poe2', activeSet: 1, actions: [blocked, live, second, subscriber],
    edges: [edge(live, subscriber)], reservations: [{ owner: activationKey(blocked), resource: 'spirit',
      units: 1, free: 0, requested: 10, paid: 0, deficit: 10, blocks: true }] });
  const [a, b, c, d] = [blocked, live, second, subscriber].map(entry => summary.byKey[activationKey(entry)]!);
  expect(a!.grantOwnerKey).toBe(b!.grantOwnerKey);
  expect(a!.cooldownKey).not.toBe(b!.cooldownKey);
  expect(b!.cooldownKey).toBe(c!.cooldownKey);
  expect(b!.grantOwnerKey).not.toBe(c!.grantOwnerKey);
  expect(d!.events.hits).toBe(3);
});
