import { KeywordFlag, ModFlag, type GameId, type LocalizedText } from '@webpob/core';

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
  /** Innate physical conversions on the monster's primary skill. */
  readonly conversions?: Partial<
    Record<'PhysicalToFire' | 'PhysicalToCold' | 'PhysicalToLightning' | 'PhysicalToChaos', number>
  >;
  /** PoE 2 flat Spirit reservation when raised via `Summon Spectre` (`Bind Spectre`). */
  readonly poe2SpectreSpirit?: number;
  /** PoE 2 percentage Spirit reservation when tamed via `Tame Beast` / `Tamed Companion`. */
  readonly poe2CompanionSpiritPct?: number;
  /** Upstream PoB1 `m.skillList`. */
  readonly skillList?: readonly string[];
}

export const POE1_SPECTRE_CATALOG: readonly SpectreCompanionEntry[] = [
  {
    id: 'Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac',
    aliases: ['Pyromaniac', 'Forged Frostbearer'],
    game: 'poe1',
    name: { en: 'Forged Frostbearer', zh: '锻造霜卫', zhTw: '鍛造霜衛' },
    role: 'damage',
    summary: {
      en: 'Cold Mortar Spell · Area + Projectile Volley',
      zh: '冰霜迫击法术 · 范围 + 投射物齐射',
      zhTw: '冰霜迫擊法術 · 範圍 + 投射物齊射',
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
    summary: {
      en: 'Cold Bow Attack + Hatred Aura (20% Extra Cold, 16% More Cold)',
      zh: '冰霜弓箭攻击 + 憎恨光环（20% 物理额外冰霜，16% 更多冰伤）',
      zhTw: '冰霜弓箭攻擊 + 憎恨光環（20% 物理額外冰霜，16% 更多冰傷）',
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
    id: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh',
    aliases: ['KudukuHigh', 'Perfect Spirit of Fortune'],
    game: 'poe1',
    name: { en: 'Perfect Spirit of Fortune', zh: '完美幸运之灵', zhTw: '完美幸運之靈' },
    role: 'aura',
    summary: {
      en: 'Wrath Aura + Ally Lightning Hits are Lucky',
      zh: '雷霆光环 + 友军闪电击中伤害幸运',
      zhTw: '雷霆光環 + 友軍閃電擊中傷害幸運',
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
    summary: {
      en: 'Haste Aura (+19% Cast/Attack Speed) + Frenzy Charges',
      zh: '迅捷光环（+19% 攻施速度）+ 狂怒球支援',
      zhTw: '迅捷光環（+19% 攻施速度）+ 狂怒球支援',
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
    aliases: ['RobotArgusHigh', 'RobotArgusMid', 'Perfect Hulking Miscreation'],
    game: 'poe1',
    name: { en: 'Perfect Hulking Miscreation', zh: '完美庞大畸怪', zhTw: '完美龐大畸怪' },
    role: 'aura',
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
    aliases: ['CrusaderArenaMaster', 'ArenaMaster', 'Arena Master'],
    game: 'poe1',
    name: { en: 'Arena Master', zh: '竞技场大师', zhTw: '競技場大師' },
    role: 'aura',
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
    aliases: ['HellscapePaleElite1', 'Pale Seraphim'],
    game: 'poe1',
    name: { en: 'Pale Seraphim', zh: '苍白炽天使', zhTw: '蒼白熾天使' },
    role: 'aura',
    summary: {
      en: 'Debuff · Enemies Take 15% Increased Damage',
      zh: '易伤减益 · 使敌人承受的伤害提高 15%',
      zhTw: '易傷減益 · 使敵人承受的傷害提高 15%',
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
    summary: {
      en: 'Zealotry Aura (12% More Spell Dmg, +30% Crit) + +30% Minion Crit Multi',
      zh: '狂热光环（12% 更多法伤，+30% 法暴）+ 召唤物 +30% 暴伤',
      zhTw: '狂熱光環（12% 更多法傷，+30% 法暴）+ 召喚物 +30% 暴傷',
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
    summary: {
      en: 'Determination Aura (44% More Armour, +1440 Armour) + 5% PDR',
      zh: '坚定光环（44% 更多护甲，+1440 基础护甲）+ 5% 物免',
      zhTw: '堅定光環（44% 更多護甲，+1440 基礎護甲）+ 5% 物免',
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
    summary: {
      en: 'Grace Aura (30% More Evasion, +1600 Evasion) + Lightning Exposure',
      zh: '优雅光环（30% 更多闪避，+1600 基础闪避）+ 闪电曝露',
      zhTw: '優雅光環（30% 更多閃避，+1600 基礎閃避）+ 閃電曝露',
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
    summary: {
      en: 'Smite Lightning Aura + Vulnerability Curse (+29% Phys Taken)',
      zh: '惩击闪电光环 + 脆弱诅咒（敌人承受物理伤害 +29%）',
      zhTw: '懲擊閃電光環 + 脆弱詛咒（敵人承受物理傷害 +29%）',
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
    summary: {
      en: 'Discipline Aura (+180 Energy Shield, +30% ES Recharge)',
      zh: '纪律光环（+180 能量护盾，+30% 护盾充能速率）',
      zhTw: '紀律光環（+180 能量護盾，+30% 護盾充能速率）',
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
    summary: {
      en: 'Vitality Aura (+190 Life Regen/s) + Enduring Cry',
      zh: '活力光环（+190 每秒生命回复）+ 坚决战吼',
      zhTw: '活力光環（+190 每秒生命回復）+ 堅決戰吼',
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
    summary: {
      en: 'Pride-Style Physical Damage Taken Aura + Melee Fire',
      zh: '尊严系物理易伤光环 + 近战火焰攻击',
      zhTw: '尊嚴系物理易傷光環 + 近戰火焰攻擊',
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
      zhTw: '低精魂高頻冰霜近戰 · 快速撕咬攻擊',
    },
    searchKeywords: ['frozen', 'mandibles', 'ant', 'cold', 'melee', 'fast', '冰封', '巨颚', '蚂蚁', '冰霜'],
    damageMult: 1.9,
    attackTime: 1.05,
    lifeMult: 1.35,
    critChance: 10,
    conversions: { PhysicalToCold: 60 },
    poe2SpectreSpirit: 38,
    poe2CompanionSpiritPct: 24.9,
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
      en: 'Heavy Crushing Slam · 25% Base Crit & +150% Crit Bonus',
      zh: '重型粉碎猛击 · 25% 基础暴击率与 +150% 暴击伤害加成',
      zhTw: '重型粉碎猛擊 · 25% 基礎暴擊率與 +150% 暴擊傷害加成',
    },
    searchKeywords: ['quadrilla', 'silverfist', 'ape', 'gorilla', 'crit', 'slam', 'melee', '巨猿', '银拳', '暴击'],
    damageMult: 4.63,
    attackTime: 1.995,
    lifeMult: 3.2,
    critChance: 25,
    poe2SpectreSpirit: 99,
    poe2CompanionSpiritPct: 47.4,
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
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
    aliases: ['BrambleRhoa', 'Hasted Companion', 'Bramble Rhoa'],
    game: 'poe2',
    name: { en: 'Bramble Rhoa (Haste Aura)', zh: '荆棘恐喙鸟（迅捷光环）', zhTw: '荊棘恐喙鳥（迅捷光環）' },
    role: 'aura',
    summary: {
      en: 'Haste Aura · Allies Gain +15% Attack/Cast Speed & +10% Move Speed',
      zh: '迅捷光环 · 友军获得 +15% 攻击/施法速度与 +10% 移动速度',
      zhTw: '迅捷光環 · 友軍獲得 +15% 攻擊/施法速度與 +10% 移動速度',
    },
    searchKeywords: ['haste', 'hasted', 'aura', 'rhoa', 'speed', 'companion', '迅捷', '光环', '恐喙鸟', '攻速'],
    damageMult: 2.1,
    attackTime: 1.35,
    lifeMult: 2.0,
    critChance: 8,
    poe2SpectreSpirit: 60,
    poe2CompanionSpiritPct: 34.2,
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/BloodFeverKarui/BloodFeverBoar',
    aliases: ['BloodFeverBoar', 'Diretusk Boar'],
    game: 'poe2',
    name: { en: 'Diretusk Boar (Damage Aura)', zh: '凶牙野猪（增伤光环）', zhTw: '凶牙野豬（增傷光環）' },
    role: 'aura',
    summary: {
      en: 'Fierce Presence Aura · Allies Gain +25% Increased Damage',
      zh: '凶猛威慑光环 · 友军获得 +25% 伤害提高',
      zhTw: '凶猛威懾光環 · 友軍獲得 +25% 傷害提高',
    },
    searchKeywords: ['boar', 'damage', 'aura', 'companion', 'beast', '野猪', '增伤', '光环', '伙伴'],
    damageMult: 2.4,
    attackTime: 1.5,
    lifeMult: 2.2,
    critChance: 8,
    poe2SpectreSpirit: 50,
    poe2CompanionSpiritPct: 30,
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
    aliases: ['WerewolfProwler1', 'Moon Clan Prowler'],
    game: 'poe2',
    name: { en: 'Moon Clan Prowler (Crit Aura)', zh: '月族潜狼（暴击光环）', zhTw: '月族潛狼（暴擊光環）' },
    role: 'aura',
    summary: {
      en: 'Pack Hunter Aura · Allies Gain +30% Crit Chance & +10% Speed',
      zh: '狼群狩猎光环 · 友军获得 +30% 暴击率与 +10% 技能速度',
      zhTw: '狼群狩獵光環 · 友軍獲得 +30% 暴擊率與 +10% 技能速度',
    },
    searchKeywords: ['wolf', 'werewolf', 'crit', 'speed', 'aura', 'companion', '潜狼', '暴击', '光环'],
    damageMult: 2.2,
    attackTime: 1.15,
    lifeMult: 1.9,
    critChance: 15,
    poe2SpectreSpirit: 64,
    poe2CompanionSpiritPct: 35.4,
    minionSkillTypes: ['Attack', 'Melee', 'MeleeSingleTarget', 'Physical', 'Damage'],
    modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
  },
  {
    id: 'Metadata/Monsters/TerracottaGuardians/TerracottaGuardianSceptre',
    aliases: ['TerracottaGuardianSceptre', 'Terracotta Guardian'],
    game: 'poe2',
    name: { en: 'Terracotta Guardian (Resist Aura)', zh: '陶俑守卫（抗性光环）', zhTw: '陶俑守衛（抗性光環）' },
    role: 'aura',
    summary: {
      en: 'Elemental Ward Aura · Allies Gain +15% to All Elemental Resistances',
      zh: '元素庇护光环 · 友军获得 +15% 全部元素抗性',
      zhTw: '元素庇護光環 · 友軍獲得 +15% 全部元素抗性',
    },
    searchKeywords: ['terracotta', 'resist', 'elemental', 'aura', 'defence', '陶俑', '抗性', '光环'],
    damageMult: 1.8,
    attackTime: 1.4,
    lifeMult: 2.5,
    critChance: 5,
    poe2SpectreSpirit: 53,
    poe2CompanionSpiritPct: 31.2,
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
      zhTw: '冰霜法術施法者 · 遠程寒冰彈齊射',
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
    minionSkillTypes: ['Spell', 'Projectile', 'Area', 'Cold', 'Damage', 'Multicastable'],
    modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
  },
];

function buildCatalogLookup(entries: readonly SpectreCompanionEntry[]): Map<string, SpectreCompanionEntry> {
  const map = new Map<string, SpectreCompanionEntry>();
  const cleanPrefix = (raw: string) =>
    raw.replace(/^(?:companion|spectre|伴侣|盟友|幽魂|灵体|靈體)\s*[：:]\s*/i, '').trim();
  for (const entry of entries) {
    map.set(entry.id.toLowerCase(), entry);
    const tail = entry.id.split('/').pop();
    if (tail) map.set(tail.toLowerCase(), entry);
    map.set(entry.name.en.toLowerCase(), entry);
    map.set(entry.name.zh.toLowerCase(), entry);
    if (entry.name.zhTw) map.set(entry.name.zhTw.toLowerCase(), entry);
    // Also register base English name without parenthetical tag (e.g. "Bramble Rhoa (Haste Aura)" -> "Bramble Rhoa")
    const strippedEn = entry.name.en.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (strippedEn) map.set(strippedEn.toLowerCase(), entry);
    for (const alias of entry.aliases ?? []) {
      const cleaned = cleanPrefix(alias).toLowerCase();
      if (cleaned) map.set(cleaned, entry);
    }
  }
  return map;
}

const POE1_LOOKUP = buildCatalogLookup(POE1_SPECTRE_CATALOG);
const POE2_LOOKUP = buildCatalogLookup(POE2_SPECTRE_COMPANION_CATALOG);

export function getSpectreCompanionCatalog(game: GameId): readonly SpectreCompanionEntry[] {
  return game === 'poe2' ? POE2_SPECTRE_COMPANION_CATALOG : POE1_SPECTRE_CATALOG;
}

export function findSpectreCompanionEntry(
  game: GameId,
  skillMinion?: string | null,
  nameSpec?: string | null,
): SpectreCompanionEntry | undefined {
  const lookup = game === 'poe2' ? POE2_LOOKUP : POE1_LOOKUP;
  for (const candidate of [skillMinion, nameSpec]) {
    if (!candidate) continue;
    const raw = candidate.trim();
    if (!raw || /^(?:none|nil)$/i.test(raw)) continue;
    const direct = lookup.get(raw.toLowerCase());
    if (direct) return direct;
    const stripped = raw
      .replace(/^(?:companion|spectre|伴侣|盟友|幽魂|灵体|靈體)\s*[：:]\s*/i, '')
      .trim()
      .toLowerCase();
    if (stripped) {
      const byStripped = lookup.get(stripped);
      if (byStripped) return byStripped;
    }
    const tail = raw.split('/').pop()?.toLowerCase();
    if (tail) {
      const byTail = lookup.get(tail);
      if (byTail) return byTail;
    }
  }
  return undefined;
}
