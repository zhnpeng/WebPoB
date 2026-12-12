import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, getBaseItemStats, registerBaseItems, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { ModFlag } from '@webpob/core';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
beforeAll(() => {
  registerBaseItems(read('poe2-bases'));
  registerGemsData('poe2', read('poe2-gems'));
});

function offence(implicits: string[], chance = 100) {
  const build = createSamplePoe2Build();
  build.tree.allocatedNodeIds = [];
  build.classId = 'Ranger';
  build.ascendancyId = 'None';
  build.items = {
    bow: { id: 'bow', name: 'Bow', baseName: 'Recurve Bow', rarity: 'RARE', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } },
    quiver: { id: 'quiver', name: 'Quiver', baseName: 'Toxic Quiver', rarity: 'RARE', slotType: 'Weapon 2',
      quality: 0, implicits, explicits: [] },
  };
  build.equipped = { 'Weapon 1': 'bow', 'Weapon 2': 'quiver' };
  build.skills = [{ id: 'main', label: 'Bow Shot', enabled: true,
    gems: [{ instanceId: 'arrow', gemId: 'poe2_playerdefaultbow', level: 1, quality: 0, enabled: true }] }];
  build.mainSkillGroupId = 'main';
  build.config.customMods = `${chance}% chance to Poison on Hit`;
  return calculateBuild(build).offence;
}

// PoB2 d6633d64, src/Data/Bases/quiver.lua (FourQuiver6, 7 and 9).
describe('PoE 2 1.0 quiver implicits', () => {
  const toxic = '(15-25)% increased Magnitude of Poison you inflict';
  const legacy = '25% chance to Poison on Hit with Attacks';

  it.each([
    ['Toxic Quiver', toxic, 'PoisonMagnitude', 'INC', 20, 0],
    ['Serrated Quiver', 'Attacks have (15-20)% chance to Maim on Hit', 'MaimChance', 'BASE', 18, ModFlag.Attack],
    ['Penetrating Quiver', '+100% Surpassing chance to Pierce a target', 'PierceChance', 'BASE', 100, ModFlag.Projectile],
  ] as const)('applies the default roll for %s', (base, line, name, type, value, flags) => {
    const implicit = getBaseItemStats(base, 0, 'poe2')?.implicit;
    expect(implicit).toBe(line);
    expect(parseModLine(implicit!, base, { game: 'poe2' })).toEqual([
      expect.objectContaining({ name, type, value, flags }),
    ]);
  });

  it('scales poison DPS without granting chance or changing hit damage', () => {
    const baseline = offence([]);
    expect(baseline.poisonDps).toBeGreaterThan(0);
    const current = offence([toxic]);
    expect(current.poisonDps / baseline.poisonDps).toBeCloseTo(1.2, 3);
    expect(current.averageHit).toBe(baseline.averageHit);
    expect(offence([toxic], 0).poisonDps).toBe(0);
    expect(offence([legacy], 0).poisonDps).toBeGreaterThan(0);
    expect(offence([legacy]).poisonDps).toBe(baseline.poisonDps);
  });
});
