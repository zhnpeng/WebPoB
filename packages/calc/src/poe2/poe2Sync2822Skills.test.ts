import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type CompiledGemMod, type GemInstance } from '@webpob/core';
import { createEmptyBuild, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { injectCompiledGemMods } from '../actorBusRuntime.js';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';
import {
  computePoe2AdditionalProjectileStages,
  computePoe2BloodNovaBaseDamage,
  computePoe2CycloneSandDiskHitTime,
  computePoe2EvisceratePreDamage,
  computePoe2InfernalStepAverageMoreSpeed,
  computePoe2InfernalStepSelfHit,
} from './poe2Sync2822Skills.js';

const raw = readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8');
const payload: CompactGemsPayload = JSON.parse(raw);
const compact = new Map(payload.gems.map(g => [g.id, g]));
const hydrated = registerGemsData('poe2', payload);
const lookup = (id: string) => getGemById('poe2', id);
const gem = (id: string) => lookup('poe2_' + id)!;
const instance = (id: string, level: number): GemInstance => ({
  gemId: 'poe2_' + id, instanceId: id, enabled: true, level, quality: 0,
});
const enumerate = (gems: GemInstance[]) =>
  enumerateGroupActiveSkills('poe2', { id: 'main', label: 'Main', enabled: true, gems }, lookup);

function database(mods: CompiledGemMod[]) {
  const db = new ModDB();
  injectCompiledGemMods(db, new ModDB(), new ModDB(), mods, 'Skill', { game: 'poe2' });
  return db;
}

function modsAt(id: string, level = 20) {
  const def = gem(id);
  return resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
}

describe('PoE 2 gem contract', () => {
  it('keeps compact encoding, unique IDs, the previous tree catalog and localized names', () => {
    expect(JSON.stringify(payload) === raw).toBe(true);
    expect(payload.count).toBe(1376);
    expect(compact.size).toBe(payload.count);
    expect(hydrated).toHaveLength(payload.count);
    expect(payload.pre1Gems?.map(g => g.id)).toEqual(['poe2_ascendancypoisonousconcoction']);
    for (const [id, en, zh, zhTw] of [
      ['flickerstrike', 'Flicker Strike', '闪现打击', '閃現打擊'],
      ['infernalstep', 'Infernal Step', '地狱阔步', '煉獄步伐'],
      ['sevirasdevotionsupport', "Sevira's Devotion", '塞维拉的虔诚', '瑟薇拉的虔誠'],
      ['freshclipsupport', 'Fresh Clip', '新装箭匣', '全新彈夾 I'],
      ['freshclipsupporttwo', 'Fresh Clip II', '新装箭匣 II', '全新彈夾 II'],
      ['rapidclipsupport', 'Rapid Clip', '快速箭匣', '迅敏彈匣'],
      ['markfordeathsupport', 'Mark for Death', '死亡印记', '死亡標記'],
      ['kineticoverload', 'Kinetic Overload', '动能过载', '動能過載'],
      ['exsanguinate', 'Exsanguinate', '赤炼魔光', '抽血'],
    ] as const) {
      expect(compact.get('poe2_' + id)).toMatchObject({ en, zh, zhTw });
    }
    for (const { id, en, zh, zhTw } of payload.gems) {
      if (!zh || !zhTw) continue;
      expect(en && /\p{Script=Han}/u.test(zh) && /\p{Script=Han}/u.test(zhTw), id).toBe(true);
    }
  });

  it('uses the non-instant blocking classification and the neutral Exsanguinate requirements', () => {
    const kinetic = gem('kineticoverload');
    expect(kinetic.gemType).toBe('Blocking');
    expect(kinetic.tags).toContain('active_blocking');
    expect(kinetic.skillTypes).toEqual(expect.arrayContaining(['Attack', 'ActiveBlock', 'ActiveBlocking', 'DoesNotBreakStealth']));
    expect(kinetic.description?.en).toContain('shortly after you Block');
    expect(gem('exsanguinate')).toMatchObject({ color: 'white', attrWeights: [0, 0, 0] });
    expect(gem('exsanguinate').tags).not.toContain('intelligence');
  });

  it('keeps the damage and description scope of each non-contiguous stat set', () => {
    const [, drill, blood, sand] = gem('perforate').parts!;
    expect(drill).toMatchObject({ name: 'Drill', skillData: {
      statDescriptionScope: 'perforate_statset_3', perforateDrill: true, hitTimeOverride: 0.15, averageBurstHits: 6,
    } });
    expect(drill!.compiledMods).toContainEqual(expect.objectContaining({
      name: 'AreaOfEffect', type: 'MORE', value: 100, tags: [{ type: 'Condition', var: 'UsingTwoHandedWeapon' }],
    }));
    expect(blood).toMatchObject({ name: 'Blood Waves', skillData: {
      statDescriptionScope: 'perforate_statset_4', infoMessage: 'Damage of every wave hitting',
    } });
    expect(sand).toMatchObject({ name: 'Sand Disks', skillData: {
      statDescriptionScope: 'perforate_statset_5', hitTimeOverride: 0.15, infoMessage: 'DPS of a single disk',
    } });
    const [, cloud, explosion] = gem('pestilentvolley').parts!;
    expect(cloud).toMatchObject({ name: 'Gas Cloud', skillData: { statDescriptionScope: 'pestilent_volley_statset_2', fakeHit: true } });
    expect(explosion).toMatchObject({ name: 'Gas Explosion', skillData: { statDescriptionScope: 'pestilent_volley_statset_3' } });
    expect(explosion!.compiledMods).toContainEqual(expect.objectContaining({ name: 'SkillPhysicalDamageConvertToFire', value: 100 }));
    expect(gem('icenova').parts![1]).toMatchObject({
      name: 'Cold-Infused', skillData: { statDescriptionScope: 'ice_nova_statset_2', ColdMin: 448, ColdMax: 672 },
    });
  });

  it('updates auxiliary skill types, radii, quality, and Blazing Glare damage', () => {
    expect(gem('livingbombplayer').skillTypes).toContain('Cascadable');
    expect(gem('livingbombplayer').skillData?.radiusSecondary).toBe(20);
    expect(gem('bloodstalker').skillData?.unscalableRadius).toBe(50);
    expect(gem('bladesoftheblackguard').skillTypes).toContain('Area');
    expect(gem('forgeofthemoltenone').skillTypes).toContain('Melee');
    expect(gem('sandofthedunes').skillTypes).toContain('CreatesSandDisk');
    const conduit = gem('conduitofthestormyseas');
    expect(conduit.skillTypes).toEqual(expect.arrayContaining(['Hit', 'Melee']));
    expect(conduit.parts!.map(p => p.skillData?.radiusSecondary)).toEqual([26, 26]);
    expect(gem('perfectdraw').parts!.map(p => p.skillData?.radius)).toEqual([16, 16]);
    for (const [id, name, value] of [['perfectdraw', 'CooldownRecovery', 1], ['explosiveshot', 'ReloadSpeed', 1],
      ['warmth', 'RecoupSpeed', 0.5]] as const) {
      expect(gem(id).qualityCompiledMods).toMatchObject([{ name, value }]);
    }
    const glare = gem('blazingglare');
    expect(glare.baseCritChance).toBe(7);
    expect(glare.levelScaling![1]!.baseDamage?.Fire).toEqual([11, 16]);
    expect(glare.baseDamage?.Fire).toEqual([366, 548]);
    expect(glare.levelScaling![40]!.baseDamage?.Fire).toEqual([6382, 9572]);
  });

  it('keeps updated skill descriptions localized', () => {
    for (const [id, text] of [
      ['tornadoshot', 'Returning Projectiles cannot be copied'], ['blazingvortex', 'Returning Projectiles cannot be copied'],
      ['tempestofthesnowypeaks', 'Non-Returning Projectiles'], ['ragingspirits', 'Meta Minions'],
      ['spiritofngamahu', 'Meta Minions'], ['spiritsofsolerai', 'Meta Minions'],
      ['whispersofthedamned', 'use or Trigger'], ['contagion', 'Poison Spread'],
      ['liberatorschariot', 'crashing into obstacles'], ['eviscerate', 'prolong the Skill use'],
    ] as const) {
      const x = compact.get('poe2_' + id)!;
      expect(x.desc, id).toContain(text);
      expect(x.descZh, id).toMatch(/\p{Script=Han}/u);
      expect(x.descZhTw, id).toMatch(/\p{Script=Han}/u);
    }
  });
});

describe('PoE 2 active skills and pre-damage math', () => {
  it('keeps separate Flicker Strike and Infernal Step repeat rates and scales each flame', () => {
    expect(gem('flickerstrike').skillData?.flickerMoreSpeed).toBe(185);
    const step = gem('infernalstep');
    expect(step.skillData).toMatchObject({ baseFlickers: 2, fireDamagePerFlame: 400, flickerMoreSpeed: 113 });
    const db = database(step.compiledMods!);
    db.setMultiplier('SacrificialFlame', 2);
    expect(db.sum('BASE', 'AdditionalFlickersPerSacrificialFlame')).toBe(6);
    expect(db.more('Damage')).toBeCloseTo(1.3);
    expect(step.qualityCompiledMods).toMatchObject([{ name: 'Damage', value: 0.2 }]);
    expect(computePoe2InfernalStepSelfHit(400, 0)).toEqual({ rawFireDamage: 400, flames: 1 });
    expect(computePoe2InfernalStepSelfHit(400, 3)).toEqual({ rawFireDamage: 1200, flames: 3 });
    expect(computePoe2InfernalStepAverageMoreSpeed(1, 113)).toBe(0);
    expect(computePoe2InfernalStepAverageMoreSpeed(8, 113)).toBeCloseTo((8 / (1 + 7 / 2.13) - 1) * 100);
    expect(computePoe2InfernalStepAverageMoreSpeed(3, 185)).toBeCloseTo((3 / (1 + 2 / 2.85) - 1) * 100);
  });

  it('counts the opening Eviscerate animation as time and averages damage over the actual hits', () => {
    const ev = gem('eviscerate');
    expect(ev.skillData).toMatchObject({ flickersMoreSpeed: 480, damagePerFlicker: 5, radius: 60 });
    const db = database(ev.compiledMods!);
    db.setMultiplier('RemovableFrenzyCharge', 2);
    const strikes = db.sum('BASE', 'EviscerateStrikes');
    expect(strikes).toBe(6);
    const burst = computePoe2EvisceratePreDamage(strikes, 480, 5);
    expect(burst.averageMoreDamagePct).toBe(12.5);
    expect(burst.averageMoreSpeedPct).toBeCloseTo((6 / (1 + 6 / 5.8) - 1) * 100);
    expect(burst.averageBurstHits).toBe(6);
    expect(computePoe2EvisceratePreDamage(1, 100, 5).averageMoreSpeedPct).toBeCloseTo(-100 / 3);
    expect(computePoe2EvisceratePreDamage(0, 480, 5)).toEqual({
      averageMoreSpeedPct: 0, averageMoreDamagePct: 0, averageBurstHits: 0,
    });
  });

  it.each(['cyclone', 'arcticcyclone'])('selects ground, disk timing and wave timing separately on %s', id => {
    const [base, disk, wave] = gem(id).parts!;
    for (const mods of [base!.compiledMods!, modsAt(id, 1), modsAt(id, 20), modsAt(id, 40)]) {
      const db = database(mods);
      for (const element of ['Cold', 'Fire', 'Lightning']) {
        const stat = 'SkillDamageGainAs' + element;
        expect(db.sum('BASE', stat)).toBe(0);
        db.setCondition('Cyclone' + element, true);
        expect(db.sum('BASE', stat)).toBe(50);
      }
    }
    expect(disk!.skillData).toMatchObject({
      sandDiskSpawnInterval: 0.333, sandDiskHitInterval: 0.15, duration: 1.2, infoMessage: 'Damage of every disk hitting',
    });
    expect(computePoe2CycloneSandDiskHitTime(disk!.skillData, 1.2)).toBeCloseTo(0.041625, 8);
    expect(computePoe2CycloneSandDiskHitTime(disk!.skillData, 2.4)).toBeCloseTo(0.0208125, 8);
    expect(computePoe2CycloneSandDiskHitTime(disk!.skillData, 0)).toBeUndefined();
    expect(computePoe2CycloneSandDiskHitTime(disk!.skillData, Number.NaN)).toBeUndefined();
    expect(computePoe2CycloneSandDiskHitTime({ ...disk!.skillData, sandDiskSpawnInterval: 0 }, 1.2)).toBeUndefined();
    expect(computePoe2CycloneSandDiskHitTime(base!.skillData, 1.2)).toBeUndefined();
    expect(computePoe2CycloneSandDiskHitTime(undefined, undefined)).toBeUndefined();
    expect(wave!.skillData).toMatchObject({
      castTimeOverridesAttackTime: true, castTimeOverride: 0.62, infoMessage: 'Damage of every wave hitting',
    });
    expect(wave!.compiledMods!.some(m => m.name === 'ColdCanBleed')).toBe(id === 'arcticcyclone');
  });

  it('converts extra projectiles to whole stages and applies the appropriate stage counter', () => {
    expect(computePoe2AdditionalProjectileStages(1, 1, 1)).toBe(0);
    expect(computePoe2AdditionalProjectileStages(2, 3, 1.5)).toBe(7);
    expect(computePoe2AdditionalProjectileStages(1, 3, 1.5)).toBe(3);
    const earth = database(modsAt('crushingearth'));
    expect(earth.flag('NoAdditionalProjectiles')).toBe(true);
    expect(earth.sum('BASE', 'MaxStagesPerAdditionalProjectile')).toBe(1);
    expect(earth.sum('BASE', 'Multiplier:CrushingEarthMaxStages')).toBe(4);
    earth.setMultiplier('CrushingEarthStage', 2);
    expect(earth.more('Damage')).toBeCloseTo(2.6);
    expect(earth.more('AreaOfEffect')).toBeCloseTo(1.3);
    expect(earth.more('EnemyHeavyStunBuildup')).toBeCloseTo(1.4);
    // WebPoB also exposes the projectile stage bonus on each Worldcutter part.
    for (const part of [gem('worldcutter'), ...gem('worldcutter').parts!]) {
      const cutter = database(part.compiledMods!);
      expect(cutter.flag('NoAdditionalProjectiles')).toBe(true);
      expect(cutter.sum('BASE', 'MaxStagesPerAdditionalProjectile')).toBe(1);
      expect(cutter.sum('BASE', 'Multiplier:WorldcutterMaxStages')).toBe(3);
      expect(cutter.more('Damage')).toBe(1);
      cutter.setMultiplier('WorldcutterStageAfterFirst', 2);
      expect(cutter.more('Damage')).toBe(4);
    }
  });

  it('scales Transience and the three Covenant buffs at their correct targets', () => {
    expect(gem('transience').skillTypes).toContain('Aura');
    for (const [level, cooldown, speed, more] of [[1, 8, 3, 10], [20, 17, 8, 15], [40, 27, 13, 25]] as const) {
      expect(modsAt('transience', level)).toMatchObject([
        { name: 'CooldownRecovery', type: 'INC', value: cooldown, target: 'player' },
        { name: 'Speed', type: 'INC', value: speed, target: 'player' },
      ]);
      for (const [id, flags, target] of [
        ['covenantofbeidat', ModFlag.Spell, 'player'],
        ['covenantofghorr', ModFlag.Dot, 'player'],
        ['covenantofktash', 0, 'minion'],
      ] as const) {
        expect(modsAt(id, level)).toContainEqual(expect.objectContaining({
          name: 'Damage', type: 'MORE', value: more, flags, target,
        }));
      }
    }
    expect(gem('covenantofbeidat').levelScaling![1]!.skillData?.durationSecondary).toBe(20.2);
  });

  it('applies both Pyromantic Pact bonuses twice at high mana only for non-channelled spells', () => {
    const db = database(modsAt('pyromanticpact'));
    db.setStat('Mana', 1050);
    for (const [spell, channel, high, cost, gain] of [
      [true, false, false, 65, 40], [true, false, true, 130, 80],
      [true, true, true, 0, 0], [false, false, true, 0, 0],
    ] as const) {
      db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Spell: spell, Channel: channel } });
      db.setCondition('HighMana', high);
      expect(db.sum('BASE', 'ManaCostBase')).toBe(cost);
      expect(db.sum('BASE', 'DamageGainAsFire')).toBe(gain);
    }
    expect(modsAt('pyromanticpact', 1)[0]!.value).toBe(8);
    expect(modsAt('pyromanticpact', 40)[0]!.value).toBe(4.1);
  });
});

describe('PoE 2 support stat mappings', () => {
  it.each([
    ['freshclipsupport', 8, 'BoltsReloadedPastEightSeconds', 1],
    ['rapidclipsupport', 4, 'BoltsReloadedPastFourSeconds', 2],
  ] as const)('uses the correct bolt counter for %s', (id, seconds, counter, more) => {
    const x = compact.get('poe2_' + id)!;
    expect(x.desc).toContain(seconds + ' seconds');
    for (const desc of [x.descZh, x.descZhTw]) expect(desc).toContain(seconds + ' 秒');
    const db = database(modsAt(id));
    db.setMultiplier('BoltsReloadedPastSixSeconds', 10);
    expect(db.more('Damage')).toBe(1);
    db.setMultiplier(counter, 5);
    expect(db.more('Damage')).toBeCloseTo(1 + 5 * more / 100);
  });

  it('limits Rearm and its matching quality mods to hazards', () => {
    for (const [id, value] of [['rearmsupport', 25], ['rearmsupporttwo', 35],
      ['spearfield', 0.5], ['bonespearfield', 0.5]] as const) {
      const mods = gem(id).category === 'support' ? modsAt(id) : gem(id).qualityCompiledMods!;
      const db = database(mods);
      expect(db.sum('BASE', 'HazardRearmChance')).toBe(0);
      db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Hazard: true } });
      expect(db.sum('BASE', 'HazardRearmChance')).toBe(value);
    }
  });

  it('enables Rage and grants attack speed in whole groups of five Rage', () => {
    const db = database(modsAt('medvedsfellingsupport'));
    expect(db.getEvalContext().conditions.CanGainRage).toBe(true);
    db.setStat('Rage', 14);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(10);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(0);
  });

  it('checks active or recent Life and Mana Flasks independently for Uhtred’s Rite', () => {
    const x = compact.get('poe2_uhtredsritesupport')!;
    for (const text of [x.desc, x.descZh, x.descZhTw]) expect(text).toContain('8 ');
    const db = database(modsAt('uhtredsritesupport'));
    for (const [condition, damage, efficiency] of [
      ['UsingLifeFlask', 1.2, 0], ['UsedLifeFlaskInPast8Sec', 1.2, 0],
      ['UsingManaFlask', 1, 20], ['UsedManaFlaskInPast8Sec', 1, 20],
      ['UsedManaFlaskRecently', 1, 0],
    ] as const) {
      db.setCondition(condition, true);
      expect(db.more('Damage')).toBeCloseTo(damage);
      expect(db.sum('INC', 'ManaCostEfficiency')).toBe(efficiency);
      db.setCondition(condition, false);
    }
  });

  it('grants non-instant cooldown uses and assigns the Ward cost to the right support', () => {
    const db = database(modsAt('uhtredsconstellationsupport'));
    expect(db.sum('BASE', 'AdditionalCooldownUses')).toBe(2);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Instant: true } });
    expect(db.sum('BASE', 'AdditionalCooldownUses')).toBe(0);
    expect(db.more('CooldownRecovery')).toBe(0.5);
    expect(database(modsAt('olrothsconvictionsupport')).sum('BASE', 'WardCost')).toBe(500);
  });

  it.each([['', 10, 15], ['two', 10, 20], ['three', 15, 20]] as const)(
    'uses minion Life for Infernal Legion %s and keeps the radius independent', (suffix, percent, radius) => {
      const db = new ModDB();
      injectCompiledGemMods(new ModDB(), new ModDB(), db, modsAt('infernallegionsupport' + suffix), 'Support', { game: 'poe2' });
      db.setStat('Life', 1000);
      expect(db.sum('BASE', 'Multiplier:InfernalLegionBaseDamage')).toBe(10 * percent);
      expect(db.sum('BASE', 'Multiplier:InfernalLegionRadius')).toBe(radius);
      expect(db.sum('BASE', 'FireResist')).toBe(suffix === 'two' ? 20 : 0);
    },
  );

  it('enables armour break on Marks, retains Bloodbarrier, and scopes Elemental Confluence to attacks', () => {
    for (const id of ['markfordeathisupport', 'markfordeathsupporttwo']) {
      expect(modsAt(id)).toMatchObject([{ name: 'Condition:CanArmourBreak', type: 'FLAG', value: true, target: 'player' }]);
    }
    expect(gem('bloodbarrierplayer').skillData?.debuff).toBe(true);
    expect(database(modsAt('bloodbarrierplayer')).flag('dotIsCorruptingBlood')).toBe(true);
    expect(modsAt('elementalconfluencesupport')).toContainEqual(expect.objectContaining({
      name: 'ElementalDamage', type: 'MORE', value: 20, keywordFlags: KeywordFlag.Attack,
    }));
  });

  it('uses the enemy ignite condition for the extra pierce and fire damage on Innocence’s Ambition', () => {
    const db = database(modsAt('innocencesambitionsupport'));
    expect(db.flag('CannotIgnite')).toBe(true);
    const stats = () => ['FireMin', 'FireMax', 'PierceCount'].map(name => db.sum('BASE', name));
    expect(stats()).toEqual([0, 0, 0]);
    db.setEvalContext({ ...db.getEvalContext(), actorConditions: { enemy: { Ignited: true } } });
    expect(stats()).toEqual([20, 30, 1]);
  });

  it('keeps UsesMonsterPower on each level of the affected meta gems', () => {
    for (const id of ['castoncriticalstrike', 'castonelementalailment', 'elementalinvocation',
      'castlightningspellonhit', 'castfirespellonhit']) {
      for (const level of [1, 20, 40]) {
        expect(modsAt(id, level)).toContainEqual(expect.objectContaining({ name: 'UsesMonsterPower', type: 'FLAG', value: true }));
      }
    }
  });
});

describe('PoE 2 support-granted skills', () => {
  it('links Blood Nova to the hitting attack in either order and excludes unrelated spells', () => {
    const support = instance('sevirasdevotionsupport', 1);
    const attack = instance('windblast', 17);
    const spell = instance('spark', 30);
    expect(gem('sevirasdevotionsupport').additionalGrantedEffectIds).toEqual(['TriggeredBloodNovaPlayer']);
    expect(enumerate([support, spell])).toHaveLength(1);
    for (const group of [[attack, support], [support, attack], [spell, support, attack]]) {
      const active = enumerate(group);
      const nova = active.find(x => x.supportInstanceId === support.instanceId)!;
      expect(active.find(x => x.inst === attack)?.supportedBy).toEqual([support.instanceId]);
      expect(nova.inst.level).toBe(17);
      expect(nova.def).toMatchObject({
        altIds: ['TriggeredBloodNovaPlayer'], supportContext: 'attack', cooldown: 4, baseCritChance: 8,
        name: { en: 'Blood Nova', zh: '鲜血新星', zhTw: '鮮血新星' },
        skillData: { fromSupport: 1, allowTriggered: 1, triggerOnCrit: 0, triggerOnUse: 0,
          bloodNovaCurrentLifePct: 25, currentLifePercentage: true, infoMessage: "Blood Nova's Trigger: Wind Blast" },
      });
      expect(nova.def.skillTypes).toEqual(expect.arrayContaining(['NonWeaponAttack', 'UseGlobalStats', 'Hit', 'Triggered']));
      expect(nova.def.modFlags & ModFlag.Attack).toBe(ModFlag.Attack);
      expect(Object.keys(nova.def.levelScaling!)).toHaveLength(40);
      expect(nova.def.levelScaling![nova.inst.level]!.attackDamageMultiplierPct).toBe(238);
    }
  });

  it.each([
    [1, 100, 251, 100], [17, 50, 126, 238], [20, 100, 251, 264], [40, 50, 126, 507],
  ] as const)('rounds Blood Nova before applying the level %d multiplier at %d%% current Life', (level, pct, flat, multiplier) => {
    const [, nova] = enumerate([instance('windblast', level), instance('sevirasdevotionsupport', 1)]);
    const db = database(nova!.def.compiledMods!);
    db.setStat('LifeUnreserved', 1001);
    db.setMultiplier('CurrentLifePercentage', pct);
    expect(computePoe2BloodNovaBaseDamage(1001, pct)).toBe(flat);
    const inherited = nova!.def.levelScaling![nova!.inst.level]!.attackDamageMultiplierPct!;
    for (const name of ['PhysicalMin', 'PhysicalMax']) {
      expect(db.sum('BASE', name) * inherited / 100).toBeCloseTo(flat * multiplier / 100);
    }
  });

  it('clamps the current Life percentage and honors a different consumed fraction', () => {
    expect(computePoe2BloodNovaBaseDamage(1000, -10)).toBe(0);
    expect(computePoe2BloodNovaBaseDamage(1000, 120)).toBe(250);
    expect(computePoe2BloodNovaBaseDamage(1000, 50, 10)).toBe(50);
  });

  it('caps a real attack trigger at the four-second cooldown and scales rounded Life damage once', () => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.mainSkillGroupId = 'main';
    build.items.staff = {
      id: 'staff', name: 'Synthetic Quarterstaff', baseName: 'Quarterstaff', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100,
        physicalMax: 100, attacksPerSecond: 1.25, critChance: 5 },
    };
    build.equipped['Weapon 1'] = 'staff';
    Object.assign(build.config, { enemyLevel: 1, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0 });
    const run = (level: number, pct: number) => {
      build.skills = [{ id: 'main', label: 'Main', enabled: true, mainActiveSkillIndex: 2,
        gems: [instance('sevirasdevotionsupport', 1), instance('windblast', level)] }];
      build.config.rawInputs = { multiplierCurrentLifePercentage: pct };
      return calculateBuild(build);
    };
    const full = run(1, 100);
    const half = run(1, 50);
    const scaled = run(20, 100);
    expect(full.offence.mainSkillName.en).toBe('Blood Nova');
    expect(full.offence.triggerRate).toBeGreaterThan(0.24);
    expect(full.offence.triggerRate).toBeLessThanOrEqual(0.25);
    const fullAverage = full.offence.damageByType.Physical.average;
    expect(fullAverage).toBeGreaterThan(0);
    const life = full.defence.lifeUnreserved;
    expect(half.offence.damageByType.Physical.average / fullAverage)
      .toBeCloseTo(Math.ceil(life / 8) / Math.ceil(life / 4), 4);
    expect(scaled.offence.damageByType.Physical.average / fullAverage).toBeCloseTo(2.64, 3);
  });

  it.each([
    ['', 'Corrupted Cry'],
    ['two', 'Corrupted Cry'],
    ['three', 'Twisted Pact'],
  ] as const)(
    'applies Monster Power and Unique scaling to Corrupted Blood granted skill, variant %s', (suffix, expectedName) => {
      const support = gem('corruptingcrysupport' + suffix);
      const [effect] = resolvePoe2SupportGrantedEffects(support, lookup);
      expect(support.compiledMods?.some(mod => mod.name === 'CorruptedBlood')).not.toBe(true);
      expect(effect!.name.en).toBe(expectedName);
      for (let level = 1; level <= 40; level++) {
        const amount = (resolveGemLevelEntry(support, level) ?? support).skillData!.CorruptedBloodAmount;
        const levelMods = (resolveGemLevelEntry(effect!, level) ?? effect!).compiledMods!;
        const db = database(levelMods);
        expect(db.sum('BASE', 'CorruptedBlood')).toBe(amount);
        expect(db.flag('CorruptedBloodMultiplyByMonsterPower')).toBe(true);
        expect(db.flag('UsesMonsterPower')).toBe(true);
        expect(db.more('CorruptedBlood')).toBe(1);
        db.setEvalContext({ ...db.getEvalContext(), actorConditions: { enemy: { Unique: true } } });
        expect(db.more('CorruptedBlood')).toBe(0.5);
      }
    },
  );

  it('verifies Twisted Pact Corrupted Blood parity (11,860 at power 10 / 23,720 at power 20) vs Unique enemy', () => {
    const run = (power: number) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [{
        id: 'main',
        label: 'Seismic Cry + Twisted Pact',
        enabled: true,
        mainActiveSkillIndex: 2,
        gems: [
          { instanceId: 'cry', gemId: 'poe2_seismiccry', level: 20, quality: 0, enabled: true },
          { instanceId: 'pact', gemId: 'poe2_corruptingcrysupportthree', level: 1, quality: 0, enabled: true },
        ],
      }];
      build.mainSkillGroupId = 'main';
      build.config = { ...build.config, enemyIsBoss: 'Pinnacle', rawInputs: { monsterPower: power } };
      return calculateBuild(build).offence;
    };
    expect(run(10).corruptedBlood).toBe(11860);
    expect(run(20).corruptedBlood).toBe(23720);
  });

  it('applies Covenant of Beidat (spell), Ghorr (DoT), and K\'Tash (minion) buffs via secondary groups', () => {
    const makeBase = (mainGemId: string, extraGroupGemId?: string) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [
        {
          id: 'main',
          label: 'Main',
          enabled: true,
          gems: [{ instanceId: 'main', gemId: mainGemId, level: 20, quality: 0, enabled: true }],
        },
        ...(extraGroupGemId ? [{
          id: 'cov',
          label: 'Covenant',
          enabled: true,
          gems: [{ instanceId: 'cov', gemId: extraGroupGemId, level: 20, quality: 0, enabled: true }],
        }] : []),
      ];
      build.mainSkillGroupId = 'main';
      build.config = { ...build.config, enemyIsBoss: 'None', enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0, customMods: '' };
      return calculateBuild(build).offence;
    };
    const sparkBase = makeBase('poe2_spark');
    const sparkBeidat = makeBase('poe2_spark', 'poe2_covenantofbeidat');
    expect(sparkBeidat.averageHit / sparkBase.averageHit).toBeCloseTo(1.15, 2);

    const dotBase = makeBase('poe2_contagion');
    const dotGhorr = makeBase('poe2_contagion', 'poe2_covenantofghorr');
    expect(dotGhorr.totalDps / dotBase.totalDps).toBeCloseTo(1.15, 2);

    const skelBase = makeBase('poe2_skeletalwarrior');
    const skelKtash = makeBase('poe2_skeletalwarrior', 'poe2_covenantofktash');
    expect(skelKtash.totalDps / skelBase.totalDps).toBeCloseTo(1.15, 2);
  });

  it('applies shipped Uhtred\'s Constellation 50% less Cooldown Recovery Rate and +2 stored uses to Seismic Cry', () => {
    const run = (withConstellation: boolean) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [{
        id: 'main',
        label: 'Seismic Cry',
        enabled: true,
        gems: [
          { instanceId: 'cry', gemId: 'poe2_seismiccry', level: 20, quality: 0, enabled: true },
          ...(withConstellation ? [{ instanceId: 'sup', gemId: 'poe2_uhtredsconstellationsupport', level: 1, quality: 0, enabled: true }] : []),
        ],
      }];
      build.mainSkillGroupId = 'main';
      return calculateBuild(build).offence;
    };
    const base = run(false);
    const supported = run(true);
    expect(supported.storedUses).toBe(3);
    expect(supported.speed).toBeCloseTo(0.06, 2);
    expect(supported.speed).toBeLessThan(base.speed * 0.6);
  });

  it('scales Eviscerate live attack speed and average hit damage across Frenzy Charges', () => {
    const run = (frenzy: number) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {
        sword: {
          id: 'sword',
          rarity: 'NORMAL',
          name: 'Corroded Longsword',
          baseName: 'Corroded Longsword',
          slotType: 'Weapon 1',
          quality: 0,
          implicits: [],
          explicits: [],
          weaponStats: { weaponType: 'Sword', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.3, critChance: 5 },
        },
      };
      build.equipped = { 'Weapon 1': 'sword' };
      build.skills = [{
        id: 'main',
        label: 'Eviscerate',
        enabled: true,
        gems: [{ instanceId: 'ev', gemId: 'poe2_eviscerate', level: 20, quality: 0, enabled: true }],
      }];
      build.mainSkillGroupId = 'main';
      build.config = {
        ...build.config,
        enemyIsBoss: 'None',
        enemyArmour: 0,
        enemyEvasion: 0,
        useFrenzyCharges: frenzy > 0,
        frenzyCharges: frenzy,
        customMods: '',
      };
      return calculateBuild(build).offence;
    };
    const zero = run(0);
    const two = run(2);
    expect(zero.speed).toBeCloseTo(1.82, 2);
    expect(two.speed).toBeCloseTo(5.37, 2);
    expect(two.damageByType.Physical.average / zero.damageByType.Physical.average).toBeCloseTo(1.13, 2);
  });

  it('does not double-count single or stacked elemental armour sources in PoE 2 defence', () => {
    const run = (customMods: string) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [{
        id: 'main',
        label: 'Spark',
        enabled: true,
        gems: [{ instanceId: 's', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
      }];
      build.mainSkillGroupId = 'main';
      build.config = {
        ...build.config,
        enemyIsBoss: 'None',
        enemyFireResist: 0,
        enemyColdResist: 0,
        enemyLightningResist: 0,
        customMods: `+10000 to Armour\n${customMods}`,
      };
      return calculateBuild(build).defence;
    };
    const base = run('');
    const single100 = run('+100% of Armour also applies to Elemental Damage');
    const stacked150 = run('+100% of Armour also applies to Elemental Damage\n+50% of Armour also applies to Elemental Damage');
    const double200 = run('+200% of Armour also applies to Elemental Damage');
    // Exact max elemental hit values (43 / 193 / 231 / 263) catch double-counting (which inflated 100% to 263).
    expect(base.maxEleHitTaken).toBe(43);
    expect(single100.maxEleHitTaken).toBe(193);
    expect(stacked150.maxEleHitTaken).toBe(231);
    expect(double200.maxEleHitTaken).toBe(263);
  });

  it('applies generic elemental armour to Infernal Step self-hit matching LuaJIT (300 / 165 / 132)', () => {
    const run = (eleArmourPct: number, flames?: number | string) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {
        sword: {
          id: 'sword',
          rarity: 'UNIQUE',
          name: "Oro's Sacrifice",
          baseName: 'Twilight Longsword',
          slotType: 'Weapon 1',
          quality: 0,
          implicits: [],
          explicits: [],
          weaponStats: { weaponType: 'Sword', twoHanded: true, physicalMin: 0, physicalMax: 0, elementalDamage: { Fire: [251, 371] }, attacksPerSecond: 1.5, critChance: 5 },
        },
      };
      build.equipped = { 'Weapon 1': 'sword' };
      build.skills = [{
        id: 'main',
        label: 'Infernal Step',
        enabled: true,
        gems: [{ instanceId: 'step', gemId: 'poe2_infernalstep', level: 13, quality: 0, enabled: true }],
      }];
      build.mainSkillGroupId = 'main';
      build.config = {
        ...build.config,
        customMods: [
          '+10000 to Armour',
          '+150% to Fire Resistance',
          ...(eleArmourPct > 0 ? [`+${eleArmourPct}% of Armour also applies to Elemental Damage`] : []),
        ].join('\n'),
        rawInputs: flames === undefined ? {} : { multiplierSacrificialFlame: flames },
      };
      return calculateBuild(build).offence;
    };
    // An omitted value uses the three-stack placeholder. Infernal Step grants one stack on use.
    expect(run(0).selfHitDamageTaken).toBe(300);
    expect(run(0, 0).selfHitDamageTaken).toBe(100);
    expect(run(0, '0').selfHitDamageTaken).toBe(100);
    expect(run(0, 2).selfHitDamageTaken).toBe(200);
    expect(run(0, 3).selfHitDamageTaken).toBe(300);
    expect(run(100, 3).selfHitDamageTaken).toBe(165);
    expect(run(150, 3).selfHitDamageTaken).toBe(132);
  });

  it('honors upstream ConfigTab defaults for Leviathan Scales (10 vs explicit 0) and Dark Whispers (10 vs explicit 0)', () => {
    const runScales = (scales?: number) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [{ id: 'main', label: 'Spark', enabled: true, gems: [{ instanceId: 's', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }] }];
      build.mainSkillGroupId = 'main';
      build.config = {
        ...build.config,
        customMods: '+10000 to Armour\nGain 1 Leviathan Scale every 4 seconds',
        rawInputs: scales === undefined ? {} : { multiplierLeviathanScale: scales },
      };
      return calculateBuild(build).defence;
    };
    const defaultTen = runScales(undefined);
    const explicitTwo = runScales(2);
    const explicitZero = runScales(0);
    expect(defaultTen.armour).toBe(14000);
    expect(explicitTwo.armour).toBe(10800);
    expect(explicitZero.armour).toBe(10000);

    const runWhispers = (whispers?: number) => {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = [];
      build.items = {};
      build.equipped = {};
      build.skills = [
        { id: 'main', label: 'Spark', enabled: true, gems: [{ instanceId: 's', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }] },
        { id: 'curse', label: 'Elemental Weakness', enabled: true, gems: [{ instanceId: 'c', gemId: 'poe2_elementalweakness', level: 20, quality: 0, enabled: true }] },
      ];
      build.mainSkillGroupId = 'main';
      build.config = {
        ...build.config,
        enemyIsBoss: 'None',
        enemyLightningResist: 50,
        customMods: 'Gain 1 Dark Whisper every second there is a Cursed enemy in your Presence',
        rawInputs: whispers === undefined ? {} : { multiplierDarkWhisper: whispers },
      };
      return calculateBuild(build).offence.averageHit;
    };
    const whisperDefault = runWhispers(undefined);
    const whisperZero = runWhispers(0);
    expect(whisperDefault).toBeGreaterThan(whisperZero);
  });

  it('reflects upstream #2876 updates on Igniferis and Atsak\'s Sight in poe2-uniques.json', () => {
    const uniques = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8')) as {
      uniques: Array<{ en: string; e: string[] }>;
    };
    const igniferis = uniques.uniques.find(u => u.en === 'Igniferis');
    const atsak = uniques.uniques.find(u => u.en === "Atsak's Sight");
    expect(igniferis?.e.join('\n')).toContain('every 0.5 Life Recovery per second from Regeneration');
    expect(atsak?.e).toContain('Ambushing Hits inflict Poison');
    expect(atsak?.e).not.toContain('Critical Hits Poison the enemy');
  });

  it('grants each Barbs tier and keeps Stomping Ground free of the former Strength scaling', () => {
    for (const suffix of ['', 'Two', 'Three']) {
      const [effect] = resolvePoe2SupportGrantedEffects(gem('barbssupport' + suffix.toLowerCase()), lookup);
      expect(effect!.altIds).toContain('TriggeredBarbsPlayer' + suffix);
      expect(effect!.skillData).toMatchObject({ thorns: true, triggeredOnHitBySupportedSkill: true });
      expect(database(effect!.compiledMods!).sum('BASE', 'DoubleDamageChance')).toBe(suffix === 'Three' ? 100 : 0);
    }
    const [wave] = resolvePoe2SupportGrantedEffects(gem('stompinggroundsupport'), lookup);
    expect(wave!.altIds).toContain('StompingGroundShockwavePlayer');
    expect(wave!.attackDamageMultiplierPct).toBe(156);
    expect(wave!.compiledMods).toEqual([]);
    expect(wave!.skillData?.PhysicalMin).toBeUndefined();
    expect(wave!.skillData?.PhysicalMax).toBeUndefined();
  });
});
