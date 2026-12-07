import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './engine.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

describe('PoE 1 curse limits and fixed critical multiplier', () => {
  beforeAll(registerOracleData);

  it('uses the higher-priority hex when the mark competes for the same curse slot', () => {
    const result = calculateBuild(xmlToBuild(snapshots.find((snapshot) => snapshot.id === 'poe1_p95_spell_mark_hex_one')!.xml)).offence;
    expect(result.critMultiplier).toBe(300);
    expect(result.critChance).toBe(6);
  });

  it('adds enemy-side critical damage to a fixed player multiplier when both curses fit', () => {
    const result = calculateBuild(xmlToBuild(snapshots.find((snapshot) => snapshot.id === 'poe1_p95_spell_mark_hex_two')!.xml)).offence;
    expect(result.critMultiplier).toBe(349);
    expect(result.critChance).toBeGreaterThan(6);
  });
});

describe('PoE 1 enemy resistance scaling', () => {
  beforeAll(registerOracleData);

  it('scales negative enemy fire resistance before hit mitigation', () => {
    const build = xmlToBuild(snapshots.find((snapshot) => snapshot.id === 'poe1_p95_spell_enemy_resist_increase')!.xml);
    build.config.enemyFireResist = 0;
    const scaled = calculateBuild(build).offence;
    const helmet = build.items[build.equipped.Helmet!]!;
    const baseline = calculateBuild({ ...build, items: { ...build.items, [helmet.id]: { ...helmet, explicits: [] } } }).offence;
    expect(scaled.offenceSummary!.dominantEnemyResistPct).toBeCloseTo(baseline.offenceSummary!.dominantEnemyResistPct! * 1.5, 1);
    expect(scaled.averageHit).toBeGreaterThan(baseline.averageHit);
  });
});

describe('PoE 1 presence duration damage', () => {
  beforeAll(registerOracleData);

  it('counts completed two-second intervals and caps the damage bonus', () => {
    const build = xmlToBuild(snapshots.find((snapshot) => snapshot.id === 'poe1_p95_spell_presence_interval')!.xml);
    const at = (seconds: number) => calculateBuild({ ...build, config: { ...build.config, rawInputs: { ...build.config.rawInputs, enemyMultiplierEnemyPresenceSeconds: seconds } } }).offence.averageHit;
    const baseline = at(0);
    expect(at(21) / baseline).toBeCloseTo(1.1, 2);
    expect(at(120) / baseline).toBeCloseTo(1.5, 2);
  });
});

describe('PoE 1 overlapping radius jewel effects', () => {
  beforeAll(registerOracleData);

  it('scales Light of Meaning grants on passives affected by Might of the Meek', () => {
    const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === 'poe1_p95_spell_radius_overlap')!.xml);
    const scaled = calculateBuild(build);
    const row = scaled.breakdowns.find(row => row.label === 'Lightning Damage Scaling')!;
    const grants = row.sources.filter(source => source.source.includes('The Light of Meaning'));
    expect(grants.some(source => source.value === 9)).toBe(true);
    expect(grants.every(source => source.value === 9)).toBe(true);
  });
});

describe('PoE 1 Stormblast Mine enemy aura', () => {
  beforeAll(registerOracleData);

  it('scales damage taken by deployed mines and caps the aura at 150%', () => {
    const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === 'poe1_p95_spell_stormblast_mine')!.xml);
    const mine = build.skills[1]!.gems[0]!;
    const hitAt = (count: number) => {
      mine.mineCount = count;
      return calculateBuild(build).offence.averageHit;
    };
    const baseline = hitAt(0);
    expect(hitAt(18) / baseline).toBeCloseTo(1.72, 2);
    expect(hitAt(50) / baseline).toBeCloseTo(2.5, 2);

    // Legacy group-level skillMineCount on <Skill> propagates to mine gems without an explicit per-gem count,
    // while explicit per-gem skillMineCount="0" stays zero.
    const rawXml = snapshots.find(snapshot => snapshot.id === 'poe1_p95_spell_stormblast_mine')!.xml;
    const legacyGroupXml = rawXml
      .replace('<Skill enabled="true" slot="Boots">', '<Skill enabled="true" slot="Boots" skillMineCount="18">')
      .replace(' skillMineCount="18"/>', '/>');
    const legacyBuild = xmlToBuild(legacyGroupXml);
    expect(calculateBuild(legacyBuild).offence.averageHit / baseline).toBeCloseTo(1.72, 2);

    const explicitZeroXml = rawXml
      .replace('<Skill enabled="true" slot="Boots">', '<Skill enabled="true" slot="Boots" skillMineCount="18">')
      .replace(' skillMineCount="18"/>', ' skillMineCount="0"/>');
    const explicitZeroBuild = xmlToBuild(explicitZeroXml);
    expect(calculateBuild(explicitZeroBuild).offence.averageHit).toBeCloseTo(baseline, 2);
  });
});

describe('PoE 1 crafted jewellery magnitude', () => {
  beforeAll(registerOracleData);
  it('scales crafted explicit affixes while preserving baked item values', () => {
    const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === 'poe1_p95_spell_focused_amulet')!.xml);
    const amulet = build.items[build.equipped.Amulet!]!;
    const crafted = calculateBuild(build).offence;
    amulet.rawText = amulet.rawText?.replace('Crafted: true', 'Crafted: false');
    const baked = calculateBuild(build).offence;
    expect(crafted.speed / baked.speed).toBeCloseTo(1.48 / 1.24, 2);
    expect(crafted.averageHit / baked.averageHit).toBeCloseTo(1.6 / 1.3, 2);
  });
});

describe('PoE 1 skill-specific curse effect', () => {
  beforeAll(registerOracleData);
  it('applies a named less curse effect only to the selected hex', () => {
    const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === 'poe1_p95_spell_curse_specific_less')!.xml);
    const reduced = calculateBuild(build).offence.averageHit;
    build.config.customMods = 'Despair has 50% less curse effect';
    const full = calculateBuild(build).offence.averageHit;
    build.config.customMods = 'Punishment has 100% less curse effect';
    const baseline = calculateBuild(build).offence.averageHit;
    expect((reduced - baseline) / (full - baseline)).toBeCloseTo(0.5, 1);
  });
});
