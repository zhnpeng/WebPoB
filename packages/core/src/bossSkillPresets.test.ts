import { describe, expect, it } from 'vitest';
import {
  BOSS_SKILL_PRESETS,
  buildEnemyHitConfigPatchFromPreset,
  clearEnemyHitPresetOnEnemyTypeChange,
  evaluateUpstreamPoe1BossSkill,
  findBossSkillPreset,
  getBossPresetGroupsForGame,
  getBossSkillPresetsForGame,
  poe1MonsterPhysConversionMult,
  reconcileBossPresetRawInputs,
  resolveActiveDesktopPoe1BossSkill,
  resolveBossSkillPresetFromUpstreamName,
  resolveDesktopBossSkillDisplayDamage,
  resolveEffectivePoe1DesktopEnemyLevel,
  resolvePresetDamageForRollMode,
  SURVIVE_LAB_RAW_INPUT_KEYS,
} from './bossSkillPresets.js';

describe('bossSkillPresets & Survive Lab contract', () => {
  it('provides unique preset IDs, valid min<=avg<=max damage ranges, and pure Chinese zh/zhTw copy', () => {
    const seen = new Set<string>();
    for (const preset of BOSS_SKILL_PRESETS) {
      expect(seen.has(preset.id), `duplicate preset id: ${preset.id}`).toBe(false);
      seen.add(preset.id);

      // No multi-letter English leakage in zh / zhTw copy (enforced by defenceSidebarConfig.test.ts)
      for (const field of [preset.name, preset.bossName, preset.summary]) {
        if (!field) continue;
        expect(field.zh, `${preset.id} zh`).not.toMatch(/[a-z]{2,}|\[\w+\|/i);
        if (field.zhTw) {
          expect(field.zhTw, `${preset.id} zhTw`).not.toMatch(/[a-z]{2,}|\[\w+\|/i);
        }
      }

      if (preset.damageRange) {
        const minDmg = resolvePresetDamageForRollMode(preset, 'Min');
        const avgDmg = resolvePresetDamageForRollMode(preset, 'Average');
        const maxDmg = resolvePresetDamageForRollMode(preset, 'Max');
        for (const dt of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          expect(minDmg[dt], `${preset.id} ${dt} min<=avg`).toBeLessThanOrEqual(avgDmg[dt]);
          expect(avgDmg[dt], `${preset.id} ${dt} avg<=max`).toBeLessThanOrEqual(maxDmg[dt]);
        }
      }
    }
  });

  it('groups PoE 1 and PoE 2 presets by boss with Normal and Uber variants', () => {
    const poe1Groups = getBossPresetGroupsForGame('poe1');
    const poe2Groups = getBossPresetGroupsForGame('poe2');
    expect(poe1Groups.length).toBeGreaterThanOrEqual(6);
    expect(poe2Groups.length).toBeGreaterThanOrEqual(4);
    expect(poe1Groups.find((g) => g.bossId === 'shaper')?.normalPresets.length).toBeGreaterThanOrEqual(2);
    expect(poe1Groups.find((g) => g.bossId === 'shaper')?.uberPresets.length).toBeGreaterThanOrEqual(2);
    expect(poe2Groups.find((g) => g.bossId === 'poe2_arbiter')?.allPresets.length).toBeGreaterThanOrEqual(3);
    expect(getBossSkillPresetsForGame('poe1')[0]?.id).toBe('shaper_slam');
  });

  it('clears Survive Lab controls on Reset while preserving unrelated rawInputs', () => {
    const raw: Record<string, string | number | boolean> = {
      unrelatedFlag: true,
      ...Object.fromEntries(SURVIVE_LAB_RAW_INPUT_KEYS.map((k) => [k, 1])),
    };
    const shaper = buildEnemyHitConfigPatchFromPreset(raw, findBossSkillPreset('poe1', 'shaper_ball')!, {
      enemyLevel: 84,
      enemyIsBoss: 'Pinnacle',
    });
    expect(shaper.rawInputs?.enemyHitCount).toBe(1);
    const reset = buildEnemyHitConfigPatchFromPreset(shaper.rawInputs, null);
    expect(reset).toEqual({
      enemyLevel: 84,
      enemyIsBoss: 'Pinnacle',
      rawInputs: { unrelatedFlag: true },
    });
  });

  it('preserves imported Uber enemyIsBoss flags when resetting stress-only or custom-hit controls without a preset', () => {
    const importedUberRaw: Record<string, string | number | boolean> = {
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      simMapMinusMaxRes: 12,
      simPlayerShocked: true,
      simPlayerShockVal: 30,
      enemyHitCount: 3,
    };
    const reset = buildEnemyHitConfigPatchFromPreset(importedUberRaw, null);
    expect(reset).toEqual({
      rawInputs: {
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
      },
    });
  });

  it('aligns PoE 1 boss skill penetrations strictly with upstream PoB BossSkills.lua and strips legacy fabricated preset penetration', () => {
    // Issue #69: Maven Memory Game (both Normal and Uber) has 0% elemental penetration in PoB1
    expect(findBossSkillPreset('poe1', 'maven_memory_game')?.penetration).toBeUndefined();
    expect(findBossSkillPreset('poe1', 'uber_maven_memory_game')?.penetration).toBeUndefined();
    expect(findBossSkillPreset('poe1', 'maven_fireball')?.penetration).toBeUndefined();
    expect(findBossSkillPreset('poe1', 'uber_maven_fireball')?.penetration).toEqual({ Fire: 30 });
    expect(findBossSkillPreset('poe1', 'atziri_flameblast')?.penetration).toEqual({ Fire: 8 });
    expect(findBossSkillPreset('poe1', 'uber_atziri_flameblast')?.penetration).toEqual({ Fire: 10 });
    expect(findBossSkillPreset('poe1', 'shaper_ball')?.penetration).toEqual({ Cold: 25 });
    expect(findBossSkillPreset('poe1', 'uber_shaper_ball')?.penetration).toEqual({ Cold: 40 });
    expect(findBossSkillPreset('poe1', 'uber_exarch_ball')?.penetration).toBeUndefined();
    expect(findBossSkillPreset('poe1', 'eater_beam')?.penetration).toBeUndefined();
    expect(findBossSkillPreset('poe1', 'uber_eater_beam')?.penetration).toBeUndefined();

    // Reconciling legacy v0.9.87 uber_maven_memory_game rawInputs clears fabricated 15% pen while leaving custom hits intact
    const legacyRaw = {
      bossSkillPreset: 'uber_maven_memory_game',
      enemyDamageType: 'Spell',
      enemyFireDamage: 34000,
      enemyColdDamage: 34000,
      enemyLightningDamage: 34000,
      enemyFirePen: 15,
      enemyColdPen: 15,
      enemyLightningPen: 15,
    };
    expect(reconcileBossPresetRawInputs('poe1', legacyRaw)).toEqual({
      bossSkillPreset: 'uber_maven_memory_game',
      enemyDamageType: 'Spell',
      enemyFireDamage: 34000,
      enemyColdDamage: 34000,
      enemyLightningDamage: 34000,
    });
    const customRaw = { bossSkillPreset: 'custom', enemyFireDamage: 34000, enemyFirePen: 15 };
    expect(reconcileBossPresetRawInputs('poe1', customRaw)).toEqual(customRaw);

    // Upstream Desktop PoB presetBossSkills mapping & exact placeholder math
    expect(resolveBossSkillPresetFromUpstreamName('Maven Memory Game', 'Uber')?.id).toBe('uber_maven_memory_game');
    expect(resolveBossSkillPresetFromUpstreamName('Maven Memory Game', 'Pinnacle')?.id).toBe('maven_memory_game');
    expect(resolveBossSkillPresetFromUpstreamName('Atziri Flameblast', 'Pinnacle')?.id).toBe('uber_atziri_flameblast');
    expect(resolveBossSkillPresetFromUpstreamName('Atziri Flameblast', 'Boss')?.id).toBe('atziri_flameblast');

    const uberMemory = evaluateUpstreamPoe1BossSkill('Maven Memory Game', { enemyLevel: 85, enemyIsBoss: 'Uber' })!;
    expect(uberMemory.placeholderDamage.Physical).toBe(30615);
    expect(uberMemory.placeholderPenetration).toEqual({ PhysicalOverwhelm: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 });
    expect(uberMemory.flags).toEqual({
      cannotBeBlocked: true, cannotBeDodged: true, cannotBeEvaded: false, cannotBeSuppressed: true,
    });
    expect(uberMemory.skillPhysConversions).toEqual({ Cold: 100, Fire: 100, Lightning: 100 });
    expect(poe1MonsterPhysConversionMult(85)).toBe(4);

    const uberFireball = evaluateUpstreamPoe1BossSkill('Maven Fireball', { enemyLevel: 85, enemyIsBoss: 'Uber' })!;
    expect(uberFireball.placeholderDamage.Fire).toBe(35349);
    expect(uberFireball.placeholderPenetration.Fire).toBe(30);

    const pinnacleAtziri = evaluateUpstreamPoe1BossSkill('Atziri Flameblast', { enemyLevel: 83, enemyIsBoss: 'Pinnacle' })!;
    expect(pinnacleAtziri.isUber).toBe(true);
    expect(pinnacleAtziri.placeholderPenetration.Fire).toBe(10);
    expect(pinnacleAtziri.enemyDamageIncPct).toBe(60);

    const sirus = evaluateUpstreamPoe1BossSkill('Sirus Meteor', { enemyLevel: 85, enemyIsBoss: 'Uber' })!;
    expect(sirus.placeholderDamage.Physical).toBe(49866);
    expect(sirus.placeholderDamage.Cold).toBe(0);
    expect(sirus.flags).toEqual({
      cannotBeBlocked: false, cannotBeDodged: false, cannotBeEvaded: false, cannotBeSuppressed: false,
    });
    expect(findBossSkillPreset('poe1', 'shaper_slam')?.critChance).toBe(0);

    // Changing Enemy Type clears preset-owned inputs & saved tier while preserving explicit custom values
    const shaperPatch = buildEnemyHitConfigPatchFromPreset({ unrelated: 1 }, findBossSkillPreset('poe1', 'shaper_ball')!, {
      enemyLevel: 84, enemyIsBoss: 'Pinnacle',
    });
    expect(clearEnemyHitPresetOnEnemyTypeChange('poe1', shaperPatch.rawInputs)).toEqual({ unrelated: 1 });
    expect(clearEnemyHitPresetOnEnemyTypeChange('poe1', {
      bossSkillPreset: 'custom', enemyFireDamage: 12000, enemyFirePen: 15,
      enemyIsBoss: 'Uber', __enemyIsUber: true, _prePresetEnemyIsBoss: 'Pinnacle',
    })).toEqual({
      bossSkillPreset: 'custom', enemyFireDamage: 12000, enemyFirePen: 15,
    });
    expect(clearEnemyHitPresetOnEnemyTypeChange('poe1', {
      presetBossSkills: 'Shaper Ball', enemyDamageRollRange: 70, enemyDamageType: 'SpellProjectile',
      enemyIsBoss: 'Uber', __enemyIsUber: true, unrelated: 1,
    })).toEqual({ unrelated: 1 });
    expect(clearEnemyHitPresetOnEnemyTypeChange('poe1', {
      presetBossSkills: 'Shaper Ball', enemyDamageRollRange: 70,
      enemyFireDamage: 12000, enemyFirePen: 15, enemyIsBoss: 'Uber', __enemyIsUber: true,
    })).toEqual({ enemyFireDamage: 12000, enemyFirePen: 15 });

    // Effective PoE 1 Desktop enemyLevel resolution (MaxEnemyLevel = 85, positive input > tier placeholder > charLevel)
    expect(resolveEffectivePoe1DesktopEnemyLevel(undefined, 'Boss', 100)).toBe(85);
    expect(resolveEffectivePoe1DesktopEnemyLevel(undefined, 'None', 100)).toBe(85);
    expect(resolveEffectivePoe1DesktopEnemyLevel(undefined, 'Pinnacle', 100)).toBe(84);
    expect(resolveEffectivePoe1DesktopEnemyLevel(undefined, 'Uber', 100)).toBe(85);
    expect(resolveEffectivePoe1DesktopEnemyLevel(100, 'Uber', 100)).toBe(85);
    expect(resolveEffectivePoe1DesktopEnemyLevel(0, 'Uber', 100)).toBe(85);
    expect(resolveEffectivePoe1DesktopEnemyLevel(0, 'Pinnacle', 100)).toBe(84);
    expect(resolveEffectivePoe1DesktopEnemyLevel(-5, 'Guardian', 78)).toBe(78);

    const uberShaper = resolveActiveDesktopPoe1BossSkill('poe1', {
      enemyLevel: 85, enemyIsBoss: 'Pinnacle', rawInputs: { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Uber' },
    }, 100)!;
    expect(uberShaper.damageType).toBe('SpellProjectile');
    expect(resolveDesktopBossSkillDisplayDamage(uberShaper, undefined)).toEqual({
      Physical: 0, Fire: 0, Cold: 13584, Lightning: 0, Chaos: 0,
    });
    const bossShaperLv100 = resolveActiveDesktopPoe1BossSkill('poe1', {
      enemyLevel: 0, enemyIsBoss: 'Guardian', rawInputs: { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Boss' },
    }, 100)!;
    expect(bossShaperLv100.effectiveLevel).toBe(85);
    expect(bossShaperLv100.convertedDamage.Cold).toBe(13584);

    const uberExarchEdited = resolveActiveDesktopPoe1BossSkill('poe1', {
      enemyLevel: 85, enemyIsBoss: 'Pinnacle',
      rawInputs: { presetBossSkills: 'Exarch Ball', enemyIsBoss: 'Uber', enemyFireDamage: 15 },
    }, 100)!;
    expect(resolveDesktopBossSkillDisplayDamage(uberExarchEdited, { enemyFireDamage: 15 }).Fire).toBe(15);

    for (const dotName of ['Shaper Beam', 'Cortex Ground Degen'] as const) {
      const dotSkill = resolveActiveDesktopPoe1BossSkill('poe1', {
        enemyLevel: 85, enemyIsBoss: 'Pinnacle', rawInputs: { presetBossSkills: dotName, enemyIsBoss: 'Uber' },
      }, 100)!;
      expect(dotSkill.damageType).toBe('DamageOverTime');
      expect(resolveDesktopBossSkillDisplayDamage(dotSkill, { enemyFireDamage: 999 })).toEqual({
        Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0,
      });
    }
  });
});
