import { KeywordFlag, ModFlag, type GameId, type LocalizedText } from '@webpob/core';
import {
  getOfficialPoe2SpectresPayload,
  type Poe2MonsterCategory,
  type Poe2SpectreCombatMod,
  type Poe2SpectreMonsterData,
  type Poe2SpectreSkillData,
  type Poe2SpectresPayload,
} from './poe2/poe2Spectres.js';

export type SpectreCompanionRole = 'damage' | 'aura';

export interface SpectreCompanionEntry {
  /** Canonical upstream PoB monster metadata ID (`skillMinion`). */
  readonly id: string;
  /** Optional case-insensitive lookup aliases (monster short keys or legacy names). */
  readonly aliases?: readonly string[];
  readonly game: GameId;
  /** Trilingual display name (`en` / `zh-CN` / `zh-TW`). */
  readonly name: LocalizedText;
  /** Primary role category (`damage` vs `aura`). */
  readonly role: SpectreCompanionRole;
  /** Whether this Spectre grants a player/party-affecting aura, buff, charge, or enemy debuff. */
  readonly grantsPlayerBuff?: boolean;
  /** Trilingual combat / aura summary shown in `SkillsTab`. */
  readonly summary: LocalizedText;
  /** Search keywords across EN / ZH-CN / ZH-TW. */
  readonly searchKeywords: readonly string[];
  /** Monster damage multiplier (`m.damage`). */
  readonly damageMult: number;
  /** Base attack or cast time in seconds (`m.attackTime`). */
  readonly attackTime: number;
  /** Monster life multiplier (`m.life`). */
  readonly lifeMult: number;
  /** Base critical strike chance percentage. */
  readonly critChance: number;
  /** Whether primary damaging skill is a Spell (`true`) vs Attack (`false`). */
  readonly isSpell?: boolean;
  /** PoE 1 monster spell effectiveness parameters (`poe1MonsterSpellDamage`). */
  readonly spellBaseEffectiveness?: number;
  readonly spellIncrementalEffectiveness?: number;
  /** Spell damage type when `isSpell` is true. */
  readonly spellElement?: 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos';
  /** Minion skill types used by `supportCompatibility` for support gem matching & DPS sorting. */
  readonly minionSkillTypes: readonly string[];
  readonly modFlags: number;
  readonly keywordFlags: number;
  /** Multi-hit / multi-projectile volley count per action when > 1. */
  readonly dpsMultiplier?: number;
  /** Innate damage conversions on the monster's primary skill. */
  readonly conversions?: Readonly<Partial<Record<string, number>>>;
  /** PoE 2 flat Spirit reservation when raised via `Summon Spectre` (`Bind Spectre`). */
  readonly poe2SpectreSpirit?: number;
  /** PoE 2 percentage Spirit reservation when tamed via `Tame Beast` / `Tamed Companion`. */
  readonly poe2CompanionSpiritPct?: number;
  /** Upstream PoB1/PoB2 `m.skillList`. */
  readonly skillList?: readonly string[];
  /** PoE 2 monster category (`Beast`, `Humanoid`, `Undead`, `Demon`, `Construct`, etc.). */
  readonly monsterCategory?: Poe2MonsterCategory;
  /** Upstream PoB2 `extraFlags.recommendedSpectre` / `recommendedBeast`. */
  readonly recommendedSpectre?: boolean;
  readonly recommendedBeast?: boolean;
  /** Localized capture / spawn areas (`WorldAreas`). */
  readonly spawnLocations?: {
    readonly en: readonly string[];
    readonly zh?: readonly string[];
    readonly zhTw?: readonly string[];
  };
  /** Base monster resistances `[fire, cold, lightning, chaos]` (Spectre vs Companion). */
  readonly resistances?: readonly [number, number, number, number];
  readonly companionResistances?: readonly [number, number, number, number];
  readonly armourMult?: number;
  readonly evasionMult?: number;
  readonly energyShieldMult?: number;
  readonly damageSpread?: number;
  /** Resolved ordered PoE 2 monster skills (1-based `skillMinionSkill` index). */
  readonly skills?: readonly Poe2SpectreSkillData[];
  /** Optional inherent monster mod lines. */
  readonly monsterMods?: readonly string[];
  /** `true` only when upstream PoB2 `Spectres.lua` does NOT set `baseDamageIgnoresAttackSpeed = true`. */
  readonly atkSpdDmg?: boolean;
  /** Structured offensive combat mods parsed from upstream `Spectres.lua` `modList`. */
  readonly mMods?: ReadonlyArray<Poe2SpectreCombatMod>;
}

export const POE1_SPECTRE_CATALOG: readonly SpectreCompanionEntry[] = [
  {
    id: 'Metadata/Monsters/WickerMan/WickerMan',
    aliases: ['Wicker Man', 'Wickerman'],
    game: 'poe1',
    name: { en: 'Wicker Man', zh: '柳条人', zhTw: '柳條人' },
    role: 'damage',
    summary: { en: 'Melee Attack + Righteous Fire', zh: '近战攻击 + 正义之火', zhTw: '近戰攻擊 + 正義之火' },
    searchKeywords: ['wicker man', 'wickerman', 'fire', '柳条人', '柳條人', '正义之火', '正義之火'],
    damageMult: 1.5,
    attackTime: 1.755,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['Melee', 'WickerManRighteousFire', 'WickerManMoltenStrike', 'MonsterRighteousFireWhileSpectred'],
  },
  {
    id: 'Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac',
    aliases: ['Pyromaniac', 'Forged Frostbearer'],
    game: 'poe1',
    name: { en: 'Forged Frostbearer', zh: '锻造霜卫', zhTw: '鍛造霜衛' },
    role: 'damage',
    summary: {
      en: 'Cold Mortar Spell · Area + Projectile Volley',
      zh: '冰霜迫击法术 · 范围 + 投射物齐射',
      zhTw: '冰冷迫擊法術 · 範圍 + 投射物齊射',
    },
    searchKeywords: ['cold', 'spell', 'mortar', 'projectile', 'area', 'frost', '冰霜', '法术', '投射物'],
    damageMult: 1.4,
    attackTime: 1.5,
    lifeMult: 1.68,
    critChance: 5,
    isSpell: true,
    spellBaseEffectiveness: 3.5,
    spellIncrementalEffectiveness: 0.045000001788139,
    spellElement: 'Cold',
    minionSkillTypes: ['Spell', 'Damage', 'Area', 'Projectile', 'ProjectilesFromUser', 'Multicastable', 'Triggerable', 'AreaSpell', 'Cold'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
    skillList: ['MMSPyromaniacIceMortar', 'CrucibleIceStormTrap'],
  },
  {
    id: 'Metadata/Monsters/T17/Necropolis/NecropolisCasters/NecropolisCaster1',
    aliases: ['NecropolisCaster1', 'Wretched Defiler'],
    game: 'poe1',
    name: { en: 'Wretched Defiler', zh: '卑劣亵渎者', zhTw: '卑劣褻瀆者' },
    role: 'damage',
    summary: {
      en: 'Lightning Projectile Spell · 3× Rapid Volley',
      zh: '闪电投射物法术 · 3 连发高频齐射',
      zhTw: '閃電投射物法術 · 3 連發高頻齊射',
    },
    searchKeywords: ['lightning', 'spell', 'projectile', 't17', 'defiler', '闪电', '法术', '投射物'],
    damageMult: 1.6,
    attackTime: 0.9,
    lifeMult: 2.1,
    critChance: 6,
    isSpell: true,
    spellBaseEffectiveness: 2.1,
    spellIncrementalEffectiveness: 0.042,
    spellElement: 'Lightning',
    dpsMultiplier: 3,
    minionSkillTypes: ['Spell', 'Damage', 'Projectile', 'ProjectilesFromUser', 'Multicastable', 'Triggerable', 'Lightning'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['NecropolisCasterLightningVolley'],
  },
  {
    id: 'Metadata/Monsters/LeagueBetrayal/BetrayalSecretPolice2',
    aliases: ['BetrayalSecretPolice2', 'Syndicate Operative'],
    game: 'poe1',
    name: { en: 'Syndicate Operative', zh: '辛迪加侦查员', zhTw: '辛迪加偵查員' },
    role: 'damage',
    summary: {
      en: 'Ranged Physical Dagger Attack · 3× Fan Volley',
      zh: '远程物理匕首攻击 · 3 枚扇形飞刃',
      zhTw: '遠程物理匕首攻擊 · 3 枚扇形飛刃',
    },
    searchKeywords: ['physical', 'attack', 'projectile', 'ranged', 'syndicate', '物理', '攻击', '投射物', '侦查员'],
    damageMult: 1.15,
    attackTime: 1.2,
    lifeMult: 1.5,
    critChance: 6,
    dpsMultiplier: 3,
    minionSkillTypes: ['Attack', 'Damage', 'Projectile', 'ProjectilesFromUser', 'RangedAttack', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['SecretPoliceCurveDagger', 'MeleeAtAnimationSpeed'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hydra/HydraHigh_',
    aliases: ['HydraHigh_', 'HydraHigh', 'Perfect Hydra'],
    game: 'poe1',
    name: { en: 'Perfect Hydra', zh: '完美九头蛇', zhTw: '完美九頭蛇' },
    role: 'damage',
    grantsPlayerBuff: true,
    summary: {
      en: 'Cold Bow Attack + Hatred Aura (20% Extra Cold, 16% More Cold)',
      zh: '冰霜弓箭攻击 + 憎恨光环（20% 物理额外冰霜，16% 总增冰伤）',
      zhTw: '冰冷弓箭攻擊 + 憎恨光環（20% 物理額外冰冷，16% 更多冰傷）',
    },
    searchKeywords: ['hatred', 'cold', 'bow', 'projectile', 'attack', 'aura', '憎恨', '冰霜', '光环', '九头蛇'],
    damageMult: 4.5,
    attackTime: 1.5,
    lifeMult: 0.86,
    critChance: 5,
    conversions: { PhysicalToCold: 50 },
    minionSkillTypes: ['Attack', 'Damage', 'Projectile', 'ProjectilesFromUser', 'RangedAttack', 'Area', 'Cold'],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Cold | KeywordFlag.Hit,
    skillList: ['AzmeriHydraDoomArrow', 'AzmeriHydraBarrage', 'AzmeriHydraForkArrow', 'AzmeriHydraHatred'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_',
    aliases: ['AdmiralHigh_', 'AdmiralHigh', 'Perfect Naval Officer'],
    game: 'poe1',
    name: { en: 'Perfect Naval Officer', zh: '完美海军军官', zhTw: '完美海軍軍官' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Precision Aura (Accuracy + Crit Chance, activates Precision Watcher\'s Eye) + 5% Reduced Cold Damage Taken',
      zh: '精准光环（命中值 + 暴击几率，触发精准三相珠宝）+ 承受冰霜伤害降低 5%',
      zhTw: '精準光環（命中值 + 暴擊機率，觸發精準三相珠寶）+ 承受冰冷傷害減少 5%',
    },
    searchKeywords: [
      'precision', 'accuracy', 'crit', 'cold', 'fortify', 'naval', 'officer', 'admiral', 'aura',
      '精准', '命中', '暴击', '海军军官', '完美海军军官', '冰霜减伤', '光环',
    ],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 3.15,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Cold'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Cold | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeedCold', 'AzmeriAdmiralDoubleStrike', 'AzmeriAdmiralPrecision'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh',
    aliases: ['KudukuHigh', 'Perfect Spirit of Fortune'],
    game: 'poe1',
    name: { en: 'Perfect Spirit of Fortune', zh: '完美幸运之灵', zhTw: '完美幸運之靈' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Wrath Aura (Spell More + Attack Added Lightning) + Ally Lightning Hits are Lucky',
      zh: '雷霆光环（法术总增闪电 + 攻击附加闪电）+ 友军闪电击中伤害幸运',
      zhTw: '雷霆光環（法術更多閃電 + 攻擊附加閃電）+ 友軍閃電擊中傷害幸運',
    },
    searchKeywords: ['wrath', 'lightning', 'lucky', 'aura', 'fortune', '雷霆', '幸运', '闪电', '光环'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 3.75,
    critChance: 6,
    isSpell: true,
    spellBaseEffectiveness: 1.8,
    spellIncrementalEffectiveness: 0.038,
    spellElement: 'Lightning',
    minionSkillTypes: ['Spell', 'Damage', 'Area', 'Projectile', 'Lightning', 'Multicastable'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['AzmeriKudukuShockNova', 'AzmeriKudukuSparkExtraProj', 'AzmeriKudukuWrath'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    aliases: ['TigerHigh', 'Perfect Forest Tiger'],
    game: 'poe1',
    name: { en: 'Perfect Forest Tiger', zh: '完美森林猛虎', zhTw: '完美森林猛虎' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Haste Aura (+19% Attack/Cast Speed, +13% Move Speed)',
      zh: '迅捷光环（+19% 攻施速度，+13% 移速）',
      zhTw: '迅捷光環（+19% 攻施速度，+13% 移速）',
    },
    searchKeywords: ['haste', 'frenzy', 'speed', 'aura', 'tiger', 'melee', '迅捷', '狂怒球', '速度', '猛虎'],
    damageMult: 1.8,
    attackTime: 1.2,
    lifeMult: 1.8,
    critChance: 10,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Multistrikeable', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriTigerSpiritFangs', 'AzmeriTigerHaste'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/RobotArgusHigh',
    aliases: ['RobotArgusHigh', 'RobotArgusHigh__', 'RobotArgusMid', 'Perfect Hulking Miscreation'],
    game: 'poe1',
    name: { en: 'Perfect Hulking Miscreation', zh: '完美庞大畸怪', zhTw: '完美龐大畸怪' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Construct Buff (+100% Damage, +30% Speed) + 30% Extra Lightning',
      zh: '构装体强化（+100% 伤害，+30% 速度）+ 召唤物额外闪电伤',
      zhTw: '構裝體強化（+100% 傷害，+30% 速度）+ 召喚物額外閃電傷',
    },
    searchKeywords: ['construct', 'lightning', 'minion', 'buff', 'hulking', 'miscreation', '构装', '畸怪', '召唤'],
    damageMult: 2.3,
    attackTime: 1.35,
    lifeMult: 3.6,
    critChance: 5,
    conversions: { PhysicalToLightning: 50 },
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Multistrikeable', 'Lightning'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriRobotArgusOvercharge'],
  },
  {
    id: 'Metadata/Monsters/BloodChieftain/MonkeyChiefBloodEnrage',
    aliases: ['MonkeyChiefBloodEnrage', 'Carnage Chieftain'],
    game: 'poe1',
    name: { en: 'Carnage Chieftain', zh: '杀戮酋长', zhTw: '殺戮酋長' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Mass Frenzy · Grants Frenzy Charges to Nearby Allies',
      zh: '群体狂怒 · 为周围友军与召唤物赋予狂怒球',
      zhTw: '群體狂怒 · 為周圍友軍與召喚物賦予狂怒球',
    },
    searchKeywords: ['frenzy', 'charge', 'ape', 'chieftain', 'buff', '狂怒球', '绿球', '酋长'],
    damageMult: 1.5,
    attackTime: 1.905,
    lifeMult: 2.4,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'MassFrenzy'],
  },
  {
    id: 'Metadata/Monsters/BloodChieftain/MonkeyChiefPowerEnrage',
    aliases: ['MonkeyChiefPowerEnrage', 'Host Chieftain', 'Stygian Silverback'],
    game: 'poe1',
    name: { en: 'Host Chieftain', zh: '宿主酋长', zhTw: '宿主酋長' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Mass Power · Grants Power Charges to Nearby Allies',
      zh: '群体暴击 · 为周围友军与召唤物赋予暴击球',
      zhTw: '群體暴擊 · 為周圍友軍與召喚物賦予暴擊球',
    },
    searchKeywords: ['power', 'charge', 'crit', 'ape', 'chieftain', 'buff', '暴击球', '蓝球', '宿主'],
    damageMult: 1.5,
    attackTime: 1.905,
    lifeMult: 2.4,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'MassPower'],
  },
  {
    id: 'Metadata/Monsters/AtlasExiles/CrusaderInfluenceMonsters/CrusaderArenaMaster',
    aliases: ['CrusaderArenaMaster', 'AdjudicatorGrandMasterSpectre', 'ArenaMaster', 'Arena Master'],
    game: 'poe1',
    name: { en: 'Arena Master', zh: '竞技场大师', zhTw: '競技場大師' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Banner Warcry · +20% Attack/Cast Speed & +20% Damage to Allies',
      zh: '竞技战吼 · 周围友军 +20% 攻施速度与 +20% 伤害',
      zhTw: '競技戰吼 · 周圍友軍 +20% 攻施速度與 +20% 傷害',
    },
    searchKeywords: ['arena', 'speed', 'damage', 'warcry', 'buff', '竞技场', '攻速', '增伤'],
    damageMult: 1.85,
    attackTime: 1.5,
    lifeMult: 3.0,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Multistrikeable', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'ArenaMasterBuff'],
  },
  {
    id: 'Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1',
    aliases: ['HellscapePaleElite1', 'HellscapePaleElite2Spectre', 'Pale Seraphim'],
    game: 'poe1',
    name: { en: 'Pale Seraphim', zh: '苍白炽天使', zhTw: '蒼白熾天使' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Debuff · Enemies Take 15% Increased Damage',
      zh: '易伤减益 · 使敌人承受的伤害提高 15%',
      zhTw: '易傷減益 · 使敵人承受的傷害增加 15%',
    },
    searchKeywords: ['debuff', 'pale', 'seraphim', 'damage taken', '苍白', '炽天使', '易伤', '承受伤害'],
    damageMult: 1.65,
    attackTime: 1.5,
    lifeMult: 2.7,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'HellscapePaleEliteDebuff'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh',
    aliases: ['CasterDemonHigh', 'Perfect Pain Artist'],
    game: 'poe1',
    name: { en: 'Perfect Pain Artist', zh: '完美苦痛艺术家', zhTw: '完美苦痛藝術家' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Zealotry Aura (Spell More + Spell Crit) + +30% Ally Crit Multi',
      zh: '狂热光环（法术总增 + 法术暴击）+ 友军 +30% 暴击伤害',
      zhTw: '狂熱光環（法術更多 + 法術暴擊）+ 友軍 +30% 暴擊傷害',
    },
    searchKeywords: ['zealotry', 'spell', 'crit', 'aura', 'pain artist', '狂热', '暴击', '法术', '苦痛'],
    damageMult: 1.25,
    attackTime: 1.32,
    lifeMult: 1.44,
    critChance: 6,
    minionSkillTypes: ['Spell', 'Damage', 'Projectile', 'Multicastable'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit,
    skillList: ['AzmeriCasterDemonProjectile', 'ABTTAzmeriCasterDemonCritMultiAura', 'AzmeriCasterDemonSpellDamageAura'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/VikingHigh',
    aliases: ['VikingHigh', 'Perfect Forest Warrior'],
    game: 'poe1',
    name: { en: 'Perfect Forest Warrior', zh: '完美森林战士', zhTw: '完美森林戰士' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Permanent Onslaught Aura (+20% Attack, Cast & Move Speed)',
      zh: '常驻猛攻光环（+20% 攻击、施法与移动速度）',
      zhTw: '常駐猛攻光環（+20% 攻擊、施法與移動速度）',
    },
    searchKeywords: ['onslaught', 'cull', 'speed', 'warrior', 'aura', '猛攻', '扑杀', '森林战士'],
    damageMult: 1.95,
    attackTime: 1.65,
    lifeMult: 3.0,
    critChance: 5,
    conversions: { PhysicalToFire: 50 },
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Fire'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeedFire', 'AzmeriVikingCyclone', 'AzmeriVikingUpheaval'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TurtleHigh',
    aliases: ['TurtleHigh', 'Perfect Guardian Turtle'],
    game: 'poe1',
    name: { en: 'Perfect Guardian Turtle', zh: '完美守护巨龟', zhTw: '完美守護巨龜' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Determination Aura (44% More Armour + Level-Scaled Base Armour) + 5% PDR',
      zh: '坚定光环（44% 总增护甲 + 随等级成长基础护甲）+ 5% 物理减伤',
      zhTw: '堅定光環（44% 更多護甲 + 隨等級成長基礎護甲）+ 5% 物理減傷',
    },
    searchKeywords: ['determination', 'armour', 'pdr', 'tank', 'turtle', 'aura', '坚定', '护甲', '巨龟'],
    damageMult: 1.73,
    attackTime: 1.5,
    lifeMult: 4.5,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriTurtleDetermination'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/HarvestBirdHigh',
    aliases: ['HarvestBirdHigh', 'Perfect Primal Thunderbird'],
    game: 'poe1',
    name: { en: 'Perfect Primal Thunderbird', zh: '完美原始雷鸟', zhTw: '完美原始雷鳥' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Grace Aura (30% More Evasion + Level-Scaled Evasion) + -20% Lightning Exposure',
      zh: '优雅光环（30% 总增闪避 + 随等级成长基础闪避）+ -20% 闪电曝露',
      zhTw: '優雅光環（30% 更多閃避 + 隨等級成長基礎閃避）+ -20% 閃電曝露',
    },
    searchKeywords: ['grace', 'evasion', 'thunderbird', 'lightning', 'aura', '优雅', '闪避', '雷鸟'],
    damageMult: 1.65,
    attackTime: 1.4,
    lifeMult: 2.2,
    critChance: 6,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Lightning'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriHarvestBirdGrace'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriHigh',
    aliases: ['GeofriHigh', 'GeofriLow', 'Perfect Blasphemer'],
    game: 'poe1',
    name: { en: 'Perfect Blasphemer', zh: '完美亵渎者', zhTw: '完美褻瀆者' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Smite Lightning Aura + Vulnerability Curse (+25% Phys Taken)',
      zh: '惩击闪电光环 + 脆弱诅咒（敌人承受物理伤害 +25%）',
      zhTw: '懲擊閃電光環 + 脆弱詛咒（敵人承受物理傷害 +25%）',
    },
    searchKeywords: ['smite', 'vulnerability', 'lightning', 'curse', 'aura', '惩击', '脆弱', '闪电'],
    damageMult: 2.25,
    attackTime: 1.5,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Lightning'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriGeofriSlam', 'AzmeriGeofriSmite'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GoddessHigh',
    aliases: ['GoddessHigh', 'Perfect Judgemental Spirit'],
    game: 'poe1',
    name: { en: 'Perfect Judgemental Spirit', zh: '完美审判之灵', zhTw: '完美審判之靈' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Discipline Aura (Level-Scaled Base ES + +30% ES Recharge Rate)',
      zh: '纪律光环（随等级成长基础护盾 + +30% 护盾充能速率）',
      zhTw: '紀律光環（隨等級成長基礎護盾 + +30% 護盾充能速率）',
    },
    searchKeywords: ['discipline', 'energy shield', 'es', 'aura', '纪律', '护盾', '审判之灵'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.03,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Area', 'Projectile'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit,
    skillList: ['AzmeriGoddessSpiritMortar', 'AzmeriGoddessAura', 'AzmeriGoddessDiscipline'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
    aliases: ['OakHigh', 'Perfect Warlord'],
    game: 'poe1',
    name: { en: 'Perfect Warlord', zh: '完美督军', zhTw: '完美督軍' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Vitality Aura (Level-Scaled Life Regen, activates Vitality Watcher\'s Eye) + Enduring Cry',
      zh: '活力光环（每秒生命回复随灵体等级成长，触发活力三相珠宝）+ 坚决战吼',
      zhTw: '活力光環（每秒生命回復隨幽魂等級成長，觸發活力三相珠寶）+ 堅決戰吼',
    },
    searchKeywords: ['vitality', 'regen', 'endurance', 'warlord', 'aura', '活力', '秒回', '红球', '督军'],
    damageMult: 1.73,
    attackTime: 1.5,
    lifeMult: 3.0,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriOakEnduringCry', 'AzmeriOakVitality'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TankyZombieHigh',
    aliases: ['TankyZombieHigh', 'Perfect Meatsack'],
    game: 'poe1',
    name: { en: 'Perfect Meatsack', zh: '完美肉袋', zhTw: '完美肉袋' },
    role: 'aura',
    summary: {
      en: 'Ultra-High Minion Life (7.0× Life Multiplier)',
      zh: '超高生命肉盾（7.0 倍基础生命倍率）',
      zhTw: '超高生命肉盾（7.0 倍基礎生命倍率）',
    },
    searchKeywords: ['life', 'tank', 'meatsack', '肉袋', '生命'],
    damageMult: 1.65,
    attackTime: 1.5,
    lifeMult: 7.0,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriZombieCausticGroundWhenHit'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Mannequin/MannequinHigh_',
    aliases: ['MannequinHigh_', 'Perfect Dark Marionette'],
    game: 'poe1',
    name: { en: 'Perfect Dark Marionette', zh: '完美黑暗木偶', zhTw: '完美黑暗木偶' },
    role: 'damage',
    summary: {
      en: 'Auto-Reform Corpse Minion · Scorch Explosion',
      zh: '死亡自动重塑 · 自爆焦灼灵体',
      zhTw: '死亡自動重塑 · 自爆焦灼幽魂',
    },
    searchKeywords: ['marionette', 'explode', 'scorch', 'minion instability', '木偶', '自爆', '焦灼'],
    damageMult: 1.25,
    attackTime: 1.5,
    lifeMult: 2.88,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Area', 'Fire'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'DarkMarionetteExplodePerfect'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/DemonBossHigh',
    aliases: ['DemonBossHigh', 'Perfect Blood Demon'],
    game: 'poe1',
    name: { en: 'Perfect Blood Demon', zh: '完美鲜血恶魔', zhTw: '完美鮮血惡魔' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Pride Aura (Enemies Take More Physical Damage) + Melee Fire',
      zh: '尊严光环（使敌人承受总增物理伤害）+ 近战火焰攻击',
      zhTw: '尊嚴光環（使敵人承受更多物理傷害）+ 近戰火焰攻擊',
    },
    searchKeywords: ['pride', 'physical', 'blood demon', 'aura', '尊严', '物理', '鲜血恶魔'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 3.75,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Fire'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeedFire', 'AzmeriDemonPhysicalDamageAura'],
  },
  {
    id: 'Metadata/Monsters/Hellion/Hellion3Spectre',
    aliases: ['Hellion3Spectre', 'Ruins Hellion'],
    game: 'poe1',
    name: { en: 'Ruins Hellion', zh: '废墟地狱犬', zhTw: '廢墟地獄犬' },
    role: 'aura',
    summary: {
      en: 'Rallying Cry Buff + Taunt Enemies',
      zh: '激励战吼增益 + 嘲讽周围敌人',
      zhTw: '激勵戰吼增益 + 嘲諷周圍敵人',
    },
    searchKeywords: ['hellion', 'rallying cry', 'taunt', '地狱犬', '激励战吼'],
    damageMult: 1.85,
    attackTime: 1.5,
    lifeMult: 1.0,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'HellionRallyingCry'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hailrake/HailrakeHigh',
    aliases: ['HailrakeHigh', 'Perfect Frozen Cannibal'],
    game: 'poe1',
    name: { en: 'Perfect Frozen Cannibal', zh: '完美冰霜食人族', zhTw: '完美冰霜食人族' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Purity of Ice Aura (+Cold Resistance & +Max Cold Resistance)',
      zh: '冰霜净化光环（+冰霜抗性与 +冰霜抗性上限）',
      zhTw: '冰霜淨化光環（+冰冷抗性與 +冰冷抗性上限）',
    },
    searchKeywords: ['purity', 'ice', 'cold', 'resist', 'cannibal', 'aura', '冰霜净化', '冰抗', '抗性上限', '食人族'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Cold', 'Area'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed', 'AzmeriHailrakeColdResistAura'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Firefury/FirefuryHigh_',
    aliases: ['FirefuryHigh_', 'FirefuryHigh', 'Perfect Fiery Cannibal'],
    game: 'poe1',
    name: { en: 'Perfect Fiery Cannibal', zh: '完美烈焰食人族', zhTw: '完美烈焰食人族' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Purity of Fire Aura (+Fire Resistance & +Max Fire Resistance)',
      zh: '火焰净化光环（+火焰抗性与 +火焰抗性上限）',
      zhTw: '火焰淨化光環（+火焰抗性與 +火焰抗性上限）',
    },
    searchKeywords: ['purity', 'fire', 'resist', 'cannibal', 'aura', '火焰净化', '火抗', '抗性上限', '食人族'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Fire', 'Area'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Fire | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeedFire', 'AzmeriFirefuryFireResistAura'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TentacleMinionHigh',
    aliases: ['TentacleMinionHigh', 'Perfect Eldritch Eye'],
    game: 'poe1',
    name: { en: 'Perfect Eldritch Eye', zh: '完美异界之眼', zhTw: '完美異界之眼' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Purity of Lightning Aura (+Lightning Resistance & +Max Lightning Resistance)',
      zh: '闪电净化光环（+闪电抗性与 +闪电抗性上限）',
      zhTw: '閃電淨化光環（+閃電抗性與 +閃電抗性上限）',
    },
    searchKeywords: ['purity', 'lightning', 'resist', 'eldritch', 'eye', 'aura', '闪电净化', '电抗', '抗性上限', '异界之眼'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Lightning', 'Projectile'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
    skillList: ['AzmeriTentacleMinionLightningResistAura'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/ManaPhantasmHigh',
    aliases: ['ManaPhantasmHigh', 'ManaPhantasmMid', 'Perfect Primal Demiurge', 'Primal Demiurge'],
    game: 'poe1',
    name: { en: 'Perfect Primal Demiurge', zh: '完美原始造物主', zhTw: '完美原始造物主' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Clarity Aura (+19 Mana Regen/s, activates Clarity Watcher\'s Eye)',
      zh: '清晰光环（+19 每秒魔力回复，触发清晰三相珠宝）',
      zhTw: '清晰光環（+19 每秒魔力回復，觸發清晰三相珠寶）',
    },
    searchKeywords: ['clarity', 'mana', 'regen', 'demiurge', 'aura', '清晰', '回蓝', '魔力回复', '造物主'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Projectile'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit,
    skillList: ['AzmeriPhantasmClarity'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AnimatedSwordHigh_',
    aliases: ['AnimatedSwordHigh_', 'AnimatedSwordHigh', 'Perfect Dancing Sword'],
    game: 'poe1',
    name: { en: 'Perfect Dancing Sword', zh: '完美舞动之剑', zhTw: '完美舞動之劍' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Ally Buff (+20% Impale Chance & +30% Impale Effect)',
      zh: '友军增益（+20% 穿刺几率与 +30% 穿刺效果）',
      zhTw: '友軍增益（+20% 穿刺機率與 +30% 穿刺效果）',
    },
    searchKeywords: ['impale', 'physical', 'sword', 'dancing', 'buff', '穿刺', '物理', '舞动之剑'],
    damageMult: 1.65,
    attackTime: 1.35,
    lifeMult: 2.25,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/MegaSkeletonHigh',
    aliases: ['MegaSkeletonHigh', 'Perfect Runic Skeleton'],
    game: 'poe1',
    name: { en: 'Perfect Runic Skeleton', zh: '完美符文骷髅', zhTw: '完美符文骷髏' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Player Buff (5% More Attack Physical Damage)',
      zh: '玩家增益（攻击物理伤害总增 5%）',
      zhTw: '玩家增益（攻擊物理傷害更多 5%）',
    },
    searchKeywords: ['physical', 'attack', 'more', 'runic', 'skeleton', 'buff', '物理', '总增', '符文骷髅'],
    damageMult: 1.8,
    attackTime: 1.5,
    lifeMult: 2.8,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Physical'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed'],
  },
  {
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/DualstrikeDemonHigh',
    aliases: ['DualstrikeDemonHigh', 'Perfect Slashing Horror'],
    game: 'poe1',
    name: { en: 'Perfect Slashing Horror', zh: '完美斩击恐魔', zhTw: '完美斬擊恐魔' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Player Buff (Gain 5% of Physical Damage as Extra Fire Damage)',
      zh: '玩家增益（获得 5% 物理伤害的额外火焰伤害）',
      zhTw: '玩家增益（獲得 5% 物理傷害的額外火焰傷害）',
    },
    searchKeywords: ['fire', 'physical', 'extra', 'slashing', 'horror', 'buff', '火焰', '额外伤', '斩击恐魔'],
    damageMult: 1.8,
    attackTime: 1.4,
    lifeMult: 2.6,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Fire'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
    skillList: ['MeleeAtAnimationSpeed'],
  },
  {
    id: 'Metadata/Monsters/MinerLarge/MinerLargeCommanderBreachSpectre',
    aliases: ['MinerLargeCommanderBreachSpectre', 'They of Tul'],
    game: 'poe1',
    name: { en: 'They of Tul', zh: '托沃之徒', zhTw: '托沃之徒' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Snow Cloak Buff (+15% Chance to Avoid All Damage)',
      zh: '雪幕增益（+15% 几率避免所有伤害）',
      zhTw: '雪幕增益（+15% 機率避免所有傷害）',
    },
    searchKeywords: ['tul', 'avoid', 'defence', 'cold', 'buff', '托沃之徒', '避免伤害'],
    damageMult: 1.5,
    attackTime: 1.5,
    lifeMult: 2.5,
    critChance: 5,
    minionSkillTypes: ['Spell', 'Damage', 'Area', 'Cold'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
    skillList: ['BreachBlizzardSpectre'],
  },
  {
    id: 'Metadata/Monsters/Hellion/HellionBreachHowlSpectre',
    aliases: ['HellionBreachHowlSpectre', "Xoph's Favoured"],
    game: 'poe1',
    name: { en: "Xoph's Favoured", zh: '索伏之选', zhTw: '索伏之選' },
    role: 'aura',
    grantsPlayerBuff: true,
    summary: {
      en: 'Empowering Howl (+20% of Physical Damage as Extra Fire Damage)',
      zh: '强化嚎叫（获得 20% 物理伤害的额外火焰伤害）',
      zhTw: '強化嚎叫（獲得 20% 物理傷害的額外火焰傷害）',
    },
    searchKeywords: ['xoph', 'fire', 'extra', 'howl', 'warcry', 'buff', '索伏之选', '额外火焰'],
    damageMult: 1.6,
    attackTime: 1.5,
    lifeMult: 2.4,
    critChance: 5,
    minionSkillTypes: ['Attack', 'Damage', 'Melee', 'Fire'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
    skillList: ['EmpoweringHowlSpectre'],
  },
];

export const POE2_SPECTRE_COMPANION_CATALOG: readonly SpectreCompanionEntry[] = [
  {
    id: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
    aliases: ['VaalGuardMortarLiving', 'Vaal Guard'],
    game: 'poe2',
    name: { en: 'Vaal Guard', zh: '瓦尔守卫', zhTw: '瓦爾守衛' },
    role: 'damage',
    summary: {
      en: 'Explosive Fire Oil Grenade · Projectile + Area Attack',
      zh: '爆炸火焰油弹 · 投射物 + 范围轰炸攻击',
      zhTw: '爆炸火焰油彈 · 投射物 + 範圍轟炸攻擊',
    },
    searchKeywords: ['vaal', 'guard', 'grenade', 'fire', 'mortar', 'projectile', '瓦尔', '守卫', '榴弹', '火焰'],
    damageMult: 1.65,
    attackTime: 1.35,
    lifeMult: 1.5,
    critChance: 6,
    conversions: { PhysicalToFire: 80 },
    poe2SpectreSpirit: 50,
    poe2CompanionSpiritPct: 30,
    monsterCategory: 'Humanoid',
    minionSkillTypes: ['Attack', 'Projectile', 'Area', 'Grenade', 'Fire', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Fire | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/NettleAnt/NettleAntSummoned',
    aliases: ['NettleAntSummoned', 'Frozen Mandibles', 'Nettle Ant'],
    game: 'poe2',
    name: { en: 'Frozen Mandibles', zh: '冰封巨颚虫', zhTw: '冰封巨顎蟲' },
    role: 'damage',
    summary: {
      en: 'Low-Spirit Fast Cold Melee · High Attack Cadence',
      zh: '低精魂高频冰霜近战 · 快速撕咬攻击',
      zhTw: '低精魂高頻冰冷近戰 · 快速撕咬攻擊',
    },
    searchKeywords: ['frozen', 'mandibles', 'ant', 'cold', 'melee', 'fast', '冰封', '巨颚', '蚂蚁', '冰霜'],
    damageMult: 1.9,
    attackTime: 1.05,
    lifeMult: 1.35,
    critChance: 10,
    conversions: { PhysicalToCold: 60 },
    poe2SpectreSpirit: 38,
    poe2CompanionSpiritPct: 24.9,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Cold', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Cold | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/Quadrilla/QuadrillaBossMinion1',
    aliases: ['QuadrillaBossMinion1', 'Mighty Silverfist'],
    game: 'poe2',
    name: { en: 'Mighty Silverfist (Quadrilla)', zh: '巨力银拳（巨猿）', zhTw: '巨力銀拳（巨猿）' },
    role: 'damage',
    summary: {
      en: 'Heavy Crushing Slam · 15% Base Crit',
      zh: '重型粉碎猛击 · 15% 基础暴击率',
      zhTw: '重型粉碎猛擊 · 15% 基礎暴擊率',
    },
    searchKeywords: ['quadrilla', 'silverfist', 'ape', 'gorilla', 'crit', 'slam', 'melee', '巨猿', '银拳', '暴击'],
    damageMult: 4.63,
    attackTime: 1.995,
    lifeMult: 2.5,
    critChance: 15,
    poe2SpectreSpirit: 99,
    poe2CompanionSpiritPct: 47.4,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Area', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/Quadrilla/Quadrilla',
    aliases: ['Quadrilla'],
    game: 'poe2',
    name: { en: 'Quadrilla', zh: '丛林巨猿', zhTw: '叢林巨猿' },
    role: 'damage',
    summary: {
      en: 'Balanced Melee Slammer · High Base Physical Hit',
      zh: '均衡近战猛击 · 高基础物理单次伤害',
      zhTw: '均衡近戰猛擊 · 高基礎物理單次傷害',
    },
    searchKeywords: ['quadrilla', 'ape', 'slam', 'physical', 'melee', '丛林巨猿', '物理', '近战'],
    damageMult: 3.2,
    attackTime: 1.75,
    lifeMult: 2.6,
    critChance: 12,
    poe2SpectreSpirit: 84,
    poe2CompanionSpiritPct: 42.3,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'Area', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotDaggersLightning',
    aliases: ['VaalZealotDaggersLightning', 'Powered Zealot'],
    game: 'poe2',
    name: { en: 'Powered Zealot', zh: '充能狂热者', zhTw: '充能狂熱者' },
    role: 'damage',
    summary: {
      en: 'Fast Dagger Assault · Low Spirit Reservation',
      zh: '高速双匕突袭 · 低精魂占用灵体/伙伴',
      zhTw: '高速雙匕突襲 · 低精魂佔用幽魂/盟友',
    },
    searchKeywords: ['powered', 'zealot', 'dagger', 'lightning', 'fast', '充能', '狂热者'],
    damageMult: 1.0,
    attackTime: 1.245,
    lifeMult: 1.4,
    critChance: 5,
    poe2SpectreSpirit: 50,
    poe2CompanionSpiritPct: 30,
    monsterCategory: 'Humanoid',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/PlagueBringer/PlagueBringer',
    aliases: ['PlagueBringer', 'Plague Harvester'],
    game: 'poe2',
    name: { en: 'Plague Harvester', zh: '瘟疫收割者', zhTw: '瘟疫收割者' },
    role: 'damage',
    summary: {
      en: 'Heavy Cleaving Scythe · High Physical Base Hit',
      zh: '重型疫病镰刀 · 高基础物理挥砍',
      zhTw: '重型疫病鐮刀 · 高基礎物理揮砍',
    },
    searchKeywords: ['plague', 'harvester', 'physical', 'chaos', 'melee', '瘟疫', '收割者'],
    damageMult: 2.0,
    attackTime: 1.755,
    lifeMult: 2.4,
    critChance: 5,
    poe2SpectreSpirit: 84,
    poe2CompanionSpiritPct: 42.3,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    aliases: ['BrambleRhoa', 'Hasted Companion', 'Bramble Rhoa'],
    game: 'poe2',
    name: { en: 'Bramble Rhoa', zh: '荆棘恐喙鸟', zhTw: '荊棘恐喙鳥' },
    role: 'damage',
    summary: {
      en: 'Physical Melee Beast Companion',
      zh: '物理近战野兽伙伴',
      zhTw: '物理近戰野獸夥伴',
    },
    searchKeywords: ['rhoa', 'companion', 'beast', '恐喙鸟', '野兽', '伙伴'],
    damageMult: 2.1,
    attackTime: 1.35,
    lifeMult: 2.0,
    critChance: 8,
    poe2SpectreSpirit: 60,
    poe2CompanionSpiritPct: 34.2,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/BloodFeverKarui/BloodFeverBoar',
    aliases: ['BloodFeverBoar', 'Diretusk Boar'],
    game: 'poe2',
    name: { en: 'Diretusk Boar', zh: '凶牙野猪', zhTw: '凶牙野豬' },
    role: 'damage',
    summary: {
      en: 'Physical Melee Beast Companion',
      zh: '物理近战野兽伙伴',
      zhTw: '物理近戰野獸夥伴',
    },
    searchKeywords: ['boar', 'companion', 'beast', '野猪', '野兽', '伙伴'],
    damageMult: 2.4,
    attackTime: 1.5,
    lifeMult: 2.2,
    critChance: 8,
    poe2SpectreSpirit: 50,
    poe2CompanionSpiritPct: 30,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
    aliases: ['WerewolfProwler1', 'Moon Clan Prowler', 'Werewolf Prowler'],
    game: 'poe2',
    name: { en: 'Moon Clan Prowler', zh: '月族潜狼', zhTw: '月族潛狼' },
    role: 'damage',
    summary: {
      en: 'Fast Melee Beast Companion',
      zh: '高速近战野兽伙伴',
      zhTw: '高速近戰野獸夥伴',
    },
    searchKeywords: ['wolf', 'werewolf', 'companion', 'beast', '潜狼', '野兽', '伙伴'],
    damageMult: 2.2,
    attackTime: 1.15,
    lifeMult: 1.9,
    critChance: 15,
    poe2SpectreSpirit: 64,
    poe2CompanionSpiritPct: 35.4,
    monsterCategory: 'Beast',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/TerracottaGuardians/TerracottaGuardianSceptre',
    aliases: ['TerracottaGuardianSceptre', 'Terracotta Guardian'],
    game: 'poe2',
    name: { en: 'Terracotta Guardian', zh: '陶俑守卫', zhTw: '陶俑守衛' },
    role: 'damage',
    summary: {
      en: 'Physical Melee Construct Spectre',
      zh: '物理近战构装灵体',
      zhTw: '物理近戰構裝靈體',
    },
    searchKeywords: ['terracotta', 'construct', 'spectre', '陶俑', '灵体'],
    damageMult: 1.8,
    attackTime: 1.4,
    lifeMult: 2.5,
    critChance: 5,
    poe2SpectreSpirit: 53,
    poe2CompanionSpiritPct: 31.2,
    monsterCategory: 'Construct',
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre',
    aliases: ['Cocoon3Spectre', 'Lightless Abomination'],
    game: 'poe2',
    name: { en: 'Lightless Abomination', zh: '无光憎恶', zhTw: '無光憎惡' },
    role: 'damage',
    summary: {
      en: 'Abyssal Chaos Cleaver · 40% Physical Converted to Chaos',
      zh: '深渊混沌重劈 · 40% 物理伤害转化为混沌伤害',
      zhTw: '深淵混沌重劈 · 40% 物理傷害轉化為混沌傷害',
    },
    searchKeywords: ['abyss', 'chaos', 'lightless', 'abomination', '无光', '憎恶', '混沌'],
    damageMult: 2.6,
    attackTime: 1.6,
    lifeMult: 2.8,
    critChance: 8,
    conversions: { PhysicalToChaos: 40 },
    poe2SpectreSpirit: 90,
    poe2CompanionSpiritPct: 44.4,
    monsterCategory: 'Demon',
    minionSkillTypes: ['Attack', 'Melee', 'Area', 'Chaos', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Chaos | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
    aliases: ['WraithSpookyColdSpectre', 'Frost Wraith'],
    game: 'poe2',
    name: { en: 'Frost Wraith', zh: '寒霜幽灵', zhTw: '寒霜幽靈' },
    role: 'damage',
    summary: {
      en: 'Cold Projectile Caster · Ranged Frost Bolt Barrage',
      zh: '冰霜法术施法者 · 远程寒冰弹齐射',
      zhTw: '冰冷法術施法者 · 遠程寒冰彈齊射',
    },
    searchKeywords: ['wraith', 'frost', 'cold', 'spell', 'projectile', '寒霜', '幽灵', '冰霜', '法术'],
    damageMult: 1.75,
    attackTime: 1.1,
    lifeMult: 1.5,
    critChance: 10,
    isSpell: true,
    spellElement: 'Cold',
    poe2SpectreSpirit: 59,
    poe2CompanionSpiritPct: 33.3,
    monsterCategory: 'Undead',
    minionSkillTypes: ['Spell', 'Projectile', 'Area', 'Cold', 'Damage', 'Multicastable'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
  },
];

function buildCatalogLookup(
  entries: readonly SpectreCompanionEntry[],
  prioritizedIds?: ReadonlySet<string>,
): Map<string, SpectreCompanionEntry> {
  const map = new Map<string, SpectreCompanionEntry>();
  const cleanPrefix = (raw: string) =>
    raw.replace(/^(?:companion|spectre|伴侣|伴侶|伙伴|夥伴|盟友|幽魂|灵体|靈體)\s*[：:]\s*/i, '').trim();
  const setIfAbsent = (key: string | undefined, entry: SpectreCompanionEntry) => {
    const normalized = key?.trim().toLowerCase();
    if (normalized && !map.has(normalized)) {
      map.set(normalized, entry);
    }
  };
  // Pass 1: Register every entry's exact full ID first so non-ID names/tails/aliases never overwrite an exact ID.
  for (const entry of entries) {
    map.set(entry.id.toLowerCase(), entry);
  }
  const registerSecondaryKeys = (entry: SpectreCompanionEntry) => {
    const tail = entry.id.split('/').pop();
    setIfAbsent(tail, entry);
    setIfAbsent(entry.name.en, entry);
    setIfAbsent(entry.name.zh, entry);
    setIfAbsent(entry.name.zhTw, entry);
    // Also register base English name without parenthetical tag (e.g. "Bramble Rhoa (Haste Aura)" -> "Bramble Rhoa")
    const strippedEn = entry.name.en.replace(/\s*\([^)]*\)\s*$/, '').trim();
    setIfAbsent(strippedEn, entry);
    for (const alias of entry.aliases ?? []) {
      setIfAbsent(cleanPrefix(alias), entry);
    }
  };
  // Pass 2: Register curated/prioritized entries' names, tails & aliases before hydrated non-curated entries.
  if (prioritizedIds && prioritizedIds.size > 0) {
    for (const entry of entries) {
      if (prioritizedIds.has(entry.id.toLowerCase())) {
        registerSecondaryKeys(entry);
      }
    }
    for (const entry of entries) {
      if (!prioritizedIds.has(entry.id.toLowerCase())) {
        registerSecondaryKeys(entry);
      }
    }
  } else {
    for (const entry of entries) {
      registerSecondaryKeys(entry);
    }
  }
  return map;
}

const POE1_LOOKUP = buildCatalogLookup(POE1_SPECTRE_CATALOG);
const POE2_BUILTIN_LOOKUP = buildCatalogLookup(POE2_SPECTRE_COMPANION_CATALOG);

let cachedPoe2PayloadRef: Poe2SpectresPayload | null = null;
let cachedPoe2Catalog: readonly SpectreCompanionEntry[] = POE2_SPECTRE_COMPANION_CATALOG;
let cachedPoe2Lookup: Map<string, SpectreCompanionEntry> = POE2_BUILTIN_LOOKUP;

const POE2_CURATED_BY_ID = new Map<string, SpectreCompanionEntry>();
const POE2_CURATED_ID_SET = new Set<string>();
for (const entry of POE2_SPECTRE_COMPANION_CATALOG) {
  const lowerId = entry.id.toLowerCase();
  POE2_CURATED_BY_ID.set(lowerId, entry);
  POE2_CURATED_ID_SET.add(lowerId);
}

const POE2_CATEGORY_LABELS: Record<string, { en: string; zh: string; zhTw: string }> = {
  Beast: { en: 'Beast', zh: '野兽', zhTw: '野獸' },
  Humanoid: { en: 'Humanoid', zh: '人形', zhTw: '人形' },
  Undead: { en: 'Undead', zh: '不死', zhTw: '不死' },
  Demon: { en: 'Demon', zh: '恶魔', zhTw: '惡魔' },
  Construct: { en: 'Construct', zh: '构装', zhTw: '構裝' },
  Eldritch: { en: 'Eldritch', zh: '古灵', zhTw: '古靈' },
};

function hydratePoe2MonsterEntry(
  m: Poe2SpectreMonsterData,
  skillsById: Readonly<Record<string, Poe2SpectreSkillData>>,
): SpectreCompanionEntry {
  const curated = POE2_CURATED_BY_ID.get(m.id.toLowerCase());
  const resolvedSkills: Poe2SpectreSkillData[] = [];
  for (const sid of m.skills) {
    const sk = skillsById[sid];
    if (sk) resolvedSkills.push(sk);
  }
  const primarySkill =
    resolvedSkills.find((s) => !/^MeleeAtAnimationSpeed/i.test(s.id) && !s.isAura) ??
    resolvedSkills[0];
  const isSpell = primarySkill ? Boolean(primarySkill.isSpell && !primarySkill.isAttack) : curated?.isSpell ?? false;
  const role: SpectreCompanionRole =
    curated?.role ?? m.role ?? (resolvedSkills.some((s) => s.isAura) ? 'aura' : 'damage');
  const grantsPlayerBuff = curated?.grantsPlayerBuff ?? m.grantsPlayerBuff ?? (role === 'aura');

  const catLabel = POE2_CATEGORY_LABELS[m.cat] ?? { en: m.cat, zh: m.cat, zhTw: m.cat };
  const primarySkillNameEn = primarySkill?.name || (isSpell ? 'Spell' : 'Attack');
  const primarySkillNameZh =
    primarySkill?.nameZh || (primarySkill ? primarySkillNameEn : isSpell ? '法术' : '攻击');
  const primarySkillNameZhTw =
    primarySkill?.nameZhTw || (primarySkill ? primarySkillNameZh : isSpell ? '法術' : '攻擊');
  const defaultSummary: LocalizedText = {
    en: `${catLabel.en} · ${primarySkillNameEn}`,
    zh: `${catLabel.zh} · ${primarySkillNameZh}`,
    zhTw: `${catLabel.zhTw} · ${primarySkillNameZhTw}`,
  };

  const minionSkillTypes =
    primarySkill?.skillTypes?.length
      ? primarySkill.skillTypes
      : curated?.minionSkillTypes ?? (isSpell ? ['Spell', 'Damage'] : ['Attack', 'Melee', 'Damage']);
  const modFlags =
    primarySkill?.modFlags
      ? primarySkill.modFlags
      : curated?.modFlags ?? (isSpell ? ModFlag.Spell | ModFlag.Cast | ModFlag.Hit : ModFlag.Attack | ModFlag.Melee | ModFlag.Hit);
  const keywordFlags =
    primarySkill?.keywordFlags
      ? primarySkill.keywordFlags
      : curated?.keywordFlags ?? (KeywordFlag.Minion | KeywordFlag.Hit | (isSpell ? KeywordFlag.Spell : KeywordFlag.Attack));

  const kwSet = new Set<string>([
    m.en.toLowerCase(),
    m.zh.toLowerCase(),
    (m.zhTw || m.zh).toLowerCase(),
    m.cat.toLowerCase(),
    catLabel.zh.toLowerCase(),
    catLabel.zhTw.toLowerCase(),
    ...(curated?.searchKeywords ?? []),
  ]);
  for (const loc of [...(m.locs ?? []), ...(m.locsZh ?? []), ...(m.locsZhTw ?? [])]) {
    if (loc) kwSet.add(loc.toLowerCase());
  }
  for (const sk of resolvedSkills) {
    if (sk.name) kwSet.add(sk.name.toLowerCase());
    if (sk.nameZh) kwSet.add(sk.nameZh.toLowerCase());
    if (sk.nameZhTw) kwSet.add(sk.nameZhTw.toLowerCase());
  }

  return {
    id: m.id,
    aliases: curated?.aliases,
    game: 'poe2',
    name: {
      en: m.en,
      zh: m.zh || curated?.name.zh || m.en,
      zhTw: m.zhTw || curated?.name.zhTw || m.zh || m.en,
    },
    role,
    grantsPlayerBuff: grantsPlayerBuff || undefined,
    summary: curated?.summary ?? defaultSummary,
    searchKeywords: [...kwSet],
    damageMult: m.dmg,
    attackTime: m.atkTime > 0 ? m.atkTime : (curated?.attackTime ?? 1.5),
    lifeMult: m.life,
    critChance: m.crit,
    isSpell,
    spellBaseEffectiveness: primarySkill?.spellBaseEffectiveness ?? curated?.spellBaseEffectiveness,
    spellIncrementalEffectiveness:
      primarySkill?.spellLinearEffectiveness ??
      primarySkill?.spellIncrementalEffectiveness ??
      curated?.spellIncrementalEffectiveness,
    spellElement: primarySkill?.spellElement ?? curated?.spellElement,
    minionSkillTypes,
    modFlags,
    keywordFlags,
    dpsMultiplier: primarySkill?.dpsMultiplier ?? curated?.dpsMultiplier,
    conversions: primarySkill?.conversions ?? curated?.conversions,
    poe2SpectreSpirit: m.sRes,
    poe2CompanionSpiritPct: m.cRes,
    skillList: m.skills,
    monsterCategory: m.cat,
    recommendedSpectre: m.recS || undefined,
    recommendedBeast: m.recB || undefined,
    spawnLocations: m.locs?.length
      ? { en: m.locs, zh: m.locsZh, zhTw: m.locsZhTw }
      : undefined,
    resistances: m.res,
    companionResistances: m.cResists,
    armourMult: m.armour,
    evasionMult: m.evasion,
    energyShieldMult: m.es,
    damageSpread: m.dmgSpread,
    skills: resolvedSkills.length ? resolvedSkills : undefined,
    monsterMods: m.mods?.length ? m.mods : undefined,
    atkSpdDmg: m.atkSpdDmg || undefined,
    mMods: m.mMods?.length ? m.mMods : undefined,
  };
}

function getResolvedPoe2CatalogAndLookup(): {
  catalog: readonly SpectreCompanionEntry[];
  lookup: Map<string, SpectreCompanionEntry>;
} {
  const payload = getOfficialPoe2SpectresPayload();
  if (!payload) {
    return { catalog: POE2_SPECTRE_COMPANION_CATALOG, lookup: POE2_BUILTIN_LOOKUP };
  }
  if (payload === cachedPoe2PayloadRef) {
    return { catalog: cachedPoe2Catalog, lookup: cachedPoe2Lookup };
  }
  const hydrated: SpectreCompanionEntry[] = payload.monsters.map((m) =>
    hydratePoe2MonsterEntry(m, payload.skills),
  );
  const seenIds = new Set(hydrated.map((e) => e.id.toLowerCase()));
  // Keep any curated fallback entries absent from payload (e.g., synthetic test fixtures)
  for (const curated of POE2_SPECTRE_COMPANION_CATALOG) {
    if (!seenIds.has(curated.id.toLowerCase())) {
      hydrated.push(curated);
    }
  }
  cachedPoe2PayloadRef = payload;
  cachedPoe2Catalog = hydrated;
  cachedPoe2Lookup = buildCatalogLookup(hydrated, POE2_CURATED_ID_SET);
  return { catalog: cachedPoe2Catalog, lookup: cachedPoe2Lookup };
}

export function getSpectreCompanionCatalog(game: GameId): readonly SpectreCompanionEntry[] {
  return game === 'poe2' ? getResolvedPoe2CatalogAndLookup().catalog : POE1_SPECTRE_CATALOG;
}

const POE1_SUPPORT_BUFF_PRIORITY: readonly string[] = [
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TurtleHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/VikingHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/HarvestBirdHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GoddessHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hydra/HydraHigh_',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/DemonBossHigh',
  'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriHigh',
  'Metadata/Monsters/BloodChieftain/MonkeyChiefBloodEnrage',
  'Metadata/Monsters/BloodChieftain/MonkeyChiefPowerEnrage',
  'Metadata/Monsters/AtlasExiles/CrusaderInfluenceMonsters/CrusaderArenaMaster',
  'Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1',
];

/** Returns all PoE 1 buff/aura-granting Support Spectres ordered by endgame popularity. */
export function getPoe1SupportBuffSpectres(): readonly SpectreCompanionEntry[] {
  const rank = new Map(POE1_SUPPORT_BUFF_PRIORITY.map((id, idx) => [id, idx]));
  return POE1_SPECTRE_CATALOG.filter((e) => e.grantsPlayerBuff).sort((a, b) => {
    const ra = rank.get(a.id) ?? 999;
    const rb = rank.get(b.id) ?? 999;
    return ra - rb;
  });
}

const DISTINCT_POE1_NON_PERFECT_TAILS = new Set<string>([
  'admiralmid__',
  'admiralmid',
  'kudukumid',
  'casterdemonmid',
  'turtlemid_',
  'turtlemid',
  'harvestbirdmid',
  'animatedswordmid',
  'oakmid',
  'manaphantasmmid',
  'geofrimid_',
  'geofrilow',
  'robotargusmid',
]);

/**
 * Resolves a canonical lowercase tail key for a PoE 1 Spectre ID while keeping distinct
 * non-Perfect (`Mid` / `Low`) Azmeri corpse variants separate from their `High` Perfect forms.
 * Shared across calc (`reservationRuntime.ts`) and UI (`skillsDpsAndSpectre.ts`) so toggles
 * and runtime mute matching never diverge.
 */
export function resolvePoe1SpectreTailKey(sid: string): string {
  const trimmed = sid.trim();
  if (!trimmed) return '';
  const rawTail = trimmed.split('/').pop()?.toLowerCase() ?? '';
  if (DISTINCT_POE1_NON_PERFECT_TAILS.has(rawTail)) {
    return rawTail;
  }
  const catalogMatch = findSpectreCompanionEntry('poe1', trimmed);
  const canonicalId = catalogMatch?.id ?? trimmed;
  return canonicalId.split('/').pop()?.toLowerCase() ?? rawTail;
}

/**
 * Returns a canonical ID for a PoE 1 Spectre while preserving distinct non-Perfect (`Mid`/`Low`)
 * corpse IDs verbatim instead of collapsing them onto a `High` Perfect catalog entry.
 */
export function canonicalizePoe1SpectreIdPreservingVariant(sid: string): string {
  const trimmed = sid.trim();
  if (!trimmed) return '';
  const rawTail = trimmed.split('/').pop()?.toLowerCase() ?? '';
  if (DISTINCT_POE1_NON_PERFECT_TAILS.has(rawTail)) {
    return trimmed;
  }
  return findSpectreCompanionEntry('poe1', trimmed)?.id ?? trimmed;
}

export function findSpectreCompanionEntry(
  game: GameId,
  skillMinion?: string | null,
  nameSpec?: string | null,
): SpectreCompanionEntry | undefined {
  const lookup = game === 'poe2' ? getResolvedPoe2CatalogAndLookup().lookup : POE1_LOOKUP;
  const candidates: Array<{ value: string | null | undefined; isPrimaryId: boolean }> = [
    { value: skillMinion, isPrimaryId: true },
    { value: nameSpec, isPrimaryId: false },
  ];
  for (const { value: candidate, isPrimaryId } of candidates) {
    if (!candidate) continue;
    const raw = candidate.trim();
    if (!raw || /^(?:none|nil)$/i.test(raw)) continue;
    const lower = raw.toLowerCase();
    const direct = lookup.get(lower);
    if (direct) return direct;
    if (game === 'poe2' && lower.startsWith('metadata/monsters/')) {
      // Full PoE 2 metadata paths must match exact monster ID, never a colliding tail or nameSpec fallback.
      if (isPrimaryId) return undefined;
      continue;
    }
    const stripped = raw
      .replace(/^(?:companion|spectre|伴侣|伴侶|伙伴|夥伴|盟友|幽魂|灵体|靈體)\s*[：:]\s*/i, '')
      .trim()
      .toLowerCase();
    if (stripped) {
      const byStripped = lookup.get(stripped);
      if (byStripped) return byStripped;
      if (game === 'poe2' && stripped.startsWith('metadata/monsters/')) {
        if (isPrimaryId) return undefined;
        continue;
      }
    }
    const tail = raw.split('/').pop()?.toLowerCase();
    if (tail) {
      const byTail = lookup.get(tail);
      if (byTail) return byTail;
    }
  }
  return undefined;
}
