import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type GemInstance, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';

beforeAll(registerOracleData);
const lookup = (id: string) => getGemById('poe2', id);
const inst = (gemId: string, extra: Partial<GemInstance> = {}): GemInstance => ({
  gemId, instanceId: gemId, level: 20, quality: 0, enabled: true, ...extra,
});
const group = (gems: GemInstance[]): SkillGroup => ({ id: 'main', label: 'Main', enabled: true, gems });

describe('PoB2 Sync #37 support-granted effects', () => {
  it.each([
    ['poe2_impendingdoomsupport', 'DoomBlastPlayer', 0.15, [304, 565], [4655, 8645]],
    ['poe2_imminentdoomsupport', 'DoomBlastPlayerTwo', 0, [325, 604], [5681, 10551]],
  ] as const)('derives %s as a Curse-granted Chaos spell with all 40 levels', (id, effect, cooldown, level20, level40) => {
    const support = lookup(id)!;
    expect(support.additionalGrantedEffectIds).toContain(effect);
    expect(support.requireSkillTypes).toEqual(['AppliesCurse']);
    const [def] = resolvePoe2SupportGrantedEffects(support, lookup);
    expect(def).toMatchObject({
      name: { en: 'Doom Blast', zh: '末日爆裂', zhTw: '末日爆裂' },
      castTime: 1, cooldown, baseCritChance: 7,
      baseDamage: { Chaos: [...level20] },
    });
    expect(def!.supportContext).toBeUndefined();
    expect(def!.modFlags & ModFlag.Spell).not.toBe(0);
    expect(def!.modFlags & ModFlag.Attack).toBe(0);
    expect(def!.skillTypes).toContain('SkillGrantedBySupport');
    expect(def!.skillTypes?.includes('Cooldown')).toBe(cooldown > 0);
    expect(Object.keys(def!.levelScaling!)).toHaveLength(40);
    expect(def!.levelScaling![1]!.baseDamage).toEqual({ Chaos: [10, 18] });
    expect(def!.levelScaling![40]!.baseDamage).toEqual({ Chaos: [...level40] });
    const entries = enumerateGroupActiveSkills('poe2', group([inst('poe2_despair'), inst(id)]), lookup);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.supportedBy).toEqual([id]);
    expect(entries[1]!.def.altIds).toContain(effect);
    const unrelated = enumerateGroupActiveSkills('poe2', group([inst('poe2_spark'), inst(id)]), lookup);
    expect(unrelated[0]!.supportedBy).toBeUndefined();
  });

  it.each(['poe2_impendingdoomsupport', 'poe2_imminentdoomsupport'])('%s inherits Despair levels before corruption', supportId => {
    for (const [level, corruptLevel, inherited] of [[21, 1, 20], [19, -1, 20], [2, 1, 1], [1, 2, 1]]) {
      const parent = inst('poe2_despair', { level, corruptLevel });
      const entries = enumerateGroupActiveSkills('poe2', group([parent, inst(supportId)]), lookup);
      expect(entries[0]!.inst).toBe(parent);
      expect(entries[0]!.inst.level).toBe(level);
      expect(entries[0]!.inst.corruptLevel).toBe(corruptLevel);
      expect(entries[1]!.inst.level).toBe(inherited);
      expect(entries[1]!.inst.corruptLevel).toBe(0);
    }
  });

  it.each([['poe2_impendingdoomsupport', 1], ['poe2_imminentdoomsupport', -1]] as const)(
    'imports corruption and calculates the derived %s without changing Despair', (supportId, corruptLevel) => {
      const build = createEmptyBuild('poe2');
      build.skills = [group([inst('poe2_despair', { level: 20 + corruptLevel, corruptLevel }), inst(supportId)])];
      build.mainSkillGroupId = 'main';
      build.skills[0]!.mainActiveSkillIndex = 2;
      const imported = xmlToBuild(buildToPobXml(build));
      const parent = imported.skills[0]!.gems[0]!;
      expect(parent).toMatchObject({ level: 20 + corruptLevel, corruptLevel });
      const derived = enumerateGroupActiveSkills('poe2', imported.skills[0]!, lookup)[1]!;
      expect(derived.inst.level).toBe(20);
      const output = calculateBuild(imported).offence;
      expect(output.mainSkillName).toEqual({ en: 'Doom Blast', zh: '末日爆裂', zhTw: '末日爆裂' });
      expect(output.averageHit).toBeGreaterThan(0);
      expect(output.damageByType.Chaos.average).toBeGreaterThan(0);
      expect(parent).toMatchObject({ level: 20 + corruptLevel, corruptLevel });
    },
  );

  it.each([
    ['poe2_impendingdoomsupport', 'poe2_despair'],
    ['poe2_manaflaresupport', 'poe2_spark'],
  ])('preserves non-corruption bonuses for %s', (supportId, parentId) => {
    const granting = lookup(supportId)!;
    const entries = enumerateGroupActiveSkills('poe2', group([
      inst(parentId, { level: 21, corruptLevel: 1 }),
      inst(granting.id, { corruptLevel: 1 }),
    ]), lookup, (_def, gem) => gem.level + 3);
    const derived = entries.filter(e => e.supportInstanceId);
    expect(derived.length).toBeGreaterThan(0);
    for (const entry of derived) {
      expect(entry.inst.level).toBe(23);
      expect(entry.inst.corruptLevel).toBe(0);
    }
  });

  it.each([[21, 1, 20], [19, -1, 20], [1, 2, 1]])('clamps standalone inheritance from support level %s and corruption %s', (level, corruptLevel, expected) => {
    const [derived] = enumerateGroupActiveSkills('poe2', group([
      inst('poe2_impendingdoomsupport', { level, corruptLevel }),
    ]), lookup);
    expect(derived!.inst.level).toBe(expected);
    expect(derived!.inst.corruptLevel).toBe(0);
  });
});

describe('Twister fixed periodic hit rate', () => {
  it('hits once per second while keeping Whirlwind and recent-hit conditions', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_twister_whirlwind_and_recent_hits')!.xml);
    build.config.enemyEvasion = 0;
    expect(lookup('poe2_twister')!.skillData).toMatchObject({
      BaseMultiplier: 1.71, attackSpeedMultiplier: -20, duration: 3, radius: 5, hitTimeOverride: 1,
    });
    const baseline = calculateBuild(build).offence;
    expect(baseline.averageHit).toBeGreaterThan(0);
    expect(baseline.hitDps).toBeCloseTo(baseline.averageHit, 1);
    build.config.rawInputs!.whirlwindBuffFire = false;
    const withoutWhirlwind = calculateBuild(build).offence;
    expect(baseline.averageHit).toBeGreaterThan(withoutWhirlwind.averageHit);
    expect(withoutWhirlwind.hitDps).toBeCloseTo(withoutWhirlwind.averageHit, 1);
    build.config.rawInputs!.conditionEnemyIgnited = true;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
    build.config.rawInputs!.conditionHitMeleeRecently = false;
    expect(calculateBuild(build).offence.averageHit).toBeLessThan(baseline.averageHit);
  });
});
