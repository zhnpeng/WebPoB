import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type EquipmentSlotId, type GemDefinition, type Mod } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { computeMinionGroupOffence, resolveActiveMinionCount } from '../minionOffenceEngine.js';
import { resolvePoe2OfferingSupportEffects } from './offeringSupportRuntime.js';
import { evaluatePoe2Guard } from './poe2GuardAndFlasks.js';

const gems = JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
)) as CompactGemsPayload;
beforeAll(() => registerGemsData('poe2', gems));

const mod = (name: string, value: number | boolean, type: Mod['type'] = 'BASE'): Mod =>
  ({ name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic unique regression' });
const base = { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 200 };

function buildFor(...ids: string[]): Build {
  const b = createEmptyBuild('poe2');
  b.id = 'synthetic-unique-regression';
  b.level = 90;
  b.tree.allocatedNodeIds = [];
  b.tree.weaponSet1NodeIds = [];
  b.tree.weaponSet2NodeIds = [];
  b.skills = ids.map(id => ({ id, label: id, enabled: true,
    gems: [{ instanceId: id, gemId: id, enabled: true, level: 20, quality: 0 }] }));
  b.mainSkillGroupId = ids[0] ?? '';
  b.config = { ...b.config, enemyIsBoss: 'None', customMods: '', rawInputs: {} };
  return b;
}

function equip(b: Build, slot: EquipmentSlotId, name: string, baseName: string, lines: string[]) {
  const item = parseItemText([
    'Rarity: UNIQUE', name, baseName, '--------', ...lines,
  ].join('\n'), `synthetic-${slot}`, 'poe2')!;
  expect(item).not.toBeNull();
  b.items[item.id] = item;
  b.equipped[slot] = item.id;
  return item;
}

function buffs(b: Build, ...mods: Mod[]) {
  const playerDb = new ModDB();
  playerDb.addMods(mods);
  const result = evaluateAurasAndWatchersEye({ build: b, playerDb });
  return result;
}

describe('The Auspex armour movement immunity', () => {
  it('removes its own body armour penalty through the real item text path', () => {
    const b = buildFor();
    const item = equip(b, 'Body Armour', 'The Auspex', 'Feathered Robe', ['Energy Shield: 100']);
    expect(calculateBuild(b).defence.movementSpeedPct).toBe(97);
    item.explicits = ['Ignore all Movement Penalties from Armour'];
    expect(calculateBuild(b).defence.movementSpeedPct).toBe(100);
  });

  it.each([false, true])('removes shield and armour penalties regardless of equipment insertion order (%s)', reverse => {
    const b = buildFor();
    const armour = () => equip(b, 'Body Armour', 'The Auspex', 'Feathered Robe',
      ['Energy Shield: 100', '--------', 'Ignore all Movement Penalties from Armour']);
    const shield = () => equip(b, 'Weapon 2', 'Synthetic Shield', 'Omen Crest Shield',
      ['Armour: 100', 'Chance to Block: 25%']);
    if (reverse) { shield(); armour(); } else { armour(); shield(); }
    expect(calculateBuild(b).defence.movementSpeedPct).toBe(100);
  });
});

describe('Cloak of Defiance Offering effect', () => {
  it('scales Soul Offering spell damage for the player without requiring the PoE 1 Offering permission', () => {
    const b = buildFor('poe2_souloffering');
    const normal = buffs(b);
    const scaled = buffs(b, mod('OfferingEffect', 50, 'INC'));
    expect(normal.playerDb.sum('INC', 'Damage', ModFlag.Spell)).toBe(77);
    expect(scaled.playerDb.sum('INC', 'Damage', ModFlag.Spell)).toBe(115);
    expect(scaled.minionDb.sum('INC', 'Damage', ModFlag.Spell)).toBe(0);
  });

  it.each([0, 60])('combines global Offering effect with linked BuffEffect (%s) once for Pain Offering', supportInc => {
    const b = buildFor('poe2_painoffering');
    const { playerDb, minionDb } = buffs(b, mod('OfferingEffect', 50, 'INC'));
    const offering = getGemById('poe2', 'poe2_painoffering')!;
    const support: GemDefinition = {
      ...offering, id: 'synthetic-offering-effect', category: 'support', tags: ['support'],
      requireSkillTypes: ['Offering'], compiledMods: [mod('BuffEffect', supportInc, 'INC')],
    };
    const group = b.skills[0]!;
    group.gems.push({ instanceId: support.id, gemId: support.id, enabled: true, level: 1, quality: 0 });
    const effects = resolvePoe2OfferingSupportEffects(b.skills, b.activeWeaponSet,
      id => id === support.id ? support : getGemById('poe2', id));
    const result = computeMinionGroupOffence({ game: 'poe2', minionBase: base, playerDb, minionDb,
      enemyDb: new ModDB(), offeringSupportEffects: effects });
    const factor = 1 + (50 + supportInc) / 100;
    expect(minionDb.sum('INC', 'Speed')).toBe(29);
    expect(minionDb.sum('INC', 'Damage')).toBe(58);
    expect(result.perMinion.speed).toBeCloseTo(1 + Math.floor(29 * factor) / 100);
    expect(result.perMinion.averageHit).toBeCloseTo(100 + Math.floor(58 * factor));
    expect(playerDb.sum('INC', 'Damage')).toBe(0);
    expect(computeMinionGroupOffence({ game: 'poe2', minionBase: base, playerDb, minionDb,
      enemyDb: new ModDB(), offeringSupportEffects: effects })).toEqual(result);
  });

  it('does not scale a non-Offering buff or a Banner with OfferingEffect', () => {
    const b = buildFor('poe2_warbanner');
    b.config.rawInputs = { bannerPlanted: true };
    const synthetic: GemDefinition = {
      id: 'synthetic-arcane-surge', name: { en: 'Arcane Surge', zh: '秘术增强' }, game: 'poe2',
      category: 'active', color: 'blue', tags: ['buff'], isAuraOrBuff: true,
      modFlags: 0, keywordFlags: 0, stats: [], skillTypes: ['Buff'],
      compiledMods: [mod('ManaRegen', 20, 'INC')].map(m => ({ ...m, target: 'player' as const })),
    };
    b.skills.push({ id: synthetic.id, label: synthetic.id, enabled: true,
      gems: [{ gemId: synthetic.id, instanceId: synthetic.id, enabled: true, level: 20, quality: 0 }] });
    const run = (inc: number) => {
      const db = new ModDB();
      db.addMod(mod('OfferingEffect', inc, 'INC'));
      evaluateAurasAndWatchersEye({ build: b, playerDb: db,
        getGemByIdFn: (_, id) => id === synthetic.id ? synthetic : getGemById('poe2', id) });
      return [db.sum('INC', 'ManaRegen'), db.more('Damage', ModFlag.Attack)];
    };
    expect(run(100)).toEqual(run(0));
    expect(run(100)).toEqual([20, 1.25]);
  });
});

describe('The Coming Calamity Banner magnitudes', () => {
  it.each([
    ['poe2_warbanner', 'Damage', 'MORE', ModFlag.Attack, 25, 50],
    ['poe2_warbanner', 'Accuracy', 'INC', 0, 50, 100],
    ['poe2_defiancebanner', 'Armour', 'MORE', 0, 30, 60],
    ['poe2_defiancebanner', 'MovementSpeed', 'INC', 0, 30, 60],
    ['poe2_dreadbanner', 'FlaskChargesGenerated', 'BASE', 0, 0.5, 1],
  ] as const)('scales %s %s through real item text without PoE 1 Valour', (id, stat, type, flags, normal, scaled) => {
    const b = buildFor(id);
    b.config.rawInputs = { bannerPlanted: true };
    const value = (db: ModDB) => type === 'MORE' ? (db.more(stat, flags) - 1) * 100 : db.sum(type, stat, flags);
    expect(value(runCalcSetup(b).db)).toBeCloseTo(normal);
    equip(b, 'Body Armour', 'The Coming Calamity', 'Occultist Robe',
      ['Energy Shield: 100', '--------', 'Banner Skills have 100% increased Aura Magnitudes']);
    const setup = runCalcSetup(b);
    expect(setup.db.sum('INC', 'BannerAuraEffect')).toBe(100);
    expect(value(setup.db)).toBeCloseTo(scaled);
    expect(value(setup.auraMinionDb)).toBeCloseTo(scaled);
    b.config.rawInputs = { bannerPlanted: false };
    expect(value(runCalcSetup(b).db)).toBe(0);
  });
});

describe('Reverie Life Flask recovery and constant effects', () => {
  function guard(active = true, unique = false, ...mods: Mod[]) {
    const b = buildFor();
    b.items.flask = { id: 'flask', name: 'Synthetic Life Flask', baseName: 'Ultimate Life Flask',
      rarity: unique ? 'UNIQUE' : 'NORMAL', slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    b.equipped['Flask 1'] = 'flask';
    b.activeFlaskSlots = { 'Flask 1': active };
    const db = new ModDB();
    db.addMods([mod('GuardFromLifeFlaskRecovery', 100), ...mods]);
    return evaluatePoe2Guard(b, db, 1000, 0).guardPool;
  }
  const penalty = mod('FlaskLifeRecovery', -65, 'MORE');
  const cannotUse = mod('CannotUseLifeFlasks', true, 'FLAG');
  const constant = mod('NonUniqueLifeFlasksConstant', true, 'FLAG');

  it('applies the injected 65% less Life Flask recovery to Guard (920 -> 322)', () => {
    expect(guard()).toBe(920);
    expect(guard(true, false, penalty)).toBe(322);
    expect(guard(false, false, penalty)).toBe(0);
  });
  it.each([false, true])('applies non-unique Life Flask effects constantly with active toggle %s', active => {
    expect(guard(active, false, cannotUse, constant, penalty)).toBe(322);
  });
  it.each([false, true])('blocks Unique Life Flasks with active toggle %s', active => {
    expect(guard(active, true, cannotUse, constant, penalty)).toBe(0);
  });
  it.each([false, true])('blocks all Life Flasks without the constant-effect exception (unique %s)', unique => {
    expect(guard(true, unique, cannotUse, penalty)).toBe(0);
  });
});

describe('Sacrosanctum temporary minion limits', () => {
  function limit(id: string, withItem: boolean, more = 0) {
    const b = buildFor(id);
    if (withItem) equip(b, 'Body Armour', 'Sacrosanctum', 'Devout Robe',
      ['Energy Shield: 100', '--------', 'Temporary Minion Skills have +1 to Limit of Minions summoned']);
    const db = runCalcSetup(b).db;
    if (withItem) expect(db.sum('BASE', 'ActiveMinionLimit', 0, KeywordFlag.Minion)).toBe(1);
    if (more) db.addMod({ ...mod('ActiveMinionLimit', more, 'MORE'), keywordFlags: KeywordFlag.Minion });
    return resolveActiveMinionCount({ game: 'poe2', playerDb: db, minionDb: new ModDB(), gemInst: { gemId: id },
      minionBase: { ...base, ...getGemById('poe2', id)!.minionBase } });
  }
  it.each([
    ['poe2_unearth', 20], ['poe2_ragingspirits', 10], ['poe2_raisezombie', 10],
  ])('increases %s limit once via the equipped item text', (id, count) => {
    expect(limit(id as string, false)).toBe(count);
    expect(limit(id as string, true)).toBe(Number(count) + 1);
  });
  it('keeps the generic MORE limit multiplier after the added base limit', () => {
    expect(limit('poe2_unearth', true, 50)).toBe(31);
  });
  it.each(['poe2_skeletalwarrior', 'poe2_skeletalsniper', 'poe2_skeletalbrute'])('leaves persistent %s unchanged', id => {
    expect(limit(id, true)).toBe(limit(id, false));
    const playerDb = new ModDB();
    playerDb.addMod({ ...mod('ActiveMinionLimit', 1), keywordFlags: KeywordFlag.Minion });
    expect(resolveActiveMinionCount({ game: 'poe2', playerDb, minionDb: new ModDB(), gemInst: { gemId: id },
      minionBase: { ...base, spiritPerMinion: 30 }, spiritReserved: 90 })).toBe(3);
  });
  it('honors an explicit active count override', () => {
    const playerDb = new ModDB();
    playerDb.addMod({ ...mod('ActiveMinionLimit', 1), keywordFlags: KeywordFlag.Minion });
    expect(resolveActiveMinionCount({ game: 'poe2', playerDb, minionDb: new ModDB(), minionBase: { ...base, baseLimit: 20 },
      gemInst: { gemId: 'poe2_unearth', count: 5 } })).toBe(5);
  });
});

describe('Integrated U1+U2 real item text contracts (Cloak of Defiance & Reverie)', () => {
  it('scales Soul Offering and Pain Offering from Cloak of Defiance real implicit text without leaking to Arcane Surge', () => {
    const baseBuild = buildFor('poe2_spark', 'poe2_souloffering');
    const baseSpellInc = runCalcSetup(baseBuild).db.sum('INC', 'Damage', ModFlag.Spell);
    equip(baseBuild, 'Body Armour', 'Cloak of Defiance', 'Havoc Raiment',
      ['Energy Shield: 100', '--------', 'Offering Skills have 25% increased Buff effect']);
    const scaledSetup = runCalcSetup(baseBuild);
    expect(scaledSetup.db.sum('INC', 'OfferingEffect')).toBe(25);
    expect(scaledSetup.db.sum('INC', 'BuffEffect')).toBe(0);
    expect(scaledSetup.db.sum('INC', 'Damage', ModFlag.Spell)).toBeGreaterThan(baseSpellInc);

    const minionBuild = buildFor('poe2_unearth', 'poe2_painoffering');
    minionBuild.skills[0]!.gems[0]!.skillMinionSkill = 1;
    const baseMinionDps = calculateBuild(minionBuild).offence.totalDps;
    equip(minionBuild, 'Body Armour', 'Cloak of Defiance', 'Havoc Raiment',
      ['Energy Shield: 100', '--------', 'Offering Skills have 25% increased Buff effect']);
    expect(calculateBuild(minionBuild).offence.totalDps).toBeGreaterThan(baseMinionDps);
  });

  it('parses Reverie real explicit text to scale non-unique Life Flask Guard 920 -> 322 and block unique Life Flasks', () => {
    const b = buildFor('poe2_spark');
    b.items.flask = { id: 'flask', name: 'Synthetic Life Flask', baseName: 'Ultimate Life Flask',
      rarity: 'NORMAL', slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] };
    b.equipped['Flask 1'] = 'flask';
    b.activeFlaskSlots = { 'Flask 1': false };
    equip(b, 'Body Armour', 'Reverie', 'Shaman Mantle', [
      'Cannot use Life Flasks',
      'Non-Unique Life Flasks apply their Effects constantly',
      '65% less Life Flask Recovery',
    ]);
    const setup = runCalcSetup(b);
    setup.db.addMod(mod('GuardFromLifeFlaskRecovery', 100));
    expect(evaluatePoe2Guard(b, setup.db, 1000, 0).guardPool).toBe(322);

    b.items.flask = { ...b.items.flask, rarity: 'UNIQUE', name: "Olroth's Resolve" };
    expect(evaluatePoe2Guard(b, setup.db, 1000, 0).guardPool).toBe(0);
  });

  it('enforces Reverie Life Flask eligibility inside general runCalcSetup flask evaluation and UsingFlask', () => {
    const reverieLines = [
      'Cannot use Life Flasks',
      'Non-Unique Life Flasks apply their Effects constantly',
      '65% less Life Flask Recovery',
    ];

    // 1. Unique Life Flask (Blood of the Warrior) must be blocked even when toggled active.
    const uniqueBuild = buildFor('poe2_spark');
    equip(uniqueBuild, 'Body Armour', 'Reverie', 'Shaman Mantle', reverieLines);
    uniqueBuild.items.flask1 = {
      id: 'flask1',
      name: 'Blood of the Warrior',
      baseName: 'Gargantuan Life Flask',
      rarity: 'UNIQUE',
      slotType: 'Flask 1',
      quality: 0,
      implicits: [],
      explicits: ['Gain 4 Rage on Melee Hit during Effect', 'No Inherent loss of Rage during Effect', '50% increased Armour'],
    };
    uniqueBuild.equipped['Flask 1'] = 'flask1';
    uniqueBuild.activeFlaskSlots = { 'Flask 1': true };
    const uniqueSetup = runCalcSetup(uniqueBuild);
    expect(uniqueSetup.db.flag('CannotUseLifeFlasks')).toBe(true);
    expect(uniqueSetup.db.sum('INC', 'Armour')).toBe(0);
    expect(uniqueSetup.db.sum('BASE', 'RageOnHit')).toBe(0);
    expect(uniqueSetup.db.flag('NoInherentRageLoss')).toBe(false);
    expect(Boolean(uniqueSetup.db.getEvalContext().conditions.UsingFlask)).toBe(false);

    // 2. Non-unique Magic Life Flask applies constantly even when toggle is false.
    const magicBuild = buildFor('poe2_spark');
    equip(magicBuild, 'Body Armour', 'Reverie', 'Shaman Mantle', reverieLines);
    magicBuild.items.flask1 = {
      id: 'flask1',
      name: 'Synthetic Magic Life Flask',
      baseName: 'Ultimate Life Flask',
      rarity: 'MAGIC',
      slotType: 'Flask 1',
      quality: 0,
      implicits: [],
      explicits: ['50% increased Armour'],
    };
    magicBuild.equipped['Flask 1'] = 'flask1';
    magicBuild.activeFlaskSlots = { 'Flask 1': false };
    const magicSetup = runCalcSetup(magicBuild);
    expect(magicSetup.db.sum('INC', 'Armour')).toBe(50);
    expect(Boolean(magicSetup.db.getEvalContext().conditions.UsingFlask)).toBe(true);
  });
});
