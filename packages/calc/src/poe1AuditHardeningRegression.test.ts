import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, getTreeForGame, registerBaseItems, registerGemsData, registerPassiveMods, registerTreeData, hydrateCompactTree, registerPoe2RunesData } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { calculateBuild } from './index.js';
import { countPoe2EquipmentAugments } from './localItem.js';
import { runCalcSetup } from './calcSetup.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/${game}-${name}.json`, import.meta.url), 'utf8'));
    registerBaseItems(data('bases'));
    registerGemsData(game, data('gems'));
  }
});

it('recovers a missing structured sibling without repeating the parsed stat', () => {
  const tree = getTreeForGame('poe1');
  const id = 999001;
  const node = { id, name: { en: 'Mixed Test', zh: '测试' }, kind: 'notable' as const, x: 0, y: 0, adjacent: [], stats: ['+10 to Strength', 'Unsupported test line'] };
  registerTreeData({ ...tree, nodes: { ...tree.nodes, [id]: node } });
  registerPassiveMods({ game: 'poe1', source: 'synthetic', generatedAt: '', defs: [[{ n: 'Str', t: 'BASE' }], [{ n: 'Dex', t: 'BASE' }]], nodes: { [id]: [[0, 10], [1, 20]] } });
  const build = spellBuild('poe1_fireball');
  build.tree.allocatedNodeIds.push(id);
  try {
    const db = runCalcSetup(build).db;
    expect(db.calcStat('Str').sources.filter(s => s.source === 'Tree: Mixed Test').map(s => s.value)).toEqual([10]);
    expect(db.calcStat('Dex').sources.filter(s => s.source === 'Tree: Mixed Test').map(s => s.value)).toEqual([20]);
  } finally {
    registerTreeData(tree);
    registerPassiveMods({ game: 'poe1', source: 'synthetic', generatedAt: '', defs: [], nodes: {} });
  }
});

it('counts identified non-idol augments and applies Idolatry before defence evaluation', () => {
  const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerTreeData(hydrateCompactTree(data('tree-0_5')));
  registerPoe2RunesData(data('runes'));
  const build = createEmptyBuild('poe2');
  const chest = parseItemText('Rarity: RARE\nTest Chest\nSilk Robe\nSockets: S S S\nImplicits: 0', 'chest', 'poe2')!;
  chest.runes = ['Fox Idol', 'Test Rune', '测试符文'];
  expect(countPoe2EquipmentAugments([chest])).toEqual({ idols: 1, nonIdols: 2, runes: 2 });
  build.items = { chest };
  build.equipped = { 'Body Armour': 'chest' };
  build.config.customMods = '-4% to all Elemental Resistances per non-Idol Augment in your Equipment';
  expect(runCalcSetup(build).db.sum('BASE', 'FireResist')).toBe(-58);
});

function spellBuild(...ids: string[]) {
  const build = createEmptyBuild('poe1');
  build.skills[0]!.gems = ids.map((gemId, i) => ({ gemId, instanceId: `gem-${i}`, level: 20, quality: 0, enabled: true }));
  return build;
}

describe('PoE 1 armour, trigger and stage parity', () => {
  it('applies body armour and shield movement penalties and respects penalty-free bases', () => {
    const build = spellBuild('poe1_fireball');
    const armour = parseItemText('Rarity: RARE\nTest Chest\nVaal Regalia\nImplicits: 0', 'chest')!;
    const shield = parseItemText('Rarity: RARE\nTest Shield\nTitanium Spirit Shield\nImplicits: 0', 'shield')!;
    build.items = { chest: armour, shield };
    build.equipped = { 'Body Armour': 'chest', 'Weapon 2': 'shield' };
    expect(calculateBuild(build).defence.movementSpeedPct).toBe(94);
    build.items.chest = parseItemText("Rarity: RARE\nTest Chest\nAssassin's Garb\nImplicits: 0", 'chest')!;
    expect(calculateBuild(build).defence.movementSpeedPct).toBe(97);
  });

  it('applies the triggered CwC damage penalty and level 20 interval', () => {
    const build = spellBuild('poe1_fireball');
    const baseline = calculateBuild(build).offence;
    build.skills[0]!.gems.push({ gemId: 'poe1_supportcastwhilechannelling', instanceId: 'cwc', level: 20, quality: 0, enabled: true });
    const linked = calculateBuild(build).offence;
    expect(linked.triggerRate).toBeCloseTo(3.13, 2);
    expect(linked.averageHit / baseline.averageHit).toBeCloseTo(0.8, 3);
  });

  it('uses explosion and channel release periods when calculating hit DPS', () => {
    const brand = calculateBuild(spellBuild('poe1_penancebrand')).offence;
    expect(brand.hitDps / brand.averageHit).toBeCloseTo(0.5, 3);
    const divine = calculateBuild(spellBuild('poe1_divineirealty')).offence;
    expect(divine.hitDps / divine.averageHit).toBeCloseTo(1 / 2.6, 3);
  });
});
