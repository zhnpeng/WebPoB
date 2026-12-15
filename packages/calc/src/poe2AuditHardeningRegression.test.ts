import { beforeAll, describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { parseModLine } from './modParser.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

function auditBuild(name: string): Build {
  const snapshot = snapshots.find(({ id }) => id === `poe2_audit_${name}`);
  if (!snapshot) throw new Error(`Missing PoE 2 audit snapshot for ${name}`);
  return xmlToBuild(snapshot.xml);
}

describe('PoE 2 calculation audit regressions', () => {
  it.each(['barrage', 'bone_offering', 'demon_form', 'contagion', 'cast_on_block'])(
    '%s cannot gain a hit or crit chance from flat gear damage',
    (name) => {
      const build = auditBuild(name === 'cast_on_block' ? 'contagion' : name);
      if (name === 'cast_on_block') build.skills[0]!.gems[0]!.gemId = 'poe2_castonblock';
      build.config.customMods = '+20% to Critical Hit Chance\n100% chance to Ignite';
      const result = calculateBuild(build).offence;
      expect(result.averageHit).toBe(0);
      expect(result.hitDps).toBe(0);
      expect(result.critChance).toBe(0);
      expect(result.totalDps).toBe(name === 'contagion' ? 93.92 : 0);
    },
  );

  it('keeps genuine spell hits and their upstream base crit', () => {
    const build = auditBuild('archmage');
    build.skills.length = 1;
    const before = calculateBuild(build).offence;
    build.items.ring = parseItemText(
      'Rarity: RARE\nSynthetic Ring\nRuby Ring\nImplicits: 0\nAdds 20 to 30 Fire Damage to Spells', 'poe2',
    )!;
    build.equipped['Ring 1'] = 'ring';
    const after = calculateBuild(build).offence;
    expect(before.critChance).toBe(9);
    expect(after.critChance).toBe(before.critChance);
    expect(after.averageHit).toBeGreaterThan(before.averageHit);
  });

  it.each(['shield_charge', 'resonating_shield'])('%s uses the shield base and armour chunks', (name) => {
    const build = auditBuild(name);
    const shieldId = build.equipped['Weapon 2']!;
    const before = calculateBuild(build).offence.averageHit;
    build.items[shieldId]!.explicits.push('+150 to Armour');
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(before);
    delete build.equipped['Weapon 2'];
    expect(calculateBuild(build).offence.hitDps).toBe(0);
  });

  it('keeps Raise Shield offhand base crit and Essence Drain DoT part base crit intact', () => {
    const raiseShield = auditBuild('shield_charge');
    raiseShield.skills[0]!.gems[0]!.gemId = 'poe2_shieldblock';
    raiseShield.items.mainWep = parseItemText(
      'Rarity: RARE\nHigh Crit Mace\nExpert Brigand Mace\nImplicits: 0\n+3% to Critical Hit Chance', 'poe2',
    )!;
    raiseShield.equipped['Weapon 1'] = 'mainWep';
    expect(calculateBuild(raiseShield).offence.critChance).toBe(5);

    const ed = auditBuild('contagion');
    ed.skills[0]!.gems[0]!.gemId = 'poe2_essencedrain';
    ed.skills[0]!.gems[0]!.skillPart = 2;
    const edOffence = calculateBuild(ed).offence;
    expect(edOffence.hitDps).toBe(0);
    expect(edOffence.critChance).toBe(7);
    expect(edOffence.totalDps).toBeGreaterThan(0);
  });

  it('weights Brutality III armour bypass in crit and non-crit hits', () => {
    const build = auditBuild('brutality');
    // PoE 2 v0.26.0 replaced SupportBrutalityPlayerThree with Pure Brutality (no armour bypass);
    // bind legacy Brutality III explicitly to verify the armour-bypass weighting mechanic.
    const brutalityGem = build.skills[0]?.gems.find((g) => /brutality/i.test(g.gemId));
    if (brutalityGem) brutalityGem.gemId = 'poe2_brutalitysupportthree';
    const averageHit = () => calculateBuild(build).offence.averageHit;
    const withMode = (mode: string) => {
      build.config.rawInputs = { ...build.config.rawInputs, ChanceToIgnoreEnemyPhysicalDamageReductionMode: mode };
      return averageHit();
    };
    const average = averageHit();
    const min = withMode('MIN');
    const max = withMode('MAX');
    expect(max).toBeGreaterThan(min);
    expect(average).toBeCloseTo(min + (max - min) * 0.2, 1);
    build.config.customMods = 'Never deal Critical Hits';
    const nonCritMin = withMode('MIN');
    const nonCritMax = withMode('MAX');
    expect(withMode('AVERAGE')).toBeCloseTo(nonCritMin + (nonCritMax - nonCritMin) * 0.2, 1);
  });

  it('applies Spell Echo and Projectile Acceleration cost factors once', () => {
    const echo = auditBuild('spell_echo');
    expect(calculateBuild(echo).offence.manaCost).toBe(120);
    echo.skills[0]!.gems.pop();
    expect(calculateBuild(echo).offence.manaCost).toBe(80);
    for (const gemId of ['poe2_projectileaccelerationsupport', 'poe2_projectileaccelerationsupporttwo']) {
      const spark = auditBuild('archmage');
      spark.skills.length = 1;
      spark.skills[0]!.gems.push({ instanceId: gemId, gemId, level: 1, quality: 0, enabled: true });
      expect(calculateBuild(spark).offence.manaCost).toBe(67);
    }
  });

  it('adds Archmage’s percentage of maximum mana into base mana cost before support cost multipliers (PoB2 v0.25.0 #2697)', () => {
    const build = auditBuild('archmage');
    const result = calculateBuild(build);
    const extraCost = Math.ceil(result.defence.mana * 0.061);
    expect(result.offence.manaCost).toBe(56 + extraCost);
    build.skills[0]!.gems.push({
      instanceId: 'acceleration', gemId: 'poe2_projectileaccelerationsupport', level: 1, quality: 0, enabled: true,
    });
    expect(calculateBuild(build).offence.manaCost).toBe(Math.floor((56 + extraCost) * 1.2 + 1e-9));
  });

  it('applies Minion Pact I when a summonable minion is in presence', () => {
    const absent = calculateBuild(auditBuild('minion_pact_absent')).offence.averageHit;
    const present = auditBuild('minion_pact_present');
    expect(calculateBuild(present).offence.averageHit / absent).toBeCloseTo(1.3, 2);
    delete present.config.rawInputs?.multiplierMinionsInPresence;
    expect(calculateBuild(present).offence.averageHit / absent).toBeCloseTo(1.3, 2);
    present.skills[1]!.enabled = false;
    expect(calculateBuild(present).offence.averageHit).toBe(absent);
  });

  it('parses Mark effect and conditions damage on Companion Presence', () => {
    const db = new ModDB();
    for (const text of ['12% increased Effect of Marks', '10% increased Mark Effect',
      '8% increased Damage while in the Presence of your Companion']) {
      db.addMods(parseModLine(text, 'Synthetic', { game: 'poe2' }));
    }
    expect(db.sum('INC', 'MarkEffect')).toBe(22);
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('CompanionInPresence', true);
    expect(db.sum('INC', 'Damage')).toBe(8);
  });
});
