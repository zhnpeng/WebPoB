import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type GemDefinition, type Item, type Mod } from '@webpob/core';
import { createSamplePoe2Build, registerGemsData, registerPoe2RunesData } from '@webpob/data';
import { formatItemToPobText, parseItemText, parseWeGamePoe2Build } from '@webpob/codec';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { calculateBuild } from '../engine.js';
import { countPoe2EquipmentAugments, resolveItemEffectiveStats } from '../localItem.js';
import {
  computeMinionGroupOffence,
  poe2MinionDamageAtLevel,
  resolvePoe2MinionProfile,
  resolvePoe2OfferingSupportEffects,
  resolvePoe2PersistentMinionTypes,
  resolveCompatibleSupports,
  type MinionOffenceInput,
} from '../skillActorRuntime.js';

const base = {
  physicalMin: 100, physicalMax: 100, attacksPerSecond: 1,
  critChance: 0, critMultiplier: 200,
};
const mod = (name: string, value: number, type: Mod['type'] = 'BASE', flags = 0): Mod => ({
  name, value, type, flags, keywordFlags: 0, source: 'Synthetic regression',
});
function offence(overrides: Partial<MinionOffenceInput> = {}) {
  return computeMinionGroupOffence({
    game: 'poe2', minionBase: base, minionDb: new ModDB(), enemyDb: new ModDB(), ...overrides,
  });
}

describe('PoE 2 selected minion actors and upstream damage snapshots', () => {
  it('uses the exact allied monster level table, including lower gem levels', () => {
    expect(poe2MinionDamageAtLevel(1)).toBe(4.4200000762939);
    expect(poe2MinionDamageAtLevel(20)).toBe(204.03999328613);
    expect(poe2MinionDamageAtLevel(28)).toBe(512.65997314453);
    const low = resolvePoe2MinionProfile({ gemId: 'poe2_skeletalbrute' }, base, 1)!;
    const high = resolvePoe2MinionProfile({ gemId: 'poe2_skeletalbrute' }, base, 28)!;
    expect([low.physicalMin, low.physicalMax]).toEqual([6, 12]);
    expect([high.physicalMin, high.physicalMax]).toEqual([860, 1597]);
  });

  it.each([
    ['poe2_summonbeast', 'Metadata/Monsters/Quadrilla/QuadrillaBossMinion1', 15, 1 / 1.995],
    ['poe2_summonbeast', 'Metadata/Monsters/PlagueBringer/PlagueBringer', 5, 1 / 1.755],
    ['poe2_summonspectre', 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotDaggersLightning', 5, 1 / 1.245],
  ])('resolves selected monster %s (%s) instead of the summoning gem default', (gemId, skillMinion, crit, rate) => {
    const profile = resolvePoe2MinionProfile({ gemId, skillMinion }, base)!;
    expect(profile.critChance).toBe(crit);
    expect(profile.attacksPerSecond).toBeCloseTo(rate);
    expect(profile.poe2MonsterDamage).toBe(true);
  });

  it('resolves a named Spectre even when no default minion profile was exported', () => {
    const profile = resolvePoe2MinionProfile({ gemId: 'poe2_summonspectre', nameSpec: 'Spectre: Powered Zealot' });
    expect(profile?.attacksPerSecond).toBeCloseTo(1 / 1.245);
    expect(resolvePoe2MinionProfile({ gemId: 'poe2_summonspectre', nameSpec: 'Unknown monster' })).toBeUndefined();
  });

  // Values evaluated with upstream PoB 2 LuaJIT calcLib, actorLevel = 2 * gem level.
  it.each([
    ['poe2_ascendancysummonwaterdjinn', 20, 'Cold', 2325, 3488],
    ['poe2_ascendancysummonwaterdjinn', 24, 'Cold', 3818, 5727],
    ['poe2_ascendancysummonsanddjinn', 20, 'Physical', 817, 1226],
    ['poe2_skeletalstormmage', 20, 'Lightning', 21, 408],
  ])('matches upstream spell damage for %s at level %s', (gemId, level, type, min, max) => {
    const profile = resolvePoe2MinionProfile({ gemId, skillMinionSkill: 2 }, base, level)!;
    const damage = type === 'Physical'
      ? [profile.physicalMin, profile.physicalMax]
      : profile.elementalDamage?.[type as 'Cold' | 'Lightning'];
    expect(damage).toEqual([min, max]);
    expect(profile.isSpell).toBe(true);
    expect(profile.modFlags! & ModFlag.Spell).toBeTruthy();
    expect(profile.baseLevel).toBe(level);
  });

  it('Water Bubble deals zero damage even with flat added minion damage', () => {
    const db = new ModDB();
    db.addMod(mod('ColdMin', 100));
    db.addMod(mod('ColdMax', 100));
    expect(offence({ gemInst: { gemId: 'poe2_ascendancysummonwaterdjinn' }, minionDb: db }).perMinion.totalDps).toBe(0);
    expect(offence({ gemInst: { gemId: 'poe2_ascendancysummonwaterdjinn', skillMinionSkill: 2 }, minionDb: db }).perMinion.totalDps).toBeGreaterThan(0);
  });

  it('Wild Protector Maul uses 1.5 base attacks per second', () => {
    expect(resolvePoe2MinionProfile({ gemId: 'poe2_wildprotector' })?.attacksPerSecond).toBeCloseTo(1.5);
  });
});

describe('PoE 2 minion parent bonuses', () => {
  it('floors shared main-hand damage per type and keeps it exclusive to attacks', () => {
    const playerDb = new ModDB();
    playerDb.addMod(mod('AlliesGainMainHandDamagePct', 25));
    const weapon = {
      physicalMin: 103, physicalMax: 207, elementalDamage: { Cold: [11, 19] as [number, number] },
      attacksPerSecond: 1, critChance: 0, weaponType: 'Sword' as const, twoHanded: false,
    };
    const attack = offence({ playerDb, mainWeaponStats: weapon });
    expect(attack.perMinion.damageByType.Physical).toMatchObject({ min: 125, max: 151 });
    expect(attack.perMinion.damageByType.Cold).toMatchObject({ min: 2, max: 4 });
    const spell = offence({ playerDb, mainWeaponStats: weapon, minionBase: { ...base, isSpell: true, castTime: 1 } });
    expect(spell.perMinion.damageByType.Physical).toMatchObject({ min: 100, max: 100 });
    expect(spell.perMinion.damageByType.Cold.average).toBe(0);
  });

  it('Wild Protector applies the monster profile effectiveness to added attack damage', () => {
    const playerDb = new ModDB();
    playerDb.addMod(mod('CompanionGainMainHandDamagePct', 60));
    const result = offence({ playerDb, gemInst: { gemId: 'poe2_wildprotector' }, mainWeaponStats: {
      physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, weaponType: 'Sword', twoHanded: false,
    } });
    expect(result.perMinion.damageByType.Physical.min).toBe(1004);
    expect(result.perMinion.damageByType.Physical.max).toBe(1371);
  });

  it('routes Companion modifiers with attack flags and does not mutate shared actor databases', () => {
    const playerDb = new ModDB();
    playerDb.addMod(mod('CompanionDamage', 100, 'INC'));
    playerDb.addMod(mod('CompanionSpeed', 20, 'INC', ModFlag.Attack));
    const minionDb = new ModDB();
    const input = { playerDb, minionDb, gemInst: { gemId: 'poe2_wolfpack' } };
    const result = offence(input);
    expect(result.perMinion.averageHit).toBe(200);
    expect(result.perMinion.speed).toBe(1.2);
    expect(offence(input)).toEqual(result);
    expect(minionDb.sum('INC', 'Damage')).toBe(0);
    expect(minionDb.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    expect(offence({ playerDb }).perMinion.averageHit).toBe(100);
  });

  it('Bond of the Viper grants poison chance to Companions only', () => {
    const playerDb = new ModDB();
    playerDb.addMods(parseModLine('Companions have a 40% chance to Poison on Hit', 'Synthetic passive', { game: 'poe2' }));
    expect(playerDb.sum('BASE', 'CompanionPoisonChance')).toBe(40);
    expect(offence({ playerDb, gemInst: { gemId: 'poe2_wolfpack' } }).perMinion.poisonDps).toBeGreaterThan(0);
    expect(offence({ playerDb }).perMinion.poisonDps).toBe(0);
  });

  it('Gigantic grants more damage to both attack and spell minions', () => {
    const minionDb = new ModDB();
    minionDb.addMod({ ...mod('Gigantic', 0, 'FLAG'), value: true });
    expect(offence({ minionDb }).perMinion.averageHit).toBe(120);
    expect(offence({ minionDb, minionBase: { ...base, isSpell: true, castTime: 1 } }).perMinion.averageHit).toBe(120);
  });

  it('evaluates Idolatry from equipped idols and Muster from persistent minion types', () => {
    const playerDb = new ModDB();
    playerDb.addMod({ ...mod('CompanionDamage', 10, 'INC'), tags: [{ type: 'Multiplier', var: 'IdolsInEquipment' }] });
    const minionDb = new ModDB();
    minionDb.addMod({ ...mod('Damage', 7, 'MORE'), tags: [{ type: 'Multiplier', var: 'PersistentMinionTypes' }] });
    expect(offence({ playerDb, minionDb, gemInst: { gemId: 'poe2_wolfpack' }, equipmentAugments: { idols: 3, nonIdols: 2 }, persistentMinionTypes: 4 }).perMinion.averageHit).toBe(166.4);
  });

  it('grants scaled allied Unholy Might without recursively gaining extra damage from extra packets', () => {
    const playerDb = new ModDB();
    playerDb.addMod({ ...mod('Poe2UnholyMight', 0, 'FLAG'), value: true });
    playerDb.addMod(mod('UnholyMightEffect', 28, 'INC'));
    const minionDb = new ModDB();
    minionDb.addMod(mod('PhysicalDamageGainAsChaos', 10));
    const result = offence({ playerDb, minionDb });
    expect(result.perMinion.damageByType.Chaos.average).toBe(48.4);
    expect(result.perMinion.averageHit).toBe(148.4);
  });

  it('applies Presence ally damage and gain-as-extra modifiers to the minion actor', () => {
    const playerDb = new ModDB();
    playerDb.addMod(mod('AllyDamage', 60, 'INC'));
    playerDb.addMod(mod('AllyDamageGainAsChaos', 30));
    const result = offence({ playerDb });
    expect(result.perMinion.damageByType.Physical.average).toBe(160);
    expect(result.perMinion.damageByType.Chaos.average).toBe(48);
    expect(result.perMinion.averageHit).toBe(208);
  });

  it('activates Command support conditions and quantizes the recovered Djinn cooldown', () => {
    const minionDb = new ModDB();
    minionDb.addMod({ ...mod('Damage', 30, 'MORE'), tags: [{ type: 'Condition', var: 'CommandableSkill' }] });
    minionDb.addMod(mod('CooldownRecoveryRateforCommandSkills', 122, 'INC'));
    const result = offence({ playerDb: new ModDB(), minionDb,
      gemInst: { gemId: 'poe2_ascendancysummonwaterdjinn', skillMinionSkill: 2 } });
    expect(result.perMinion.speed).toBe(0.44);
    expect(result.perMinion.averageHit).toBeCloseTo(((2325 + 3488) / 2) * 1.3 * 1.12, 1);
  });

  it('enables recent-hit item damage on the minion actor', () => {
    const minionDb = new ModDB();
    minionDb.addMod({ ...mod('Damage', 36, 'INC'), tags: [{ type: 'Condition', var: 'HitRecently' }] });
    expect(offence({ minionDb }).perMinion.averageHit).toBe(136);
  });

  it('keeps the actor-local Command multiplier separate from parent-scaled Muster', () => {
    const minionDb = new ModDB();
    minionDb.addMod(mod('CommandDamage', 55, 'INC'));
    minionDb.addMod({ ...mod('CommandDamage', 10, 'INC'), tags: [{ type: 'Multiplier', var: 'PersistentMinionTypes' }] });
    minionDb.addMod({ ...mod('Damage', 7, 'MORE'), tags: [{ type: 'Multiplier', var: 'PersistentMinionTypes' }] });
    const common = { playerDb: new ModDB(), minionDb, gemInst: { gemId: 'synthetic', skillMinionSkill: 2 } };
    expect(offence({ ...common, persistentMinionTypes: 7 }).perMinion.averageHit).toBeCloseTo(155 * 1.49);
  });

  it('counts distinct active persistent minions with configured Spectres and active weapon sets', () => {
    const definition = { id: 'synthetic', category: 'active', skillTypes: ['Minion', 'Persistent'] } as GemDefinition;
    const groups = ['poe2_summonspectre', 'wolf', 'wolf', 'wardbound', 'swap', 'poe2_summonbeast'].map((gemId, i) => ({
      id: String(i), enabled: true, weaponSets: i === 4 ? [2] : [1],
      gems: [{ gemId, enabled: true }],
    })) as import('@webpob/core').SkillGroup[];
    const lookup = (id: string) => id === 'wardbound' ? { ...definition, skillTypes: ['Minion', 'Duration'] } : definition;
    expect(resolvePoe2PersistentMinionTypes(groups, 1, lookup)).toBe(1);
    groups[0]!.gems[0]!.skillMinion = 'SyntheticSpectre';
    expect(resolvePoe2PersistentMinionTypes(groups, 1, lookup)).toBe(2);
    expect(resolvePoe2PersistentMinionTypes(groups, 2, lookup)).toBe(1);
  });

  it('linked Offering BuffEffect supports scale the buff instead of the offering damage', () => {
    const offering: GemDefinition = { id: 'offering', name: { en: 'Synthetic Offering', zh: '测试奉献' }, game: 'poe2', category: 'active', color: 'blue', tags: ['buff', 'minion'], modFlags: ModFlag.Spell, keywordFlags: 0, stats: [], skillTypes: ['Offering', 'Spell'] };
    const support: GemDefinition = { ...offering, id: 'effect', category: 'support', tags: ['support'], requireSkillTypes: ['Offering'], compiledMods: [{ name: 'BuffEffect', type: 'INC', value: 60, flags: 0, keywordFlags: 0 }] };
    const effects = resolvePoe2OfferingSupportEffects([{ id: 'offering-group', label: 'Synthetic', enabled: true, gems: [
      { instanceId: 'offering', gemId: 'offering', enabled: true, level: 20, quality: 0 },
      { instanceId: 'effect', gemId: 'effect', enabled: true, level: 1, quality: 0 },
    ] }], 1, id => id === 'offering' ? offering : support);
    expect(effects).toEqual({ 'Synthetic Offering': 1.6 });
    const minionDb = new ModDB();
    minionDb.addMod({ ...mod('Damage', 50, 'INC'), source: 'Aura/Buff: Synthetic Offering (Lv.20) [Minion Offering]' });
    expect(offence({ minionDb, offeringSupportEffects: effects }).perMinion.averageHit).toBe(180);
    expect(minionDb.sum('INC', 'Damage')).toBe(50);
  });

  it('uses the selected Djinn command skill types when checking supports', () => {
    const active: GemDefinition = { id: 'poe2_ascendancysummonsanddjinn', name: { en: 'Synthetic Djinn', zh: '测试巨灵' }, game: 'poe2', category: 'active', color: 'blue', tags: ['minion', 'persistent'], modFlags: 0, keywordFlags: 0, stats: [], skillTypes: ['Minion', 'Persistent'], minionSkillTypes: ['Spell', 'Channel', 'Physical', 'Damage'], minionBase: base };
    const support: GemDefinition = { ...active, id: 'area-support', category: 'support', tags: ['support'], requireSkillTypes: ['Area'], minionBase: undefined, minionSkillTypes: undefined };
    expect(resolveCompatibleSupports(active, [support]).compatible).toHaveLength(0);
    expect(resolveCompatibleSupports(active, [support], { activeInstance: { skillMinionSkill: 2 } }).compatible).toHaveLength(1);
  });
});

describe('WeGame socketed augment identity', () => {
  beforeAll(() => registerPoe2RunesData({ game: 'poe2', runes: {
    'Fox Idol': { 'body armour': { type: 'Idol', lines: [] } },
    'Test Rune': { armour: { type: 'Rune', lines: ['8% increased Cast Speed'] }, weapon: { type: 'Rune', lines: [] } },
    'Test Soul Core': { weapon: { type: 'SoulCore', lines: [] } },
  } }));

  it('counts raw PoB Rune headers and structured runes once, including Soul Cores as non-Idols', () => {
    const item: Item = { id: 'test', name: 'Test', baseName: 'Test', rarity: 'RARE', slotType: 'Body Armour', quality: 0, implicits: [], explicits: [], runes: ['Fox Idol', 'Test Rune', 'Test Soul Core'], rawText: 'Rune: Fox Idol' };
    expect(countPoe2EquipmentAugments([item])).toEqual({ idols: 1, nonIdols: 2, runes: 1 });
    expect(countPoe2EquipmentAugments([{ ...item, runes: undefined }])).toEqual({ idols: 1, nonIdols: 0, runes: 0 });
  });

  it('preserves identified WeGame augments without counting item-granted skills as filled sockets', () => {
    const build = parseWeGamePoe2Build({ equipments: { equipments: [{
      id: 'synthetic-armour', inventoryId: 'BodyArmour', baseType: 'Test Armour', sockets: [{ type: 'S' }],
      socketedItems: [{ baseType: 'Fox Idol' }, { baseType: 'Granted Skill' }],
    }] } });
    const item = Object.values(build.items).find(item => item.baseName === 'Test Armour')!;
    expect(item.runes).toEqual(['Fox Idol']);
    expect(item.filledSocketCount).toBe(1);
    expect(countPoe2EquipmentAugments([item])).toEqual({ idols: 1, nonIdols: 0, runes: 0 });
  });

  it('requires explicit Augment wording when scaling baked rune modifiers', () => {
    const item: Item = { id: 'rune', name: 'Test', baseName: 'Test Gloves', rarity: 'RARE', slotType: 'Gloves', quality: 0,
      localStatsPrecomputed: false, rawText: 'Rune: Test Rune', implicits: ['{rune}8% increased Cast Speed'],
      explicits: ['100% increased effect of Socketed Items'] };
    expect(resolveItemEffectiveStats(item, 'poe2').globalImplicits).toContain('{rune}8% increased Cast Speed');
    item.explicits = ['100% increased effect of Socketed Augment Items'];
    expect(resolveItemEffectiveStats(item, 'poe2').globalImplicits.join('\n')).toContain('16% increased Cast Speed');
  });
});

describe('WeGame canonical modifier export', () => {
  it('round-trips Chinese local critical chance and Companion modifiers as English stats', () => {
    const item: Item = { id: 'weapon', name: 'Synthetic Staff', baseName: 'Synthetic Quarterstaff', rarity: 'RARE', slotType: 'Weapon 1', quality: 0,
      implicits: ['{rune}伙伴的攻击速度提高 12%'],
      explicits: ['暴击几率 +4.87%', '召唤生物使用命令技能造成的伤害提高 60%', '你的伙伴在场时，法术伤害提高 150%'] };
    const exported = formatItemToPobText(item);
    expect(exported).not.toMatch(/[\u4e00-\u9fff]/);
    expect(exported).toContain('{rune}Companions have 12% increased Attack Speed');
    expect(exported).toContain('+4.87% to Critical Hit Chance');
    const parsed = parseItemText(exported, 'weapon', 'poe2')!;
    expect(parsed.explicits).toContain('Minions deal 60% increased Damage with Command Skills');
    expect(formatItemToPobText(parsed)).toContain('+4.87% to Critical Hit Chance');
  });

  it('exports compound unique modifiers on separate lines and counts implicit lines correctly', () => {
    const item: Item = { id: 'armour', name: 'Synthetic Armour', baseName: 'Synthetic Armour', rarity: 'RARE', slotType: 'Body Armour', quality: 0,
      implicits: ['无法使用生命药剂 非传奇生命药剂的效果持续生效 生命药剂的回复效果无法瞬间完成 你的生命药剂回复效果仅对你自己生效'], explicits: ['+40 生命上限'] };
    const exported = formatItemToPobText(item);
    expect(exported).toContain('Implicits: 4\nCannot use Life Flasks\nNon-Unique Life Flasks apply their Effects constantly');
    const parsed = parseItemText(exported, 'armour', 'poe2')!;
    expect(parsed.implicits).toHaveLength(4);
    expect(parsed.explicits).toContain('+40 to maximum Life');
  });

  it.each([
    ['在场的友军的攻击速度提高 18%', 'Allies in your Presence have 18% increased Attack Speed'],
    ['召唤生物获得相当于物理伤害 10% 的额外闪电伤害', 'Minions Gain 10% of Physical Damage as Extra Lightning Damage'],
    ['目标身上每有一层诅咒，使用法术击中时，获得相当于伤害 29% 的额外物理伤害', 'Spell Hits Gain 29% of Damage as Extra Physical Damage per Curse on target'],
    ['非吟唱法术额外消耗 6% 的最大生命', 'Non-Channelling Spells cost an additional 6% of your maximum Life'],
    ['Bonded: 符文结界全满时，所有元素抗性上限 +3%', 'Bonded: +3% to all Maximum Elemental Resistances while on Full Runic Ward'],
    ['Notable Passive Skills in Radius also grant 战矛的攻击速度提高 2%', 'Notable Passive Skills in Radius also grant 2% increased Attack Speed with Spears'],
  ])('normalizes a complete modifier without dropping its scope: %s', (input, expected) => {
    expect(normalizeStatLineToEn(input)).toBe(expected);
  });
});

describe('PoE 2 minion support integration', () => {
  it('routes typed gain-as-extra support modifiers into the minion damage pipeline', () => {
    registerGemsData('poe2', { game: 'poe2', count: 2, gems: [
      { id: 'poe2_test_minion', en: 'Synthetic Minion', zh: '测试召唤生物', cat: 'active', color: 'blue', tags: ['minion'],
        stypes: ['Minion', 'CreatesMinion'], mstypes: ['Attack', 'Damage'], mb: { pMin: 100, pMax: 100, aps: 1, cc: 0, cm: 200 } },
      { id: 'poe2_test_extra', en: 'Synthetic Extra Damage', zh: '测试额外伤害', cat: 'support', color: 'blue', tags: ['support'], reqTypes: ['Damage'],
        cmods: [{ n: 'PhysicalDamageGainAsChaos', t: 'BASE', v: 40 }] },
    ] });
    const build = createSamplePoe2Build();
    build.items = {};
    build.equipped = {};
    build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    build.skills = [{ id: 'main', label: 'Synthetic', enabled: true, gems: [
      { instanceId: 'active', gemId: 'poe2_test_minion', enabled: true, level: 20, quality: 0 },
      { instanceId: 'support', gemId: 'poe2_test_extra', enabled: true, level: 1, quality: 0 },
    ] }];
    build.mainSkillGroupId = 'main';
    build.config = { ...build.config, customMods: '', enemyArmour: 0, enemyEvasion: 0, enemyChaosResist: 0, enemyShocked: false, shockValue: 0, rawInputs: {} };
    const result = calculateBuild(build);
    expect(result.offence.damageByType.Physical.average).toBe(100);
    expect(result.offence.damageByType.Chaos.average).toBe(40);
  });
});
