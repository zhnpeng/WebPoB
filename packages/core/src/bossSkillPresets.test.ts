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
  resolveUpstreamPoe1SkillForPresetId,
  SURVIVE_LAB_RAW_INPUT_KEYS,
  UPSTREAM_POB1_BOSS_SKILLS,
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

    // R14-P2-1: Real cleared Desktop PoB 1 SaveDB configs (where ConfigTab:Save omits default `presetBossSkills="None"`
    // and `enemyDamageType="Average"`) drop stale `bossSkillPreset` tags across both converting and non-converting
    // mapped presets, as well as Uber->Pinnacle tier switches where Desktop omits default `enemyIsBoss="Pinnacle"`,
    // while keeping untouched Desktop saves and historical v0.9.88 native presets intact.
    for (const [id, phys] of [
      ['uber_maven_memory_game', 30615],
      ['maven_memory_game', 28923],
      ['uber_sirus_meteor', 49866],
      ['sirus_meteor', 31261],
    ] as const) {
      const clearedRaw = {
        bossSkillPreset: id,
        enemyIsBoss: id.startsWith('uber_') ? 'Uber' : 'Pinnacle',
        enemyPhysicalDamage: phys,
        enemyFireDamage: 0,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
      };
      expect(reconcileBossPresetRawInputs('poe1', clearedRaw, { desktopConfigSave: true })).not.toHaveProperty('bossSkillPreset');
      expect(reconcileBossPresetRawInputs('poe1', clearedRaw)).not.toHaveProperty('bossSkillPreset');
    }
    for (const [id, dmgKey, dmgVal] of [
      ['uber_shaper_slam', 'enemyPhysicalDamage', 27404],
      ['uber_exarch_ball', 'enemyFireDamage', 17280],
      ['uber_atziri_flameblast', 'enemyFireDamage', 24430],
      ['uber_maven_fireball', 'enemyFireDamage', 35349],
    ] as const) {
      const clearedNonConv = {
        bossSkillPreset: id,
        enemyIsBoss: 'Uber',
        enemyPhysicalDamage: 0,
        enemyFireDamage: 0,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
        [dmgKey]: dmgVal,
      };
      expect(reconcileBossPresetRawInputs('poe1', clearedNonConv, { desktopConfigSave: true })).not.toHaveProperty('bossSkillPreset');
      expect(reconcileBossPresetRawInputs('poe1', { ...clearedNonConv, enemyDamageType: 'Average' })).not.toHaveProperty('bossSkillPreset');
    }
    // Uber -> Pinnacle tier edit in Desktop SaveDB omits default `enemyIsBoss="Pinnacle"`
    expect(
      reconcileBossPresetRawInputs(
        'poe1',
        {
          bossSkillPreset: 'uber_maven_memory_game',
          presetBossSkills: 'Maven Memory Game',
          enemyDamageType: 'Spell',
          enemyPhysicalDamage: 30615,
          enemyFireDamage: 0,
          enemyColdDamage: 0,
          enemyLightningDamage: 0,
          enemyChaosDamage: 0,
        },
        { desktopConfigSave: true },
      ),
    ).toMatchObject({ presetBossSkills: 'Maven Memory Game' });
    expect(
      reconcileBossPresetRawInputs(
        'poe1',
        {
          bossSkillPreset: 'uber_maven_memory_game',
          presetBossSkills: 'Maven Memory Game',
          enemyDamageType: 'Spell',
          enemyPhysicalDamage: 30615,
        },
        { desktopConfigSave: true },
      ),
    ).not.toHaveProperty('bossSkillPreset');
    // R15-P2-1: Uber Atziri (`earlierUber: true`) edited to Pinnacle in Desktop SaveDB also drops `uber_atziri_flameblast`
    // so player offence keeps Pinnacle tier instead of reapplying Uber's 70% less damage taken on re-export.
    const atziriPinnacleEdit = reconcileBossPresetRawInputs(
      'poe1',
      {
        bossSkillPreset: 'uber_atziri_flameblast',
        presetBossSkills: 'Atziri Flameblast',
        enemyLevel: 83,
        enemyDamageType: 'Spell',
        enemyPhysicalDamage: 0,
        enemyFireDamage: 24430,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
        enemyFirePen: 10,
      },
      { desktopConfigSave: true },
    );
    expect(atziriPinnacleEdit).not.toHaveProperty('bossSkillPreset');
    expect(atziriPinnacleEdit).toMatchObject({
      presetBossSkills: 'Atziri Flameblast',
      enemyFireDamage: 24430,
      enemyFirePen: 10,
    });
  });

  it('enforces zero unverified penetration/overwhelm on all reference-profile presets and exact upstream parity on pob-upstream presets', () => {
    const upstreamPresets = BOSS_SKILL_PRESETS.filter((preset) => preset.dataSource === 'pob-upstream');
    const referencePresets = BOSS_SKILL_PRESETS.filter((preset) => preset.dataSource === 'reference-profile');
    expect(upstreamPresets.length).toBe(16);
    expect(referencePresets.length).toBe(26);
    expect(upstreamPresets.length + referencePresets.length).toBe(BOSS_SKILL_PRESETS.length);

    const penetratingIds: string[] = [];
    for (const preset of upstreamPresets) {
      expect(preset.game, preset.id).toBe('poe1');
      const mapped = resolveUpstreamPoe1SkillForPresetId(preset.id);
      expect(mapped, `${preset.id} must map to UPSTREAM_POB1_BOSS_SKILL_PRESET_MAP`).toBeDefined();
      const def = UPSTREAM_POB1_BOSS_SKILLS[mapped!.upstreamName];
      expect(def, `${preset.id} upstream def`).toBeDefined();
      const expectedPen: Record<string, number> = {};
      for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const val =
          mapped!.isUber && def!.uberDamagePenetrations?.[dt] !== undefined
            ? def!.uberDamagePenetrations[dt]!
            : (def!.damagePenetrations?.[dt] ?? 0);
        if (val > 0) expectedPen[dt] = val;
      }
      if (Object.keys(expectedPen).length > 0) {
        expect(preset.penetration, `${preset.id} upstream penetration`).toEqual(expectedPen);
        penetratingIds.push(preset.id);
      } else {
        expect(preset.penetration, `${preset.id} must not add non-upstream penetration`).toBeUndefined();
      }
    }
    expect(penetratingIds.sort()).toEqual([
      'atziri_flameblast',
      'shaper_ball',
      'uber_atziri_flameblast',
      'uber_maven_fireball',
      'uber_shaper_ball',
    ]);

    for (const preset of referencePresets) {
      expect(resolveUpstreamPoe1SkillForPresetId(preset.id), `${preset.id} is not upstream`).toBeUndefined();
      expect(preset.penetration, `${preset.id} must not fabricate penetration or overwhelm`).toBeUndefined();
      for (const text of [preset.summary?.en, preset.summary?.zh, preset.summary?.zhTw]) {
        if (!text) continue;
        expect(text, `${preset.id} summary must not advertise penetration/overwhelm`).not.toMatch(
          /\bpen\b|penetration|overwhelm|穿透|碾压|碾壓|物理压制|物理壓制/i,
        );
      }
    }

    // PoEDB GSCleansingBossLanternExplosion / Uber cannot be blocked, dodged, or suppressed
    for (const id of ['exarch_incineration', 'uber_exarch_incineration'] as const) {
      expect(findBossSkillPreset('poe1', id)).toMatchObject({
        dataSource: 'reference-profile',
        cannotBeBlocked: true,
        cannotBeDodged: true,
        cannotBeSuppressed: true,
      });
    }

    // Legacy reconciliation strips formerly fabricated penetration/overwhelm across all 13 cleaned presets
    const legacyFabricatedCases = [
      ['poe1', 'uber_atziri_storm_call', { enemyLightningPen: 10 }],
      ['poe1', 'uber_sirus_die_beam', { enemyFirePen: 10, enemyColdPen: 10, enemyLightningPen: 10 }],
      ['poe1', 'exarch_incineration', { enemyFirePen: 15 }],
      ['poe1', 'uber_exarch_incineration', { enemyFirePen: 25 }],
      ['poe1', 'uber_eater_hunger_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe1', 'elder_ice_spear', { enemyColdPen: 15 }],
      ['poe1', 'uber_elder_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe2', 'poe2_arbiter_flame_corridor', { enemyFirePen: 15 }],
      ['poe2', 'poe2_uber_arbiter_flame_corridor', { enemyFirePen: 25 }],
      ['poe2', 'poe2_arbiter_orb_barrage', { enemyFirePen: 10 }],
      ['poe2', 'poe2_uber_xesht_hand_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe2', 'poe2_zarokh_temporal_burst', { enemyLightningPen: 15 }],
      ['poe2', 'poe2_olroth_runic_cleave', { enemyColdPen: 15 }],
    ] as const;
    for (const [game, id, stalePen] of legacyFabricatedCases) {
      const preset = findBossSkillPreset(game, id)!;
      const basePatch = buildEnemyHitConfigPatchFromPreset({}, preset);
      const legacyRaw = { ...basePatch.rawInputs, ...stalePen };
      const reconciled = reconcileBossPresetRawInputs(game, legacyRaw)!;
      expect(reconciled.bossSkillPreset, id).toBe(id);
      for (const key of ['enemyPhysicalOverwhelm', 'enemyFirePen', 'enemyColdPen', 'enemyLightningPen', 'enemyChaosPen'] as const) {
        expect(reconciled, `${id} strips ${key}`).not.toHaveProperty(key);
      }
    }
    const customPoe2 = { bossSkillPreset: 'custom', enemyFireDamage: 8200, enemyFirePen: 15 };
    expect(reconcileBossPresetRawInputs('poe2', customPoe2)).toEqual(customPoe2);

    // PoE 2 Desktop SaveDB reconciliation: untouched Desktop save retains native tag; explicit pen/damage/tier edits drop stale native tag
    const arbiterPatch = buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset('poe2', 'poe2_arbiter_flame_corridor')!);
    const untouchedDesktopPoe2 = {
      ...arbiterPatch.rawInputs,
      enemyFirePen: 0,
      enemyColdPen: 0,
      enemyLightningPen: 0,
    };
    expect(reconcileBossPresetRawInputs('poe2', untouchedDesktopPoe2, { desktopConfigSave: true })).toEqual(arbiterPatch.rawInputs);

    const editedPenDesktopPoe2 = {
      ...arbiterPatch.rawInputs,
      enemyFirePen: 15,
    };
    const reconciledEditedPen = reconcileBossPresetRawInputs('poe2', editedPenDesktopPoe2, { desktopConfigSave: true })!;
    expect(reconciledEditedPen).not.toHaveProperty('bossSkillPreset');
    expect(reconciledEditedPen.enemyFirePen).toBe(15);

    const clearedPenDesktopPoe2 = { ...arbiterPatch.rawInputs };
    expect(reconcileBossPresetRawInputs('poe2', clearedPenDesktopPoe2, { desktopConfigSave: true })).not.toHaveProperty('bossSkillPreset');
  });
});
