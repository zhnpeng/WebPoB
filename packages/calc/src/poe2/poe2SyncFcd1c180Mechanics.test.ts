import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type GemDefinition, type Mod } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { computeAuthenticAilmentAndSkillDots } from '../ailmentAndDotEngine.js';
import { computeGroupOffence, computeMinionGroupOffence, runCalcDefence, runCalcSetup, calculateBuild } from '../index.js';
import { evaluateActiveCharms } from '../equipmentAndFlasks.js';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { calcPoe2HitAilments } from './hitAilments.js';
import { resolveMinionActionStaticStats, resolveStaticMinionSkillStats } from './minionSkillStats.js';
import { calcPoe2FreezeRate, estimatePoe2EnergySource } from './poe2MetaTriggers.js';
import { selectedSummonAction } from './commandCadencePoe2.js';

beforeAll(registerOracleData);

function fixture(name: string) {
  const row = snapshots.find(snapshot => snapshot.id === `poe2_fcd1c180_${name}`)!;
  return { build: xmlToBuild(row.xml), oracle: row.oracle };
}

const critTag = { type: 'Condition', var: 'CriticalStrike' } as const;
const mod = (name: string, type: Mod['type'], value: Mod['value'], crit = false): Mod => ({
  name, type, value, flags: 0, keywordFlags: 0, source: 'Synthetic', ...(crit ? { tags: [critTag] } : {}),
});

describe('PoE 2 item-granted skills inherit quality', () => {
  it('refreshes a linked Purity of Ice and evaluates the implicit even without a group', () => {
    let { build, oracle } = fixture('shrine_sceptre');
    const item = build.items[build.equipped['Weapon 1']!]!;
    expect(item.quality).toBe(20);
    expect(calculateBuild(build).defence.coldResist).toBe(oracle.ColdResist);
    item.quality = 0;
    expect(calculateBuild(build).defence.coldResist).toBe(oracle.ColdResist! - 8);
    const grant = discoverGrantedSkills(build).find(grant => grant.gem?.name.en === 'Purity of Ice')!;
    const group = {
      id: 'sg_grant_purity', label: grant.skillNameRaw, enabled: true, slot: grant.slot, source: grant.sourceTag,
      sourceItemId: grant.sourceItemId, gems: [{ instanceId: 'purity', gemId: grant.gem!.id, level: 1, quality: 0,
        enabled: true, fromItem: true, skillIdAttr: grant.skillIdAttr }],
    };
    build.skills.push(group);
    expect(calculateBuild(build).defence.coldResist).toBe(oracle.ColdResist! - 8);
    item.quality = 20;
    expect(calculateBuild(build).defence.coldResist).toBe(oracle.ColdResist);
    build = reconcileGrantedSkillGroups(build);
    expect(build.skills.find(entry => entry.id === group.id)?.gems[0]?.quality).toBe(20);
    const swap = { ...item, id: 'swapped-sceptre', quality: 0 };
    build.items[swap.id] = swap;
    build.equipped['Weapon 1'] = swap.id;
    expect(calculateBuild(build).defence.coldResist).toBe(oracle.ColdResist! - 8);
  });
});

describe('PoE 2 Ambush and Lunaris', () => {
  it.each([
    '20% increased Damage with Ambushing Skills',
    '伏击技能的伤害提高 20%',
    '增加20%伏擊技能的傷害',
  ])('limits %s to attacks in Stealth', (line) => {
    const db = new ModDB();
    db.addMods(parseModLine(line, 'Synthetic', { game: 'poe2' }));
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('InStealth', true);
    expect(db.sum('INC', 'Damage')).toBe(20);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Spell: true } });
    expect(db.sum('INC', 'Damage')).toBe(0);
  });

  it.each(['engraved_knife', 'obsidian_dagger'] as const)('uses the Ambush implicit on %s only in Stealth', (name) => {
    const { build } = fixture(name);
    const on = calculateBuild(build).offence;
    const item = build.items[build.equipped['Weapon 1']!]!;
    for (const state of [false, true]) {
      const roundTrip = xmlToBuild(buildToPobXml({ ...build, config: { ...build.config, conditionInStealth: state } }));
      expect(roundTrip.config.conditionInStealth).toBe(state);
      expect(roundTrip.config.rawInputs?.conditionInStealth).toBe(state);
    }
    build.config.conditionInStealth = false;
    const off = calculateBuild(build).offence;
    if (name === 'engraved_knife') expect(on.averageHit).toBeGreaterThan(off.averageHit);
    else {
      expect(on.bleedDps).toBeGreaterThan(0);
      expect(off.bleedDps).toBe(0);
    }
    const other = { ...item, id: 'other_dagger', implicits: [], explicits: [] };
    build.items[other.id] = other;
    build.equipped['Weapon 1'] = other.id;
    build.equipped['Weapon 2'] = item.id;
    const db = runCalcSetup(build).db;
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
    db.setCondition('InStealth', true);
    const stat = name === 'engraved_knife' ? 'LuckyHitsChance' : 'BleedChance';
    db.setCondition('MainHandAttack', true);
    expect(db.sum('BASE', stat, ModFlag.Hit)).toBe(0);
    db.setCondition('MainHandAttack', false);
    db.setCondition('OffHandAttack', true);
    expect(db.sum('BASE', stat, ModFlag.Hit)).toBe(100);
  });

  it('applies one Lunaris Boost when dual wielding Moon Daggers', () => {
    const { build, oracle } = fixture('moon_dagger');
    const main = build.items[build.equipped['Weapon 1']!]!;
    build.items.moon = { ...main, id: 'moon' };
    build.equipped['Weapon 2'] = 'moon';
    const result = () => {
      const s = runCalcSetup(build);
      return computeGroupOffence(build, { playerDb: s.db, minionDb: s.auraMinionDb, enemyDb: s.auraEnemyDb },
        runCalcDefence(build, s).defence, build.skills.find(group => group.id === build.mainSkillGroupId), s.uniqueGearResult);
    };
    const boosted = result();
    expect(boosted.offence.damageByType.Physical.average).toBe(0);
    expect(boosted.offence.damageByType.Cold.min).toBe(oracle.ColdMin);
    main.implicits = ['100% of Physical Damage Converted to Cold Damage'];
    build.items.moon!.implicits = [];
    const converted = result();
    expect(converted.poe2HitAilments!.freezeBuildup).toBeGreaterThan(0);
    expect(boosted.poe2HitAilments!.freezeBuildup).toBeCloseTo(2 * converted.poe2HitAilments!.freezeBuildup, 8);
  });
});

describe('PoE 2 Lucky Block and Empty Charms', () => {
  it.each(['Melee', 'Projectile', 'Spell', 'SpellProjectile'])('rolls Lucky Block for %s', (category) => {
    const { build } = fixture('lucky_block');
    build.config.rawInputs = { ...build.config.rawInputs, enemyDamageType: category };
    expect(calculateBuild(build).defence.mitigationBreakdown?.avoidanceSummary?.blockPct).toBe(64);
  });

  it('caps chance before the lucky roll and honors unblockable hits', () => {
    const { build } = fixture('lucky_block');
    build.config.customMods += '\nMaximum Block Chance is 30%';
    const setup = runCalcSetup(build);
    expect(runCalcDefence(build, setup).defence.mitigationBreakdown?.avoidanceSummary?.blockPct).toBe(51);
    setup.auraEnemyDb.addMod(mod('CannotBeBlocked', 'FLAG', true));
    expect(runCalcDefence(build, setup).defence.mitigationBreakdown?.avoidanceSummary?.blockPct).toBe(0);
  });

  it.each(['Chance to Block Damage is Lucky', '格挡伤害的几率是幸运的', '格擋傷害的機率是幸運的'])(
    'parses four lucky flags for %s', (line) => {
      expect(parseModLine(line, 'Synthetic', { game: 'poe2' }).map(entry => entry.name)).toEqual([
        'BlockChanceIsLucky', 'ProjectileBlockChanceIsLucky', 'SpellBlockChanceIsLucky', 'SpellProjectileBlockChanceIsLucky',
      ]);
    });

  it('counts inactive equipped charms against the capped limit before scaling effects', () => {
    const { build, oracle } = fixture('empty_charms');
    expect(runCalcSetup(build).db.getEvalContext().stats.EmptyCharms).toBe(2);
    expect(calculateBuild(build).defence.fireResist).toBe(oracle.FireResist);
    const ruby = build.items[build.equipped['Charm 1']!]!;
    for (const slot of ['Charm 2', 'Charm 3'] as const) {
      build.items[slot] = { ...ruby, id: slot };
      build.equipped[slot] = slot;
    }
    expect(runCalcSetup(build).db.getEvalContext().stats.EmptyCharms).toBe(0);
    expect(calculateBuild(build).defence.fireResist).toBe(oracle.FireResist! - 50);
    build.config.rawInputs = { ...build.config.rawInputs, __questCharmSlots: 10 };
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({ CharmLimit: 6, EmptyCharms: 3 });
  });

  it('adds per-slot, generic and Magic Charm effect', () => {
    const { build } = fixture('empty_charms');
    build.items[build.equipped['Charm 1']!]!.rarity = 'MAGIC';
    build.config.customMods += '\nCharms applied to you have 20% increased Effect';
    const db = runCalcSetup(build).db;
    expect(db.sum('INC', 'CharmEffect')).toBe(220);
    expect(evaluateActiveCharms(build, 3, db.sum('INC', 'CharmEffect'), 30).perCharm[0]?.totalEffectPct).toBe(250);
  });
});

describe('PoE 2 critical and non-critical ailment passes', () => {
  it.each([0, 50, 100])('weights crit-only poise and Shock modifiers at %s%% crit', (critChance) => {
    const db = new ModDB();
    const enemyDb = new ModDB();
    db.addMods(['EnemyFreezeBuildup', 'EnemyElectrocuteBuildup', 'EnemyHeavyStunBuildup', 'EnemyPinBuildup',
      'EnemyShockMagnitude'].map(name => mod(name, 'INC', 100, true)));
    db.addMods([mod('PhysicalCanPin', 'FLAG', true), mod('LightningCanElectrocute', 'FLAG', true)]);
    const damage = { Physical: 30, Cold: 30, Lightning: 30 };
    const input = { db, enemyDb, flags: ModFlag.Hit, keywords: 0, enemyLevel: 1,
      ailmentThreshold: 30, critChance, critMultiplier: 1, damage };
    const normal = calcPoe2HitAilments({ ...input, critChance: 0 });
    const mixed = calcPoe2HitAilments(input);
    for (const key of ['freezeBuildup', 'electrocuteBuildup', 'heavyStunBuildup', 'pinBuildup', 'shockMagnitude'] as const) {
      expect(normal[key]).toBeGreaterThan(0);
      expect(mixed[key]).toBeCloseTo(normal[key] * (1 + critChance / 100), 8);
    }
    const offence = calculateBuild(fixture('lucky_block').build).offence;
    const def = getGemById('poe2', 'poe2_spark') as GemDefinition;
    const freezeRate = () => estimatePoe2EnergySource({ def, offence, db, enemyDb, enemyLevel: 1,
      rates: { hitRate: 2, useRate: 2, critChance }, hitAilments: calcPoe2HitAilments(input) }).freezeRate;
    expect(freezeRate()).toBe(calcPoe2FreezeRate(2, mixed.freezeBuildup));
    db.addMod(mod('AilmentsAreNeverFromCrit', 'FLAG', true));
    expect(calcPoe2HitAilments(input)).toEqual(normal);
    expect(freezeRate()).toBe(calcPoe2FreezeRate(2, normal.freezeBuildup));
  });

  it.each([0, 50, 100])('uses zero crit portion for damaging ailments with Never From Crit at %s%% crit', (critChance) => {
    const db = new ModDB();
    db.addMods(['PoisonChance', 'BleedChance', 'IgniteChance'].map(name => mod(name, 'BASE', 100)));
    db.addMod(mod('DamagingAilmentMagnitude', 'INC', 100, true));
    const input = { game: 'poe2' as const, skillDb: db, enemyDb: new ModDB(), baseDamageByType: { Physical: 100, Fire: 100 },
      speed: 1, critMultiplierPct: 200, flags: ModFlag.Hit | ModFlag.Attack };
    const normal = computeAuthenticAilmentAndSkillDots(input);
    const critical = computeAuthenticAilmentAndSkillDots({ ...input, critChancePct: critChance });
    db.addMod(mod('AilmentsAreNeverFromCrit', 'FLAG', true));
    const result = computeAuthenticAilmentAndSkillDots({ ...input, critChancePct: critChance });
    for (const ailment of ['poison', 'bleed', 'ignite'] as const) {
      expect(normal[ailment].singleStackDps).toBeGreaterThan(0);
      if (critChance > 0) expect(critical[ailment].singleStackDps).toBeGreaterThan(normal[ailment].singleStackDps);
      expect(result[ailment]).toEqual(normal[ailment]);
    }
  });
});

describe('PoE 2 static minion skill stats', () => {
  it.each([[1, 776], [2, 1093], [3, 1410], [78, 131729], [79, 136534], [80, 136534]])(
    'resolves Skeletal Cleric heal at actor level %s', (level, expected) => {
      const stats = { lifeRegenerationPerMinute: expected };
      expect(resolveMinionActionStaticStats('HealSkeletonClericMinion', level)).toEqual(stats);
      expect(selectedSummonAction('poe2_skeletalcleric', 1, level)?.staticStats).toEqual(stats);
    });

  it('interpolates only static values for a second zero-requirement level', () => {
    const rows = [
      { actorLevel: 1, values: [6, 70], statInterpolation: [1, 3] },
      { actorLevel: 3, values: [9, 90], statInterpolation: [1, 3] },
    ];
    expect(resolveStaticMinionSkillStats(2, 1, [0, 0], rows)).toEqual([7, 70]);
    expect(resolveStaticMinionSkillStats(2, 1, [0, 10], rows)).toEqual([6, 70]);
  });

  it('uses effective minion skill level (Lv20 + 1 -> Lv21 / actorLevel 42 = 31336) in calculateBuild allies', () => {
    const xml = (plusOne: boolean) => `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="5" classInternalId="5" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSummonSkeletalCleric" skillId="SummonSkeletalClericsPlayer" nameSpec="Skeletal Cleric" level="20" quality="0" count="1" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">${plusOne ? `<Item id="1">\nRarity: RARE\nMinion Wand\nAttuned Wand\nImplicits: 0\n+1 to Level of all Minion Skills\n</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>` : '<ItemSet id="1"/>'}</Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`;

    const baseOut = calculateBuild(xmlToBuild(xml(false)));
    const baseCleric = baseOut.allies?.find(a => a.gemId === 'poe2_skeletalcleric');
    expect(baseCleric?.effectiveLevel).toBe(20);
    expect(baseCleric?.staticStats).toEqual({ lifeRegenerationPerMinute: 28585 });
    expect(baseCleric?.healPerSecond).toBe(476.42);

    const boostedOut = calculateBuild(xmlToBuild(xml(true)));
    const boostedCleric = boostedOut.allies?.find(a => a.gemId === 'poe2_skeletalcleric');
    expect(boostedCleric?.level).toBe(20);
    expect(boostedCleric?.effectiveLevel).toBe(21);
    expect(boostedCleric?.staticStats).toEqual({ lifeRegenerationPerMinute: 31336 });
    expect(boostedCleric?.healPerSecond).toBe(522.27);

    const directGroup = computeMinionGroupOffence({
      game: 'poe2',
      gemInst: { instanceId: 'cleric_20', gemId: 'poe2_skeletalcleric', level: 20, quality: 0 },
      effLevel: 21,
      playerDb: new ModDB(),
      minionDb: new ModDB(),
      enemyDb: new ModDB(),
      minionBase: {
        physicalMin: 0,
        physicalMax: 0,
        attacksPerSecond: 1,
        critChance: 5,
        critMultiplier: 1.3,
      },
    });
    expect(directGroup.staticStats).toEqual({ lifeRegenerationPerMinute: 31336 });
    expect(directGroup.healPerSecond).toBe(522.27);
  });
});
