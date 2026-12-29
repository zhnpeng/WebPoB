import { describe, expect, it, vi } from 'vitest';
import { ModFlag, type GameId, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getStatMatcher, registerStatMatcher, registerTreeData } from '@webpob/data';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { runCalcSetup } from '../calcSetup.js';
import {
  evaluateRadiusAndDistanceJewels,
  getJewelRadiusPx,
  resolveJewelRadiusLabel,
  scaleStatLineNumeric,
} from '../jewelAndTreeSetup.js';
import { ModDB } from '../modDb.js';
import { collectSetupTree, filterActiveHistoricJewels } from '../setupTreeCollection.js';
import { encodeClusterNodeId, evaluateAllocatedClusterJewels } from './clusterJewelGraph.js';

const node = (id: number, x: number, kind: PassiveNode['kind'] = 'small', stats: string[] = []): PassiveNode => ({
  id, x, y: 0, kind, stats, name: { en: `Node ${id}`, zh: `天赋 ${id}` }, adjacent: [],
});

const jewel = (name: string, explicits: string[] = [], overrides: Partial<Item> = {}): Item => ({
  id: name, name, baseName: 'Crimson Jewel', slotType: 'Any', rarity: 'UNIQUE', quality: 0,
  explicits, implicits: [], ...overrides,
});

function fixture(jewels: Item[], passives: PassiveNode[] = [], unallocated: number[] = [], game: GameId = 'poe1', version = '3_30') {
  const build = createEmptyBuild(game);
  const root = node(1, -8000, 'start');
  const sockets = jewels.map((item, i) => ({ nodeId: i + 10, jewel: item }));
  root.adjacent = sockets.map(({ nodeId }) => nodeId);
  const nodes = [root, ...sockets.map(({ nodeId }) => ({ ...node(nodeId, 0, 'jewel'), adjacent: [1] })), ...passives];
  const tree: PassiveTreeData = {
    game, version, classStartNodeIds: { [build.classId]: 1 },
    nodes: Object.fromEntries(nodes.map(passive => [passive.id, passive])),
  };
  build.tree.treeVersion = version;
  build.tree.allocatedNodeIds = nodes.map(passive => passive.id).filter(id => !unallocated.includes(id));
  build.tree.socketedJewels = Object.fromEntries(sockets.map(entry => [entry.nodeId, entry.jewel.id]));
  build.items = Object.fromEntries(jewels.map(item => [item.id, item]));
  build.skills = [];
  return {
    tree, build, sockets,
    reachable: () => resolveActiveTreeReachability(build, tree).reachable,
    radius: (conquered: number[] = [], overrides = build.tree.nodeOverrides) => evaluateRadiusAndDistanceJewels(
      sockets, tree, new Set(build.tree.allocatedNodeIds), root.id, undefined, overrides, new Set(conquered),
    ),
    setup: () => {
      registerTreeData(tree);
      return collectSetupTree({ build });
    },
  };
}

const jumpLine = 'Passive Skills in Radius can be Allocated without being connected to your tree';
const meek = () => jewel('Might of the Meek', [
  '50% increased Effect of non-Keystone Passive Skills in Radius', 'Notable Passive Skills in Radius grant nothing',
]);
const instinct = () => jewel('Unnatural Instinct', [
  'Allocated Small Passive Skills in Radius grant nothing', 'Grants all bonuses of Unallocated Small Passive Skills in Radius',
]);

describe('PoE 1 jump allocation jewels', () => {
  it.each([
    ['Small', 960, 1320, 850, 1100], ['Medium', 1320, 1680, 1150, 1400], ['Large', 1680, 2040, 1450, 1700],
    ['Very Large', 2040, 2400, 1750, 2000], ['Massive', 2400, 2880, 1750, 2000],
  ] as const)('uses both boundaries of the %s Thread of Hope ring for current and legacy trees', (ring, inner, outer, oldInner, oldOuter) => {
    for (const [version, min, max] of [['3_30', inner, outer], ['3_15', oldInner, oldOuter]] as const) {
      const item = jewel('Thread of Hope', [jumpLine, `Only affects Passives in ${ring} Ring`], { rawText: 'Radius: Variable' });
      const f = fixture([item], [node(20, min - 1), node(21, min), node(22, max, 'keystone'), node(23, max + 1)], [], 'poe1', version);
      expect([...f.reachable()].sort((a, b) => a - b)).toEqual([1, 10, 21, 22]);
    }
  });

  it('resolves the selected raw ring and restricts Foulborn Thread of Hope to keystones', () => {
    const item = jewel('Foulborn Thread of Hope', ['Keystone ' + jumpLine], {
      rawText: 'Radius: Variable\nSelected Variant: 5\n{variant:1}Only affects Passives in Small Ring\n{variant:5}Affects Passives in Massive Ring',
    });
    const f = fixture([item], [node(20, 2500), node(21, 2500, 'keystone'), node(22, 1100, 'keystone')]);
    expect([...f.reachable()]).toEqual([1, 10, 21]);
  });

  it('reads a localized Thread of Hope ring from imported raw text', () => {
    const item = jewel('Thread of Hope', [jumpLine], { rawText: '只影响中型环形范围内的天赋' });
    const f = fixture([item], [node(20, 1500), node(21, 1700)]);
    expect([...f.reachable()]).toEqual([1, 10, 20]);
  });

  it('allows Intuitive Leap and Impossible Escape to reach keystones in Small radius', () => {
    const intuit = fixture([jewel('Intuitive Leap', [jumpLine])], [node(20, 960, 'keystone'), node(21, 961)]);
    expect([...intuit.reachable()]).toEqual([1, 10, 20]);
    const anchor = { ...node(30, 5000, 'keystone'), name: { en: 'Anchor', zh: '锚点' } };
    const escape = fixture([jewel('Impossible Escape', [jumpLine.replace('Radius', 'Radius of Anchor')])],
      [node(20, 5960, 'keystone'), node(21, 5961), anchor], [30]);
    expect([...escape.reachable()]).toEqual([1, 10, 20]);
  });

  it('preserves the PoE 2 Controlled Metamorphosis Medium ring widths and non-keystone rules', () => {
    const item = jewel('Controlled Metamorphosis', ['Non-Keystone ' + jumpLine], { rawText: 'Radius: Medium Ring' });
    const f = fixture([item], [node(20, 923), node(21, 924), node(22, 1176), node(23, 1177), node(24, 1000, 'keystone')], [], 'poe2', '1_0');
    expect([...f.reachable()].sort((a, b) => a - b)).toEqual([1, 10, 21, 22]);
  });
});

describe('PoE 1 radius jewels', () => {
  it.each([
    ['Inertia', 'Dexterity', 'Dex', 'Strength', 'Str'], ['Fluid Motion', 'Strength', 'Str', 'Dexterity', 'Dex'],
    ['Careful Planning', 'Dexterity', 'Dex', 'Intelligence', 'Int'], ['Efficient Training', 'Intelligence', 'Int', 'Strength', 'Str'],
    ['Brute Force Solution', 'Strength', 'Str', 'Intelligence', 'Int'], ['Fertile Mind', 'Dexterity', 'Dex', 'Intelligence', 'Int'],
  ])('converts only eligible %s attributes, preserving conditions and Meek scaling', (name, fromText, from, toText, to) => {
    const f = fixture([jewel(name, [`${fromText} from Passives in Radius is Transformed to ${toText}`]), meek(), instinct()], [
      node(20, 100, 'small', [`+19 to ${fromText}`]), // Instinct suppresses this allocation.
      node(21, 200, 'small', [`+10 to ${fromText} while holding a Shield`]), // Instinct grants this node.
      node(22, 300, 'notable', [`+20 to ${fromText}`]), // Meek suppresses this notable.
      node(23, 400, 'small', [`+30 to ${fromText}`]), // Timeless conquest preserves this node.
      node(24, 1100, 'small', [`+50 to ${fromText}`]), // Tattoo attributes cannot be converted.
    ], [21]);
    const result = f.radius([23], { 24: { name: 'Synthetic Tattoo', stats: [`+7 to ${fromText}`] } });
    const tag = { type: 'Condition', var: 'UsingShield' };
    expect(result.addedMods).toEqual([
      expect.objectContaining({ name: from, value: -15, tags: [tag] }),
      expect.objectContaining({ name: to, value: 15, tags: [tag] }),
    ]);
    expect([...result.suppressedNodeIds].sort()).toEqual([20, 22]);
  });

  it('converts Dream and Nightmare resistance modifiers with their conditions and tattoo effect', () => {
    const jewels = [jewel('The Red Nightmare', [
      'Passives granting Fire Resistance or all Elemental Resistances in Radius also grant Chance to Block Attack Damage at 50% of its value',
    ]), jewel("Warrior's Tale"), meek(), instinct()];
    const f = fixture(jewels, [
      node(20, 100, 'small', ['+40% to Fire Resistance']),
      node(21, 200, 'small', ['+12% to all Elemental Resistances while holding a Shield']),
      node(22, 300, 'notable', ['+30% to Fire Resistance']),
      node(23, 400, 'small', ['+40% to Fire Resistance']),
      node(24, 1100, 'small', ['+10 to Strength']),
    ], [21]);
    const result = f.radius([23], { 24: { name: 'Synthetic Tattoo', stats: ['+6% to Fire Resistance'] } });
    const db = new ModDB();
    db.addMods(result.addedMods);
    expect(db.sum('BASE', 'BlockChance')).toBe(7);
    db.setCondition('UsingShield', true);
    expect(db.sum('BASE', 'BlockChance')).toBe(16);
  });

  it('keeps both the original attributes and Lethal Pride bonuses on conquered passives', () => {
    const f = fixture([
      jewel('Fluid Motion', ['Strength from Passives in Radius is Transformed to Dexterity']),
      jewel('Lethal Pride', ['Commanded leadership over 14954 warriors under Kaom'], { baseName: 'Timeless Jewel' }),
    ], [node(20, -800, 'small', ['+4 to Strength']), node(21, 1000, 'small', ['+10 to Strength'])]);
    f.tree.nodes[11]!.x = 2500;
    const { db, timelessEval } = f.setup();
    const base = fixture([]).setup().db;
    expect(timelessEval.conqueredNodeIds.has(21)).toBe(true);
    expect(timelessEval.conqueredNodeIds.has(20)).toBe(false);
    expect(db.sum('BASE', 'Str') - base.sum('BASE', 'Str')).toBeGreaterThan(10);
    expect(db.sum('BASE', 'Dex') - base.sum('BASE', 'Dex')).toBe(4);
  });

  it.each([
    ['Healthy Mind', 'Life', 'Mana', 'maximum Life', 'Mana at 200% of their value', 18],
    ['Energy From Within', 'Life', 'EnergyShield', 'maximum Life', 'Energy Shield', 9],
    ['Cold Steel', 'PhysicalDamage', 'ColdDamage', 'Physical Damage', 'Cold Damage', 9],
    ['Energised Armour', 'EnergyShield', 'Armour', 'maximum Energy Shield', 'Armour at 200% of their value', 18],
  ])('transforms %s tattoo stats with Meek and ignores suppressed and conquered passives', (name, from, to, stat, target, value) => {
    const sourceStat = stat.replace('maximum ', '');
    const f = fixture([jewel(name, [`Increases and Reductions to ${sourceStat} in Radius are Transformed to apply to ${target}`]), meek(), instinct()], [
      node(20, 100, 'small', [`40% increased ${stat}`]),
      node(21, 200, 'small', ['+10 to Strength']),
      node(22, 300, 'notable', [`30% increased ${stat}`]),
      node(23, 400, 'small', [`50% increased ${stat}`]),
    ], [21]);
    const result = f.radius([23], { 21: { name: 'Synthetic Tattoo', stats: [`6% increased ${stat}`] } });
    expect(result.addedMods).toEqual([
      expect.objectContaining({ name: from, type: 'INC', value: -9 }),
      expect.objectContaining({ name: to, type: 'INC', value }),
    ]);
  });

  it.each([
    ['Fortress Covenant', ['Minions take 20% increased Damage'], 'MinionDamageTaken', 20, 1440],
    ['Quickening Covenant', ['Minions have 25% reduced Movement Speed'], 'MinionMovementSpeed', -25, 1440],
    ['Fevered Mind', ['10% increased Mana Cost of Skills and 20% increased Spell Damage'], 'ManaCost', 10, 960],
  ] as const)('replaces each allocated unconquered notable within the %s radius', (name, [effect], stat, value, radius) => {
    const f = fixture([jewel(name, ['Notable Passive Skills in Radius are Transformed to', `instead grant: ${effect}`])], [
      node(20, radius, 'notable', ['24% increased maximum Life']), node(21, radius - 1, 'notable'),
      node(22, radius + 1, 'notable'), node(23, radius - 2, 'notable'), node(24, radius - 3), node(25, radius - 4, 'notable'),
    ], [25]);
    const result = f.radius([21]);
    expect([...result.suppressedNodeIds]).toEqual([20, 23]);
    const db = new ModDB();
    db.addMods(result.addedMods);
    expect(db.sum('INC', stat)).toBe(value * 2);
    if (name === 'Fevered Mind') expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(40);
    expect(f.setup().db.sum('INC', 'Life')).toBe(0);
  });

  it('suppresses and grants only unconquered notables for Foulborn Unnatural Instinct', () => {
    const f = fixture([jewel('Foulborn Unnatural Instinct', [
      '{mutated}Allocated Notable Passive Skills in Radius grant nothing',
      '{mutated}Grants all bonuses of Unallocated Notable Passive Skills in Radius',
    ])], [
      node(20, 150, 'notable', ['+40 to Strength']), node(21, 960, 'notable', ['+7 to Dexterity']),
      node(22, 220, 'notable', ['+80 to Strength']), node(23, 230, 'notable', ['+60 to Dexterity']),
      node(24, 961, 'notable', ['+90 to Dexterity']), node(25, 100, 'small', ['+30 to Dexterity']),
    ], [21, 23, 24, 25]);
    const result = f.radius([22, 23]);
    expect([...result.suppressedNodeIds]).toEqual([20]);
    expect(result.addedStatLines.flatMap(entry => entry.lines)).toEqual(['+7 to Dexterity']);
  });

  it('uses import radius fallbacks and accepts colon-prefixed radius grants', () => {
    const labels = {
      Large: ['Efficient Training', 'Healthy Mind', 'Energy From Within', 'Energised Armour', 'Cold Steel', 'The Perandus Pact'],
      Small: ['Impossible Escape', 'Intuitive Leap', 'Fevered Mind', 'Foulborn Unnatural Instinct', 'Coated Shrapnel', 'Inspired Learning', 'Martial Artistry'],
    } as const;
    for (const [label, names] of Object.entries(labels)) {
      for (const name of names) expect(resolveJewelRadiusLabel(jewel(name), 'poe1')).toBe(label);
    }
    expect(getJewelRadiusPx('Large', 'poe1', '3_30')).toBe(1800);
    expect(getJewelRadiusPx('Small', 'poe1', '3_30')).toBe(960);
    const result = fixture([jewel('Coated Shrapnel', ['Passive Skills in Radius also grant: +3 to Strength'])], [node(20, 960), node(21, 961)]).radius();
    expect(result.addedStatLines.flatMap(entry => entry.lines)).toEqual(['+3 to Strength']);
  });
});

describe('PoE 1 jewel collection', () => {
  it('merges Adorned implicit and explicit mods before scaling and retains distinct tags', () => {
    const adorned = jewel('The Adorned', ['50% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
    const magic = jewel('Synthetic Magic', ['+7 to Strength', '+5 to Strength while holding a Shield',
      'Regenerate 1 Rage per second', 'Lose 0.5% of Life per second'], {
      implicits: ['+5 to Strength'], rarity: 'MAGIC', rawText: 'Corrupted',
    });
    const { db } = fixture([adorned, magic]).setup();
    const base = fixture([]).setup().db.sum('BASE', 'Str');
    expect(db.sum('BASE', 'Str') - base).toBe(18);
    db.setCondition('UsingShield', true);
    expect(db.sum('BASE', 'Str') - base).toBe(25);
    expect(db.sum('BASE', 'RageRegen')).toBe(1.5);
    expect(db.sum('BASE', 'LifeDegenPercent')).toBe(0.75);
    expect(scaleStatLineNumeric('Regenerate 1 Rage per second', 1.5)).toBe('Regenerate 1.5 Rage per second');
    expect(scaleStatLineNumeric('Lose 0.5% of Life per second', 1.5)).toBe('Lose 0.75% of Life per second');
  });

  it.each([
    ['Red', 'Fire', 'Blocked an Attack', 'BlockedAttackRecently'],
    ['Green', 'Cold', 'Suppressed Spell Damage', 'SuppressedRecently'],
    ['Blue', 'Lightning', 'Blocked Spell Damage', 'BlockedSpellRecently'],
  ])('applies Foulborn %s Nightmare lucky hits only for its own recent action', (colour, damage, action, condition) => {
    const f = fixture([jewel(`Foulborn The ${colour} Nightmare`, [`{mutated}${damage} Damage with Hits is Lucky if you've ${action} Recently`])]);
    registerTreeData(f.tree);
    f.build.config.rawInputs = { conditionBlockedRecently: true };
    expect(runCalcSetup(f.build).db.sum('BASE', `${damage}LuckyHitsChance`)).toBe(0);
    f.build.config.rawInputs = { [`condition${condition}`]: true };
    expect(runCalcSetup(f.build).db.sum('BASE', `${damage}LuckyHitsChance`)).toBe(100);
  });

  it.each([
    ['Split Personality', 2], ['Grand Spectrum', 3], ['The Light of Meaning', 1], ['The Perandus Pact', 1],
    ['Unnatural Instinct', 1], ['Foulborn Unnatural Instinct', 1], ['Impossible Escape', 1], ['Melding of the Flesh', 1],
    ['The Adorned', 1], ["Watcher's Eye", 1], ['Healthy Mind', 1], ['Energy From Within', 1], ['Bound By Destiny', 1],
  ] as const)('limits %s to %i copies by socket order without item headers', (name, limit) => {
    const entries = [5, 2, 4, 1, 3].map(nodeId => ({ nodeId, jewel: jewel(name, [], { baseName: `Base ${nodeId}` }) }));
    expect(filterActiveHistoricJewels(entries, 'poe1').map(entry => entry.nodeId)).toEqual([1, 2, 3].slice(0, limit));
  });

  it('enforces explicit Limited to headers before collecting item mods', () => {
    const jewels = [3, 7, 40].map((value, index) => jewel('Synthetic Limited', [`+${value} to Strength`], {
      id: `limited-${index}`, rawText: 'Limited to: 2',
    }));
    const setup = fixture(jewels).setup();
    expect(setup.activeSocketedJewels.map(entry => entry.nodeId)).toEqual([10, 11]);
    expect(setup.db.sum('BASE', 'Str') - fixture([]).setup().db.sum('BASE', 'Str')).toBe(10);
  });

  it.each([undefined, false, true])('honours ignoreJewelLimits=%s for ordinary and radius jewel mods', (ignoreJewelLimits) => {
    const jewels = [
      ...[3, 7].map(value => jewel("Watcher's Eye", [`+${value} to Strength`], { id: `watcher-${value}` })),
      ...[5, 9].map(value => jewel('The Light of Meaning', [`Passive Skills in Radius also grant: +${value} to Dexterity`], {
        id: `light-${value}`, rawText: 'Limited to: 1',
      })),
    ];
    const f = fixture(jewels, [node(20, 100)]);
    if (ignoreJewelLimits !== undefined) f.build.config.rawInputs = { ignoreJewelLimits };
    const { db, activeSocketedJewels } = f.setup();
    const base = fixture([]).setup().db;
    expect(activeSocketedJewels.map(entry => entry.nodeId)).toEqual(ignoreJewelLimits ? [10, 11, 12, 13] : [10, 12]);
    expect(db.sum('BASE', 'Str') - base.sum('BASE', 'Str')).toBe(ignoreJewelLimits ? 10 : 3);
    expect(db.sum('BASE', 'Dex') - base.sum('BASE', 'Dex')).toBe(ignoreJewelLimits ? 14 : 5);
  });

  it('applies a second Timeless jewel in an allocated outer socket when jewel limits are ignored', () => {
    const f = fixture([14954, 14955].map(seed => jewel('Lethal Pride', [
      `Commanded leadership over ${seed} warriors under Kaom`,
    ], { id: `lethal-pride-${seed}`, baseName: 'Timeless Jewel' })), [
      node(20, 100, 'small', ['+10 to Strength']),
      node(21, 5100, 'small', ['+10 to Strength']),
    ]);
    f.tree.nodes[11]!.x = 5000;
    const capped = f.setup().timelessEval;
    expect(capped.details.map(entry => entry.nodeId)).toEqual([10]);
    expect([...capped.conqueredNodeIds]).toEqual([20]);

    f.build.config.rawInputs = { ignoreJewelLimits: true };
    const uncapped = f.setup().timelessEval;
    expect(uncapped.details.map(entry => entry.nodeId)).toEqual([10, 11]);
    expect([...uncapped.conqueredNodeIds]).toEqual([20, 21]);
  });

  it.each([[false, false, 20], [false, true, 40], [true, false, 0], [true, true, 0]] as const)(
    'uses the mastery flags for inherent dual-wield block with NoInherentBlock=%s and DoubledInherentDualWieldingBlock=%s',
    (noBlock, doubled, block) => {
      const f = fixture([]);
      const weapon = jewel('Synthetic Claw', [], { baseName: 'Nailed Fist', slotType: 'Weapon 1', weaponStats: {
        weaponType: 'Claw', physicalMin: 5, physicalMax: 10, attacksPerSecond: 1.5, critChance: 6, twoHanded: false,
      } });
      f.build.items = { main: weapon, off: { ...weapon, id: 'off' } };
      f.build.equipped = { 'Weapon 1': 'main', 'Weapon 2': 'off' };
      // Supply the mastery parser's flag contract to exercise collection independently.
      const flag = ModDB.prototype.flag;
      const spy = vi.spyOn(ModDB.prototype, 'flag').mockImplementation(function (this: ModDB, names, flags, keywords) {
        if (names === 'NoInherentBlock') return noBlock;
        if (names === 'DoubledInherentDualWieldingBlock') return doubled;
        return flag.call(this, names, flags, keywords);
      });
      try {
        const result = f.setup();
        expect(result.isDualWielding).toBe(true);
        expect(result.db.sum('BASE', 'BlockChance')).toBe(block);
        expect(result.db.more('Speed', ModFlag.Attack)).toBeCloseTo(1.1);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it('routes passive, mastery, and cluster modifier lines through the PoE 1 parser', () => {
    const previousMatcher = getStatMatcher('poe1');
    const payload = {
      game: 'poe1', schemaVersion: 1, source: 'Synthetic', generatedAt: '2026-01-01', canonicalCount: 1, ruleCount: 1,
      rules: [{ p: 'Synthetic grant {0} armour', s: 'g', l: 'en', o: [{ n: 'Armour', t: 'BASE', a: 0 }] }],
    } as const;
    registerStatMatcher({ ...payload, rules: [...payload.rules].map(rule => ({ ...rule, o: [...rule.o] })) });
    try {
      const poe1Line = 'Synthetic grant 4 armour';
      const poe2Line = '12% increased Parry Hit Area of Effect';
      const f = fixture([jewel('Martial Artistry', [
        `Passive Skills in Radius also grant: ${poe1Line}`, `Passive Skills in Radius also grant: ${poe2Line}`,
      ])], [node(20, 100)]);
      f.build.tree.masteryEffects = { 21: poe1Line, 22: poe2Line };
      const result = f.setup();
      expect(result.db.sum('BASE', 'Armour')).toBe(8);
      expect(result.db.sum('INC', 'ParryAreaOfEffect')).toBe(0);

      const cluster = jewel('Synthetic Cluster', ['Adds 8 Passive Skills', `Added Small Passive Skills grant: ${poe1Line}`], { baseName: 'Large Cluster Jewel' });
      const clusterSmall = encodeClusterNodeId({ nodeIndex: 0, sizeIndex: 2, largeSocketIndex: 3, mediumSocketIndex: 0 });
      const clusterMods = () => evaluateAllocatedClusterJewels([{ nodeId: 2491, jewel: cluster }], [2491, clusterSmall]).mods;
      expect(clusterMods()).toEqual([expect.objectContaining({ name: 'Armour', value: 4 })]);
      cluster.explicits[1] = `Added Small Passive Skills grant: ${poe2Line}`;
      expect(clusterMods()).toEqual([]);
      cluster.explicits = ['Adds 8 Passive Skills', '1 Added Passive Skill is Feed the Fury'];
      const notableMods = evaluateAllocatedClusterJewels([{ nodeId: 10, jewel: cluster }], [10],
        () => ({ en: 'Feed the Fury', zh: '', st: [poe1Line, poe2Line] }), true).mods;
      expect(notableMods).toEqual([expect.objectContaining({ name: 'Armour', value: 4 })]);

      const timeless = fixture([jewel('Militant Faith', [
        'Carved to glorify 2000 new faithful converted by High Templar Dominus',
        `${poe1Line} per 10 Devotion`, `${poe2Line} per 10 Devotion`,
      ], { baseName: 'Timeless Jewel' })], [node(20, 100, 'small', ['+10 to Strength'])]).setup();
      expect(timeless.db.sum('BASE', 'Devotion')).toBe(10);
      expect(timeless.db.sum('BASE', 'Armour')).toBe(4);
      expect(timeless.db.sum('INC', 'ParryAreaOfEffect')).toBe(0);
    } finally {
      registerStatMatcher(previousMatcher ?? { ...payload, canonicalCount: 0, ruleCount: 0, rules: [] });
    }
  });
});
