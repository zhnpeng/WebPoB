import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild, runCalcSetup } from '../index.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function spell(effect = 'Fireball', support?: string) {
  const gem = (id: string, level = 20) =>
    `<Gem skillId="${id}" level="${level}" quality="0" enabled="true"/>`;
  return xmlToBuild(`<PathOfBuilding>
    <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1" slot="Body Armour">
      ${gem(effect)}${support ? gem(support, support === 'SupportCastOnWardBreak' ? 3 : 20) : ''}
    </Skill></Skills><Config/>
  </PathOfBuilding>`);
}

describe('PoE 1 support events at 55021d3', () => {
  it.each([
    ['SupportAutomation', 'BladefallAltZ', 3.030303],
    ['SupportCastOnWardBreak', 'Fireball', 0.977517],
    ['SupportCastWhenDamageTaken', 'Fireball', 3.787879],
    ['SupportUniqueVirulenceSpellsCastOnBlock', 'Fireball', 3.780303],
    ['SupportTriggerElementalSpellOnBlock', 'Fireball', 3.780303],
    ['SupportTriggerSpellFromHelmet', 'Fireball', 1 / 12],
  ] as const)('%s publishes its own event clock', (id, effect, rate) => {
    const b = spell(effect, id);
    const o = calculateBuild(b).offence;
    expect(o.triggerRate).toBeCloseTo(rate, 5);
    expect(o.speed).toBeCloseTo(rate, 2);
    b.skills[0]!.gems[1]!.enabled = false;
    expect(calculateBuild(b).offence.triggerRate).toBeUndefined();
  });

  it.each([
    ['SupportUniqueMjolnerLightningSpellsCastOnHit', 'Spark', 26],
    ['SupportUniqueSuspendInTimeCanUse', 'Fireball', 20],
  ] as const)('%s waives only the compatible linked cost', (support, effect, cost) => {
    const b = spell(effect, support);
    expect(calculateBuild(b).offence.manaCost).toBe(0);
    b.skills[0]!.gems[1]!.enabled = false;
    expect(calculateBuild(b).offence.manaCost).toBe(cost);
    b.skills[0]!.gems.pop();
    expect(calculateBuild(b).offence.manaCost).toBe(cost);
  });

  it('uses the equipped trigger in its own socket group only', () => {
    const b = spell('Spark');
    b.items.weapon = { id: 'weapon', name: 'Test', baseName: 'Gavel', quality: 0, slotType: 'Weapon 1',
      rarity: 'RARE', implicits: [], explicits: ['Trigger a Socketed Lightning Spell on Hit, with a 0.25 second Cooldown'] };
    b.equipped['Weapon 1'] = 'weapon';
    expect(calculateBuild(b).offence.manaCost).toBe(26);
    b.skills[0]!.slot = 'Weapon 1';
    expect(calculateBuild(b).offence.manaCost).toBe(0);
    b.items.weapon.explicits = [];
    expect(calculateBuild(b).offence.manaCost).toBe(26);
  });
});

describe('PoE 1 hit ownership and passives', () => {
  it.each(['FrostWall', 'FireballAltX', 'ShaperApparitionProjectiles', 'VolatileAnomaly', 'DoryanisTouch', 'PenanceMark'])(
    '%s has no native crit', id => {
      const o = calculateBuild(spell(id)).offence;
      expect(o.mainSkillName.en).not.toBe('No Active Skill');
      expect(o.critChance).toBe(0);
    });

  it.each(['ArcaneCloak', 'ArcaneLink', 'FlameLink', 'SigilOfPower', 'PoachersMark', 'Spellslinger'])(
    '%s cannot consume flat spell damage as a hit', id => {
      const b = spell(id);
      b.config.customMods = 'Adds 100 to 200 Fire Damage to Spells';
      const o = calculateBuild(b).offence;
      expect(o.mainSkillName.en).not.toBe('No Active Skill');
      expect(o.averageHit).toBe(0);
      expect(o.hitDps).toBe(0);
    });

  it('inherits zero unarmed crit and a real main hand crit for Instruments of Justice', () => {
    const b = spell();
    expect(calculateBuild(b).offence.critChance).toBe(5);
    b.config.customMods = 'Base Spell Critical Strike Chance of Spells is equal to that of Main Hand Weapon';
    expect(calculateBuild(b).offence.critChance).toBe(0);
    b.items.w = { id: 'w', name: 'Test', baseName: 'Kinetic Wand', rarity: 'NORMAL', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [], weaponStats: {
        weaponType: 'Wand', twoHanded: false, physicalMin: 29, physicalMax: 54, attacksPerSecond: 1.6, critChance: 8.5,
      } };
    b.equipped['Weapon 1'] = 'w';
    expect(calculateBuild(b).offence.critChance).toBe(8.5);
  });

  it.each([[8458, 0.6], [45313, 0.3]] as const)('interpolates the 35–70 projectile ramp for %i', (id, bonus) => {
    const b = spell();
    const base = calculateBuild(b).offence.hitDps;
    b.tree.allocatedNodeIds.push(id);
    for (const distance of [35, 40, 52.5, 70, 100]) {
      b.config.rawInputs = { projectileDistance: distance };
      expect(calculateBuild(b).offence.hitDps / base).toBeCloseTo(1 + bonus * Math.min(1, (distance - 35) / 35), 2);
    }
  });

  it('publishes the summoned count for Watchtowers before player movement', () => {
    const b = spell('Fireball', 'SupportSpellTotem');
    b.tree.allocatedNodeIds.push(15290);
    expect(runCalcSetup(b).db.sum('INC', 'MovementSpeed')).toBe(1);
    b.config.rawInputs = { TotemsSummoned: 0 };
    expect(runCalcSetup(b).db.sum('INC', 'MovementSpeed')).toBe(0);
  });

  it('applies base mana as life cost after the socketed support and checks equipped corruption', () => {
    const b = spell('LightningArrow');
    b.items.chest = { id: 'chest', name: 'Test', baseName: 'Spidersilk Robe', slotType: 'Body Armour',
      rarity: 'RARE', quality: 0, implicits: [], explicits: [
        'Socketed Gems are Supported by Level 29 Added Chaos Damage Support',
        'Skills gain a Base Life Cost equal to 100% of Base Mana Cost',
        'Regenerate 400 Life per second if no Equipped Items are Corrupted',
      ] };
    b.equipped['Body Armour'] = 'chest';
    const out = calculateBuild(b);
    expect(out.offence).toMatchObject({ manaCost: 12, lifeCost: 12 });
    expect(out.defence.lifeRegen).toBe(400);
    b.items.chest.corrupted = true;
    expect(calculateBuild(b).defence.lifeRegen).toBe(0);
  });
});
