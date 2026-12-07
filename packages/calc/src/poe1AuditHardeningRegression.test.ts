import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerBaseItems, registerGemsData } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { calculateBuild } from './index.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/${game}-${name}.json`, import.meta.url), 'utf8'));
    registerBaseItems(data('bases'));
    registerGemsData(game, data('gems'));
  }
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
