import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Item } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import {
  createEmptyBuild,
  getBaseItemStats,
  registerLocaleOverlay,
  registerUniques,
  type CompactUniquesPayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { parseWatchersEyeEffectLine } from '../auraAndBuffRuntime.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(() => {
  registerOracleData();
  const dataDir = new URL('../../../../apps/web/public/data/', import.meta.url);
  registerUniques(JSON.parse(readFileSync(new URL('poe2-uniques.json', dataDir), 'utf8')) as CompactUniquesPayload);
  registerLocaleOverlay(
    'poe2',
    'zh-TW',
    JSON.parse(readFileSync(new URL('poe2-i18n-zh-TW.json', dataDir), 'utf8')) as LocaleOverlayPack,
  );
});

const talisman = 'Condemned Talisman';
const mace = 'Construct Hammer';
const crossbow = 'Sturdy Crossbow';
const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });

function equipped(baseName: string, skill: string, ...explicits: string[]) {
  const item: Item = {
    id: 'weapon', name: 'Test', baseName, slotType: 'Weapon 1', rarity: 'UNIQUE', quality: 0,
    implicits: [], explicits, localStatsPrecomputed: false, weaponStats: getBaseItemStats(baseName, 0, 'poe2')!.weapon,
  };
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Warrior';
  b.items = { weapon: item };
  b.equipped = { 'Weapon 1': item.id };
  b.tree = { ...b.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  b.skills = [{ id: skill, label: skill, enabled: true, includeInFullDps: true,
    gems: [{ gemId: 'poe2_' + skill, instanceId: skill, level: 14, quality: 0, enabled: true }] }];
  b.mainSkillGroupId = skill;
  b.config = { ...b.config, enemyArmour: 0, enemyEvasion: 0, enemyIsBoss: 'None', enemyShocked: false,
    enemyChilled: false, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    rawInputs: {}, customMods: '' };
  return b;
}

describe("Zalatl's Ire", () => {
  const conversion = '100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage';
  const added = ['Adds 20 to 20 Fire Damage', 'Adds 20 to 20 Cold Damage', 'Adds 10 to 10 Chaos Damage'];
  const freeze = 'Your Skills treat Electrocuted targets as though also Frozen';
  const consume = 'Can Consume Electrocution from targets as though it was Freeze';

  it.each(['stormhunt', 'lunarassault', 'wolfcrossslash', 'wolfshred', 'wolfpounce', 'wolfarctichowl', 'icefragments'])(
    'converts the entire hit after innate conversion for %s', skill => {
      const before = calculateBuild(equipped(talisman, skill, ...added)).offence.damageByType;
      const after = calculateBuild(equipped(talisman, skill, ...added, conversion)).offence.damageByType;
      expect(before.Cold.average).toBeGreaterThan(0);
      expect(Math.abs(after.Lightning.average - Object.values(before).reduce((sum, hit) => sum + hit.average, 0))).toBeLessThanOrEqual(1);
      for (const type of ['Physical', 'Cold', 'Fire', 'Chaos'] as const) expect(after[type].average).toBe(0);
    });

  it.each(['moltencrash', 'fireball'])('leaves %s untouched', skill => {
    const before = calculateBuild(equipped(talisman, skill, ...added)).offence.damageByType;
    expect(before.Fire.average).toBeGreaterThan(0);
    expect(calculateBuild(equipped(talisman, skill, ...added, conversion)).offence.damageByType).toEqual(before);
  });

  it.each(['Fire', 'Cold', 'Lightning', 'Chaos'])('excludes self-conversion to %s and avoids overlapping scopes', target => {
    const db = new ModDB();
    db.addMods(parse(conversion.replace('Lightning', target).replace('100%', '30%')));
    db.setEvalContext({ ...db.getEvalContext(), skillId: 'poe2_stormhunt', skillTypes: { Wolf: true } });
    for (const from of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
      expect(db.sum('BASE', from + 'DamageConvertTo' + target)).toBe(from === target ? 0 : 30);
    }
  });

  it('grants Stormhunt, scales weapon Lightning and speed locally, and applies Mark and Electrocution mods', () => {
    const b = equipped(talisman, 'stormhunt', 'Grants Skill: Level 14 Stormhunt', '15% increased Effect of your Mark Skills',
      'Adds 4 to 1024 Lightning Damage', '15% increased Attack Speed',
      'Lightning damage from Hits Contributes to Electrocution Buildup', freeze, consume);
    expect(discoverGrantedSkills(b)).toMatchObject([{ level: 14, gem: { id: 'poe2_stormhunt' } }]);
    expect(resolveItemEffectiveStats(b.items.weapon!, 'poe2').weaponStats).toMatchObject({
      elementalDamage: { Lightning: [4, 1024] }, attacksPerSecond: 1.32,
    });
    const { db } = runCalcSetup(b);
    expect(db.sum('INC', 'MarkEffect')).toBe(15);
    expect(db.flag('LightningDamageContributesToElectrocution')).toBe(true);
    expect(db.flag('TreatElectrocutedAsFrozen')).toBe(true);
    expect(db.flag('CanConsumeElectrocutionAsFreeze')).toBe(true);
  });

  it('supports the Cultivated alternate ailment, Perfect Timing and unconditional gain', () => {
    const b = equipped(talisman, 'wolfcrossslash',
      'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance',
      'Skills have a 50% longer Perfect Timing window', 'Gain 25% of Damage as Extra Lightning Damage');
    const { db } = runCalcSetup(b);
    expect(db.flag('LightningCanFreeze', ModFlag.Hit)).toBe(true);
    expect(db.flag('LightningCannotShock', ModFlag.Hit)).toBe(true);
    expect(db.sum('INC', 'PerfectTimingWindow')).toBe(50);
    const hit = calculateBuild(b).offence.damageByType;
    expect(hit.Lightning.average).toBeCloseTo(34.5, 1);
  });

  it.each([
    [true, false, true, true],
    [false, false, true, false],
    [true, false, false, false],
    [false, true, false, true],
    [true, true, true, true],
  ])('evaluates Frozen gain and penetration with Electrocuted=%s, Frozen=%s, treatment=%s',
    (electrocuted, frozen, treatment, active) => {
      const b = equipped(talisman, 'lunarassault', consume, ...(treatment ? [freeze] : []),
        'Gain 50% of Damage as Extra Lightning Damage against Frozen targets',
        'Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies');
      b.config.rawInputs = { conditionEnemyFrozen: frozen, conditionEnemyElectrocuted: electrocuted };
      b.config.enemyColdResist = 70;
      const { db, auraEnemyDb } = runCalcSetup(b);
      expect(db.getEvalContext().conditions.EnemyFrozen).toBe(active);
      expect(auraEnemyDb.getEvalContext().conditions.Frozen).toBe(active);
      expect(db.sum('BASE', 'DamageGainAsLightning')).toBe(active ? 50 : 0);
      const hit = calculateBuild(b).offence.damageByType;
      expect(hit.Lightning.average > 0).toBe(active);
      b.config.enemyColdResist = 0;
      const unresisted = calculateBuild(b).offence.damageByType.Cold.average;
      expect(hit.Cold.average).toBeCloseTo(unresisted * (active ? 0.8 : 0.3), 1);
    });

  it.each([
    [100, false, false, 50],
    [100, true, false, 20],
    [100, true, true, 11],
    [100, false, true, 50],
    [25, false, true, 50],
    [25, true, false, 20],
    [25, true, true, 11],
    [0, true, false, 50],
  ] as const)('gates %i%% generic Exposure on Config toggle=%s and Potent=%s', (chance, toggle, potent, resist) => {
    const b = equipped(talisman, 'fireball', chance + '% chance to inflict Exposure on Hit');
    if (potent) b.skills[0]!.gems.push({
      gemId: 'poe2_potentexposuresupport', instanceId: 'potent', level: 1, enabled: true, quality: 0,
    });
    b.config.enemyFireExposure = toggle;
    b.config.enemyFireResist = 50;
    const { db, auraEnemyDb } = runCalcSetup(b);
    for (const el of ['Fire', 'Cold', 'Lightning']) {
      expect(db.sum('BASE', el + 'ExposureChance')).toBe(chance);
      expect(db.getEvalContext().conditions[`CanApply${el}Exposure`]).toBe(chance > 0);
      const applied = chance > 0 && toggle && el === 'Fire';
      expect(auraEnemyDb.sum('BASE', el + 'Exposure')).toBe(applied ? 30 : 0);
    }
    expect(calculateBuild(b).offence.offenceSummary?.dominantEnemyResistPct).toBe(resist);
  });
});

describe('Goldshaper', () => {
  const attack = 'playerdefault1hmace';
  it('adds global Armour and Fire Resistance and scales local mace damage', () => {
    const before = calculateBuild(equipped(mace, attack)).defence;
    const b = equipped(mace, attack, '+300 to Armour', '138% increased Physical Damage', '+35% to Fire Resistance');
    const local = resolveItemEffectiveStats(b.items.weapon!, 'poe2');
    expect(local.weaponStats).toMatchObject({ physicalMin: 88, physicalMax: 107 });
    expect(local.globalExplicits).toContain('+300 to Armour');
    const { defence } = calculateBuild(b);
    expect(defence.armour - before.armour).toBe(300);
    expect(defence.fireResist - before.fireResist).toBe(35);
    b.config.customMods = '50% increased Armour';
    expect(calculateBuild(b).defence.armour).toBe(450);
  });

  it('gains both types of extra damage only for attacks', () => {
    const mods = ['Attacks Gain 15% of Damage as Extra Physical Damage', 'Attacks Gain 15% of Damage as Extra Fire Damage'];
    const before = calculateBuild(equipped(mace, attack)).offence;
    const after = calculateBuild(equipped(mace, attack, ...mods)).offence;
    expect(Math.abs(after.damageByType.Physical.average - before.damageByType.Physical.average * 1.15)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.damageByType.Fire.average - before.damageByType.Physical.average * 0.15)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.totalDps - before.totalDps * 1.3)).toBeLessThanOrEqual(1);
    expect(calculateBuild(equipped(mace, 'fireball', ...mods)).offence.totalDps)
      .toBe(calculateBuild(equipped(mace, 'fireball')).offence.totalDps);
  });

  it('keeps Ignite, stun buildup, Molten Gold and Jagged Ground separate', () => {
    const { db } = runCalcSetup(equipped(mace, attack, 'You are Unaffected by Ignite', 'Causes 45% increased Stun Buildup',
      'Inflicts Molten Gold on Hit if you have Heavy Stunned a target in the past 10 seconds',
      '25% chance for Slam Skills to create Jagged Ground'));
    expect(db.flag('UnaffectedByIgnite')).toBe(true);
    expect(db.flag('IgniteImmune')).toBe(false);
    expect(db.sum('INC', 'StunBuildup')).toBe(45);
    expect(db.flag('InflictMoltenGoldOnHitAfterHeavyStun')).toBe(true);
    expect(db.sum('BASE', 'SlamJaggedGroundChance')).toBe(25);
  });

  it('preserves zero Chill and Bleed effect when prefixed with You are', () => {
    expect(parse('You are Unaffected by Bleeding')).toMatchObject([
      { name: 'UnaffectedByBleeding', type: 'FLAG', value: true },
      { name: 'SelfBleedEffect', type: 'MORE', value: -100 },
    ]);
    expect(parse('You are Unaffected by Chill')).toContainEqual(
      expect.objectContaining({ name: 'SelfChillEffect', type: 'MORE', value: -100 }));
  });

  it.each(['Ignite', 'Shock', 'Chill', 'Elemental Ailments', 'Corrupted Blood'])(
    'recognizes both Unaffected by %s wordings', ailment => {
      const flag = { name: 'UnaffectedBy' + ailment.replaceAll(' ', ''), type: 'FLAG', value: true };
      for (const prefix of ['', 'You are ']) {
        const line = prefix + 'Unaffected by ' + ailment;
        expect(parse(line)).toContainEqual(expect.objectContaining(flag));
        expect(parseWatchersEyeEffectLine(line, 'Test')).toContainEqual(expect.objectContaining(flag));
      }
    });
});

describe('Gatecrasher', () => {
  it('grants scalable, capped Block without a shield', () => {
    expect(calculateBuild(equipped(crossbow, 'kineticoverload')).defence.blockChance).toBe(0);
    const b = equipped(crossbow, 'kineticoverload', '+25% to Block chance');
    expect(calculateBuild(b).defence.blockChance).toBe(25);
    b.config.customMods = '60% increased Block chance';
    expect(calculateBuild(b).defence.blockChance).toBe(40);
    b.config.customMods = '120% increased Block chance';
    expect(calculateBuild(b).defence.blockChance).toBe(50);
  });

  it('grants Kinetic Overload, local physical damage and reload speed, extra ammunition and physical shock', () => {
    const b = equipped(crossbow, 'kineticoverload', 'Grants Skill: Level 4 Kinetic Overload',
      'Adds 1 to 47 Physical Damage', '11% increased Reload speed', 'Loads an additional bolt',
      'Physical Damage from Hits also Contributes to Shock Chance');
    expect(discoverGrantedSkills(b)).toMatchObject([{ level: 4, gem: { id: 'poe2_kineticoverload' } }]);
    const local = resolveItemEffectiveStats(b.items.weapon!, 'poe2');
    expect(local.weaponStats).toMatchObject({ physicalMin: 12, physicalMax: 72, reloadTime: 0.68 });
    const { db } = runCalcSetup(b);
    expect(db.sum('BASE', 'CrossbowBoltCount')).toBe(1);
    expect(db.flag('PhysicalDamageCanShock')).toBe(true);
  });
});

describe('PoE 2 1.0.1 unique trigger energy & PoE2DB CN/TW parsing', () => {
  function withElementalInvocation(baseName: string, sourceSkill: string, explicits: string[]) {
    const b = equipped(baseName, sourceSkill, ...explicits);
    b.config.enemyLevel = 82;
    b.config.customMods = "Your Hits can't be Evaded\nNever deal Critical Hits";
    b.skills.push({
      id: 'invoc',
      label: 'Elemental Invocation',
      enabled: true,
      includeInFullDps: true,
      gems: [
        { gemId: 'poe2_elementalinvocation', instanceId: 'meta', level: 20, quality: 0, enabled: true },
        { gemId: 'poe2_fireball', instanceId: 'payload', level: 20, quality: 0, enabled: true },
      ],
    });
    b.mainSkillGroupId = 'invoc';
    return calculateBuild(b).offence;
  }

  it('generates Elemental Invocation energy from LightningCanFreeze Stormhunt and suppresses Lightning Shock', () => {
    const baseMods = [
      'Adds 1500 to 1500 Lightning Damage',
      '100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage',
    ];
    const withoutFreeze = withElementalInvocation(talisman, 'stormhunt', baseMods);
    const withFreeze = withElementalInvocation(talisman, 'stormhunt', [
      ...baseMods,
      'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance',
    ]);
    // Un-cultivated Stormhunt deals pure Lightning -> shocks (triggers), cannot freeze.
    expect(withoutFreeze.triggerRate ?? 0).toBeGreaterThan(0);
    // Cultivated LightningCanFreeze + LightningCannotShock suppresses Shock yet still triggers via Freeze buildup!
    expect(withFreeze.triggerRate ?? 0).toBeGreaterThan(0);
    // Verify LightningCannotShock alone drops trigger rate to 0 (proving Freeze buildup drives the Cultivated trigger).
    const cannotShockOnly = withElementalInvocation(talisman, 'stormhunt', [
      ...baseMods,
      'Lightning damage from Hits does not Contribute to Shock Chance',
    ]);
    expect(cannotShockOnly.triggerRate ?? 0).toBe(0);
  });

  it('generates Elemental Invocation energy from PhysicalDamageCanShock Kinetic Overload', () => {
    const baseMods = ['Adds 80 to 120 Physical Damage'];
    const withoutPhysShock = withElementalInvocation(crossbow, 'kineticoverload', baseMods);
    const withPhysShock = withElementalInvocation(crossbow, 'kineticoverload', [
      ...baseMods,
      'Physical Damage from Hits also Contributes to Shock Chance',
    ]);
    expect(withoutPhysShock.triggerRate ?? 0).toBe(0);
    expect(withPhysShock.triggerRate ?? 0).toBeGreaterThan(0);
  });

  it.each([
    '猛击技能有 25% 的几率生成崎岖之地',
    '攻击获得等同于15%伤害的额外物理伤害',
    '攻击获得等同于15%伤害的额外火焰伤害',
    '若你在过去 10 秒内重度晕眩目标，击中时施加熔金',
    '不受点燃影响',
    '你的技能会将被触电的目标视作同时被冻结',
    '可以消耗目标身上的触电，并视为消耗冻结',
    '狼人和冰霜碎片技能 100% 的伤害转化为闪电伤害',
    '击中造成的闪电伤害作用于冻结积蓄，而非感电几率',
    '技能的完美时机窗口延长 50%',
    '敌人被冻结时，获得等同于 50% 伤害的额外闪电伤害',
    '攻擊獲得等同於傷害15%的額外火焰傷害',
    '+25%至格擋率',
    '你的技能會使你的技能會將感電目標視同時處於冰凍狀態',
    '擊中的閃電傷害貢獻至冰凍累積，而非感電機率',
    '技能有50%更長的完美時機空檔',
    '擊中時有100%機率造成閃電曝曬',
    '擊中時有100%機率造成曝曬',
  ])('normalizes and parses PoE2DB CN/TW line %s into active mods', raw => {
    const en = normalizeStatLineToPoe2En(raw);
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    expect(parse(en).length).toBeGreaterThan(0);
  });

  it.each([
    '物理伤害提高 (125—150)%',
    '攻击获得等同于(10—20)%伤害的额外物理伤害',
    '攻击获得等同于(10—20)%伤害的额外火焰伤害',
    '火焰抗性 +(30—40)%',
    '造成的晕眩积蓄值提高 (40—50)%',
    '附加 1 - (41—52) 物理伤害',
    '装填速度提高 (7—14)%',
    '你的印记技能效果提高 (10—20)%',
    '附加 (1—7) - (931—1117) 闪电伤害',
    '攻击速度提高 (11—18)%',
    '技能的完美时机窗口延长 (1—100)%',
    '敌人被冻结时，获得等同于 (1—100)% 伤害的额外闪电伤害',
    '获得等同于(1—50)%伤害的额外闪电伤害',
    '击中时有 (1—100)% 的几率施加曝露',
    '增加(125—150)%物理傷害',
    '攻擊獲得等同於(10—20)%傷害的額外物理傷害',
    '攻擊獲得等同於傷害(10—20)%的額外火焰傷害',
    '+(30—40)%火焰抗性',
    '增加(40—50)%暈眩累積',
    '附加1至(41—52)物理傷害',
    '增加(7—14)%裝填速度',
    '增加(10—20)%你的印記技能效果',
    '附加(1—7)至(931—1117)閃電傷害',
    '增加(11—18)%攻擊速度',
    '技能有(1—100)%更長的完美時機空檔',
    '對冰凍目標獲得等同於(1—100)%傷害的額外閃電傷害',
    '獲得等同於傷害(1—50)%的額外閃電傷害',
    '擊中時有(1—100)%機率造成閃電曝曬',
  ])('normalizes and parses PoE2DB em-dash ranged line %s into active mods', raw => {
    const en = normalizeStatLineToPoe2En(raw);
    expect(en).not.toMatch(/[\u4e00-\u9fff—–]/);
    expect(parse(en).length).toBeGreaterThan(0);
  });

  it.each([
    [
      'Goldshaper CN', 'Goldshaper', 'Construct Hammer', 1, 8,
      [
        '稀有度: 传奇', '塑金者', '施工锤', '--------',
        '猛击技能有 25% 的几率生成崎岖之地 (implicit)', '--------',
        '物理伤害提高 (125—150)%',
        '攻击获得等同于(10—20)%伤害的额外物理伤害',
        '攻击获得等同于(10—20)%伤害的额外火焰伤害',
        '+300 护甲',
        '火焰抗性 +(30—40)%',
        '造成的晕眩积蓄值提高 (40—50)%',
        '若你在过去 10 秒内重度晕眩目标，击中时施加熔金',
        '不受点燃影响',
      ].join('\n'),
    ],
    [
      'Goldshaper TW', 'Goldshaper', 'Construct Hammer', 1, 8,
      [
        '稀有度: 傳奇', '塑金者', '建造錘', '--------',
        '重擊技能有25%機率創造碎裂地面 (implicit)', '--------',
        '增加(125—150)%物理傷害',
        '攻擊獲得等同於(10—20)%傷害的額外物理傷害',
        '攻擊獲得等同於傷害(10—20)%的額外火焰傷害',
        '+300護甲值',
        '+(30—40)%火焰抗性',
        '增加(40—50)%暈眩累積',
        '若你在過去10秒內對一名目標造成沉重暈眩，擊中時施加熔金',
        '你不受點燃影響',
      ].join('\n'),
    ],
    [
      'Gatecrasher CN', 'Gatecrasher', 'Sturdy Crossbow', 1, 5,
      [
        '稀有度: 传奇', '破门者', '坚固战弩', '--------',
        '获得技能: 等级 4 动能过载 (implicit)', '--------',
        '附加 1 - (41—52) 物理伤害',
        '装填速度提高 (7—14)%',
        '额外装填一支弩箭',
        '格挡几率 +25%',
        '击中造成的物理伤害也会作用于感电几率',
      ].join('\n'),
    ],
    [
      'Gatecrasher TW', 'Gatecrasher', 'Sturdy Crossbow', 1, 5,
      [
        '稀有度: 傳奇', '破門者', '堅固十字弓', '--------',
        '賦予技能: 等級 4 動能過載 (implicit)', '--------',
        '附加1至(41—52)物理傷害',
        '增加(7—14)%裝填速度',
        '裝填額外1發弩箭',
        '+25%至格擋率',
        '擊中的物理傷害也會貢獻至感電機率',
      ].join('\n'),
    ],
    [
      "Zalatl's Ire CN", "Zalatl's Ire", 'Condemned Talisman', 2, 11,
      [
        '稀有度: 传奇', '扎拉迪之怒', '罪孽魔符', '--------',
        '获得技能: 等级 14 风暴猎袭 (implicit)',
        '你的印记技能效果提高 (10—20)% (implicit)', '--------',
        '附加 (1—7) - (931—1117) 闪电伤害',
        '攻击速度提高 (11—18)%',
        '击中造成的闪电伤害作用于触电积蓄',
        '你的技能会将被触电的目标视作同时被冻结',
        '可以消耗目标身上的触电，并视为消耗冻结',
        '狼人和冰霜碎片技能 100% 的伤害转化为闪电伤害',
        '击中造成的闪电伤害作用于冻结积蓄，而非感电几率',
        '技能的完美时机窗口延长 (1—100)%',
        '敌人被冻结时，获得等同于 (1—100)% 伤害的额外闪电伤害',
        '获得等同于(1—50)%伤害的额外闪电伤害',
        '击中时有 (1—100)% 的几率施加曝露',
      ].join('\n'),
    ],
    [
      "Zalatl's Ire TW", "Zalatl's Ire", 'Condemned Talisman', 2, 11,
      [
        '稀有度: 傳奇', '札爾特之怒', '譴責魔符', '--------',
        '賦予技能: 等級 14 風暴狩獵 (implicit)',
        '增加(10—20)%你的印記技能效果 (implicit)', '--------',
        '附加(1—7)至(931—1117)閃電傷害',
        '增加(11—18)%攻擊速度',
        '擊中造成的閃電傷害會貢獻至觸電累積',
        '你的技能會使你的技能會將感電目標視同時處於冰凍狀態',
        '可將目標身上的感電視為冰凍消耗',
        '狼人和冰霜碎片技能所造成傷害的100%會轉換為閃電傷害',
        '擊中的閃電傷害貢獻至冰凍累積，而非感電機率',
        '技能有(1—100)%更長的完美時機空檔',
        '對冰凍目標獲得等同於(1—100)%傷害的額外閃電傷害',
        '獲得等同於傷害(1—50)%的額外閃電傷害',
        '擊中時有(1—100)%機率造成閃電曝曬',
      ].join('\n'),
    ],
  ])('parses full PoE2DB em-dash paste for %s with zero unparsed mods', (_label, expName, expBase, impCount, expCount, rawText) => {
    const item = parseItemText(rawText, undefined, 'poe2');
    expect(item).not.toBeNull();
    expect(item!.name).toBe(expName);
    expect(item!.baseName).toBe(expBase);
    expect(item!.implicits).toHaveLength(impCount);
    expect(item!.explicits).toHaveLength(expCount);
    for (const line of [...item!.implicits, ...item!.explicits]) {
      expect(line).not.toMatch(/[\u4e00-\u9fff—–]/);
      if (!/^Grants Skill:/i.test(line)) {
        expect(parse(line).length, line).toBeGreaterThan(0);
      }
    }
  });

  it('preserves exact {range:X} values across normalizeStatLineToPoe2En and parseModLine', () => {
    const chaos = parse(normalizeStatLineToPoe2En('{range:1}(-20—-10)% to Chaos Resistance'));
    expect(chaos).toContainEqual(expect.objectContaining({ name: 'ChaosResist', type: 'BASE', value: -10 }));

    const fireMax = parse(normalizeStatLineToPoe2En('{range:1}火焰抗性 +(30—40)%'));
    expect(fireMax).toContainEqual(expect.objectContaining({ name: 'FireResist', type: 'BASE', value: 40 }));

    const fireMin = parse(normalizeStatLineToPoe2En('{range:0}火焰抗性 +(30—40)%'));
    expect(fireMin).toContainEqual(expect.objectContaining({ name: 'FireResist', type: 'BASE', value: 30 }));

    const gainMax = parse(normalizeStatLineToPoe2En('{crafted}{range:1}攻击获得等同于(10—20)%伤害的额外火焰伤害'));
    expect(gainMax).toContainEqual(expect.objectContaining({ name: 'DamageGainAsFire', type: 'BASE', value: 20 }));

    const explicitRoll = parse(normalizeStatLineToPoe2En('{range:1}+32(25—35) to Strength'));
    expect(explicitRoll).toContainEqual(expect.objectContaining({ name: 'Str', type: 'BASE', value: 32 }));

    const multiEn = parse(normalizeStatLineToPoe2En('{range:0,1}Adds (1—7) to (931—1117) Lightning Damage'));
    const multiCn = parse(normalizeStatLineToPoe2En('{range:0,1}附加 (1—7) - (931—1117) 闪电伤害'));
    const multiItem = parseItemText(
      ['Rarity: RARE', 'Test', 'Condemned Talisman', 'Implicits: 0', '{range:0,1}Adds (1—7) to (931—1117) Lightning Damage'].join('\n'),
      undefined,
      'poe2',
    );
    expect(multiItem?.explicits).toEqual(['Adds 1 to 1117 Lightning Damage']);
    for (const mods of [multiEn, multiCn, parse(multiItem!.explicits[0]!)]) {
      expect(mods).toContainEqual(expect.objectContaining({ name: 'LightningMin', type: 'BASE', value: 1 }));
      expect(mods).toContainEqual(expect.objectContaining({ name: 'LightningMax', type: 'BASE', value: 1117 }));
    }

    const cnDivisorRing = parseItemText(
      [
        'Rarity: RARE',
        'Test Ring',
        'Gold Ring',
        'Implicits: 0',
        '{corruptedRange:1.2}每 10 点力量使空手伤害总增 (10—20)%',
        '{corruptedRange:1.2}每 10 點力量使空手攻擊造成 15% 更多傷害',
        '{corruptedRange:1.2}所有法术技能等级 +3',
        '{corruptedRange:1.2}Adds 67 to (80-90) Fire Damage to Spells',
        '{corruptedRange:1.2}(10-14)% increased Spell damage for each 200 total Mana you have Spent Recently',
        `{corruptedRange:1.2}(10-14)% increased Spell damage for${' '.repeat(25)}each 200 total Mana you have Spent Recently`,
        '{corruptedRange:1.2}近期每累计消耗 200 点魔力，法术伤害提高 (10—14)%',
        '{corruptedRange:1.2}近期每累計消耗 200 點魔力，法術傷害增加 (10—14)%',
        '{corruptedRange:1.2}Grants Skill: Level 14 Stormhunt',
      ].join('\n'),
      undefined,
      'poe2',
    );
    expect(cnDivisorRing?.explicits).toEqual([
      '18% more Unarmed Damage per 10 Strength',
      '18% more Unarmed Damage per 10 Strength',
      '+4 to Level of all Spell Skills',
      'Adds 80 to 102 Fire Damage to Spells',
      '14% increased Spell damage for each 200 total Mana you have Spent Recently',
      '14% increased Spell damage for each 200 total Mana you have Spent Recently',
      '14% increased Spell damage for each 200 total Mana you have Spent Recently',
      '14% increased Spell damage for each 200 total Mana you have Spent Recently',
      'Grants Skill: Level 14 Stormhunt',
    ]);
    for (const line of cnDivisorRing!.explicits.slice(0, 2)) {
      expect(parse(line)).toContainEqual(
        expect.objectContaining({
          name: 'Damage',
          type: 'MORE',
          value: 18,
          tags: expect.arrayContaining([expect.objectContaining({ type: 'PerStat', stat: 'Str', div: 10 })]),
        }),
      );
    }
    expect(parse(cnDivisorRing!.explicits[2]!)).toContainEqual(
      expect.objectContaining({ name: 'GemLevel:spell', type: 'BASE', value: 4 }),
    );
    expect(parse(cnDivisorRing!.explicits[3]!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'FireMin', type: 'BASE', value: 80 }),
        expect.objectContaining({ name: 'FireMax', type: 'BASE', value: 102 }),
      ]),
    );
    for (const line of cnDivisorRing!.explicits.slice(4, 8)) {
      expect(parse(line)).toContainEqual(
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 14,
          tags: expect.arrayContaining([expect.objectContaining({ type: 'PerStat', div: 200 })]),
        }),
      );
    }
    const catalyzedWideSpaceRing = parseItemText(
      [
        'Rarity: RARE',
        'Catalyzed Ring',
        'Gold Ring',
        'Catalyst: Sinistral',
        'CatalystQuality: 20',
        'Implicits: 0',
        `{prefix}(10-14)% increased Spell damage for${' '.repeat(25)}each 200 total Mana you have Spent Recently`,
      ].join('\n'),
      undefined,
      'poe2',
    );
    expect(catalyzedWideSpaceRing?.explicits).toEqual([
      '14% increased Spell damage for each 200 total Mana you have Spent Recently',
    ]);
    expect(parse(catalyzedWideSpaceRing!.explicits[0]!)).toContainEqual(
      expect.objectContaining({
        name: 'Damage',
        type: 'INC',
        value: 14,
        tags: expect.arrayContaining([expect.objectContaining({ type: 'PerStat', div: 200 })]),
      }),
    );
    const grantedBuild = createEmptyBuild('poe2');
    grantedBuild.items = { [cnDivisorRing!.id]: cnDivisorRing! };
    grantedBuild.equipped = { 'Ring 1': cnDivisorRing!.id };
    expect(discoverGrantedSkills(grantedBuild)).toMatchObject([{ level: 14, gem: { id: 'poe2_stormhunt' } }]);
  });
});
