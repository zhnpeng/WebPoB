import type {
  Build,
  BuildConfig,
  DefenceDamageType,
  EnemyDamageCategory,
  EnemyDamageRollMode,
  GameId,
  Locale,
  LocalizedText,
} from './types.js';

export type BossSkillPresetDataSource = 'pob-upstream' | 'reference-profile';

export interface BossSkillPreset {
  id: string;
  game: GameId;
  /**
   * Provenance of the hit profile:
   * - `'pob-upstream'`: Calibrated directly from upstream PoB `Data/BossSkills.lua`.
   * - `'reference-profile'`: Representative Survive Lab stress-test profile outside upstream `BossSkills.lua` (must not carry unverified penetration or physical overwhelm).
   */
  dataSource: BossSkillPresetDataSource;
  /** Canonical boss grouping key for the Survive Lab Boss selector (e.g. `'shaper'`, `'sirus'`, `'poe2_arbiter'`). */
  bossId?: string;
  name: LocalizedText;
  bossName: LocalizedText;
  isUber?: boolean;
  enemyLevel: number;
  enemyIsBoss: BuildConfig['enemyIsBoss'];
  enemyDamageType: EnemyDamageCategory;
  /** Midpoint / average hit damage per damage type (used when `rollMode === 'Average'`). */
  damage: {
    Physical: number;
    Fire: number;
    Cold: number;
    Lightning: number;
    Chaos: number;
  };
  /** Optional `[min, max]` roll bounds per damage type (used when `rollMode === 'Min'` or `'Max'`). */
  damageRange?: Partial<Record<DefenceDamageType, [number, number]>>;
  penetration?: {
    PhysicalOverwhelm?: number;
    Fire?: number;
    Cold?: number;
    Lightning?: number;
    Chaos?: number;
  };
  /** Base enemy skill critical strike chance % (defaults to 5% when omitted, or 0 for non-critting mechanics). */
  critChance?: number;
  /** Base enemy critical strike extra damage bonus % (defaults to +30%). */
  critDamageBonus?: number;
  /** Recommended multi-hit burst count in Survive Lab (e.g. 3 Shaper Balls, 4 Die Beam ticks). */
  defaultHitCount?: number;
  /** Interval in seconds between consecutive hits in a multi-hit burst. */
  hitIntervalSec?: number;
  /** True when this boss skill cannot be evaded (e.g. slams and spells). */
  cannotBeEvaded?: boolean;
  /** True when this boss skill cannot be dodged (e.g. Exarch Ball, Maven Memory Game, Uber Shaper Slam). */
  cannotBeDodged?: boolean;
  /** True when this boss skill cannot be blocked (e.g. Exarch Ball, Maven Memory Game, Uber Shaper Slam). */
  cannotBeBlocked?: boolean;
  /** True when this boss skill cannot be spell-suppressed. */
  cannotBeSuppressed?: boolean;
  /** Pre-conversion total incoming hit damage per roll mode when monster Physical-to-Elemental skill conversion inflates post-conversion hit totals (PoB1 `totalEnemyDamageIn`). */
  preConversionTotalDamage?: {
    Min: number;
    Average: number;
    Max: number;
  };
  /** Boss-specific enemy `Damage` INC % modifier (e.g. `+60%` Alluring Abyss Map Mod on Uber/Pinnacle Atziri Flameblast). */
  enemyDamageIncPct?: number;
  /** Concise player-facing mechanics tag/summary (Note: `zh` / `zhTw` must avoid multi-letter ASCII words). */
  summary?: LocalizedText;
}

export interface BossPresetGroup {
  bossId: string;
  game: GameId;
  bossName: LocalizedText;
  normalPresets: BossSkillPreset[];
  uberPresets: BossSkillPreset[];
  allPresets: BossSkillPreset[];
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

export const SURVIVE_LAB_RAW_INPUT_KEYS = [
  'enemyHitRollMode',
  'enemyHitCritMode',
  'enemyHitCount',
  'enemyHitIntervalSec',
  'enemyHitIncludeRecovery',
  'simMapMinusMaxRes',
  'simMapPhysAsExtraEle',
  'simEnemyCritChanceInc',
  'simEnemyCritMultiBonus',
  'simPlayerShocked',
  'simPlayerShockVal',
  'simPlayerCurse',
] as const;

export const INTERNAL_PRESET_SAVED_KEYS = [
  '_prePresetEnemyLevel',
  '_prePresetEnemyIsBoss',
  '_prePresetRawEnemyIsBoss',
] as const;

export const BOSS_SKILL_PRESETS: readonly BossSkillPreset[] = [
  // ── Path of Exile 1 Iconic Boss Skills (aligned with standard endgame hit profiles) ──
  // 1. The Shaper
  {
    id: 'shaper_slam',
    bossId: 'shaper',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Shaper Slam', zh: '塑界者猛击', zhTw: '塑界者猛擊' },
    bossName: { en: 'The Shaper', zh: '塑界者', zhTw: '塑界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 16120, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [13433, 18807] },
    critChance: 0,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: 'Heavy Melee Slam · Cannot be Evaded', zh: '近战重击 · 必中无法闪避', zhTw: '近戰重擊 · 必中無法閃避' },
  },
  {
    id: 'uber_shaper_slam',
    bossId: 'shaper',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Shaper Slam', zh: '终极塑界者猛击', zhTw: '終極塑界者猛擊' },
    bossName: { en: 'Uber Shaper', zh: '终极塑界者', zhTw: '終極塑界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 27404, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [22837, 31971] },
    critChance: 0,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.8,
    cannotBeEvaded: true,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Uber Melee Slam · Unblockable & Cannot be Evaded', zh: '终极近战重击 · 必中且无法格挡压制', zhTw: '終極近戰重擊 · 必中且無法格擋壓抑' },
  },
  {
    id: 'shaper_ball',
    bossId: 'shaper',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Shaper Ball', zh: '塑界者冰球', zhTw: '塑界者冰球' },
    bossName: { en: 'The Shaper', zh: '塑界者', zhTw: '塑界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 0, Cold: 8686, Lightning: 0, Chaos: 0 },
    damageRange: { Cold: [7817, 9555] },
    penetration: { Cold: 25 },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 3,
    hitIntervalSec: 0.35,
    summary: { en: '25% Cold Pen · 3-Orb Volley', zh: '25% 冰霜穿透 · 三连冰球', zhTw: '25% 冰冷穿透 · 三連冰球' },
  },
  {
    id: 'uber_shaper_ball',
    bossId: 'shaper',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Shaper Ball', zh: '终极塑界者冰球', zhTw: '終極塑界者冰球' },
    bossName: { en: 'Uber Shaper', zh: '终极塑界者', zhTw: '終極塑界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 0, Cold: 14766, Lightning: 0, Chaos: 0 },
    damageRange: { Cold: [13289, 16243] },
    penetration: { Cold: 40 },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 3,
    hitIntervalSec: 0.3,
    summary: { en: '40% Cold Pen · 3-Orb Uber Volley', zh: '40% 冰霜穿透 · 终极三连冰球', zhTw: '40% 冰冷穿透 · 終極三連冰球' },
  },

  // 2. Atziri
  {
    id: 'atziri_flameblast',
    bossId: 'atziri',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Atziri Flameblast', zh: '阿兹里烈焰爆破', zhTw: '阿茲里烈焰爆破' },
    bossName: { en: 'Atziri', zh: '阿兹里', zhTw: '阿茲里' },
    enemyLevel: 80,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 13572, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [11536, 15608] },
    penetration: { Fire: 8 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    summary: { en: '8% Fire Pen · Charged Fire Spell', zh: '8% 火焰穿透 · 高伤蓄力法术', zhTw: '8% 火焰穿透 · 高傷蓄力法術' },
  },
  {
    id: 'uber_atziri_flameblast',
    bossId: 'atziri',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Atziri Double Flameblast', zh: '终极阿兹里双生烈焰爆破', zhTw: '終極阿茲里雙生烈焰爆破' },
    bossName: { en: 'Uber Atziri', zh: '终极阿兹里', zhTw: '終極阿茲里' },
    isUber: true,
    enemyLevel: 83,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 24430, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [20766, 28094] },
    penetration: { Fire: 10 },
    enemyDamageIncPct: 60,
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 2,
    hitIntervalSec: 0.2,
    summary: { en: '10% Fire Pen · Twin Charged Blast', zh: '10% 火焰穿透 · 双重叠爆高伤法术', zhTw: '10% 火焰穿透 · 雙重疊爆高傷法術' },
  },
  {
    id: 'uber_atziri_storm_call',
    bossId: 'atziri',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Atziri Empowered Storm Call', zh: '终极阿兹里强化风暴呼唤', zhTw: '終極阿茲里強化風暴呼喚' },
    bossName: { en: 'Uber Atziri', zh: '终极阿兹里', zhTw: '終極阿茲里' },
    isUber: true,
    enemyLevel: 83,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 11800, Chaos: 0 },
    damageRange: { Lightning: [8850, 14750] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 3,
    hitIntervalSec: 0.35,
    summary: { en: 'Empowered Multi-Strike Lightning Call', zh: '强化连续落雷法术', zhTw: '強化連續落雷法術' },
  },

  // 3. Sirus
  {
    id: 'sirus_meteor',
    bossId: 'sirus',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Sirus Meteor', zh: '希鲁斯陨石', zhTw: '希魯斯隕石' },
    bossName: { en: 'Sirus', zh: '希鲁斯', zhTw: '希魯斯' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 7815, Fire: 31261, Cold: 0, Lightning: 31261, Chaos: 7815 },
    damageRange: {
      Physical: [5789, 8684],
      Fire: [23156, 34734],
      Lightning: [23156, 34734],
      Chaos: [5789, 8684],
    },
    preConversionTotalDamage: { Min: 23156, Average: 31261, Max: 34734 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.5,
    summary: { en: 'Phys / Fire / Lightning / Chaos Corridor Meteor', zh: '物理·火电·混沌迷宫巨型陨石', zhTw: '物理·火電·混沌迷宮巨型隕石' },
  },
  {
    id: 'uber_sirus_meteor',
    bossId: 'sirus',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Sirus Meteor', zh: '终极希鲁斯陨石', zhTw: '終極希魯斯隕石' },
    bossName: { en: 'Uber Sirus', zh: '终极希鲁斯', zhTw: '終極希魯斯' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 12467, Fire: 49866, Cold: 0, Lightning: 49866, Chaos: 12467 },
    damageRange: {
      Physical: [9234, 13852],
      Fire: [36937, 55407],
      Lightning: [36937, 55407],
      Chaos: [9234, 13852],
    },
    preConversionTotalDamage: { Min: 36937, Average: 49866, Max: 55407 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.5,
    summary: { en: 'Uber Phys / Fire / Lightning / Chaos Corridor Meteor', zh: '终极物理·火电·混沌巨型陨石', zhTw: '終極物理·火電·混沌巨型隕石' },
  },
  {
    id: 'sirus_die_beam',
    bossId: 'sirus',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Sirus Die Beam', zh: '希鲁斯湮灭射线', zhTw: '希魯斯湮滅射線' },
    bossName: { en: 'Sirus', zh: '希鲁斯', zhTw: '希魯斯' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 1800, Fire: 1800, Cold: 1800, Lightning: 1800, Chaos: 0 },
    damageRange: {
      Physical: [1530, 2070],
      Fire: [1530, 2070],
      Cold: [1530, 2070],
      Lightning: [1530, 2070],
    },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 4,
    hitIntervalSec: 0.2,
    summary: { en: '4-Pulse Rapid Multi-Element Beam', zh: '四段高频物理与三元素连射', zhTw: '四段高頻物理與三元素連射' },
  },
  {
    id: 'uber_sirus_die_beam',
    bossId: 'sirus',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Sirus Die Beam', zh: '终极希鲁斯湮灭射线', zhTw: '終極希魯斯湮滅射線' },
    bossName: { en: 'Uber Sirus', zh: '终极希鲁斯', zhTw: '終極希魯斯' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 2880, Fire: 2880, Cold: 2880, Lightning: 2880, Chaos: 0 },
    damageRange: {
      Physical: [2448, 3312],
      Fire: [2448, 3312],
      Cold: [2448, 3312],
      Lightning: [2448, 3312],
    },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 5,
    hitIntervalSec: 0.18,
    summary: { en: '5-Pulse Rapid Multi-Element Uber Beam', zh: '五段高频终极物理与三元素连射', zhTw: '五段高頻終極物理與三元素連射' },
  },

  // 4. The Searing Exarch
  {
    id: 'exarch_ball',
    bossId: 'exarch',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Searing Exarch Ball', zh: '炽灼圣王火球', zhTw: '熾灼聖王火球' },
    bossName: { en: 'The Searing Exarch', zh: '炽灼圣王', zhTw: '熾灼聖王' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 10800, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [9180, 12420] },
    critChance: 0,
    critDamageBonus: 30,
    defaultHitCount: 2,
    hitIntervalSec: 0.35,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Rolling Magma Orb Phase · Unblockable & Unsuppressable', zh: '火球阵碰撞 · 无法格挡与压制', zhTw: '火球陣碰撞 · 無法格擋與壓抑' },
  },
  {
    id: 'uber_exarch_ball',
    bossId: 'exarch',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Searing Exarch Ball', zh: '终极炽灼圣王火球', zhTw: '終極熾灼聖王火球' },
    bossName: { en: 'Uber Searing Exarch', zh: '终极炽灼圣王', zhTw: '終極熾灼聖王' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 17280, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [14688, 19872] },
    critChance: 0,
    critDamageBonus: 30,
    defaultHitCount: 3,
    hitIntervalSec: 0.3,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Uber Magma Orb Barrage · Unblockable & Unsuppressable', zh: '终极火球阵连撞 · 无法格挡与压制', zhTw: '終極火球陣連撞 · 無法格擋與壓抑' },
  },
  {
    id: 'exarch_incineration',
    bossId: 'exarch',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Exarch Incineration Slam', zh: '炽灼圣王焚灭重击', zhTw: '熾灼聖王焚滅重擊' },
    bossName: { en: 'The Searing Exarch', zh: '炽灼圣王', zhTw: '熾灼聖王' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 4500, Fire: 13500, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [3825, 5175], Fire: [11475, 15525] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Phys + Fire Nova · Unblockable & Unsuppressable', zh: '物理与火焰焚灭新星 · 无法格挡与压制', zhTw: '物理與火焰焚滅新星 · 無法格擋與壓抑' },
  },
  {
    id: 'uber_exarch_incineration',
    bossId: 'exarch',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Exarch Incineration Slam', zh: '终极炽灼圣王焚灭重击', zhTw: '終極熾灼聖王焚滅重擊' },
    bossName: { en: 'Uber Searing Exarch', zh: '终极炽灼圣王', zhTw: '終極熾灼聖王' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 7200, Fire: 21600, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [6120, 8280], Fire: [18360, 24840] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Uber Phys + Fire Nova · Unblockable & Unsuppressable', zh: '终极物理与火焰焚灭新星 · 无法格挡与压制', zhTw: '終極物理與火焰焚滅新星 · 無法格擋與壓抑' },
  },

  // 5. The Eater of Worlds
  {
    id: 'eater_beam',
    bossId: 'eater',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Eater of Worlds Beam', zh: '灭界者射线', zhTw: '滅界者射線' },
    bossName: { en: 'The Eater of Worlds', zh: '灭界者', zhTw: '滅界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 14200, Chaos: 0 },
    damageRange: { Lightning: [11360, 17040] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.5,
    summary: { en: 'High-Variance Lightning Beam', zh: '高浮动闪电射线', zhTw: '高浮動閃電射線' },
  },
  {
    id: 'uber_eater_beam',
    bossId: 'eater',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Eater of Worlds Beam', zh: '终极灭界者射线', zhTw: '終極滅界者射線' },
    bossName: { en: 'Uber Eater of Worlds', zh: '终极灭界者', zhTw: '終極滅界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 22720, Chaos: 0 },
    damageRange: { Lightning: [18176, 27264] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.5,
    summary: { en: 'Uber High-Variance Lightning Beam', zh: '终极高浮动闪电射线', zhTw: '終極高浮動閃電射線' },
  },
  {
    id: 'eater_hunger_slam',
    bossId: 'eater',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Eater Hunger Slam', zh: '灭界者无厌猛击', zhTw: '滅界者無厭猛擊' },
    bossName: { en: 'The Eater of Worlds', zh: '灭界者', zhTw: '滅界者' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 15200, Fire: 0, Cold: 0, Lightning: 5200, Chaos: 0 },
    damageRange: { Physical: [12920, 17480], Lightning: [4420, 5980] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.2,
    cannotBeEvaded: true,
    summary: { en: 'Phys + Lightning Slam · Cannot be Evaded', zh: '物理与闪电猛击 · 必中无法闪避', zhTw: '物理與閃電猛擊 · 必中無法閃避' },
  },
  {
    id: 'uber_eater_hunger_slam',
    bossId: 'eater',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Eater Hunger Slam', zh: '终极灭界者无厌猛击', zhTw: '終極滅界者無厭猛擊' },
    bossName: { en: 'Uber Eater of Worlds', zh: '终极灭界者', zhTw: '終極滅界者' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 24320, Fire: 0, Cold: 0, Lightning: 8320, Chaos: 0 },
    damageRange: { Physical: [20672, 27968], Lightning: [7072, 9568] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: 'Uber Phys + Lightning Slam · Cannot be Evaded', zh: '终极物理与闪电猛击 · 必中无法闪避', zhTw: '終極物理與閃電猛擊 · 必中無法閃避' },
  },

  // 6. The Maven
  {
    id: 'maven_cascade',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Maven Cascade of Pain', zh: '释界苦痛倾泻', zhTw: '釋界苦痛傾瀉' },
    bossName: { en: 'The Maven', zh: '释界', zhTw: '釋界' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 3100, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [2635, 3565] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 5,
    hitIntervalSec: 0.22,
    summary: { en: '5-Hit Rapid Physical Spell Volley', zh: '五连物理法术投射物齐射', zhTw: '五連物理法術投射物齊射' },
  },
  {
    id: 'uber_maven_cascade',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Maven Cascade of Pain', zh: '终极释界苦痛倾泻', zhTw: '終極釋界苦痛傾瀉' },
    bossName: { en: 'Uber Maven', zh: '终极释界', zhTw: '終極釋界' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 5170, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [4395, 5945] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 5,
    hitIntervalSec: 0.2,
    summary: { en: '5-Hit Uber Physical Spell Volley', zh: '终极五连物理法术投射物齐射', zhTw: '終極五連物理法術投射物齊射' },
  },
  {
    id: 'maven_fireball',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Maven Stand Still Fireball', zh: '释界炽焰火球', zhTw: '釋界熾焰火球' },
    bossName: { en: 'The Maven', zh: '释界', zhTw: '釋界' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 16615, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [12307, 18461] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.4,
    summary: { en: 'Heavy Fire Projectile', zh: '高伤火焰投射物', zhTw: '高傷火焰投射物' },
  },
  {
    id: 'uber_maven_fireball',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Maven Stand Still Fireball', zh: '终极释界炽焰火球', zhTw: '終極釋界熾焰火球' },
    bossName: { en: 'Uber Maven', zh: '终极释界', zhTw: '終極釋界' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 35349, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [26185, 39277] },
    penetration: { Fire: 30 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.4,
    summary: { en: '30% Fire Pen · Uber Fire Projectile', zh: '30% 火焰穿透 · 终极炽焰火球', zhTw: '30% 火焰穿透 · 終極熾焰火球' },
  },
  {
    id: 'maven_memory_game',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Maven Memory Game', zh: '释界记忆游戏', zhTw: '釋界記憶遊戲' },
    bossName: { en: 'The Maven', zh: '释界', zhTw: '釋界' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 38564, Cold: 38564, Lightning: 38564, Chaos: 0 },
    damageRange: { Fire: [28567, 42849], Cold: [28567, 42849], Lightning: [28567, 42849] },
    preConversionTotalDamage: { Min: 21425, Average: 28923, Max: 32137 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 3.0,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Tri-Elemental Memory Blast · Unblockable & Unsuppressable', zh: '三元素巨额引爆 · 无法格挡与压制', zhTw: '三元素巨額引爆 · 無法格擋與壓抑' },
  },
  {
    id: 'uber_maven_memory_game',
    bossId: 'maven',
    game: 'poe1',
    dataSource: 'pob-upstream',
    name: { en: 'Uber Maven Memory Game', zh: '终极释界记忆游戏', zhTw: '終極釋界記憶遊戲' },
    bossName: { en: 'Uber Maven', zh: '终极释界', zhTw: '終極釋界' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 40820, Cold: 40820, Lightning: 40820, Chaos: 0 },
    damageRange: { Fire: [30237, 45356], Cold: [30237, 45356], Lightning: [30237, 45356] },
    preConversionTotalDamage: { Min: 22678, Average: 30615, Max: 34017 },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 3.0,
    cannotBeDodged: true,
    cannotBeBlocked: true,
    cannotBeSuppressed: true,
    summary: { en: 'Uber Tri-Elemental Wipe · Unblockable & Unsuppressable', zh: '终极记忆三元素大爆炸 · 无法格挡与压制', zhTw: '終極記憶三元素大爆炸 · 無法格擋與壓抑' },
  },

  // 7. The Elder & Cortex
  {
    id: 'elder_ice_spear',
    bossId: 'elder_cortex',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Elder Ice Spear Volley', zh: '裂界者冰矛齐射', zhTw: '尊師冰矛齊射' },
    bossName: { en: 'The Elder & Cortex', zh: '裂界者与虚空忆境', zhTw: '尊師與虛空憶境' },
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 0, Cold: 7600, Lightning: 0, Chaos: 0 },
    damageRange: { Cold: [6460, 8740] },
    critChance: 8,
    critDamageBonus: 40,
    defaultHitCount: 3,
    hitIntervalSec: 0.3,
    summary: { en: 'High-Crit 3-Spear Cold Projectile Volley', zh: '高暴击三连冰矛投射物', zhTw: '高暴擊三連冰矛投射物' },
  },
  {
    id: 'uber_elder_slam',
    bossId: 'elder_cortex',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Elder Tentacle Slam', zh: '终极裂界者触手猛击', zhTw: '終極尊師觸手猛擊' },
    bossName: { en: 'Uber Elder & Cortex', zh: '终极裂界者与忆境', zhTw: '終極尊師與憶境' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 22800, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [19380, 26220] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: 'Uber Physical Tentacle Slam · Cannot be Evaded', zh: '终极物理触手重击 · 必中无法闪避', zhTw: '終極物理觸手重擊 · 必中無法閃避' },
  },
  {
    id: 'uber_cortex_slam',
    bossId: 'elder_cortex',
    game: 'poe1',
    dataSource: 'reference-profile',
    name: { en: 'Uber Cortex Annihilation Slam', zh: '终极虚空忆境湮灭重击', zhTw: '終極虛空憶境湮滅重擊' },
    bossName: { en: 'Uber Elder & Cortex', zh: '终极裂界者与忆境', zhTw: '終極尊師與憶境' },
    isUber: true,
    enemyLevel: 85,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 14500, Fire: 0, Cold: 0, Lightning: 7200, Chaos: 0 },
    damageRange: { Physical: [12325, 16675], Lightning: [6120, 8280] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.2,
    cannotBeEvaded: true,
    summary: { en: 'Phys + Lightning Spell Slam', zh: '物理与闪电法术重击', zhTw: '物理與閃電法術重擊' },
  },

  // ── Path of Exile 2 Representative & Pinnacle Endgame Hit Presets ──
  // 1. Waystone & Generic Pinnacle
  {
    id: 'poe2_t15_rare_slam',
    bossId: 'poe2_waystone',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'T15 Map Heavy Slam', zh: 'T15 地图重击', zhTw: 'T15 地圖重擊' },
    bossName: { en: 'T15 Rare / Boss', zh: 'T15 稀有 / 首领', zhTw: 'T15 稀有 / 首領' },
    enemyLevel: 79,
    enemyIsBoss: 'Guardian',
    enemyDamageType: 'Melee',
    damage: { Physical: 3200, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [2720, 3680] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.5,
    summary: { en: 'Tier 15 Waystone Rare / Boss Melee Hit', zh: '高阶界碑稀有与地图首领重击', zhTw: '高階界碑稀有與地圖首領重擊' },
  },
  {
    id: 'poe2_pinnacle_slam',
    bossId: 'poe2_waystone',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Pinnacle Heavy Slam', zh: '巅峰首领重击', zhTw: '巔峰首領重擊' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 6500, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [5525, 7475] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: 'Pinnacle Physical Slam · Cannot be Evaded', zh: '巅峰物理重击 · 必中无法闪避', zhTw: '巔峰物理重擊 · 必中無法閃避' },
  },
  {
    id: 'poe2_pinnacle_ele_nova',
    bossId: 'poe2_waystone',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Pinnacle Elemental Nova', zh: '巅峰首领元素新星', zhTw: '巔峰首領元素新星' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 4500, Cold: 4500, Lightning: 4500, Chaos: 0 },
    damageRange: { Fire: [3825, 5175], Cold: [3825, 5175], Lightning: [3825, 5175] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    summary: { en: 'Tri-Elemental Area Nova Spell', zh: '三元素范围新星法术', zhTw: '三元素範圍新星法術' },
  },
  {
    id: 'poe2_pinnacle_chaos_blast',
    bossId: 'poe2_waystone',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Pinnacle Chaos Blast', zh: '巅峰首领混沌爆破', zhTw: '巔峰首領混沌爆破' },
    bossName: { en: 'Pinnacle Boss', zh: '巅峰首领', zhTw: '巔峰首領' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 3800 },
    damageRange: { Chaos: [3230, 4370] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.8,
    summary: { en: 'Pure Chaos Spell Hit (2× vs ES in PoE 2)', zh: '纯混沌法术击中（对护盾造成双倍）', zhTw: '純混沌法術擊中（對護盾造成雙倍）' },
  },

  // 2. The Arbiter of Ash
  {
    id: 'poe2_arbiter_flame_corridor',
    bossId: 'poe2_arbiter',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Arbiter Flame Corridor Blast', zh: '仲裁官烈焰回廊轰击', zhTw: '仲裁官烈焰迴廊轟擊' },
    bossName: { en: 'The Arbiter of Ash', zh: '灰烬仲裁官', zhTw: '灰燼仲裁官' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 8200, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [6970, 9430] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.2,
    cannotBeBlocked: true,
    summary: { en: 'Unblockable Fire Corridor Blast', zh: '无法格挡回廊烈焰轰击', zhTw: '無法格擋迴廊烈焰轟擊' },
  },
  {
    id: 'poe2_uber_arbiter_flame_corridor',
    bossId: 'poe2_arbiter',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Uber Arbiter Flame Corridor Blast', zh: '终极仲裁官烈焰回廊轰击', zhTw: '終極仲裁官烈焰迴廊轟擊' },
    bossName: { en: 'Uber Arbiter of Ash', zh: '终极灰烬仲裁官', zhTw: '終極灰燼仲裁官' },
    isUber: true,
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 13200, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [11220, 15180] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeBlocked: true,
    summary: { en: 'Max-Difficulty Unblockable Corridor Blast', zh: '终极难度无法格挡回廊烈焰', zhTw: '終極難度無法格擋迴廊烈焰' },
  },
  {
    id: 'poe2_arbiter_falling_sword',
    bossId: 'poe2_arbiter',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Arbiter Falling Greatsword', zh: '仲裁官天坠巨剑', zhTw: '仲裁官天墜巨劍' },
    bossName: { en: 'The Arbiter of Ash', zh: '灰烬仲裁官', zhTw: '灰燼仲裁官' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 4800, Fire: 4800, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [4080, 5520], Fire: [4080, 5520] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: '50% Phys + 50% Fire Dive Slam', zh: '物理与火焰对半天坠重击', zhTw: '物理與火焰對半天墜重擊' },
  },
  {
    id: 'poe2_arbiter_orb_barrage',
    bossId: 'poe2_arbiter',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Arbiter Cinder Orb Barrage', zh: '仲裁官炽焰弹幕', zhTw: '仲裁官熾焰彈幕' },
    bossName: { en: 'The Arbiter of Ash', zh: '灰烬仲裁官', zhTw: '灰燼仲裁官' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'SpellProjectile',
    damage: { Physical: 0, Fire: 3100, Cold: 0, Lightning: 0, Chaos: 0 },
    damageRange: { Fire: [2635, 3565] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 4,
    hitIntervalSec: 0.25,
    summary: { en: '4-Orb Rapid Fire Projectile Volley', zh: '四连炽焰飞弹齐射', zhTw: '四連熾焰飛彈齊射' },
  },

  // 3. Xesht, We That Are One
  {
    id: 'poe2_xesht_hand_slam',
    bossId: 'poe2_xesht',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Xesht Colossal Hand Slam', zh: '泽什特巨掌拍击', zhTw: '澤什特巨掌拍擊' },
    bossName: { en: 'Xesht, We That Are One', zh: '泽什特·万众归一', zhTw: '澤什特·萬眾歸一' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 5600, Fire: 0, Cold: 0, Lightning: 0, Chaos: 1800 },
    damageRange: { Physical: [4760, 6440], Chaos: [1530, 2070] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 2.0,
    cannotBeEvaded: true,
    summary: { en: 'Phys + Chaos Breach Slam · Cannot be Evaded', zh: '物理与混沌裂隙巨掌 · 必中无法闪避', zhTw: '物理與混沌裂隙巨掌 · 必中無法閃避' },
  },
  {
    id: 'poe2_uber_xesht_hand_slam',
    bossId: 'poe2_xesht',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Uber Xesht Colossal Hand Slam', zh: '终极泽什特巨掌拍击', zhTw: '終極澤什特巨掌拍擊' },
    bossName: { en: 'Uber Xesht', zh: '终极泽什特', zhTw: '終極澤什特' },
    isUber: true,
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 8800, Fire: 0, Cold: 0, Lightning: 0, Chaos: 2900 },
    damageRange: { Physical: [7480, 10120], Chaos: [2465, 3335] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.9,
    cannotBeEvaded: true,
    summary: { en: 'Uber Phys + Chaos Breach Slam · Cannot be Evaded', zh: '终极物理与混沌裂隙巨掌 · 必中无法闪避', zhTw: '終極物理與混沌裂隙巨掌 · 必中無法閃避' },
  },
  {
    id: 'poe2_xesht_breach_bolts',
    bossId: 'poe2_xesht',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Xesht Breach Bolt Volley', zh: '泽什特裂隙飞弹连射', zhTw: '澤什特裂隙飛彈連射' },
    bossName: { en: 'Xesht, We That Are One', zh: '泽什特·万众归一', zhTw: '澤什特·萬眾歸一' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Projectile',
    damage: { Physical: 1600, Fire: 0, Cold: 0, Lightning: 1600, Chaos: 0 },
    damageRange: { Physical: [1360, 1840], Lightning: [1360, 1840] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 5,
    hitIntervalSec: 0.2,
    summary: { en: '5-Bolt Rapid Phys + Lightning Volley', zh: '五连物理与闪电飞弹齐射', zhTw: '五連物理與閃電飛彈齊射' },
  },

  // 4. Zarokh, Olroth & King in the Mist
  {
    id: 'poe2_zarokh_temporal_burst',
    bossId: 'poe2_expedition_ritual',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Zarokh Temporal Burst', zh: '扎罗克时空震爆', zhTw: '扎羅克時空震爆' },
    bossName: { en: 'Zarokh / Olroth / King in the Mist', zh: '扎罗克·奥尔罗斯·迷雾之王', zhTw: '扎羅克·奧爾羅斯·迷霧之王' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 0, Fire: 0, Cold: 3200, Lightning: 5400, Chaos: 0 },
    damageRange: { Cold: [2720, 3680], Lightning: [4590, 6210] },
    critChance: 6,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.8,
    summary: { en: 'Lightning + Cold Temporal Area Nova', zh: '闪电与冰霜时空范围震爆', zhTw: '閃電與冰冷時空範圍震爆' },
  },
  {
    id: 'poe2_olroth_runic_cleave',
    bossId: 'poe2_expedition_ritual',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'Olroth Runic Greatsword Cleave', zh: '奥尔罗斯符文顺劈', zhTw: '奧爾羅斯符文順劈' },
    bossName: { en: 'Zarokh / Olroth / King in the Mist', zh: '扎罗克·奥尔罗斯·迷雾之王', zhTw: '扎羅克·奧爾羅斯·迷霧之王' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Melee',
    damage: { Physical: 4400, Fire: 0, Cold: 4400, Lightning: 0, Chaos: 0 },
    damageRange: { Physical: [3740, 5060], Cold: [3740, 5060] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 1,
    hitIntervalSec: 1.7,
    summary: { en: 'Runic Phys + Cold Greatsword Cleave', zh: '符文物理与冰霜巨剑顺劈', zhTw: '符文物理與冰冷巨劍順劈' },
  },
  {
    id: 'poe2_king_mist_ritual_curse',
    bossId: 'poe2_expedition_ritual',
    game: 'poe2',
    dataSource: 'reference-profile',
    name: { en: 'King in the Mist Dark Ritual Pulse', zh: '迷雾之王祭坛暗影脉冲', zhTw: '迷霧之王祭壇暗影脈衝' },
    bossName: { en: 'Zarokh / Olroth / King in the Mist', zh: '扎罗克·奥尔罗斯·迷雾之王', zhTw: '扎羅克·奧爾羅斯·迷霧之王' },
    enemyLevel: 82,
    enemyIsBoss: 'Pinnacle',
    enemyDamageType: 'Spell',
    damage: { Physical: 1400, Fire: 0, Cold: 0, Lightning: 0, Chaos: 3400 },
    damageRange: { Physical: [1190, 1610], Chaos: [2890, 3910] },
    critChance: 5,
    critDamageBonus: 30,
    defaultHitCount: 3,
    hitIntervalSec: 0.35,
    summary: { en: '3-Pulse Chaos + Physical Ritual Waves', zh: '三段混沌与物理祭坛脉冲', zhTw: '三段混沌與物理祭壇脈衝' },
  },
];

export function getBossSkillPresetsForGame(game: GameId): BossSkillPreset[] {
  return BOSS_SKILL_PRESETS.filter((preset) => preset.game === game);
}

export function getBossPresetGroupsForGame(game: GameId): BossPresetGroup[] {
  const groups = new Map<string, BossPresetGroup>();
  for (const preset of BOSS_SKILL_PRESETS) {
    if (preset.game !== game) continue;
    const bossId = preset.bossId ?? preset.id;
    let group = groups.get(bossId);
    if (!group) {
      group = {
        bossId,
        game,
        bossName: preset.isUber ? preset.bossName : preset.bossName,
        normalPresets: [],
        uberPresets: [],
        allPresets: [],
      };
      groups.set(bossId, group);
    }
    if (!preset.isUber) {
      // Prefer non-Uber canonical boss title for the group header
      group.bossName = preset.bossName;
      group.normalPresets.push(preset);
    } else {
      group.uberPresets.push(preset);
    }
    group.allPresets.push(preset);
  }
  return [...groups.values()];
}

export const UPSTREAM_POB1_BOSS_SKILL_PRESET_MAP: Readonly<Record<string, { normal: string; uber: string; earlierUber?: boolean }>> = {
  'Atziri Flameblast': { normal: 'atziri_flameblast', uber: 'uber_atziri_flameblast', earlierUber: true },
  'Shaper Ball': { normal: 'shaper_ball', uber: 'uber_shaper_ball' },
  'Shaper Slam': { normal: 'shaper_slam', uber: 'uber_shaper_slam' },
  'Sirus Meteor': { normal: 'sirus_meteor', uber: 'uber_sirus_meteor' },
  'Exarch Ball': { normal: 'exarch_ball', uber: 'uber_exarch_ball' },
  'Eater Beam': { normal: 'eater_beam', uber: 'uber_eater_beam' },
  'Maven Fireball': { normal: 'maven_fireball', uber: 'uber_maven_fireball' },
  'Maven Memory Game': { normal: 'maven_memory_game', uber: 'uber_maven_memory_game' },
};

/** Exact `data.monsterDamageTable` (levels 1..100) from PoB 1 `Data/Misc.lua`. */
export const UPSTREAM_POB1_MONSTER_DAMAGE_TABLE: readonly number[] = [
  4.9899997711182, 5.5599999427795, 6.1599998474121, 6.8099999427795, 7.5, 8.2299995422363, 9, 9.8199996948242, 10.699999809265, 11.619999885559,
  12.60000038147, 13.640000343323, 14.739999771118, 15.909999847412, 17.139999389648, 18.450000762939, 19.829999923706, 21.290000915527, 22.840000152588, 24.469999313354,
  26.190000534058, 28.010000228882, 29.940000534058, 31.959999084473, 34.110000610352, 36.360000610352, 38.75, 41.259998321533, 43.909999847412, 46.700000762939,
  49.650001525879, 52.75, 56.009998321533, 59.450000762939, 63.080001831055, 66.889999389648, 70.910003662109, 75.129997253418, 79.580001831055, 84.26000213623,
  89.180000305176, 94.349998474121, 99.800003051758, 105.51999664307, 111.5299987793, 117.86000061035, 124.5, 131.49000549316, 138.83000183105, 146.5299987793,
  154.63000488281, 163.13999938965, 172.07000732422, 181.44999694824, 191.30000305176, 201.63000488281, 212.47999572754, 223.86999511719, 235.83000183105, 248.36999511719,
  261.5299987793, 275.32998657227, 289.82000732422, 305.01000976562, 320.94000244141, 337.64999389648, 355.17999267578, 373.54998779297, 392.80999755859, 413.01000976562,
  434.17999267578, 456.36999511719, 479.61999511719, 504, 529.53997802734, 556.29998779297, 584.34997558594, 613.72998046875, 644.5, 676.75,
  710.52001953125, 745.89001464844, 782.94000244141, 821.72998046875, 862.35998535156, 904.90002441406, 949.44000244141, 996.07000732422, 1044.8900146484, 1096,
  1149.5, 1205.5, 1264.1099853516, 1325.4499511719, 1389.6400146484, 1456.8199462891, 1527.1199951172, 1600.6800537109, 1677.6400146484, 1758.1700439453,
];

/** Exact `1 + data.monsterPhysConversionMultiTable[level] / 100` from PoB 1 `Data/Misc.lua` (`1.0` at Lv.1..20, `+0.05/lvl` up to `4.0` at Lv.80+). */
export function poe1MonsterPhysConversionMult(level: number): number {
  const clamped = Math.max(1, Math.min(100, Math.round(level)));
  return clamped <= 20 ? 1 : 1 + Math.min(300, (clamped - 20) * 5) / 100;
}

export type UpstreamPoe1BossSkillAdditionalTier = {
  cannotBeBlocked?: boolean;
  cannotBeDodged?: boolean;
  cannotBeEvaded?: boolean;
  cannotBeSuppressed?: boolean;
  skillPhysConversions?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', number>>;
};

export interface UpstreamPoe1BossSkillDef {
  damageType: EnemyDamageCategory | 'DamageOverTime';
  damageMultipliers: Partial<Record<DefenceDamageType, readonly [number, number]>>;
  uberDamageMultiplier?: number;
  damagePenetrations?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', number>>;
  uberDamagePenetrations?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', number>>;
  speed: number;
  uberSpeed?: number;
  critChance?: number;
  earlierUber?: boolean;
  additionalStats?: {
    base?: UpstreamPoe1BossSkillAdditionalTier;
    uber?: UpstreamPoe1BossSkillAdditionalTier;
  };
}

/** Exact 10-skill Desktop PoB 1 `Data/BossSkills.lua` table. */
export const UPSTREAM_POB1_BOSS_SKILLS: Readonly<Record<string, UpstreamPoe1BossSkillDef>> = {
  'Atziri Flameblast': {
    damageType: 'Spell',
    damageMultipliers: { Fire: [69.748225526961, 0.34874112763481] },
    damagePenetrations: { Fire: 8 },
    uberDamagePenetrations: { Fire: 10 },
    speed: 25000,
    earlierUber: true,
  },
  'Shaper Ball': {
    damageType: 'SpellProjectile',
    damageMultipliers: { Cold: [11.668066430448, 0.058340332152239] },
    damagePenetrations: { Cold: 25 },
    uberDamagePenetrations: { Cold: 40 },
    speed: 1400,
  },
  'Shaper Slam': {
    damageType: 'Melee',
    damageMultipliers: { Physical: [12.358683281257, 0.061793416406285] },
    uberDamageMultiplier: 1.6666666666667,
    speed: 3510,
    uberSpeed: 1755,
    critChance: 0,
    additionalStats: {
      uber: {
        cannotBeBlocked: true,
        cannotBeDodged: true,
        cannotBeEvaded: true,
        cannotBeSuppressed: true,
      },
    },
  },
  'Shaper Beam': {
    damageType: 'DamageOverTime',
    damageMultipliers: {
      Lightning: [12.58958162968, 0],
      Cold: [9.1363649598343, 0],
      Fire: [11.141451836499, 0],
    },
    speed: 1000,
    critChance: 0,
  },
  'Sirus Meteor': {
    damageType: 'Spell',
    damageMultipliers: { Physical: [28.179207951973, 0.14090638379039] },
    uberDamageMultiplier: 1.52,
    speed: 1500,
    additionalStats: {
      base: { skillPhysConversions: { Chaos: 25, Fire: 25, Lightning: 25 } },
      uber: { skillPhysConversions: { Chaos: 25, Fire: 25, Lightning: 25 } },
    },
  },
  'Cortex Ground Degen': {
    damageType: 'DamageOverTime',
    damageMultipliers: { Physical: [5.3012106087214, 0] },
    speed: 1630,
    critChance: 0,
  },
  'Exarch Ball': {
    damageType: 'Spell',
    damageMultipliers: { Fire: [14.924946784635, 0.074624733923175] },
    speed: 1000,
    critChance: 0,
    additionalStats: {
      base: { cannotBeBlocked: true, cannotBeDodged: true, cannotBeSuppressed: true },
      uber: { cannotBeBlocked: true, cannotBeDodged: true, cannotBeSuppressed: true },
    },
  },
  'Eater Beam': {
    damageType: 'Spell',
    damageMultipliers: { Lightning: [12.164923902598, 0.24329847805197] },
    speed: 2500,
  },
  'Maven Fireball': {
    damageType: 'SpellProjectile',
    damageMultipliers: { Fire: [14.977416270256, 0.074887081351278] },
    uberDamageMultiplier: 2.0273275862069,
    damagePenetrations: { Fire: 0 },
    uberDamagePenetrations: { Fire: 30 },
    speed: 3000,
  },
  'Maven Memory Game': {
    damageType: 'Spell',
    damageMultipliers: { Physical: [26.072726362104, 0.13036363181052] },
    uberDamageMultiplier: 1.0086206896552,
    speed: 7500,
    additionalStats: {
      base: {
        cannotBeBlocked: true,
        cannotBeDodged: true,
        cannotBeSuppressed: true,
        skillPhysConversions: { Cold: 100, Fire: 100, Lightning: 100 },
      },
      uber: {
        cannotBeBlocked: true,
        cannotBeDodged: true,
        cannotBeSuppressed: true,
        skillPhysConversions: { Cold: 100, Fire: 100, Lightning: 100 },
      },
    },
  },
};

export const UPSTREAM_POB1_BOSS_SKILL_NAMES: Readonly<Record<string, LocalizedText>> = {
  'Atziri Flameblast': { en: 'Atziri Flameblast', zh: '阿兹里烈焰爆破', zhTw: '阿茲里烈焰爆破' },
  'Shaper Ball': { en: 'Shaper Ball', zh: '塑界者冰球', zhTw: '塑界者冰球' },
  'Shaper Slam': { en: 'Shaper Slam', zh: '塑界者猛击', zhTw: '塑界者猛擊' },
  'Shaper Beam': { en: 'Shaper Beam', zh: '塑界者光束', zhTw: '塑界者光束' },
  'Sirus Meteor': { en: 'Sirus Meteor', zh: '希鲁斯陨石', zhTw: '希魯斯隕石' },
  'Cortex Ground Degen': { en: 'Cortex Ground Degen', zh: '虚空忆境地面持续伤害', zhTw: '虛空憶境地面持續傷害' },
  'Exarch Ball': { en: 'Searing Exarch Ball', zh: '炽灼圣王火球', zhTw: '熾灼聖王火球' },
  'Eater Beam': { en: 'Eater of Worlds Beam', zh: '灭界者射线', zhTw: '滅界者射線' },
  'Maven Fireball': { en: 'Maven Stand Still Fireball', zh: '释界炽焰火球', zhTw: '釋界熾焰火球' },
  'Maven Memory Game': { en: 'Maven Memory Game', zh: '释界记忆游戏', zhTw: '釋界記憶遊戲' },
};

export interface EvaluatedUpstreamPoe1BossSkill {
  upstreamName: string;
  displayName: LocalizedText;
  presetId?: string;
  isUber: boolean;
  effectiveLevel: number;
  damageType: EnemyDamageCategory | 'DamageOverTime';
  placeholderDamage: Record<DefenceDamageType, number>;
  /** Post-skill-conversion & post-Alluring-Abyss hit damage per type (matches uncrit `incomingRaw` before custom overrides). */
  convertedDamage: Record<DefenceDamageType, number>;
  placeholderPenetration: {
    PhysicalOverwhelm: number;
    Fire: number;
    Cold: number;
    Lightning: number;
    Chaos: number;
  };
  critChance?: number;
  speedMs: number;
  enemyDamageIncPct: number;
  flags: {
    cannotBeBlocked: boolean;
    cannotBeDodged: boolean;
    cannotBeEvaded: boolean;
    cannotBeSuppressed: boolean;
  };
  skillPhysConversions: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', number>>;
}

export function resolveEffectivePoe1DesktopEnemyLevel(
  enemyLevel: number | undefined,
  enemyIsBoss?: string,
  characterLevel = 84,
): number {
  if (typeof enemyLevel === 'number' && Number.isFinite(enemyLevel) && enemyLevel > 0) {
    return Math.max(1, Math.min(85, Math.round(enemyLevel)));
  }
  if (enemyIsBoss === 'Uber') return 85;
  if (enemyIsBoss === 'Pinnacle') return 84;
  return Math.max(1, Math.min(85, Math.round(characterLevel || 84)));
}

export function evaluateUpstreamPoe1BossSkill(
  upstreamName: string | undefined,
  opts: {
    enemyLevel: number;
    enemyIsBoss?: string;
    rollRange?: number;
    characterLevel?: number;
  },
): EvaluatedUpstreamPoe1BossSkill | undefined {
  if (!upstreamName) return undefined;
  const trimmed = upstreamName.trim();
  if (!trimmed || trimmed === 'None') return undefined;
  const def = UPSTREAM_POB1_BOSS_SKILLS[trimmed];
  if (!def) return undefined;
  const isUber =
    opts.enemyIsBoss === 'Uber' ||
    (def.earlierUber === true && opts.enemyIsBoss === 'Pinnacle');
  const rollRange = Math.max(0, Math.min(100, Number.isFinite(opts.rollRange) ? Number(opts.rollRange) : 70));
  const level = resolveEffectivePoe1DesktopEnemyLevel(opts.enemyLevel, opts.enemyIsBoss, opts.characterLevel);
  const baseMonster = UPSTREAM_POB1_MONSTER_DAMAGE_TABLE[level - 1]!;
  const isDot = def.damageType === 'DamageOverTime';
  const uberMult = isUber && def.uberDamageMultiplier ? def.uberDamageMultiplier : 1;
  const calcType = (dt: DefenceDamageType) => {
    if (isDot) return 0;
    const mult = def.damageMultipliers[dt];
    if (!mult) return 0;
    return Math.floor(baseMonster * (mult[0] + rollRange * mult[1]) * uberMult + 0.5);
  };
  const penFor = (dt: 'Fire' | 'Cold' | 'Lightning' | 'Chaos') => {
    if (isDot) return 0;
    if (isUber && def.uberDamagePenetrations && def.uberDamagePenetrations[dt] !== undefined) {
      return def.uberDamagePenetrations[dt]!;
    }
    return def.damagePenetrations?.[dt] ?? 0;
  };
  const tierStats = isUber ? def.additionalStats?.uber : def.additionalStats?.base;
  const placeholderDamage: Record<DefenceDamageType, number> = {
    Physical: calcType('Physical'),
    Fire: calcType('Fire'),
    Cold: calcType('Cold'),
    Lightning: calcType('Lightning'),
    Chaos: calcType('Chaos'),
  };
  const enemyDamageIncPct = trimmed === 'Atziri Flameblast' && isUber ? 60 : 0;
  const dmgMult = 1 + enemyDamageIncPct / 100;
  const skillPhysConversions = { ...(tierStats?.skillPhysConversions ?? {}) };
  const totalConvPct = Object.values(skillPhysConversions).reduce((sum, pct) => sum + (pct ?? 0), 0);
  const convScale = 1 / Math.max(100, totalConvPct);
  const physMult = poe1MonsterPhysConversionMult(level);
  const convertedDamage: Record<DefenceDamageType, number> = {
    Physical: Math.round(placeholderDamage.Physical * (1 - Math.min(100, totalConvPct) / 100) * dmgMult),
    Fire: Math.round((placeholderDamage.Fire + placeholderDamage.Physical * (skillPhysConversions.Fire ?? 0) * convScale * physMult) * dmgMult),
    Cold: Math.round((placeholderDamage.Cold + placeholderDamage.Physical * (skillPhysConversions.Cold ?? 0) * convScale * physMult) * dmgMult),
    Lightning: Math.round((placeholderDamage.Lightning + placeholderDamage.Physical * (skillPhysConversions.Lightning ?? 0) * convScale * physMult) * dmgMult),
    Chaos: Math.round((placeholderDamage.Chaos + placeholderDamage.Physical * (skillPhysConversions.Chaos ?? 0) * convScale) * dmgMult),
  };
  const mappedPreset = resolveBossSkillPresetFromUpstreamName(trimmed, opts.enemyIsBoss);
  const displayName = mappedPreset?.name ?? UPSTREAM_POB1_BOSS_SKILL_NAMES[trimmed] ?? {
    en: trimmed, zh: trimmed, zhTw: trimmed,
  };
  return {
    upstreamName: trimmed,
    displayName,
    presetId: mappedPreset?.id,
    isUber,
    effectiveLevel: level,
    damageType: def.damageType,
    placeholderDamage,
    convertedDamage,
    placeholderPenetration: {
      PhysicalOverwhelm: 0,
      Fire: penFor('Fire'),
      Cold: penFor('Cold'),
      Lightning: penFor('Lightning'),
      Chaos: penFor('Chaos'),
    },
    critChance: def.critChance,
    speedMs: (isUber && def.uberSpeed) || def.speed,
    enemyDamageIncPct,
    flags: {
      cannotBeBlocked: Boolean(tierStats?.cannotBeBlocked),
      cannotBeDodged: Boolean(tierStats?.cannotBeDodged),
      cannotBeEvaded: Boolean(tierStats?.cannotBeEvaded),
      cannotBeSuppressed: Boolean(tierStats?.cannotBeSuppressed),
    },
    skillPhysConversions,
  };
}

export function resolveActiveDesktopPoe1BossSkill(
  game: GameId,
  config: Pick<BuildConfig, 'enemyLevel' | 'enemyIsBoss' | 'rawInputs'>,
  characterLevel = 84,
): EvaluatedUpstreamPoe1BossSkill | undefined {
  if (game !== 'poe1') return undefined;
  const raw = config.rawInputs ?? {};
  const nativeTag = typeof raw.bossSkillPreset === 'string' ? raw.bossSkillPreset.trim() : '';
  if (findBossSkillPreset('poe1', nativeTag) || nativeTag === 'custom' || nativeTag === 'default') {
    return undefined;
  }
  const desktopName = typeof raw.presetBossSkills === 'string' ? raw.presetBossSkills.trim() : '';
  if (!desktopName || desktopName === 'None' || !Object.hasOwn(UPSTREAM_POB1_BOSS_SKILLS, desktopName)) {
    return undefined;
  }
  const effectiveBoss =
    raw.enemyIsBoss === 'Uber' || raw.__enemyIsUber === true
      ? (config.enemyIsBoss === 'Pinnacle' ? 'Uber' : config.enemyIsBoss)
      : typeof raw.enemyIsBoss === 'string' && raw.enemyIsBoss.trim() !== ''
        ? raw.enemyIsBoss.trim()
        : config.enemyIsBoss;
  const rawRoll = raw.enemyDamageRollRange;
  const parsedRoll =
    typeof rawRoll === 'number'
      ? rawRoll
      : typeof rawRoll === 'string' && rawRoll.trim() !== ''
        ? Number(rawRoll)
        : NaN;
  return evaluateUpstreamPoe1BossSkill(desktopName, {
    enemyLevel: config.enemyLevel,
    enemyIsBoss: effectiveBoss,
    rollRange: Number.isFinite(parsedRoll) ? parsedRoll : 70,
    characterLevel,
  });
}

export function resolveDesktopBossSkillRolledIncomingDamage(
  skill: EvaluatedUpstreamPoe1BossSkill,
  rawInputs: Record<string, string | number | boolean> | undefined,
  rollMode: EnemyDamageRollMode = 'Average',
): Record<DefenceDamageType, number> {
  if (skill.damageType === 'DamageOverTime') {
    return { Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 };
  }
  const hasVal = (key: string) =>
    rawInputs?.[key] !== undefined && rawInputs[key] !== '' && Number.isFinite(Number(rawInputs[key]));
  const hasExplicitRollRange = hasVal('enemyDamageRollRange');
  const mappedPreset = skill.presetId ? findBossSkillPreset('poe1', skill.presetId) : undefined;
  const canonicalPreConv = mappedPreset?.preConversionTotalDamage;
  const rollScale = rollMode === 'Min' ? 0.85 : rollMode === 'Max' ? 1.15 : 1;

  const resolvePhysical = (): number => {
    if (!hasExplicitRollRange && canonicalPreConv) {
      if (!hasVal('enemyPhysicalDamage')) {
        if (skill.placeholderDamage.Physical === canonicalPreConv.Average) {
          return canonicalPreConv[rollMode];
        }
        const endpointRollRange = rollMode === 'Min' ? 0 : rollMode === 'Max' ? 100 : 70;
        const endpointSkill = evaluateUpstreamPoe1BossSkill(skill.upstreamName, {
          enemyLevel: skill.effectiveLevel,
          enemyIsBoss: skill.isUber ? 'Uber' : 'Boss',
          rollRange: endpointRollRange,
          characterLevel: skill.effectiveLevel,
        });
        if (endpointSkill) {
          return Math.min(1e12, Math.max(0, endpointSkill.placeholderDamage.Physical));
        }
      } else if (Number(rawInputs!.enemyPhysicalDamage) === canonicalPreConv.Average) {
        return canonicalPreConv[rollMode];
      }
    }
    const base = hasVal('enemyPhysicalDamage')
      ? Number(rawInputs!.enemyPhysicalDamage)
      : skill.placeholderDamage.Physical;
    return Math.min(1e12, Math.max(0, base)) * rollScale;
  };

  const resolveOther = (type: Exclude<DefenceDamageType, 'Physical'>): number => {
    const key = `enemy${type}Damage`;
    const base = hasVal(key) ? Number(rawInputs![key]) : skill.placeholderDamage[type];
    return Math.min(1e12, Math.max(0, base)) * rollScale;
  };

  return {
    Physical: resolvePhysical(),
    Fire: resolveOther('Fire'),
    Cold: resolveOther('Cold'),
    Lightning: resolveOther('Lightning'),
    Chaos: resolveOther('Chaos'),
  };
}

export function resolveDesktopBossSkillDisplayDamage(
  skill: EvaluatedUpstreamPoe1BossSkill,
  rawInputs: Record<string, string | number | boolean> | undefined,
  rollMode: EnemyDamageRollMode = 'Average',
): Record<DefenceDamageType, number> {
  if (skill.damageType === 'DamageOverTime') {
    return { Physical: 0, Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 };
  }
  const incoming = resolveDesktopBossSkillRolledIncomingDamage(skill, rawInputs, rollMode);
  const dmgMult = 1 + skill.enemyDamageIncPct / 100;
  const conv = skill.skillPhysConversions;
  const totalConvPct = Object.values(conv).reduce((sum, pct) => sum + (pct ?? 0), 0);
  const convScale = 1 / Math.max(100, totalConvPct);
  const physMult = poe1MonsterPhysConversionMult(skill.effectiveLevel);
  return {
    Physical: Math.round(incoming.Physical * (1 - Math.min(100, totalConvPct) / 100) * dmgMult),
    Fire: Math.round((incoming.Fire + incoming.Physical * (conv.Fire ?? 0) * convScale * physMult) * dmgMult),
    Cold: Math.round((incoming.Cold + incoming.Physical * (conv.Cold ?? 0) * convScale * physMult) * dmgMult),
    Lightning: Math.round((incoming.Lightning + incoming.Physical * (conv.Lightning ?? 0) * convScale * physMult) * dmgMult),
    Chaos: Math.round((incoming.Chaos + incoming.Physical * (conv.Chaos ?? 0) * convScale) * dmgMult),
  };
}

/**
 * Clears active WebPoB `bossSkillPreset`-owned inputs and saved `_prePreset*` tier snapshots
 * when the user explicitly changes `Enemy Type` in Configuration, while preserving explicit
 * custom hit/penetration values.
 */
export function clearEnemyHitPresetOnEnemyTypeChange(
  game: GameId,
  rawInputs: Record<string, string | number | boolean> | undefined,
): Record<string, string | number | boolean> | undefined {
  if (!rawInputs) return undefined;
  const nextRaw: Record<string, string | number | boolean> = { ...rawInputs };
  delete nextRaw.enemyIsBoss;
  delete nextRaw.__enemyIsUber;
  for (const key of INTERNAL_PRESET_SAVED_KEYS) {
    delete nextRaw[key];
  }
  const activePreset = findBossSkillPreset(game, String(rawInputs.bossSkillPreset ?? ''));
  const hasDesktopPreset =
    game === 'poe1' &&
    typeof rawInputs.presetBossSkills === 'string' &&
    rawInputs.presetBossSkills.trim() !== '' &&
    rawInputs.presetBossSkills.trim() !== 'None';
  if (activePreset) {
    for (const key of ENEMY_HIT_RAW_INPUT_KEYS) {
      delete nextRaw[key];
    }
    delete nextRaw.presetBossSkills;
    delete nextRaw.enemyDamageRollRange;
  } else if (hasDesktopPreset) {
    delete nextRaw.presetBossSkills;
    delete nextRaw.enemyDamageRollRange;
    delete nextRaw.bossSkillPreset;
    delete nextRaw.enemyDamageType;
  }
  return nextRaw;
}

export function resolveUpstreamPoe1SkillForPresetId(
  presetId: string | undefined,
): { upstreamName: string; isUber: boolean; earlierUber?: boolean } | undefined {
  if (!presetId) return undefined;
  for (const [upstreamName, entry] of Object.entries(UPSTREAM_POB1_BOSS_SKILL_PRESET_MAP)) {
    if (entry.normal === presetId) {
      return { upstreamName, isUber: false, ...(entry.earlierUber ? { earlierUber: true } : {}) };
    }
    if (entry.uber === presetId) {
      return { upstreamName, isUber: true, ...(entry.earlierUber ? { earlierUber: true } : {}) };
    }
  }
  return undefined;
}

export function resolveBossSkillPresetFromUpstreamName(
  upstreamName: string | undefined,
  isUberOrPinnacle?: 'None' | 'Boss' | 'Guardian' | 'Pinnacle' | 'Uber' | string,
): BossSkillPreset | undefined {
  if (!upstreamName || upstreamName === 'None') return undefined;
  const entry = UPSTREAM_POB1_BOSS_SKILL_PRESET_MAP[upstreamName.trim()];
  if (!entry) return undefined;
  const useUber =
    isUberOrPinnacle === 'Uber' ||
    (entry.earlierUber === true && isUberOrPinnacle === 'Pinnacle');
  return findBossSkillPreset('poe1', useUber ? entry.uber : entry.normal);
}

/**
 * When `rawInputs.bossSkillPreset` names a valid known preset (i.e. the user has not converted
 * the hit into a Custom Hit, which deletes `bossSkillPreset`), ensures materialized penetration
 * and overwhelm rawInputs match `preset.penetration` so legacy share codes (e.g. v0.9.87
 * `uber_maven_memory_game` with fabricated 15% tri-ele pen) never retain stale penetration.
 */
function shallowEqualRawInputs(
  a: Record<string, string | number | boolean>,
  b: Record<string, string | number | boolean>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false;
  }
  return true;
}

export function reconcileBossPresetRawInputs(
  game: GameId,
  rawInputs: Record<string, string | number | boolean> | undefined,
  opts?: { enemyLevel?: number; desktopConfigSave?: boolean },
): Record<string, string | number | boolean> | undefined {
  if (!rawInputs || typeof rawInputs.bossSkillPreset !== 'string') return rawInputs;
  const tag = rawInputs.bossSkillPreset.trim();
  if (tag === 'custom' || tag === 'default') {
    if (rawInputs.presetBossSkills === undefined && rawInputs.enemyDamageRollRange === undefined) {
      return rawInputs;
    }
    const nextRaw: Record<string, string | number | boolean> = { ...rawInputs };
    delete nextRaw.presetBossSkills;
    delete nextRaw.enemyDamageRollRange;
    return nextRaw;
  }
  const preset = findBossSkillPreset(game, tag);
  if (!preset) return rawInputs;
  const nextRaw: Record<string, string | number | boolean> = { ...rawInputs };
  const hasDesktopField = rawInputs.presetBossSkills !== undefined;
  const isDesktopSave = Boolean(opts?.desktopConfigSave);
  const importedDesktopSkill = typeof rawInputs.presetBossSkills === 'string' ? rawInputs.presetBossSkills.trim() : '';
  const hasVal = (key: string) =>
    rawInputs[key] !== undefined && rawInputs[key] !== '' && Number.isFinite(Number(rawInputs[key]));

  const mappedUpstream = game === 'poe1' ? resolveUpstreamPoe1SkillForPresetId(preset.id) : undefined;
  const isConvertingSkill =
    mappedUpstream?.upstreamName === 'Maven Memory Game' || mappedUpstream?.upstreamName === 'Sirus Meteor';
  const dropStaleNativeTag = () => {
    delete nextRaw.bossSkillPreset;
    if (!importedDesktopSkill || importedDesktopSkill === 'None') {
      delete nextRaw.presetBossSkills;
      delete nextRaw.enemyDamageRollRange;
    }
    return shallowEqualRawInputs(rawInputs, nextRaw) ? rawInputs : nextRaw;
  };

  const rawDamageType = typeof rawInputs.enemyDamageType === 'string' ? rawInputs.enemyDamageType.trim() : '';
  if (rawDamageType === 'Average') {
    return dropStaleNativeTag();
  }
  if (game === 'poe1' && !hasDesktopField && isConvertingSkill) {
    const nonPhysZeroOrAbsent = (['Fire', 'Cold', 'Lightning', 'Chaos'] as const).every(
      (type) => !hasVal(`enemy${type}Damage`) || Number(rawInputs[`enemy${type}Damage`]) === 0,
    );
    if (hasVal('enemyPhysicalDamage') && Number(rawInputs.enemyPhysicalDamage) > 0 && nonPhysZeroOrAbsent) {
      return dropStaleNativeTag();
    }
  }

  if (hasDesktopField || isDesktopSave) {
    if (mappedUpstream) {
      if (importedDesktopSkill !== mappedUpstream.upstreamName) {
        return dropStaleNativeTag();
      }
    } else if (importedDesktopSkill && importedDesktopSkill !== 'None') {
      return dropStaleNativeTag();
    }

    const rawTier =
      typeof rawInputs.enemyIsBoss === 'string' && rawInputs.enemyIsBoss.trim() !== ''
        ? rawInputs.enemyIsBoss.trim()
        : isDesktopSave
          ? 'Pinnacle'
          : '';
    if (rawTier !== '') {
      const expectedNonUber = preset.enemyIsBoss === 'Guardian' ? 'Boss' : preset.enemyIsBoss;
      const tierMatches = preset.isUber
        ? rawTier === 'Uber'
        : rawTier === expectedNonUber || (preset.enemyIsBoss === 'Guardian' && rawTier === 'Guardian');
      if (!tierMatches) return dropStaleNativeTag();
    }
    if (hasVal('enemyDamageRollRange')) {
      return dropStaleNativeTag();
    }
    if (isDesktopSave ? rawDamageType !== preset.enemyDamageType : rawDamageType !== '' && rawDamageType !== preset.enemyDamageType) {
      return dropStaleNativeTag();
    }

    const tierDefaultElePen =
      !mappedUpstream && isDesktopSave ? (rawTier === 'Uber' ? 8 : rawTier === 'Pinnacle' ? 3 : 0) : undefined;
    const penExpected = [
      ['enemyPhysicalOverwhelm', preset.penetration?.PhysicalOverwhelm ?? 0, false],
      ['enemyFirePen', preset.penetration?.Fire ?? 0, true],
      ['enemyColdPen', preset.penetration?.Cold ?? 0, true],
      ['enemyLightningPen', preset.penetration?.Lightning ?? 0, true],
      ['enemyChaosPen', preset.penetration?.Chaos ?? 0, false],
    ] as const;
    for (const [penKey, expectedPen, isEle] of penExpected) {
      if (hasVal(penKey)) {
        if (Number(rawInputs[penKey]) !== expectedPen) {
          return dropStaleNativeTag();
        }
      } else if (!mappedUpstream && isDesktopSave) {
        const omittedPen = isEle ? (tierDefaultElePen ?? 0) : 0;
        if (expectedPen !== omittedPen) {
          return dropStaleNativeTag();
        }
      }
    }

    const rawLevelNum = hasVal('enemyLevel') ? Number(rawInputs.enemyLevel) : opts?.enemyLevel;
    const effectiveLevel =
      typeof rawLevelNum === 'number' && Number.isFinite(rawLevelNum) && rawLevelNum > 0
        ? Math.max(1, Math.min(85, Math.round(rawLevelNum)))
        : preset.enemyLevel;

    if (isConvertingSkill) {
      const nonPhysZeroOrAbsent = (['Fire', 'Cold', 'Lightning', 'Chaos'] as const).every(
        (type) => !hasVal(`enemy${type}Damage`) || Number(rawInputs[`enemy${type}Damage`]) === 0,
      );
      if (!nonPhysZeroOrAbsent) {
        return dropStaleNativeTag();
      }
      if (hasVal('enemyPhysicalDamage')) {
        const physNum = Number(rawInputs.enemyPhysicalDamage);
        const canonicalAvg = preset.preConversionTotalDamage?.Average;
        const legacyMavenBase =
          preset.id === 'uber_maven_memory_game' ? 25500 : preset.id === 'maven_memory_game' ? 15000 : undefined;
        if (physNum !== canonicalAvg && physNum !== legacyMavenBase) {
          return dropStaleNativeTag();
        }
      } else {
        if (effectiveLevel !== preset.enemyLevel) {
          return dropStaleNativeTag();
        }
        nextRaw.enemyPhysicalDamage = preset.damage.Physical;
        nextRaw.enemyFireDamage = preset.damage.Fire;
        nextRaw.enemyColdDamage = preset.damage.Cold;
        nextRaw.enemyLightningDamage = preset.damage.Lightning;
        nextRaw.enemyChaosDamage = preset.damage.Chaos;
      }
    } else {
      const upstreamEval = mappedUpstream
        ? evaluateUpstreamPoe1BossSkill(mappedUpstream.upstreamName, {
            enemyLevel: effectiveLevel,
            enemyIsBoss: preset.isUber ? 'Uber' : preset.enemyIsBoss === 'Guardian' ? 'Boss' : 'Pinnacle',
            rollRange: 70,
            characterLevel: effectiveLevel,
          })
        : undefined;
      for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const dmgKey = `enemy${type}Damage`;
        const expectedDmg = preset.damage[type];
        const legacyFireball = game === 'poe1' && preset.id === 'maven_fireball' && type === 'Fire' ? 11400 : undefined;
        if (hasVal(dmgKey)) {
          const dmgNum = Number(rawInputs[dmgKey]);
          if (dmgNum !== expectedDmg && dmgNum !== legacyFireball) {
            return dropStaleNativeTag();
          }
        } else if (!mappedUpstream && isDesktopSave) {
          return dropStaleNativeTag();
        } else if (expectedDmg > 0) {
          if (upstreamEval?.placeholderDamage[type] !== expectedDmg) {
            return dropStaleNativeTag();
          }
          nextRaw[dmgKey] = expectedDmg;
        } else {
          nextRaw[dmgKey] = 0;
        }
      }
    }
    if (!nextRaw.enemyDamageType) {
      nextRaw.enemyDamageType = preset.enemyDamageType;
    }
  }

  const rawPhys = Number(nextRaw.enemyPhysicalDamage ?? 0);
  const rawFire = Number(nextRaw.enemyFireDamage ?? 0);
  const rawCold = Number(nextRaw.enemyColdDamage ?? 0);
  const rawLight = Number(nextRaw.enemyLightningDamage ?? 0);
  const rawChaos = Number(nextRaw.enemyChaosDamage ?? 0);
  const presetMult = poe1MonsterPhysConversionMult(preset.enemyLevel);
  if (
    game === 'poe1' &&
    importedDesktopSkill === 'Maven Memory Game' &&
    (preset.id === 'maven_memory_game' || preset.id === 'uber_maven_memory_game') &&
    rawPhys > 0 &&
    rawFire === 0 &&
    rawCold === 0 &&
    rawLight === 0
  ) {
    const perEle = Math.round((rawPhys * presetMult) / 3);
    nextRaw.enemyPhysicalDamage = 0;
    nextRaw.enemyFireDamage = perEle;
    nextRaw.enemyColdDamage = perEle;
    nextRaw.enemyLightningDamage = perEle;
    nextRaw.enemyChaosDamage = 0;
  } else if (
    game === 'poe1' &&
    importedDesktopSkill === 'Sirus Meteor' &&
    (preset.id === 'sirus_meteor' || preset.id === 'uber_sirus_meteor') &&
    rawPhys > 0 &&
    rawFire === 0 &&
    rawLight === 0 &&
    rawChaos === 0
  ) {
    const quarter = Math.round(rawPhys * 0.25);
    const convEle = Math.round(rawPhys * 0.25 * presetMult);
    nextRaw.enemyPhysicalDamage = quarter;
    nextRaw.enemyFireDamage = convEle;
    nextRaw.enemyColdDamage = 0;
    nextRaw.enemyLightningDamage = convEle;
    nextRaw.enemyChaosDamage = quarter;
  }
  delete nextRaw.presetBossSkills;
  delete nextRaw.enemyDamageRollRange;
  const penPairs = [
    ['enemyPhysicalOverwhelm', preset.penetration?.PhysicalOverwhelm],
    ['enemyFirePen', preset.penetration?.Fire],
    ['enemyColdPen', preset.penetration?.Cold],
    ['enemyLightningPen', preset.penetration?.Lightning],
    ['enemyChaosPen', preset.penetration?.Chaos],
  ] as const;
  for (const [rawKey, penVal] of penPairs) {
    if (penVal && penVal > 0) nextRaw[rawKey] = penVal;
    else delete nextRaw[rawKey];
  }
  return shallowEqualRawInputs(rawInputs, nextRaw) ? rawInputs : nextRaw;
}

/**
 * Reconciles persisted `build.config.rawInputs` for active native boss presets while returning
 * the exact `build` reference unchanged when no reconciliation is required.
 */
export function reconcileBuildBossPresetConfig(build: Build): Build {
  const currentRaw = build.config?.rawInputs;
  if (!currentRaw || currentRaw.bossSkillPreset === undefined) return build;
  const reconciledRaw = reconcileBossPresetRawInputs(build.game, currentRaw, {
    enemyLevel: build.config.enemyLevel,
  });
  if (reconciledRaw === currentRaw) return build;
  return {
    ...build,
    config: {
      ...build.config,
      ...(reconciledRaw !== undefined ? { rawInputs: reconciledRaw } : {}),
    },
  };
}

export function findBossSkillPreset(game: GameId, id?: string): BossSkillPreset | undefined {
  if (!id || id === 'default' || id === 'custom') return undefined;
  return BOSS_SKILL_PRESETS.find((preset) => preset.game === game && preset.id === id);
}

export function resolvePresetDamageForRollMode(
  preset: BossSkillPreset,
  rollMode: EnemyDamageRollMode = 'Average',
): BossSkillPreset['damage'] {
  if (rollMode === 'Average' || !preset.damageRange) {
    return { ...preset.damage };
  }
  const idx = rollMode === 'Min' ? 0 : 1;
  return {
    Physical: preset.damageRange.Physical?.[idx] ?? preset.damage.Physical,
    Fire: preset.damageRange.Fire?.[idx] ?? preset.damage.Fire,
    Cold: preset.damageRange.Cold?.[idx] ?? preset.damage.Cold,
    Lightning: preset.damageRange.Lightning?.[idx] ?? preset.damage.Lightning,
    Chaos: preset.damageRange.Chaos?.[idx] ?? preset.damage.Chaos,
  };
}

export function resolveNativeConvertedPresetBasePhysical(
  preset: BossSkillPreset,
  rawInputs?: Record<string, string | number | boolean>,
  rollMode: EnemyDamageRollMode = 'Average',
): number | undefined {
  if (preset.game !== 'poe1' || !preset.preConversionTotalDamage) return undefined;
  const dmgTypes: readonly DefenceDamageType[] = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];
  const matchesCanonical =
    !rawInputs ||
    dmgTypes.every((type) => {
      const val = rawInputs[`enemy${type}Damage`];
      return val === undefined || val === '' || Number(val) === preset.damage[type];
    });
  if (matchesCanonical) {
    return preset.preConversionTotalDamage[rollMode];
  }
  const readType = (type: DefenceDamageType) => {
    const val = rawInputs[`enemy${type}Damage`];
    return val !== undefined && val !== '' && Number.isFinite(Number(val)) ? Number(val) : preset.damage[type];
  };
  const rawPhys = readType('Physical');
  const rawFire = readType('Fire');
  const rawCold = readType('Cold');
  const rawLight = readType('Lightning');
  const rawChaos = readType('Chaos');
  const presetMult = poe1MonsterPhysConversionMult(preset.enemyLevel);
  const rollScale = rollMode === 'Min' ? 0.85 : rollMode === 'Max' ? 1.15 : 1;
  if (
    (preset.id === 'maven_memory_game' || preset.id === 'uber_maven_memory_game') &&
    rawPhys === 0 &&
    rawChaos === 0 &&
    rawFire > 0 &&
    rawFire === rawCold &&
    rawCold === rawLight
  ) {
    return Math.round((rawFire * 3) / presetMult) * rollScale;
  }
  if (
    (preset.id === 'sirus_meteor' || preset.id === 'uber_sirus_meteor') &&
    rawCold === 0 &&
    rawPhys > 0 &&
    Math.abs(rawPhys - rawChaos) <= 1 &&
    Math.abs(rawFire - rawLight) <= 1 &&
    Math.abs(rawFire - rawPhys * presetMult) <= 4
  ) {
    return Math.round((rawPhys + rawFire + rawLight + rawChaos) / (0.5 + 0.5 * presetMult)) * rollScale;
  }
  return undefined;
}

export function evaluateNativeConvertedPresetDamageAtLevel(
  preset: BossSkillPreset,
  basePhysical: number,
  effectiveEnemyLevel: number,
): Record<DefenceDamageType, number> {
  const mult = poe1MonsterPhysConversionMult(effectiveEnemyLevel);
  if (preset.id === 'maven_memory_game' || preset.id === 'uber_maven_memory_game') {
    const ele = (basePhysical * mult) / 3;
    return { Physical: 0, Fire: ele, Cold: ele, Lightning: ele, Chaos: 0 };
  }
  if (preset.id === 'sirus_meteor' || preset.id === 'uber_sirus_meteor') {
    return {
      Physical: basePhysical * 0.25,
      Fire: basePhysical * 0.25 * mult,
      Cold: 0,
      Lightning: basePhysical * 0.25 * mult,
      Chaos: basePhysical * 0.25,
    };
  }
  return { ...preset.damage };
}

export function resolveNativeBossPresetDisplayDamage(
  preset: BossSkillPreset,
  rawInputs?: Record<string, string | number | boolean>,
  rollMode: EnemyDamageRollMode = 'Average',
  isSelected = false,
  effectiveEnemyLevel?: number,
): Record<DefenceDamageType, number> {
  const convertedBasePhys = resolveNativeConvertedPresetBasePhysical(
    preset,
    isSelected ? rawInputs : undefined,
    rollMode,
  );
  if (convertedBasePhys !== undefined) {
    const targetLevel = isSelected && effectiveEnemyLevel !== undefined ? effectiveEnemyLevel : preset.enemyLevel;
    const converted = evaluateNativeConvertedPresetDamageAtLevel(preset, convertedBasePhys, targetLevel);
    return {
      Physical: Math.round(converted.Physical),
      Fire: Math.round(converted.Fire),
      Cold: Math.round(converted.Cold),
      Lightning: Math.round(converted.Lightning),
      Chaos: Math.round(converted.Chaos),
    };
  }
  const dmgTypes: readonly DefenceDamageType[] = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];
  const hasStoredDiff =
    isSelected &&
    Boolean(rawInputs) &&
    dmgTypes.some((type) => {
      const val = rawInputs?.[`enemy${type}Damage`];
      return val !== undefined && val !== '' && Number.isFinite(Number(val)) && Number(val) !== preset.damage[type];
    });
  const rollScale = rollMode === 'Min' ? 0.85 : rollMode === 'Max' ? 1.15 : 1;
  const base = hasStoredDiff
    ? {
        Physical: Number(rawInputs?.enemyPhysicalDamage ?? preset.damage.Physical) * rollScale,
        Fire: Number(rawInputs?.enemyFireDamage ?? preset.damage.Fire) * rollScale,
        Cold: Number(rawInputs?.enemyColdDamage ?? preset.damage.Cold) * rollScale,
        Lightning: Number(rawInputs?.enemyLightningDamage ?? preset.damage.Lightning) * rollScale,
        Chaos: Number(rawInputs?.enemyChaosDamage ?? preset.damage.Chaos) * rollScale,
      }
    : resolvePresetDamageForRollMode(preset, rollMode);
  const dmgMult = 1 + (preset.enemyDamageIncPct ?? 0) / 100;
  return {
    Physical: Math.round(base.Physical * dmgMult),
    Fire: Math.round(base.Fire * dmgMult),
    Cold: Math.round(base.Cold * dmgMult),
    Lightning: Math.round(base.Lightning * dmgMult),
    Chaos: Math.round(base.Chaos * dmgMult),
  };
}

export function applyEnemyHitFieldEdit(
  raw: Record<string, string | number | boolean>,
  key: string,
  value: string | number,
  opts?: {
    game?: GameId;
    rolledDamage?: BossSkillPreset['damage'];
    effectiveEnemyLevel?: number;
    summaryRollMode?: EnemyDamageRollMode;
  },
): Record<string, string | number | boolean> {
  const rawPresetId = typeof raw.bossSkillPreset === 'string' ? raw.bossSkillPreset : undefined;
  const nativePreset = opts?.game
    ? findBossSkillPreset(opts.game, rawPresetId)
    : findBossSkillPreset('poe1', rawPresetId) ?? findBossSkillPreset('poe2', rawPresetId);
  const reconciledGame = opts?.game ?? nativePreset?.game;
  const reconciledBase = reconciledGame
    ? reconcileBossPresetRawInputs(reconciledGame, raw, { enemyLevel: opts?.effectiveEnemyLevel })
    : raw;
  const rawInputs: Record<string, string | number | boolean> = { ...(reconciledBase ?? raw) };
  const hasNativeOrCustomTag = Boolean(nativePreset) || rawInputs.bossSkillPreset === 'custom';
  const hasDesktopPreset =
    opts?.game !== 'poe2' &&
    !hasNativeOrCustomTag &&
    typeof rawInputs.presetBossSkills === 'string' &&
    rawInputs.presetBossSkills.trim() !== '' &&
    rawInputs.presetBossSkills.trim() !== 'None' &&
    Object.hasOwn(UPSTREAM_POB1_BOSS_SKILLS, rawInputs.presetBossSkills.trim());
  const rawRoll = rawInputs.enemyHitRollMode ?? opts?.summaryRollMode;
  const mode: EnemyDamageRollMode = rawRoll === 'Min' || rawRoll === 'Max' ? rawRoll : 'Average';
  const materialized =
    opts?.rolledDamage ??
    (nativePreset
      ? resolveNativeBossPresetDisplayDamage(
          nativePreset,
          rawInputs,
          mode,
          true,
          opts?.effectiveEnemyLevel ?? nativePreset.enemyLevel,
        )
      : undefined);
  if (materialized && !hasDesktopPreset) {
    for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      rawInputs[`enemy${type}Damage`] = materialized[type];
    }
    delete rawInputs.enemyHitRollMode;
  }
  if (nativePreset && !hasDesktopPreset && nativePreset.enemyIsBoss === 'Pinnacle') {
    for (const ele of ['Fire', 'Cold', 'Lightning'] as const) {
      const penKey = `enemy${ele}Pen`;
      if (penKey !== key && (rawInputs[penKey] === undefined || rawInputs[penKey] === '')) {
        rawInputs[penKey] = nativePreset.penetration?.[ele] ?? 0;
      }
    }
  }
  delete rawInputs.bossSkillPreset;
  if (nativePreset && nativePreset.enemyIsBoss !== 'Pinnacle') {
    delete rawInputs.enemyIsBoss;
    delete rawInputs.__enemyIsUber;
  }
  if (!hasDesktopPreset || key === 'enemyDamageType') {
    delete rawInputs.presetBossSkills;
    delete rawInputs.enemyDamageRollRange;
  }
  if (value === '') {
    delete rawInputs[key];
  } else if (key === 'enemyDamageType') {
    rawInputs[key] = String(value);
  } else {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(parsed)) {
      rawInputs[key] = Math.min(1e12, Math.max(0, parsed));
    }
  }
  return rawInputs;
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
  delete nextRaw.presetBossSkills;
  delete nextRaw.enemyDamageRollRange;
  const hasSnapshot =
    prevRaw._prePresetEnemyLevel !== undefined ||
    prevRaw._prePresetEnemyIsBoss !== undefined ||
    prevRaw._prePresetRawEnemyIsBoss !== undefined;

  if (!preset) {
    for (const key of SURVIVE_LAB_RAW_INPUT_KEYS) {
      delete nextRaw[key];
    }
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
    } else if (prevRaw.bossSkillPreset !== undefined) {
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

export const SOLVER_MAX_HIT_CEILING = 1e12;

export function isSolverCeilingReached(value: number): boolean {
  return !Number.isFinite(value) || value >= SOLVER_MAX_HIT_CEILING - 1;
}

export function formatCompactHitBound(value: number, locale: Locale = 'en'): string {
  const n = Number.isFinite(value) ? Math.max(0, value) : SOLVER_MAX_HIT_CEILING;
  if (locale === 'zh-CN' || locale === 'zh-TW') {
    const isTw = locale === 'zh-TW';
    if (n >= 1e12) return `≥ ${+(n / 1e12).toFixed(1)}${isTw ? '兆' : '万亿'}`;
    if (n >= 1e8) return `≥ ${+(n / 1e8).toFixed(1)}${isTw ? '億' : '亿'}`;
    if (n >= 1e4) return `≥ ${+(n / 1e4).toFixed(1)}${isTw ? '萬' : '万'}`;
    return `≥ ${Math.round(n).toLocaleString('en-US')}`;
  }
  if (n >= 1e12) return `≥ ${+(n / 1e12).toFixed(1)}T`;
  if (n >= 1e9) return `≥ ${+(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `≥ ${+(n / 1e6).toFixed(1)}M`;
  return `≥ ${Math.round(n).toLocaleString('en-US')}`;
}
