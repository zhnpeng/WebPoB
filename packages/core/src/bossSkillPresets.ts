import type { BuildConfig, EnemyDamageCategory, GameId, LocalizedText } from './types.js';

export interface BossSkillPreset {
  id: string;
  game: GameId;
  name: LocalizedText;
  bossName: LocalizedText;
  isUber?: boolean;
  enemyLevel: number;
  enemyIsBoss: BuildConfig['enemyIsBoss'];
  enemyDamageType: EnemyDamageCategory;
  damage: {
    Physical: number;
    Fire: number;
    Cold: number;
    Lightning: number;
    Chaos: number;
  };
  penetration?: {
    PhysicalOverwhelm?: number;
    Fire?: number;
    Cold?: number;
    Lightning?: number;
    Chaos?: number;
  };
}

export const ENEMY_HIT_RAW_INPUT_KEYS = [
  'bossSkillPreset',
  'enemyDamageType',
  'enemyPhysicalDamage',
  'enemyFireDamage',
  'enemyColdDamage',
  'enemyLightningDamage',
  'enemyChaosDamage',
  'enemyPhysicalOverwhelm',
  'enemyFirePen',
  'enemyColdPen',
  'enemyLightningPen',
  'enemyChaosPen',
] as const;

export const INTERNAL_PRESET_SAVED_KEYS = [
  '_prePresetEnemyLevel',
  '_prePresetEnemyIsBoss',
  '_prePresetRawEnemyIsBoss',
] as const;

export const BOSS_SKILL_PRESETS: readonly BossSkillPreset[] = [
  // ── Path of Exile 1 Iconic Boss Skills (aligned with standard endgame hit profiles) ──
  {
    id: 'shaper_slam',
    game: 'poe1',
    name: { en: 'Shaper Slam', zh: '塑界者猛击', zhTw: '塑界者猛擊' },
    bossName: { en: 'The Shaper', zh: '塑界者', zhTw: '塑界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 16120, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
  },
  {
    id: 'uber_shaper_slam',
    game: 'poe1',
    name: { en: 'Uber Shaper Slam', zh: '终极塑界者猛击', zhTw: '終極塑界者猛擊' },
    bossName: { en: 'Uber Shaper', zh: '终极塑界者', zhTw: '終極塑界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 27404, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
  },
  {
    id: 'shaper_ball',
    game: 'poe1',
    name: { en: 'Shaper Ball', zh: '塑界者冰球', zhTw: '塑界者冰球' },
    bossName: { en: 'The Shaper', zh: '塑界者', zhTw: '塑界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 0, Cold: 8686, Lightning: 0, Chaos: 0 },
    penetration: { Cold: 25 },
  },
  {
    id: 'uber_shaper_ball',
    game: 'poe1',
    name: { en: 'Uber Shaper Ball', zh: '终极塑界者冰球', zhTw: '終極塑界者冰球' },
    bossName: { en: 'Uber Shaper', zh: '终极塑界者', zhTw: '終極塑界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 0, Cold: 14766, Lightning: 0, Chaos: 0 },
    penetration: { Cold: 40 },
  },
  {
    id: 'atziri_flameblast',
    game: 'poe1',
    name: { en: 'Atziri Flameblast', zh: '阿兹里烈焰爆破', zhTw: '阿茲里烈焰爆破' },
    bossName: { en: 'Atziri', zh: '阿兹里', zhTw: '阿茲里' },
    enemyLevel: 80,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 13572, Cold: 0, Lightning: 0, Chaos: 0 },
    penetration: { Fire: 10 },
  },
  {
    id: 'sirus_meteor',
    game: 'poe1',
    name: { en: 'Sirus Meteor', zh: '希鲁斯陨石', zhTw: '希魯斯隕石' },
    bossName: { en: 'Sirus', zh: '希鲁斯', zhTw: '希魯斯' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 6851, Fire: 6851, Cold: 6851, Lightning: 6851, Chaos: 6851 },
  },
  {
    id: 'exarch_ball',
    game: 'poe1',
    name: { en: 'Searing Exarch Ball', zh: '炽灼圣王火球', zhTw: '熾灼聖王火球' },
    bossName: { en: 'The Searing Exarch', zh: '炽灼圣王', zhTw: '熾灼聖王' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 10800, Cold: 0, Lightning: 0, Chaos: 0 },
  },
  {
    id: 'eater_beam',
    game: 'poe1',
    name: { en: 'Eater of Worlds Beam', zh: '灭界者射线', zhTw: '滅界者射線' },
    bossName: { en: 'The Eater of Worlds', zh: '灭界者', zhTw: '滅界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 14200, Chaos: 0 },
    penetration: { Lightning: 20 },
  },
  {
    id: 'maven_memory_game',
    game: 'poe1',
    name: { en: 'Maven Memory Game', zh: '释界记忆游戏', zhTw: '釋界記憶遊戲' },
    bossName: { en: 'The Maven', zh: '释界', zhTw: '釋界' },
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 20000, Cold: 20000, Lightning: 20000, Chaos: 0 },
  },

  // ── Path of Exile 2 Representative Endgame Hit Presets ──
  {
    id: 'poe2_t15_rare_slam',
    game: 'poe2',
    name: { en: 'T15 Map Heavy Slam', zh: 'T15 地图重击', zhTw: 'T15 地圖重擊' },
    bossName: { en: 'T15 Rare / Boss', zh: 'T15 稀有 / 首领', zhTw: 'T15 稀有 / 首領' },
    enemyLevel: 79,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Melee',
    damage: { Physical: 3200, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
  },
  {
    id: 'poe2_pinnacle_slam',
    game: 'poe2',
    name: { en: 'Pinnacle Heavy Slam', zh: '巅峰首领重击', zhTw: '巔峰首領重擊' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 6500, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
  },
  {
    id: 'poe2_pinnacle_ele_nova',
    game: 'poe2',
    name: { en: 'Pinnacle Elemental Nova', zh: '巅峰首领元素新星', zhTw: '巔峰首領元素新星' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 4500, Cold: 4500, Lightning: 4500, Chaos: 0 },
  },
  {
    id: 'poe2_pinnacle_chaos_blast',
    game: 'poe2',
    name: { en: 'Pinnacle Chaos Blast', zh: '巅峰首领混沌爆破', zhTw: '巔峰首領混沌爆破' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 3800 },
  },
];

export function getBossSkillPresetsForGame(game: GameId): BossSkillPreset[] {
  return BOSS_SKILL_PRESETS.filter((preset) => preset.game === game);
}

export function findBossSkillPreset(game: GameId, id?: string): BossSkillPreset | undefined {
  if (!id || id === 'default' || id === 'custom') return undefined;
  return BOSS_SKILL_PRESETS.find((preset) => preset.game === game && preset.id === id);
}

export function buildEnemyHitConfigPatchFromPreset(
  currentRawInputs: Record<string, string | number | boolean> | undefined,
  preset: BossSkillPreset | null,
  currentEnemy?: Partial<Pick<BuildConfig, 'enemyLevel' | 'enemyIsBoss'>>,
): Pick<BuildConfig, 'rawInputs'> & Partial<Pick<BuildConfig, 'enemyLevel' | 'enemyIsBoss'>> {
  const prevRaw = currentRawInputs ?? {};
  const nextRaw: Record<string, string | number | boolean> = { ...prevRaw };
  for (const key of ENEMY_HIT_RAW_INPUT_KEYS) {
    delete nextRaw[key];
  }
  const hasSnapshot =
    prevRaw._prePresetEnemyLevel !== undefined ||
    prevRaw._prePresetEnemyIsBoss !== undefined ||
    prevRaw._prePresetRawEnemyIsBoss !== undefined;

  if (!preset) {
    const restored: Pick<BuildConfig, 'rawInputs'> & Partial<Pick<BuildConfig, 'enemyLevel' | 'enemyIsBoss'>> = {
      rawInputs: nextRaw,
    };
    const savedLevel = prevRaw._prePresetEnemyLevel;
    if (typeof savedLevel === 'number' && Number.isFinite(savedLevel)) {
      restored.enemyLevel = savedLevel;
    }
    const savedBoss = prevRaw._prePresetEnemyIsBoss;
    if (savedBoss === 'None' || savedBoss === 'Guardian' || savedBoss === 'Pinnacle') {
      restored.enemyIsBoss = savedBoss;
    }
    if (prevRaw._prePresetRawEnemyIsBoss !== undefined) {
      if (prevRaw._prePresetRawEnemyIsBoss === '') {
        delete nextRaw.enemyIsBoss;
        delete nextRaw.__enemyIsUber;
      } else {
        nextRaw.enemyIsBoss = prevRaw._prePresetRawEnemyIsBoss;
        if (prevRaw._prePresetRawEnemyIsBoss === 'Uber') nextRaw.__enemyIsUber = true;
        else delete nextRaw.__enemyIsUber;
      }
    } else if (prevRaw.bossSkillPreset !== undefined || prevRaw.enemyIsBoss === 'Uber') {
      delete nextRaw.enemyIsBoss;
      delete nextRaw.__enemyIsUber;
    }
    for (const key of INTERNAL_PRESET_SAVED_KEYS) {
      delete nextRaw[key];
    }
    return restored;
  }

  if (!hasSnapshot) {
    if (currentEnemy?.enemyLevel !== undefined) {
      nextRaw._prePresetEnemyLevel = currentEnemy.enemyLevel;
    }
    if (currentEnemy?.enemyIsBoss !== undefined) {
      nextRaw._prePresetEnemyIsBoss = currentEnemy.enemyIsBoss;
    }
    if (typeof prevRaw.enemyIsBoss === 'string' && prevRaw.enemyIsBoss !== '') {
      nextRaw._prePresetRawEnemyIsBoss = prevRaw.enemyIsBoss;
    } else if (currentEnemy !== undefined) {
      nextRaw._prePresetRawEnemyIsBoss = '';
    }
  }
  nextRaw.bossSkillPreset = preset.id;
  if (preset.isUber) {
    nextRaw.enemyIsBoss = 'Uber';
    nextRaw.__enemyIsUber = true;
  } else {
    delete nextRaw.enemyIsBoss;
    delete nextRaw.__enemyIsUber;
  }
  nextRaw.enemyDamageType = preset.enemyDamageType;
  nextRaw.enemyPhysicalDamage = preset.damage.Physical;
  nextRaw.enemyFireDamage = preset.damage.Fire;
  nextRaw.enemyColdDamage = preset.damage.Cold;
  nextRaw.enemyLightningDamage = preset.damage.Lightning;
  nextRaw.enemyChaosDamage = preset.damage.Chaos;
  if (preset.penetration?.PhysicalOverwhelm) {
    nextRaw.enemyPhysicalOverwhelm = preset.penetration.PhysicalOverwhelm;
  }
  if (preset.penetration?.Fire) nextRaw.enemyFirePen = preset.penetration.Fire;
  if (preset.penetration?.Cold) nextRaw.enemyColdPen = preset.penetration.Cold;
  if (preset.penetration?.Lightning) nextRaw.enemyLightningPen = preset.penetration.Lightning;
  if (preset.penetration?.Chaos) nextRaw.enemyChaosPen = preset.penetration.Chaos;
  return {
    enemyLevel: preset.enemyLevel,
    enemyIsBoss: preset.enemyIsBoss,
    rawInputs: nextRaw,
  };
}
