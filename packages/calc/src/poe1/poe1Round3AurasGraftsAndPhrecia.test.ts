import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { KeywordFlag, ModFlag, type Build, type GemDefinition, type Item, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';
import { getActiveEquippedItems } from '../calcSharedHelpers.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';

function gemDef(id: string, name: string, overrides: Partial<GemDefinition> = {}): GemDefinition {
  return {
    id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell, keywordFlags: KeywordFlag.Spell, stats: [], ...overrides,
  };
}

const coldCap = { name: 'ColdResistMax', type: 'BASE', value: 4, flags: 0, keywordFlags: 0, target: 'player' } as const;
const coldResist = { ...coldCap, name: 'ColdResist', value: 41 };
const purity = gemDef('poe1_purityofice', 'Purity of Ice', {
  tags: ['aura', 'spell'], skillTypes: ['Aura', 'HasReservation', 'Spell'], manaReservationPct: 35,
  compiledMods: [coldCap, coldResist], levelScaling: { 22: { compiledMods: [{ ...coldCap, value: 5 }] } },
});
const golem = gemDef('poe1_summonstonegolemofsafeguarding', 'Summon Stone Golem of Safeguarding', {
  tags: ['golem'], skillTypes: ['Golem'],
  compiledMods: [{ ...coldCap, name: 'LifeRegen', value: 100 }],
  qualityCompiledMods: [{ ...coldCap, name: 'BuffEffect', type: 'INC', value: 1 }],
});
const spark = gemDef('poe1_spark', 'Spark');
const moltenShell = gemDef('poe1_moltenshell', 'Molten Shell', {
  tags: ['guard', 'spell'], skillTypes: ['Guard', 'Spell'],
  compiledMods: [{ ...coldCap, name: 'Armour', value: 100 }],
});
const support = (id: string, name: string, overrides: Partial<GemDefinition> = {}) =>
  gemDef(id, name, { category: 'support', tags: ['support'], ...overrides });
const enlighten = support('poe1_supportenlighten', 'Enlighten', { supportGemsOnly: true });
const enhance = support('poe1_supportenhance', 'Enhance', { supportGemsOnly: true });
const arrogance = support('poe1_supportarrogance', 'Arrogance', { requireSkillTypes: ['HasReservation'] });
const awakenedGenerosity = support('poe1_supportgenerosityplus', 'Awakened Generosity', { requireSkillTypes: ['Aura'] });
const gem = (def: GemDefinition, level = 20) => ({
  gemId: def.id, instanceId: def.id, level, quality: 0, enabled: true,
});

function equip(build: Build, slot: NonNullable<SkillGroup['slot']>, name: string, explicits: string[]) {
  const item: Item = { id: slot, name, baseName: name, rarity: 'UNIQUE', slotType: slot, quality: 0, implicits: [], explicits };
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
  return item;
}

function emptyBuild(treeVersion = '3_30'): Build {
  const build = createEmptyBuild('poe1');
  build.tree.treeVersion = treeVersion;
  build.tree.allocatedNodeIds = [];
  build.skills = [{ id: 'main', label: 'Spark', enabled: true, gems: [gem(spark)] }];
  build.mainSkillGroupId = 'main';
  return build;
}

describe('PoE 1 equipped grants and socketed aura supports', () => {
  let previous: GemDefinition[];
  beforeEach(() => {
    previous = getGemsForGame('poe1');
    setRegisteredGems('poe1', [purity, golem, spark, moltenShell, enlighten, enhance, arrogance, awakenedGenerosity]);
  });
  afterEach(() => setRegisteredGems('poe1', previous));

  it('gates Graft 1/2 to 3_27 without double-counting, gates Viscera to 3_30, and scales an unmounted aura on a spell build', () => {
    const graftBuild = emptyBuild('3_27');
    equip(graftBuild, 'Graft 1', 'Synthetic Graft 1', ['+21% to Fire Resistance']);
    equip(graftBuild, 'Graft 2', 'Synthetic Graft 2', ['+27% to Lightning Resistance']);
    equip(graftBuild, 'Arm', 'Solar Shield', ['Grants Level 20 Purity of Ice']);
    expect(getActiveEquippedItems(graftBuild).map(({ slot }) => slot)).toEqual(['Graft 1', 'Graft 2']);
    const { db: graftDb, auraEval: graftAuraEval } = runCalcSetup(graftBuild);
    expect(graftDb.sum('BASE', 'FireResist')).toBe(-39);
    expect(graftDb.sum('BASE', 'LightningResist')).toBe(-33);
    expect(graftAuraEval.auras.find(aura => aura.gemId === purity.id)).toBeUndefined();

    const build = emptyBuild('3_30');
    equip(build, 'Graft 1', 'Stale Graft 1', ['+21% to Fire Resistance']);
    const viscera = equip(build, 'Arm', 'Solar Shield', ['Grants Level 20 Purity of Ice']);
    equip(build, 'Gloves', 'The Hand of Phrecia', [
      '40% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target',
      'Non-Curse Auras from your Skills only apply to you and Linked Targets',
    ]);
    const { db: unlinked, auraEval } = runCalcSetup(build);
    expect(getActiveEquippedItems(build).filter(({ slot }) => slot.startsWith('Graft'))).toHaveLength(0);
    expect(unlinked.sum('BASE', 'FireResist')).toBe(-60);
    expect(auraEval.auras.find(aura => aura.gemId === purity.id)).toMatchObject({
      level: 20, auraEffectPctForPlayer: 0,
      playerMods: expect.arrayContaining([expect.objectContaining({ name: 'ColdResistMax', value: 4 })]),
    });
    viscera.explicits.push('60% increased effect of Non-Curse Auras from your Skills');
    expect(runCalcSetup(build).db.sum('BASE', 'ColdResist')).toBe(5);
    build.config.rawInputs = { multiplierLinkedTargets: 1 };
    const { auraEval: linked, db } = runCalcSetup(build);
    expect(db.getEvalContext().conditions.HaveLinkedTarget).toBe(true);
    expect(db.getEvalContext().multipliers.LinkedTargets).toBe(1);
    expect(db.sum('BASE', 'ColdResist')).toBe(22);
    expect(linked.auras.filter(aura => aura.gemId === purity.id)).toMatchObject([{
      auraEffectPctForPlayer: 100, playerMods: expect.arrayContaining([expect.objectContaining({ name: 'ColdResistMax', value: 8 })]),
    }]);
    build.config.rawInputs = { linkedToMinion: true };
    expect(runCalcSetup(build).db.getEvalContext().multipliers.LinkedTargets).toBe(1);
  });

  it('preserves special slots and an explicit disabled item aura in the active XML item set', () => {
    const slots = ['Graft 1', 'Graft 2', 'Head', 'Body', 'Arm', 'Leg'];
    const build = xmlToBuild(`<PathOfBuilding>
      <Build className="Witch"/>
      <Items activeItemSet="2">
        <Item id="1">Rarity: UNIQUE
Solar Shield
Arm Viscera
Implicits: 0
Grants Level 20 Purity of Ice</Item>
        <ItemSet id="1"/>
        <ItemSet id="2">${slots.map(slot => `<Slot name="${slot}" itemId="1"/>`).join('')}</ItemSet>
      </Items>
      <Skills><Skill slot="Arm" source="Item:1:Solar Shield" enabled="false"/></Skills>
    </PathOfBuilding>`);
    expect(Object.keys(build.equipped)).toEqual(slots);
    expect(build.skills[0]).toMatchObject({
      slot: 'Arm', enabled: false, gems: [expect.objectContaining({ gemId: purity.id, level: 20, fromItem: true })],
    });
    for (const slot of slots.filter(slot => slot !== 'Arm')) delete build.equipped[slot as keyof Build['equipped']];
    expect(runCalcSetup(build).auraEval.auras.find(aura => aura.gemId === purity.id)).toBeUndefined();
  });

  it.each(['synthesized', 'mounted'] as const)('inherits compatible same-slot supports for a %s item aura', source => {
    const build = emptyBuild();
    equip(build, 'Boots', "Doryani's Delusion", ['Grants Level 20 Purity of Ice Skill']);
    if (source === 'mounted') {
      build.skills.push({
        id: 'grant', label: 'Purity of Ice', enabled: true, slot: 'Boots', source: 'Item:1:Grant',
        gems: [{ ...gem(purity), fromItem: true }],
      });
    }
    build.skills.push(
      { id: 'support', label: 'Supports', enabled: true, slot: 'Boots', gems: [
        gem(awakenedGenerosity, 5), gem(arrogance, 20), gem(enlighten, 4), gem(enhance, 4),
      ] },
      { id: 'other', label: 'Other slot', enabled: true, slot: 'Helmet', gems: [gem(arrogance, 21)] },
      { id: 'disabled', label: 'Disabled', enabled: false, slot: 'Boots', gems: [gem(arrogance, 21)] },
    );
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(result.auras).toMatchObject([{
      level: 20,
      generosityEffectPct: 44,
      arroganceEffectPct: 19,
      reservesPool: 'Life',
      reservationMult: 2.01,
    }]);
  });

  it('applies Dialla socket colors to active gems and their linked supports', () => {
    const build = emptyBuild();
    const body = equip(build, 'Body Armour', "Dialla's Malefaction", [
      '30% increased Effect of Buffs granted by your Stone Golems',
    ]);
    body.rawText = 'Sockets: B R-G-R-R';
    build.skills.push({
      id: 'disabled socket', label: 'Disabled skill', slot: 'Body Armour', enabled: false, gems: [gem(spark)],
    }, {
      id: 'body', label: 'Socketed skills', slot: 'Body Armour', enabled: true,
      gems: [gem(purity), gem(golem), gem(enhance, 1), gem(enlighten, 4)],
    });
    const db = new ModDB();
    const result = evaluateAurasAndWatchersEye({ build, playerDb: db });
    expect(result.auras.find(aura => aura.gemId === purity.id)).toMatchObject({ level: 22, reservationMult: 0.8 });
    expect(db.sum('BASE', 'ColdResistMax')).toBe(5);
    expect(db.sum('BASE', 'LifeRegen')).toBe(176);
  });

  it.each([false, true])('applies a granted guard once with a saved group set to %s', mounted => {
    const build = emptyBuild();
    equip(build, 'Helmet', 'Synthetic Helmet', ['Grants Level 20 Molten Shell', 'Grants Level 20 Spark']);
    if (mounted) {
      build.skills.push({
        id: 'guard', label: 'Guard', enabled: true, slot: 'Helmet', source: 'Item:1:Grant',
        gems: [{ ...gem(moltenShell), fromItem: true }],
      });
    }
    const { auraEval, db } = runCalcSetup(build);
    expect(auraEval.auras.map(aura => aura.gemId)).toEqual([moltenShell.id]);
    expect(db.getEvalContext().conditions.AffectedByNonVaalGuardSkill).toBe(true);
    expect(db.sum('BASE', 'Armour')).toBe(100);
  });

  it('applies Awakened Generosity levels to a socketed aura gem', () => {
    const build = emptyBuild();
    build.skills.push({ id: 'aura', label: 'Aura', enabled: true, gems: [gem(purity), gem(awakenedGenerosity, 5)] });
    const result = evaluateAurasAndWatchersEye({ build, playerDb: new ModDB() });
    expect(result.auras.find(aura => aura.gemId === purity.id)?.level).toBe(21);
  });
});

describe('PoE 1 conditional item modifiers', () => {
  const opts = { game: 'poe1' } as const;

  it('counts Primordial items and routes Harmony damage only to golems', () => {
    const db = new ModDB();
    db.addMods(parseModLines([
      'Primordial', '+1 to maximum number of Summoned Golems',
      '+1 to maximum number of Summoned Golems if you have 3 Primordial Items Socketed or Equipped',
    ], 'The Anima Stone', opts));
    db.addMods(parseModLines([
      'Primordial', '20% increased Golem Damage for each Type of Golem you have Summoned',
    ], 'Primordial Harmony', opts));
    expect(db.sum('BASE', 'ActiveGolemLimit')).toBe(1);
    db.addMods(parseModLine('Primordial', 'Primordial Might', opts));
    expect(db.sum('BASE', 'ActiveGolemLimit')).toBe(2);
    db.setMultiplier('SummonedGolemTypes', 3);
    const { playerDb, minionDb } = splitModDBIntoActorBuses(db, opts);
    expect(playerDb.sum('INC', 'Damage', 0, KeywordFlag.Minion)).toBe(0);
    expect(minionDb.sum('INC', 'Damage', 0, KeywordFlag.Minion)).toBe(0);
    minionDb.setEvalContext({ ...minionDb.getEvalContext(), skillTypes: { Golem: true } });
    expect(minionDb.sum('INC', 'Damage', 0, KeywordFlag.Minion)).toBe(60);
  });

  it('counts the Prismatic Eclipse sockets on the source item and prioritizes an explicit slot', () => {
    const db = new ModDB();
    db.setMultiplier('RedSocket', 15);
    db.setMultiplier('RedSocketInWeapon 1', 3);
    db.setMultiplier('GreenSocketInWeapon 1', 2);
    db.setMultiplier('BlueSocketInWeapon 1', 1);
    db.setMultiplier('WhiteSocketInWeapon 1', 1);
    db.addMods(parseModLines([
      '35% increased Global Physical Damage per Red Socket',
      '12% increased Global Attack Speed per Green Socket',
      '+25 to maximum Mana per Blue Socket',
      '+2 to Melee Strike Range per White Socket',
    ], 'Item (Weapon 1): Prismatic Eclipse', opts));
    expect(db.sum('INC', 'PhysicalDamage')).toBe(105);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(24);
    expect(db.sum('BASE', 'Mana')).toBe(25);
    expect(db.sum('BASE', 'MeleeWeaponRange')).toBe(2);
    const slotOpts = { ...opts, slotName: 'Helmet' };
    const [mod] = parseModLine('Socketed Skills deal Double Damage', 'Item (Boots): Crest of Desire', slotOpts);
    expect(mod?.tags).toEqual([{ type: 'SocketedIn', slotName: 'Helmet' }]);
    const physicalPerSocket = '35% increased Global Physical Damage per Red Socket';
    expect(parseModLine(physicalPerSocket, 'Custom Modifiers', opts)[0]?.tags).toEqual([
      { type: 'Multiplier', var: 'RedSocket' },
    ]);
    expect(parseModLine(physicalPerSocket, 'Prismatic Eclipse', { ...slotOpts, slotName: 'Weapon 2' })[0]?.tags).toEqual([
      { type: 'Multiplier', var: 'RedSocketInWeapon 2' },
    ]);
  });

  it('scopes shield conversion to shield skills and evaluates used and remaining chains separately', () => {
    const db = new ModDB();
    db.addMods(parseModLines([
      'Shield Crush and Spectral Shield Throw do not gain Added Physical Damage based on Armour or Evasion on Shield',
      'Shield Crush and Spectral Shield Throw gains 1 to 8 Added Lightning Damage per 15 Energy Shield on Shield',
      '100% of Shield Crush and Spectral Shield Throw Physical Damage Converted to Lightning Damage',
      'Projectiles gain 20% of Non-Chaos Damage as extra Chaos Damage per Chain',
      'Skills deal 15% more Damage for each remaining Chain',
    ], 'Synthetic items', opts));
    db.setEvalContext({ ...db.getEvalContext(), skillName: 'Shield Crush of the Chieftain', skillNameAliases: ['Shield Crush'] });
    db.setStat('EnergyShieldOnWeapon 2', 45);
    expect(db.sum('BASE', 'LightningMax', ModFlag.Attack)).toBe(0);
    db.setCondition('OffHandAttack', true);
    expect(db.sum('BASE', 'LightningMax', ModFlag.Attack)).toBe(24);
    expect(db.flag('Condition:ShieldThrowCrushNoArmourEvasion')).toBe(true);
    expect(db.sum('BASE', 'SkillPhysicalDamageConvertToLightning')).toBe(100);
    db.setEvalContext({ ...db.getEvalContext(), skillName: 'Spark', skillNameAliases: [] });
    expect(db.sum('BASE', 'LightningMax', ModFlag.Attack)).toBe(0);
    db.setStat('Chain', 2);
    db.setStat('ChainRemaining', 3);
    expect(db.sum('BASE', 'NonChaosDamageGainAsChaos', ModFlag.Projectile)).toBe(40);
    expect(db.more('Damage')).toBeCloseTo(1.45);
  });
});
