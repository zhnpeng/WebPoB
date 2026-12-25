import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModFlag, type Item, type PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { evaluateRadiusAndDistanceJewels, scaleJewelModLines } from '../jewelAndTreeSetup.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { collectSetupTree } from '../setupTreeCollection.js';

const medium = 'Upgrades Radius to Medium';
const large = 'Upgrades Radius to Large';
const recharge = 'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge';
const stun = 'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold';
const small = '24% increased Effect of Small Passive Skills in Radius';
const notable = '24% increased Effect of Notable Passive Skills in Radius';
const reduced = '25% reduced Effect of Small Passive Skills in Radius';
const v1 = hydrateCompactTree(JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)));

function sapphire(explicits: string[]): Item {
  return {
    id: 'sapphire', name: 'Time-Lost', baseName: 'Time-Lost Sapphire', rarity: 'RARE',
    slotType: 'Any', quality: 0, implicits: [], explicits,
  };
}

// Keep the 1.0 positions and stats around socket 25970, isolating the nodes from pathing bonuses.
function fixture(mods: string[], hulking = false, synthetic = false) {
  const jewel = sapphire(mods);
  const ids = [25970, 7424, 44372, 11679, 7706];
  if (hulking) ids.push(30115);
  const tree: PassiveTreeData = {
    game: 'poe2', version: '1_0', classStartNodeIds: {},
    nodes: Object.fromEntries(ids.map(id => [id, { ...v1.nodes[id]! }])),
  };
  tree.nodes[11679]!.stats = ['+5 to Intelligence'];
  if (synthetic) tree.nodes[44372]!.stats = ['+10 to Strength', '12% increased Spell Damage'];
  registerTreeData(tree);
  const build = createEmptyBuild('poe2');
  build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: ids, socketedJewels: { 25970: jewel.id } };
  build.items = { [jewel.id]: jewel };
  build.config.customMods = '+1000 to maximum Energy Shield';
  const result = evaluateRadiusAndDistanceJewels([{ nodeId: 25970, jewel }], tree, new Set(ids), 0);
  const lines = result.addedStatLines.flatMap(entry => entry.lines);
  const { db } = collectSetupTree({ build });
  return { lines, db, build, details: result.details[0] };
}

describe('Issue #45 — Time-Lost Sapphire on the 1.0 tree', () => {
  it('scales both native small passives and grants, excluding the Intelligence travel node', () => {
    const base = fixture([medium, recharge, stun]);
    const scaled = fixture([medium, recharge, stun, small]);
    expect(scaled.details).toMatchObject({ radiusLabel: 'Medium', smallsInRadius: 2, notablesInRadius: 1 });
    expect(base.db.sum('INC', 'EnergyShield')).toBe(15);
    expect(scaled.db.sum('INC', 'EnergyShield')).toBe(18);
    expect(base.db.sum('INC', 'Damage', ModFlag.Spell)).toBe(6);
    expect(scaled.db.sum('INC', 'Damage', ModFlag.Spell)).toBe(7);
    expect(scaled.db.sum('BASE', 'Int')).toBe(base.db.sum('BASE', 'Int'));
    // Each 1% bonus truncates independently, even with 24% increased effect.
    expect(scaled.lines.filter(line => line.includes('Stun Threshold'))).toEqual([
      'Add 1% of maximum Energy Shield to your Stun Threshold',
      'Add 1% of maximum Energy Shield to your Stun Threshold',
    ]);
    expect(scaled.lines).toContain('6% faster start of Energy Shield Recharge');
    const larger = fixture([medium, small, stun.replace('1%', '5%')]);
    expect(larger.lines.filter(line => line.startsWith('Add 6%'))).toHaveLength(2);
  });

  it.each([
    [stun, 1],
    ['Small Passive Skills in Radius also grant Gain additional Stun Threshold equal to 2% of maximum Energy Shield', 2],
  ] as const)('adds ES to the final stun threshold via %s', (line, pct) => {
    const { defence } = calculateBuild(fixture([medium, line, small]).build);
    expect(defence.energyShield).toBeGreaterThan(1000);
    const extra = line === stun ? Math.floor(defence.energyShield * 2 * pct / 100)
      : 2 * Math.ceil(defence.energyShield * pct / 100);
    expect(defence.stunThreshold).toBe(defence.life + extra);
  });

  it.each([
    [notable, 14, 7],
    ['25% reduced Effect of Notable Passive Skills in Radius', 9, 4],
  ] as const)('scales notable Chaos Resistance and recharge via %s', (effect, resistance, faster) => {
    const { db, lines } = fixture([medium, recharge, effect]);
    expect(db.sum('BASE', 'ChaosResist')).toBe(resistance);
    expect(lines).toContain(`${faster}% faster start of Energy Shield Recharge`);
    expect(db.sum('INC', 'EnergyShield')).toBe(15);
  });

  it.each([
    ['-25%', [reduced], false, 7, 9, 11],
    ['-1%', [reduced, small], false, 9, 11, 14],
    ['+49%', [reduced, small], true, 14, 17, 22],
    ['clamped', ['125% reduced Effect of Small Passive Skills in Radius'], false, 0, 0, 0],
  ] as const)('combines Large radius effects once (%s) before truncation', (_, effects, hulking, str, damage, es) => {
    const baseline = fixture([], hulking).db;
    const grant = 'Small Passive Skills in Radius also grant +10 to maximum Mana';
    const { db, lines } = fixture([large, ...effects, grant], hulking, true);
    expect(lines.join(' ')).not.toMatch(/\+-|--/);
    expect(db.sum('BASE', 'Str') - baseline.sum('BASE', 'Str')).toBe(str);
    expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(damage);
    expect(db.sum('INC', 'EnergyShield')).toBe(es);
    expect(db.sum('BASE', 'Mana') - baseline.sum('BASE', 'Mana')).toBe(2 * str);
  });

  it('applies a standalone reduction even without any grant lines', () => {
    const { db } = fixture([large, reduced], false, true);
    expect(db.sum('BASE', 'Str') - fixture([]).db.sum('BASE', 'Str')).toBe(7);
  });

  it('combines reductions and increases across overlapping jewels before applying once-scaled native lines', () => {
    const tree: PassiveTreeData = {
      game: 'poe2', version: '1_0', classStartNodeIds: {},
      nodes: {
        25970: v1.nodes[25970]!,
        13511: v1.nodes[13511]!,
        7424: { ...v1.nodes[7424]!, stats: ['+10.0 to Strength', '15% increased maximum Energy Shield'] },
      },
    };
    const { replacedNativeNodeStats } = evaluateRadiusAndDistanceJewels([
      { nodeId: 25970, jewel: sapphire([large, reduced]) },
      { nodeId: 13511, jewel: sapphire([medium, small]) },
    ], tree, new Set([25970, 13511, 7424]), 0);
    expect(replacedNativeNodeStats?.get(7424)).toEqual(['+9.9 to Strength', '14% increased maximum Energy Shield']);
  });

  it('reduces unsigned-only native passive stats (e.g. ES-to-Stun Threshold on node 25363) in final defence calculation', () => {
    registerTreeData(v1);
    const stunFixture = (explicits: string[], hulking = false) => {
      const b = createEmptyBuild('poe2');
      b.level = 1;
      b.classId = 'Witch';
      b.tree.treeVersion = '1_0';
      b.tree.allocatedNodeIds = hulking ? [25970, 25363, 30115] : [25970, 25363];
      b.config.customMods = '+1000 to maximum Energy Shield';
      if (explicits.length > 0) {
        const j = sapphire(explicits);
        b.items[j.id] = j;
        b.tree.socketedJewels = { 25970: j.id };
      }
      return calculateBuild(b).defence.stunThreshold;
    };
    // Node 25363: "Add 8% of maximum Energy Shield to your Stun Threshold"; Lv.1 Witch base life = 65 -> 65 + 80 = 145
    expect(stunFixture([])).toBe(145);
    expect(stunFixture([large, reduced])).toBe(125); // 8 * 0.75 = 6 -> 65 + 60 = 125
    expect(stunFixture([large, reduced, small])).toBe(135); // 8 * 0.99 = 7 -> 65 + 70 = 135
    expect(stunFixture([medium, small])).toBe(155); // 8 * 1.24 = 9 -> 65 + 90 = 155
    expect(stunFixture([large, reduced, small], true)).toBe(175); // Hulking +50% - 25% + 24% = +49%: floor(8 * 1.49) = 11 -> 65 + 110 = 175
  });

  it('keeps radius effects unscalable under The Adorned', () => {
    const adorned = { ...sapphire(['100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']), name: 'The Adorned', rarity: 'UNIQUE' as const };
    const item = { ...sapphire([small, reduced, notable, '+10 to Strength']), rarity: 'MAGIC' as const, corrupted: true };
    expect(scaleJewelModLines(item, [adorned, item], 'poe2').explicits).toEqual([small, reduced, notable, '+20 to Strength']);
  });

  it.each(['- Unscalable Value', '– 无法缩放的数值', '— 無法縮放的數值', '- 数值不可调整', '– 數值不可調整'])(
    'preserves the roll marked %s under item magnitude scaling', suffix => {
      const line = `+10 to Strength ${suffix}`;
      const item = sapphire(['100% increased Modifier magnitudes', line, '+10 to Dexterity']);
      expect(resolveItemEffectiveStats(item, 'poe2').globalExplicits).toEqual(expect.arrayContaining([line, '+20 to Dexterity']));
    },
  );
});
