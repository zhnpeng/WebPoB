export type GameId = 'poe1' | 'poe2';

export type Locale = 'zh-CN' | 'zh-TW' | 'en';

export interface LocalizedText {
  en: string;
  zh: string;
  /** Official International Traditional Chinese (繁體中文 · 國際服) label when available. */
  zhTw?: string;
}

export type DamageType = 'Physical' | 'Lightning' | 'Cold' | 'Fire' | 'Chaos';

export const DAMAGE_TYPES: readonly DamageType[] = [
  'Physical',
  'Lightning',
  'Cold',
  'Fire',
  'Chaos',
] as const;

export type AttributeType = 'Str' | 'Dex' | 'Int';

export type ItemRarity = 'NORMAL' | 'MAGIC' | 'RARE' | 'UNIQUE';

export type WeaponSetId = 1 | 2 | 3;

/**
 * Equipment slot identifiers covering both PoE 1 and PoE 2.
 * GameRuleset.slots determines which slots are active for a given game.
 */
export type EquipmentSlotId =
  | 'Weapon 1'
  | 'Weapon 2'
  | 'Weapon 1 Swap'
  | 'Weapon 2 Swap'
  | 'Weapon 1 Set 3'
  | 'Weapon 2 Set 3'
  | 'Helmet'
  | 'Body Armour'
  | 'Gloves'
  | 'Boots'
  | 'Amulet'
  | 'Ring 1'
  | 'Ring 2'
  | 'Ring 3'
  | "Prospero's Coin 1"
  | "Prospero's Coin 2"
  | 'Belt'
  | 'Graft 1'
  | 'Graft 2'
  | 'Head'
  | 'Body'
  | 'Arm'
  | 'Leg'
  | 'Arm 1'
  | 'Arm 2'
  | 'Leg 1'
  | 'Leg 2'
  | 'Flask 1'
  | 'Flask 2'
  | 'Flask 3'
  | 'Flask 4'
  | 'Flask 5'
  | 'Charm 1'
  | 'Charm 2'
  | 'Charm 3'
  | 'Charm 4'
  | 'Charm 5'
  | 'Charm 6'
  | 'Squire Weapon 1'
  | 'Squire Weapon 2'
  | 'Squire Helmet'
  | 'Squire Body Armour'
  | 'Squire Gloves'
  | 'Squire Boots';

export type ModType = 'BASE' | 'INC' | 'MORE' | 'OVERRIDE' | 'FLAG' | 'LIST' | 'MAX';

/**
 * Bitmask flags matching Path of Building's ModFlag taxonomy.
 */
export const ModFlag = {
  None: 0,
  Attack: 1 << 0,
  Spell: 1 << 1,
  Hit: 1 << 2,
  Dot: 1 << 3,
  Cast: 1 << 4,
  Melee: 1 << 5,
  Area: 1 << 6,
  Projectile: 1 << 7,
  Ailment: 1 << 8,
  Weapon1H: 1 << 9,
  Weapon2H: 1 << 10,
  WeaponRanged: 1 << 11,
  Bow: 1 << 12,
  Wand: 1 << 13,
  Sword: 1 << 14,
  Axe: 1 << 15,
  Mace: 1 << 16,
  Staff: 1 << 17,
  Dagger: 1 << 18,
  Claw: 1 << 19,
  Crossbow: 1 << 20,
  Quarterstaff: 1 << 21,
  Talisman: 1 << 22,
  WeaponMelee: 1 << 23,
  Spear: 1 << 24,
  Flail: 1 << 25,
  TrapTool: 1 << 26,
} as const;

export const KeywordFlag = {
  None: 0,
  Aura: 1 << 0,
  Curse: 1 << 1,
  Warcry: 1 << 2,
  Movement: 1 << 3,
  Fire: 1 << 4,
  Cold: 1 << 5,
  Lightning: 1 << 6,
  Chaos: 1 << 7,
  Physical: 1 << 8,
  Minion: 1 << 9,
  Totem: 1 << 10,
  Trap: 1 << 11,
  Mine: 1 << 12,
  Attack: 1 << 13,
  Spell: 1 << 14,
  Hit: 1 << 15,
  Ailment: 1 << 16,
  Ignite: 1 << 17,
  Bleed: 1 << 18,
  Poison: 1 << 19,
  Spirit: 1 << 20,
  PhysicalDot: 1 << 21,
  FireDot: 1 << 22,
  ColdDot: 1 << 23,
  LightningDot: 1 << 24,
  ChaosDot: 1 << 25,
  Arrow: 1 << 26,
} as const;

export interface ModCondition {
  type: 'Condition' | 'Multiplier' | 'StatThreshold';
  var: string;
  neg?: boolean;
  threshold?: number;
}

/**
 * Discriminated union matching Path of Building's `ModTag` evaluation model.
 * Enables conditional, multiplier-scaled, per-stat, skill-type, and socket-scoped modifiers.
 */
/** Upstream modifier predicates and numeric transforms; all fields are semantic data. */
export type ModTag =
  | { type: 'Condition'; var: string; varList?: string[]; neg?: boolean }
  | { type: 'Multiplier'; var: string; div?: number; noFloor?: boolean; limit?: number; limitVar?: string; base?: number; limitTotal?: boolean; limitNegTotal?: boolean; actor?: string }
  | { type: 'PerStat'; stat: string; statList?: string[]; div: number; divVar?: string; limit?: number; limitVar?: string; base?: number; actor?: string; limitTotal?: boolean; limitNegTotal?: boolean }
  | { type: 'SkillType'; skillType: string; skillTypeList?: string[]; neg?: boolean }
  | { type: 'SocketedIn'; slotName?: string; neg?: boolean }
  | { type: 'DistanceRamp'; ramp?: ReadonlyArray<readonly [number, number]> }
  | { type: 'MultiplierThreshold'; var?: string; varList?: string[]; threshold?: number; thresholdVar?: string; upper?: boolean; actor?: string; neg?: boolean }
  | { type: 'StatThreshold'; stat?: string; statList?: string[]; threshold?: number; thresholdVar?: string; upper?: boolean; actor?: string; neg?: boolean }
  | { type: 'Limit'; limit?: number; limitVar?: string; limitTotal?: boolean; limitNegTotal?: boolean }
  | { type: 'PercentStat'; stat: string; statList?: string[]; percent?: number; percentVar?: string; floor?: boolean; continuous?: boolean; base?: number; actor?: string; limit?: number; limitVar?: string; limitTotal?: boolean; limitNegTotal?: boolean }
  | { type: 'SkillName'; skillName?: string; skillNameList?: string[]; summonSkill?: boolean; includeTransfigured?: boolean; neg?: boolean }
  | { type: 'SkillId'; skillId: string; neg?: boolean }
  | { type: 'SkillPart'; skillPart?: number | string; skillPartList?: Array<number | string>; neg?: boolean }
  | { type: 'SlotName'; slotName?: string; slotNameList?: string[]; neg?: boolean }
  | { type: 'SlotNumber'; num: number; neg?: boolean }
  | { type: 'DisablesItem'; slotName: string; excludeItemType?: string; neg?: boolean }
  | { type: 'InSlot'; slotName?: string; neg?: boolean }
  | { type: 'ActorCondition'; actor?: string; var?: string; varList?: string[]; neg?: boolean }
  | { type: 'ItemCondition'; itemSlot: string; bothSlots?: boolean; allSlots?: boolean; excludeSelf?: boolean; searchCond?: string; rarityCond?: string; corruptedCond?: boolean; shaperCond?: boolean; elderCond?: boolean; nameCond?: string; neg?: boolean }
  | { type: 'ModFlagOr'; modFlags: number; neg?: boolean }
  | { type: 'KeywordFlagAnd'; keywordFlags: number; neg?: boolean }
  | { type: 'BaseFlag'; baseFlag: string; neg?: boolean }
  | { type: 'MonsterTag'; monsterTag?: string; monsterTagList?: string[]; neg?: boolean };

/** A source can contribute several independent lines and several stats per line. */
export interface ModOrigin {
  sourceId?: string;
  sourceLine?: number;
  sourceImplicit?: boolean;
  sourceSlot?: string;
  sourceWeaponSet?: WeaponSetId;
}

export interface Mod extends ModOrigin {
  name: string;
  type: ModType;
  value: number | boolean | string;
  flags: number;
  keywordFlags: number;
  source: string;
  actor?: string;
  /** Original compiled line identity before actor-specific effect scaling. */
  grantLineKey?: string;
  target?: 'skill' | 'player' | 'enemy' | 'minion';
  condition?: ModCondition;
  tags?: ModTag[];
  /**
   * Divisor for multi-attribute modifiers (`+X to all Attributes` -> 3, `+X to Str and Dex` -> 2)
   * so PoE 1 Crystallised Omniscience counts each multi-attribute modifier exactly once.
   */
  omniDiv?: 2 | 3;
  /**
   * Stable monotonic group identity shared by sibling attribute modifiers emitted from one logical
   * multi-attribute stat line so `moreOmni` collapses siblings without collapsing distinct lines.
   */
  omniGroupId?: number;
  /** Optional passive tree node ID (canonical or cluster bitfield ID) for breakdown-to-tree navigation (#2834). */
  sourceNodeId?: number;
}

export type PassiveNodeKind = 'start' | 'small' | 'notable' | 'keystone' | 'mastery' | 'jewel';

export interface MasteryEffect {
  id: number;
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
}

export interface PassiveNodeClassOption {
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
  /** Optional PoE 2 shadow node ID whose localized data was merged into this class option. */
  shadowNodeId?: number;
}

/** Official PoE 2 multiple-choice effect; its ID is an effect, not a graph node. */
export interface PassiveNodeVariantEffect {
  id: number;
  name: LocalizedText;
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
}

export interface PassiveNode {
  /** Official multiple-choice effects, persisted as masteryEffects[parentId] = String(effectId). */
  variantEffects?: PassiveNodeVariantEffect[];
  /** PoE 2 ascendancy/node unlock prerequisite (e.g. Oracle The Unseen Path). */
  unlockConstraint?: { ascendancy?: string; nodes: number[] };
  /** PoE 2 multiple-choice variant unlock prerequisite (e.g. Lessons in War Warband branches). */
  variantRequirement?: { effectId: number; nodeId: number };
  /** True when passive tree connectors to/from this node should be hidden (PoE 2 Weapon Masteries `isHideConnection`). */
  isHideConnection?: boolean;
  /** True when this node can only be allocated in a weapon-set allocation mode (PoE 2 Weapon Masteries `isOnlyWeaponSet`). */
  isOnlyWeaponSet?: boolean;
  /** True when this node represents a PoE 2 campaign quest reward passive (`isQuestReward`: free allocation, excluded from passive effect multipliers). */
  isQuestReward?: boolean;
  /** True when this node has an upstream PoE 2 `QuestFlag` (`isQuestFlagNode`: normal point cost, displays special in-game quest requirement warning). */
  isQuestFlagNode?: boolean;
  id: number;
  /** Official GGG passive string identifier (`PassiveSkills.Id`, e.g. `chill_and_freeze6`) used by PoE 2 `.build` files. */
  stringId?: string;
  name: LocalizedText;
  kind: PassiveNodeKind;
  x: number;
  y: number;
  /** Group center ID for orbit arc rendering. */
  group?: number;
  orbit?: number;
  orbitRadius?: number;
  angle?: number;
  /** Canonical English stat lines (fed to ModParser). */
  stats: string[];
  /** Optional localized display stat lines for Simplified Chinese UI (CN). */
  statsZh?: string[];
  /** Optional localized display stat lines for Official Traditional Chinese UI (International). */
  statsZhTw?: string[];
  /** Adjacent node IDs in the undirected passive graph. */
  adjacent: number[];
  /** If this is a class start node, the class ID it belongs to. */
  classStartId?: string;
  /** Optional ascendancy ID if this node belongs to an ascendancy sub-tree. */
  ascendancyId?: string;
  /** Mastery effect choices for PoE 1 mastery nodes. */
  masteryEffects?: MasteryEffect[];
  /** PoE 2 class/ascendancy-specific node overrides (`isSwitchable` starting/ascendancy nodes). */
  classOptions?: Record<string, PassiveNodeClassOption>;
  /**
   * True for PoE 2 same-coordinate class-switchable shadow nodes whose localized metadata
   * has been merged into their primary node's `classOptions`. Hidden from canvas/search/hit-test
   * while retained in `tree.nodes` for backward-compatible ID lookups.
   */
  isClassOptionShadow?: boolean;
  /** Canonical primary node ID that owns this PoE 2 class-option shadow node. */
  shadowOfNodeId?: number;
  /** True when allocating this node consumes 0 passive/ascendancy points (PoE 2 `isFreeAllocate`). */
  isFreeAllocate?: boolean;
  /** True for multiple-choice parent nodes whose child option nodes are mutually exclusive and free (`isMultipleChoice`). */
  isMultipleChoice?: boolean;
  /** True for mutually exclusive free child option nodes under an `isMultipleChoice` parent (`isMultipleChoiceOption`). */
  isMultipleChoiceOption?: boolean;
  /** Optional icon tag for canvas badge rendering. */
  iconTag?: string;
}

export interface PassiveTreeData {
  game: GameId;
  version: string;
  isOfficialFull?: boolean;
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
  groups?: Record<number, { x: number; y: number }>;
  nodes: Record<number, PassiveNode>;
  classStartNodeIds: Record<string, number>;
}

export interface CharacterClassDef {
  id: string;
  name: LocalizedText;
  baseStr: number;
  baseDex: number;
  baseInt: number;
  ascendancies: Array<{
    id: string;
    name: LocalizedText;
    summary: LocalizedText;
  }>;
}

export type SkillCategory = 'active' | 'support';

export interface CompiledGemMod {
  name: string;
  type: ModType;
  value: number | boolean | string;
  flags: number;
  keywordFlags: number;
  target?: 'skill' | 'player' | 'enemy' | 'minion';
  tags?: ModTag[];
}

export interface GemLevelStats {
  baseDamage?: Partial<Record<DamageType, [number, number]>>;
  attackDamageMultiplierPct?: number;
  damageEffectivenessPct?: number;
  attackSpeedMultiplier?: number;
  critChance?: number;
  manaCost?: number;
  stats?: string[];
  compiledMods?: CompiledGemMod[];
  skillData?: Record<string, number | boolean | string>;
}

export interface SkillPartDefinition {
  index: number; // 1-based part or statSet index
  name: string;
  spell?: boolean;
  attack?: boolean;
  melee?: boolean;
  projectile?: boolean;
  area?: boolean;
  hit?: boolean;
  critChance?: number;
  damageEffectiveness?: number;
  attackDamageMultiplierPct?: number;
  attackSpeedMultiplier?: number;
  baseDamage?: Partial<Record<DamageType, [number, number]>>;
  compiledMods?: CompiledGemMod[];
  skillData?: Record<string, number | boolean | string>;
  levels?: Record<number, GemLevelStats>;
}

export interface Poe2TimelessPoolEntry {
  id: string;
  weight: number;
}

export interface Poe2TimelessDesecratedOverride {
  id: string;
  hash: number;
  dn: string;
  dnZh: string;
  dnZhTw: string;
  sd: string[];
  sdZh: string[];
  sdZhTw: string[];
  icon?: string;
}

export interface Poe2TimelessSocketMeta {
  slot: number;
  hashBase: number;
  candidates: number[];
}

export interface Poe2TimelessTreeSolverData {
  pools: {
    '6': Poe2TimelessPoolEntry[];
    '7': Poe2TimelessPoolEntry[];
  };
  desecratedOverrides: Poe2TimelessDesecratedOverride[];
  sockets: Record<string, Poe2TimelessSocketMeta>;
}

export interface TimelessJewelDataset {
  game?: GameId;
  version?: string;
  poe2SolverByTree?: Record<string, Poe2TimelessTreeSolverData>;
  [key: string]: unknown;
}

export interface Poe2RunesDataset {
  version?: string;
  runes?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface GrantV1 {
  slot: number;
  effectId: string;
  origin: 'primary' | 'secondary' | 'additional' | 'synthetic';
  originIndex?: number;
  global: boolean;
  vaal: boolean;
  support: boolean;
  unsupported?: boolean;
  hidden?: boolean;
  hasStatSet?: boolean;
  familyId?: string;
  baseEffectId?: string;
  reservationRef?: string;
  /** Standalone effect data when there is no socketable gem for this effect. */
  effect?: GemDefinition;
}

export interface GemDefinition {
  /** Final upstream grantedEffectList in 1-based display order. */
  grants?: GrantV1[];
  grantVariants?: Array<{ gemKey: string; gameId?: string; variantId?: string; grants: GrantV1[] }>;
  gemKey?: string;
  variantId?: string;
  id: string;
  /** Removed in PoE 2 1.0 and retained for historical build imports and calculations. Excluded from public 1.0 gem pickers and 1.0 `.build` exports. */
  legacyRemoved?: boolean;
  /** Official GGG gem metadata path (`Metadata/Items/Gem(s)/...`) used by PoE 2 `.build` files. */
  gameId?: string;
  /** Alternative PoB identifiers (`grantedEffect.id` / `gemData.id` / `variantId`, e.g., `HeavyStrikeTrarthus`, `BlightAltY`). */
  altIds?: string[];
  name: LocalizedText;
  /** Official game skill / support gem flavor & mechanics description (markup stripped). */
  description?: LocalizedText;
  /** Official required character level `[atLevel1, atLevel20]` synced from PoB skill tables. */
  reqLevels?: [number, number];
  category: SkillCategory;
  game: GameId;
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
  /** Attribute requirement weights (`[str, dex, int]`, e.g. `[0, 0, 100]` or `[60, 40, 0]`) from official PoB `Gems.lua`. */
  attrWeights?: [number, number, number];
  /** PoE 2 Uncut Gem cutting tier (`1..20`; omitted for item/ascendancy-granted skills). */
  uncutTier?: number;
  /** Official PoE 2 `gemType` (`'Spell' | 'Attack' | 'Minion' | 'Buff' | 'Mark' | 'Warcry' | 'Totem' | 'Shapeshift' | 'Banner' | 'Channelling' | 'Meta' | 'Support'`). */
  gemType?: string;
  /** Official PoE 2 `weaponRequirements` string (e.g. `'Bow'`, `'Spear'`, `'Quarterstaff'`, `'Crossbow'`, `'Talisman'`, `'One Hand Mace, Two Hand Mace'`). */
  weaponRequirements?: string;
  /** Canonical in-game class / archetype tab IDs this gem belongs to (e.g. `['Sorceress']`, `['Ranger', 'Huntress']`). */
  gemClasses?: string[];
  /** Official PoB `SkillType` list granted by this skill. */
  skillTypes?: string[];
  /** Official PoB `minionSkillTypes` list for minion-summoning skills. */
  minionSkillTypes?: string[];
  /** Official PoB `requireSkillTypes` RPN expression tokens (including `'AND' | 'OR' | 'NOT'`). */
  requireSkillTypes?: string[];
  /** Official PoB `addSkillTypes` granted to supported skills. */
  addSkillTypes?: string[];
  /** Official PoB `excludeSkillTypes` RPN expression tokens. */
  excludeSkillTypes?: string[];
  modFlags: number;
  keywordFlags: number;
  /** Explicit upstream `baseFlags.hit` override (e.g. `false` for non-hitting crossbow ammo/DoT skills). */
  hit?: boolean;
  /** For active skills: base damage by type at level 20 (scales with gem level). */
  baseDamage?: Partial<Record<DamageType, [number, number]>>;
  /** For attack skills: weapon damage multiplier as percentage (e.g., 165 = 165% of base). */
  attackDamageMultiplierPct?: number;
  /** Added damage effectiveness as percentage (e.g., 120 = 120%). */
  damageEffectivenessPct?: number;
  /** Base cast time in seconds (for spells) or attack speed multiplier (for attacks). */
  castTime?: number;
  attackSpeedMultiplier?: number;
  /** Base skill cooldown in seconds (e.g., 5s for PoE 2 Explosive Grenade). */
  cooldown?: number;
  /** Inherent hit multiplier per use (e.g., 2 for Double Strike / Dual Strike). */
  dpsMultiplier?: number;
  /** Base critical strike chance percentage (e.g., 6 for spells, 0 for weapon-based attacks). */
  baseCritChance?: number;
  /** Mana cost at level 20. */
  manaCost?: number;
  /** Spirit reservation (PoE 2 persistent skills / auras). */
  spiritReservation?: number;
  /** Mana reservation percentage (PoE 1 auras). */
  manaReservationPct?: number;
  /** Flat mana reservation (PoE 1 Precision / Clarity / Vitality). */
  manaReservationFlat?: number;
  /** Canonical stat lines granted by this gem (or support gem) to supported skill / player. */
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
  /** Pre-compiled structured `SkillStatMap` modifiers emitted by the PoB data pipeline. */
  compiledMods?: CompiledGemMod[];
  /** Pre-compiled per-1%-quality `SkillStatMap` modifiers emitted by the PoB data pipeline. */
  qualityCompiledMods?: CompiledGemMod[];
  /** Structured numeric skill constants (e.g., `castTime`, `repeatCount`, `activeSkillLimit`). */
  skillData?: Record<string, number>;
  /** Official per-quality stat lines (substituted with Math.trunc(quality * perQuality)). */
  qualityStats?: Array<{ template: string; perQuality: number }>;
  /** Exact per-level scaling table (1..30) synced from official PoB Lua data when available. */
  levelScaling?: Record<
    number,
    {
      baseDamage?: Partial<Record<DamageType, [number, number]>>;
      attackDamageMultiplierPct?: number;
      damageEffectivenessPct?: number;
      manaCost?: number;
      reqLevel?: number;
      stats?: string[];
      compiledMods?: CompiledGemMod[];
      skillData?: Record<string, number>;
    }
  >;
  /** Whether stats apply globally (auras/buffs) vs only to the skill group. */
  isAuraOrBuff?: boolean;
  /** True for internal engine/meta support records kept for codec/calc lookup but hidden from public gem pickers. */
  internalOnly?: boolean;
  /**
   * PoE 2 1.0 dynamic damage-tag inheritance: when true on a support gem,
   * its damage/hit modifiers dynamically inherit the supported active skill's
   * `Attack` or `Spell` ModFlag instead of being restricted to a fixed tag.
   */
  inheritMainSkillDamageTag?: boolean;
  /** Optional Lv.20 Minion combat profile for Minion-summoning active skills (SRS / Skeletons / Zombies). */
  minionBase?: {
    physicalMin: number;
    physicalMax: number;
    attacksPerSecond: number;
    critChance: number;
    critMultiplier: number;
    moreAttackSpeedPct?: number;
    elementalDamage?: Partial<Record<DamageType, [number, number]>>;
    limitStat?: string;
    baseLimit?: number;
  };
  /** Optional multi-part / PoE 2 multi-statSet definitions (1-based index). */
  parts?: SkillPartDefinition[];
  /**
   * PoB2 #2725 support-granted secondary skill context (`attack` or `spell`), parsed from
   * upstream `(<<support_context_attack>>)` / `(<<support_context_spell>>)` skill names.
   */
  supportContext?: 'attack' | 'spell';
  /**
   * Upstream `additionalGrantedEffectId1..N` identifiers for supports granting one or more
   * secondary active skills (e.g. Mana Flare, Fan The Flames I/II, Cloud Of Vipers).
   */
  additionalGrantedEffectIds?: string[];
  /**
   * Per-additional-active-effect `SkillType` compatibility profiles for multi-effect PoE 2 active
   * gems (e.g. Plague Bearer -> PlagueBearerNovaPlayer). Evaluated independently from primary
   * `skillTypes` (logical OR across profiles, never unioned).
   */
  additionalSkillTypeSets?: Array<{
    id?: string;
    skillTypes: string[];
    minionSkillTypes?: string[];
    cannotBeSupported?: boolean;
  }>;
  /** When true, support ignores `minionSkillTypes` during RPN matching. */
  ignoreMinionTypes?: boolean;
  /** When true, support can only link to socketed skill gems and not item-granted skills. */
  supportGemsOnly?: boolean;
  /** When true, this active granted effect cannot be supported by any support gem. */
  cannotBeSupported?: boolean;
  /**
   * Mirrors PoE 2 `gem.uniqueTriggered`. Upstream excludes item-granted `InbuiltTrigger`
   * skills from ordinary gem name lookup unless an equipped item grants them.
   */
  uniqueTriggered?: boolean;
  /** Canonical upstream PoB `grantedEffectId`, e.g. `EngulfedInDarknessFromHitWithChaosSkillsPlayer`. */
  grantedEffectId?: string;
}

export interface GemInstance {
  instanceId: string;
  gemId: string;
  level: number;
  quality: number;
  enabled: boolean;
  /** Number of active instances for Full DPS (e.g. 20 SRS minions, 4 Spell Totems). Defaults to 1. */
  count?: number;
  /** Number of deployed mines for this skill in PoB MAIN mode. */
  mineCount?: number;
  /** Optional explicit Spirit reservation override (e.g. 0 for Sceptre-granted PoE 2 auras). */
  spiritReservationOverride?: number;
  /** Item-granted base reservation is free; linked ExtraSpirit still reserves Spirit. */
  noReservation?: boolean;
  /** Selected 1-based skill part index (PoB `skillPart` / `skillPartCalcs`). */
  skillPart?: number;
  /** Selected 1-based PoE 2 statSet index (PoB2 `statSetIndex` / `statSetIndexCalcs`). */
  statSetIndex?: number;
  /** Selected 1-based Calcs-tab PoE 2 statSet index (`statSetIndexCalcs`), preserved independently when present. */
  statSetIndexCalcs?: number;
  /** Per-grantedEffect PoE 2 `<StatSetIndex grantedEffect="..." index="..."/>` selections preserved across XML round-trip. */
  statSetByEffect?: Record<string, number>;
  /** Per-grantedEffect PoE 2 `<StatSetCalcsIndex grantedEffect="..." index="..."/>` selections preserved across XML round-trip. */
  statSetCalcsByEffect?: Record<string, number>;
  /** Original upstream PoB `<Gem gemId="Metadata/Items/Gems/..."/>` attribute when imported from PoB XML. */
  upstreamGemId?: string;
  /** Selected skill stage count from PoB XML (`skillStageCount` / `skillStageCountCalcs`). */
  stageCount?: number;
  /** True when the skill is granted directly by an equipped item (`fromItem` / `<Skill source="Item:...">`). */
  fromItem?: boolean;
  /** Explicit XML switches by runtime grant slot, including sparse slots above two. */
  enableGlobalSlots?: Record<number, boolean>;
  /** Legacy mirrors of the first two runtime slots. */
  enableGlobal1?: boolean;
  enableGlobal2?: boolean;
  /** PoB2 corrupted gem level delta (`<Gem corruptLevel="1"/>`), already added into `level`. */
  corruptLevel?: number;
  /** Whether the gem is Corrupted (`<Gem corrupted="true"/>`). */
  corrupted?: boolean;
  /** PoB selected minion/spectre/companion monster id (`skillMinion` / `skillMinionCalcs`). */
  skillMinion?: string;
  /** PoB selected 1-based minion skill index (`skillMinionSkill`). */
  skillMinionSkill?: number;
  /** PoB selected 1-based Calcs-tab minion skill index (`skillMinionSkillCalcs`), preserved independently from `skillMinionSkill`. */
  skillMinionSkillCalcs?: number;
  /** Item loadout used by an equipped minion, referenced by its PoB item-set id. */
  skillMinionItemSet?: string;
  /** Original PoB `<Gem nameSpec="..."/>` label (e.g. `Companion: Quadrilla`). */
  nameSpec?: string;
  /** Original PoB `<Gem skillId="..."/>` identifier when disambiguating multi-grantedEffect gems. */
  skillIdAttr?: string;
  variantId?: string;
}

export interface SkillGroup {
  id: string;
  label: string;
  enabled: boolean;
  /** Whether this skill group is included in PoB's multi-skill Full DPS aggregation. */
  includeInFullDps?: boolean;
  /** PoE 1: item slot holding this linked group (e.g. 'Body Armour'). PoE 2: optional/empty. */
  slot?: EquipmentSlotId;
  /** PoE 2: which weapon set(s) this skill is enabled for. */
  weaponSets?: WeaponSetId[];
  /** 1-based index of the selected active gem within this group (PoB `mainActiveSkill`). */
  mainActiveSkillIndex?: number;
  /** Selected 1-based skill part index on the skill group (PoB `skillPart` / `skillPartCalcs`). */
  skillPart?: number;
  /** Selected 1-based PoE 2 statSet index on the skill group (PoB2 `statSetIndex` / `statSetIndexCalcs`). */
  statSetIndex?: number;
  /** Selected skill stage count on the skill group (`skillStageCount` / `skillStageCountCalcs`). */
  stageCount?: number;
  /** Optional PoB `<Skill source="...">` origin descriptor (e.g. `Item:1:...`). */
  source?: string;
  /** Optional stable internal `Item.id` granting this skill group across `<ItemSet>` switches. */
  sourceItemId?: string;
  gems: GemInstance[];
}

export interface WeaponBaseStats {
  physicalMin: number;
  physicalMax: number;
  elementalDamage?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>;
  attacksPerSecond: number;
  critChance: number;
  weaponType: 'Sword' | 'Axe' | 'Mace' | 'Bow' | 'Wand' | 'Staff' | 'Dagger' | 'Claw' | 'Crossbow' | 'Quarterstaff' | 'Talisman' | 'Trap' | 'Spear' | 'Flail';
  twoHanded: boolean;
  /** Crossbow local reload time in seconds (scaled by local AttackSpeed + local ReloadSpeed). */
  reloadTime?: number;
}

export interface ArmourBaseStats {
  armour?: number;
  evasion?: number;
  energyShield?: number;
  blockChance?: number;
  ward?: number;
  wardRegen?: number;
  wardDegen?: number;
  netWardRegen?: number;
}

export type ItemModBucket = 'buff' | 'enchant' | 'rune' | 'classRequirement' | 'implicit' | 'explicit';

/**
 * Structured per-line item modifier provenance mirroring PathOfBuilding-PoE2's `ModLine` buckets.
 * Optional alongside flat `implicits[]` / `explicits[]` for 100% backward compatibility.
 */
export interface ItemModLine {
  line: string;
  bucket: ItemModBucket;
  crafted?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
  mutated?: boolean;
  bloodforged?: boolean;
  veiled?: boolean;
  bonded?: boolean;
  unscalable?: boolean;
  modTags?: string[];
  corruptedRange?: number;
  forgemarkId?: string;
  forgemarkSide?: 'P' | 'S';
  eldritch?: 'exarch' | 'eater';
  eldritchTier?: number;
  eldritchModId?: string;
}

export interface ItemGrantedSkillRef {
  name: string;
  level: number;
  skillId?: string;
  noReservation?: boolean;
  noSupports?: boolean;
}

export interface Item {
  id: string;
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  baseName: string;
  /** Optional upstream PoB `Base Type Id` metadata path disambiguating duplicate-named PoE 2 bases. */
  baseTypeId?: string;
  baseNameZh?: string;
  baseNameZhTw?: string;
  rarity: ItemRarity;
  slotType: EquipmentSlotId | 'Any';
  quality: number;
  sockets?: string;
  /** Total socket count parsed from `Sockets:` header (e.g. `S S S S S` -> 5, `R-G-B-W` -> 4). */
  socketCount?: number;
  /** PoE 2 item jewel sockets parsed from `Sockets: J ...`, kept separate from rune sockets `S`. */
  jewelSocketCount?: number;
  /** Number of filled sockets (PoE 2 Runes / Soul Cores / rune implicits, clamped to `socketCount`). */
  filledSocketCount?: number;
  /** Ordered list of socketed PoE 2 Runes / Soul Cores (`Rune:` lines, preserving duplicates). */
  runes?: string[];
  /** Jewellery Catalyst type (`Catalyst:` header, e.g. `Flesh`, `Abrasive`, `Fertile`). */
  catalyst?: string;
  /** Jewellery Catalyst quality (`CatalystQuality:` header, e.g. `20`). */
  catalystQuality?: number;
  levelReq?: number;
  /** Crafting item level, independent of the level requirement. */
  itemLevel?: number;
  /** PoE 2 inherent base Spirit property (e.g. Sceptres), kept separate from global implicits. */
  spiritBase?: number;
  /** PoE 2 belt `Charm Slots: N` property. */
  charmSlots?: number;
  weaponStats?: WeaponBaseStats;
  armourStats?: ArmourBaseStats;
  /** Canonical English implicit mod lines. */
  implicits: string[];
  /** Canonical English explicit mod lines. */
  explicits: string[];
  /** Structured 6-bucket mod provenance (populated by itemParser & canonical importers). */
  modLines?: ItemModLine[];
  /** Structured item-granted skills preserved across importers and XML export. */
  grantedSkills?: ItemGrantedSkillRef[];
  /** Optional raw source text (EN or ZH) preserved for tooltip/export. */
  rawText?: string;
  /** Optional PoE 1 item influences (e.g. `['shaper', 'hunter']`). */
  influences?: string[];
  /** Whether the item is Corrupted (or Twice Corrupted in PoE 2). */
  corrupted?: boolean;
  /** Whether the item is Twice Corrupted in PoE 2. */
  doubleCorrupted?: boolean;
  /** Whether the item is Sanctified in PoE 2. */
  sanctified?: boolean;
  /** Whether the item is Mirrored. */
  mirrored?: boolean;
  /** Whether the item carries the PoE 1 `Fractured Item` flag. */
  fractured?: boolean;
  /** Whether the item carries the PoE 1 `Synthesised Item` flag. */
  synthesised?: boolean;
  /** Whether the item carries the PoE 1 `Searing Exarch Item` header. */
  searingExarch?: boolean;
  /** Whether the item carries the PoE 1 `Eater of Worlds Item` header. */
  eaterOfWorlds?: boolean;
  /** Selected unique variant index (PoB `<Item variant="N">` / `Selected Variant: N`). */
  variant?: number;
  /** Selected unique variant index when specified in PoB item text (`Selected Variant: N`). */
  selectedVariant?: number;
  /** Additional grouped unique variant indices (PoB `Has Alt Variant` / `Selected Alt Variant: N` for #2726). */
  variantAlts?: number[];
  /** Optional source league label (e.g. `Conquerors of Wraeclast`, #2966). */
  league?: string;
  /**
   * Whether `armourStats` / `weaponStats` already include local modifiers & quality
   * (true for in-game Ctrl+C clipboard text; false for PoB XML `<Item>` & Unique catalog).
   */
  localStatsPrecomputed?: boolean;
}

export interface BuildConfig {
  enemyLevel: number;
  enemyIsBoss: 'None' | 'Guardian' | 'Pinnacle';
  enemyFireResist: number;
  enemyColdResist: number;
  enemyLightningResist: number;
  enemyChaosResist: number;
  enemyArmour: number;
  enemyEvasion: number;
  usePowerCharges: boolean;
  powerCharges: number;
  useFrenzyCharges: boolean;
  frenzyCharges: number;
  useEnduranceCharges: boolean;
  enduranceCharges: number;
  /** Serializable baseline of imported `override{Power,Frenzy,Endurance}Charges` values so direct typed charge edits survive `structuredClone` and JSON persistence ahead of XML export. */
  importedChargeOverrides?: Partial<Record<'Power' | 'Frenzy' | 'Endurance', number>>;
  onslaught: boolean;
  enemyShocked: boolean;
  shockValue: number;
  enemyChilled: boolean;
  /** Endgame combat conditions (matching official PoB ConfigOptions). */
  conditionLowLife?: boolean;
  conditionFullLife?: boolean;
  buffArcaneSurge?: boolean;
  buffTailwind?: boolean;
  enemyIntimidated?: boolean;
  enemyUnnerved?: boolean;
  witheredStacks?: number;
  /** PoE 2 `Withering Disintegration`: Withered stacks inflicted by the player (caps Chaos hit scaling independently of total enemy Withered stacks). */
  witheredStacksFromYou?: number;
  /** PoE 2 1.0 Festering Wounds stacks on enemy (0–20; inflicted when extracting Impale from a Poisoned target; Poison has 2% more Effect per stack). */
  festeringWoundsStacks?: number;
  enemyFireExposure?: boolean;
  enemyColdExposure?: boolean;
  enemyLightningExposure?: boolean;
  /** Current Rage stacks (0–30 base cap; 1% more Attack Damage per Rage in PoE 1 3.30 & PoE 2 0.5). */
  rage?: number;
  /** Fortification buff (PoE 1: 1% less Damage taken from Hits per stack, default 20). */
  fortified?: boolean;
  fortificationStacks?: number;
  /** Enemy is Blinded (20% less Enemy Accuracy, increasing Evade Chance). */
  enemyBlinded?: boolean;
  /** Enemy is Taunted (activates Worthy Foe / Taunt modifiers). */
  enemyTaunted?: boolean;
  /** Combat stance (`Blood` / `Sand` in PoE 1 & PoE 2 1.0; `Ready` in PoE 2 1.0 Duelist). */
  stance?: 'None' | 'Ready' | 'Blood' | 'Sand';
  /** Player is Surrounded by enemies (PoE 2 1.0 Knight `Leave the Crusade`, Surrounded clusters). */
  conditionSurrounded?: boolean;
  /** PoE 2 1.0 Shadow / Assassin Stealth state. */
  conditionInStealth?: boolean;
  /** PoE 2 1.0 Duelist Knight / Banner Valour resource stacks. */
  valour?: number;
  /** PoE 2 1.0 Glory resource stacks. */
  glory?: number;
  /** PoE 2 1.0 Shadow / `Embrace the Darkness` Darkness resource pool. */
  darkness?: number;
  /** PoE 2 manually reserved Nightguard amount (XML key: reservedNightguard; migrates legacy reservedDarkness). */
  reservedNightguard?: number;
  /** PoE 2 Guard buff amount (manual input, capped at 200% of maximum Life or ES). */
  guardAmount?: number;
  /** PoE 2 1.0 additional Decay inflicted per second from unmodeled sources. */
  decayInflictedPerSecond?: number;
  /** PoE 2 1.0 assume the enemy always has Decay (100% Decay uptime for consuming skills). */
  conditionEnemyAlwaysDecayed?: boolean;
  /** PoE 2 1.0 Adhesive Grenades II stationary duration in seconds. */
  adhesiveGrenadesStationary?: number;
  /** Active guard skill (PoE 1 guard gem). */
  activeGuardSkill?: 'None' | 'MoltenShell' | 'Steelskin' | 'ArcaneCloak';
  /** PoE 1 Pantheon major god. */
  pantheonMajor?: 'None' | 'BrineKing' | 'Lunaris' | 'Solaris' | 'Arakaali';
  /** PoE 1 Pantheon minor god. */
  pantheonMinor?:
    | 'None'
    | 'Abberath'
    | 'Gruthkul'
    | 'Ralakesh'
    | 'Shakari'
    | 'Tukohama'
    | 'Garukhan'
    | 'Yugul'
    | 'Ryslatha';
  /** PoE 2 Martial Artist — Way of the Mountain binary buff (+15% more Attack Damage, +50% more Stun Threshold). */
  haveMountainsTeachings?: boolean;
  /** PoE 2 Martial Artist — Hollow Form sustained channel illusion spawn rate & Power-Charge (+2) parallel DPS mode. */
  hollowFormChannelDps?: boolean;
  /** PoE 2 Martial Artist — Hollow Focus (bell spawn interval) & Hollow Resonance (0.5s crit CD + bell crit) sustained DPS mode. */
  hollowBellsTriggerDps?: boolean;
  /** PoE 2 1.0+ Martyr of the First Edict (+1 permanent normal passive skill point; defaults to active at Lv.65+ on 1.0+ trees). */
  poe2MartyrPassivePoint?: boolean;
  /** PoE 2 Blazing Critical independent buff state (separate from generic Crit Recently, #2932). */
  conditionBlazingCritical?: boolean;
  /** PoE 2 broken boss faces count imported from character quest stats (`# broken boss faces`, #2951). */
  configBossFaceBroken?: number;
  /** PoE 2 1.0 condition: used a Skill that Requires Glory in the past 20 seconds (`conditionUsedGlorySkillInPast20Sec`, #3044). */
  conditionUsedGlorySkillInPast20Sec?: boolean;
  /** Free-form custom modifiers (supports both English and Chinese lines!). */
  customMods: string;
  /** Generic PoB `<ConfigSet><Input>` key-value map for Condition/Multiplier resolution. */
  rawInputs?: Record<string, boolean | number | string>;
  /** Optional imported party aura/buff/curse modifiers from PoB `<Party><ImportedBuffs>`. */
  importedPartyMods?: Mod[];
}

export interface TreeSpec {
  title: string;
  treeVersion: string;
  /** Allocated shared passive node IDs. */
  allocatedNodeIds: number[];
  /** PoE 2: Weapon Set 1 exclusive passive node IDs. */
  weaponSet1NodeIds: number[];
  /** PoE 2: Weapon Set 2 exclusive passive node IDs. */
  weaponSet2NodeIds: number[];
  /** PoE 2: Weapon Set 3 exclusive passive node IDs (e.g. Master at Arms Manifold Master). */
  weaponSet3NodeIds?: number[];
  /** Selected mastery effects: nodeId -> effectId/stat line. */
  masteryEffects: Record<number, string>;
  /** Passive tree jewel sockets: jewelNodeId -> itemId in `build.items`. */
  socketedJewels?: Record<number, string>;
  /** PoE 2: Chosen attribute overrides on "+5 to any Attribute" travel nodes. */
  attributeOverrides?: Record<number, 'str' | 'dex' | 'int'>;
  /** PoE 1: Synthetic cluster jewel subgraph passive node IDs (`>= 65536`). */
  clusterNodeIds?: number[];
  /** Passive node overrides (`<Overrides><Override nodeId="..." dn="..." conqueredBy="...">`). */
  nodeOverrides?: Record<number, { name?: string; stats: string[]; conqueredBy?: string }>;
  /** PoE 1: Optional per-spec Bloodline / Secondary Ascendancy key (e.g. `bloodline_aul`). */
  secondaryAscendancyId?: string;
  /** Optional ordered primary passive allocation sequence (shared + PoE 2 WS1/WS2/WS3 + PoE 1 cluster nodes, excluding start/ascendancy nodes). */
  allocationOrder?: number[];
  /** Optional ordered Ascendancy passive allocation sequence (primary A1..A4 & PoE 1 Bloodline B1..B4, excluding ascendancy start nodes). */
  ascendancyAllocationOrder?: number[];
}

export interface ItemSetSpec {
  id: string;
  title: string;
  /** Active weapon set supported by the runtime for this loadout. */
  weaponSet?: WeaponSetId;
  /** Imported weapon set beyond runtime support (`> 3`); clear when switching to Set 1, 2, or 3. */
  rawWeaponSet?: number;
  equipped: Partial<Record<EquipmentSlotId, string>>;
  activeFlaskSlots?: Partial<Record<EquipmentSlotId, boolean>>;
}

export interface SkillSetSpec {
  id: string;
  title: string;
  skills: SkillGroup[];
  mainSkillGroupId: string;
}

export type Poe2PlannerSlotNoteMode = 'prepend' | 'append' | 'replace';

export interface Poe2PlannerSlotNote {
  /** User-authored personalized guidance for this equipment/flask/charm slot in PoE 2 `.build` exports. */
  text: string;
  /**
   * How custom text combines with the auto-generated equipped item hint:
   * - `'prepend'` (default): custom guidance above auto item summary
   * - `'append'`: custom guidance below auto item summary
   * - `'replace'`: custom guidance only (omits auto item mods)
   */
  mode?: Poe2PlannerSlotNoteMode;
}

export interface Poe2BuildPlannerMetadata {
  /** Optional custom in-game build name override (falls back to `build.name`). */
  name?: string;
  /** Optional author attribution exported to `.build` `author`. */
  author?: string;
  /** Optional build-level overview exported to `.build` `description`. */
  description?: string;
  /** Optional per-slot personalized guidance exported to `.build` `inventory_slots[].additional_text`. */
  slotNotes?: Partial<Record<EquipmentSlotId, Poe2PlannerSlotNote>>;
}

export interface Poe2BuildPlannerRichTextSegment {
  text: string;
  /** Official GGG color token (`gold`, `red`, `blue`, `orange`, `grey`, `silver`, `white`, `green`, `cyan`) or sanitized hex/rgb color. */
  color?: string;
  bold?: boolean;
}

export interface Build {
  id: string;
  name: string;
  game: GameId;
  level: number;
  classId: string;
  ascendancyId: string;
  /** PoE 1: Optional Bloodline / Secondary Ascendancy key (e.g. `bloodline_aul`). */
  secondaryAscendancyId?: string;
  /** Active weapon set for calculation (especially meaningful in PoE 2). */
  activeWeaponSet: WeaponSetId;
  tree: TreeSpec;
  /** Optional multi-spec passive trees (PoB `<Tree activeSpec="N">` `<Spec>` list). Active spec stays synced with `tree`. */
  treeSpecs?: TreeSpec[];
  activeTreeSpecIndex?: number;
  skills: SkillGroup[];
  mainSkillGroupId: string;
  /** Optional multi-skill loadout sets (PoB `<Skills activeSkillSet="N">` `<SkillSet>` list). Active set stays synced with `skills`. */
  skillSets?: SkillSetSpec[];
  activeSkillSetIndex?: number;
  items: Record<string, Item>;
  equipped: Partial<Record<EquipmentSlotId, string>>;
  /** Which Flask slots are currently active in calculations (matches PoB `<Slot active="true">`). */
  activeFlaskSlots?: Partial<Record<EquipmentSlotId, boolean>>;
  /** Optional multi-item equipment sets (PoB `<Items activeItemSet="N">` `<ItemSet>` list). Active set stays synced with `equipped`. */
  itemSets?: ItemSetSpec[];
  activeItemSetIndex?: number;
  config: BuildConfig;
  notes: string;
  /** PoE 2: Optional personalized in-game Build Planner (`.build`) description & per-slot gear notes. */
  poe2Planner?: Poe2BuildPlannerMetadata;
  /** Bandits (PoE 1) or Campaign Buffs. */
  bandit?: 'None' | 'Alira' | 'Kraityn' | 'Oak';
}

export interface GameRuleset {
  game: GameId;
  displayName: LocalizedText;
  maxLevel: number;
  baseLife: number;
  lifePerLevel: number;
  campaignLifeFlat: number;
  campaignLifeIncPct: number;
  baseMana: number;
  manaPerLevel: number;
  campaignManaIncPct: number;
  /** PoE 2 has Spirit; PoE 1 = 0. */
  baseSpirit: number;
  baseEvasion: number;
  accuracyPerLevel: number;
  maxBlockChance: number;
  supportsSpirit: boolean;
  supportsWeaponSetPassives: boolean;
  supportsSpellSuppression: boolean;
  /** Life gained per point of Strength. */
  lifePerStrength: number;
  /** Melee physical damage % inc per point of Strength (0.2 in PoE 1, 0 in PoE 2). */
  meleePhysPctPerStrength: number;
  /** Accuracy gained per point of Dexterity. */
  accuracyPerDexterity: number;
  /** Evasion % inc per point of Dexterity (0.2 in PoE 1, 0 in PoE 2). */
  evasionPctPerDexterity: number;
  /** Mana gained per point of Intelligence. */
  manaPerIntelligence: number;
  /** ES % inc per point of Intelligence (0.2 in PoE 1, 0 in PoE 2). */
  esPctPerIntelligence: number;
  /** Default resistance cap (75). */
  defaultMaxResist: number;
  /** Endgame campaign resistance penalty (-60 in PoE 1, -50 in PoE 2). */
  endgameResistPenalty: number;
  /** Chaos resistance penalty (-60 in PoE 1, 0 in PoE 2). */
  endgameChaosResistPenalty: number;
  /** Default non-boss enemy elemental resistance (0 in PoE 1, 50 in PoE 2). */
  defaultEnemyEleResist: number;
  /** Armour mitigation denominator multiplier (5 in PoE 1, 12 in PoE 2). */
  armourFormulaFactor: number;
  /** Default critical strike multiplier percentage (150 in PoE 1, 200 in PoE 2). */
  baseCritMultiplier: number;
  /** Active equipment slots for this game. */
  equipmentSlots: EquipmentSlotId[];
}

export type StatBreakdownSectionId =
  | 'offence_hit'
  | 'offence_speed'
  | 'offence_crit'
  | 'offence_ailment'
  | 'offence_cost'
  | 'res_attributes'
  | 'res_life'
  | 'res_mana'
  | 'res_es'
  | 'res_ward_guard'
  | 'def_resist'
  | 'def_armour'
  | 'def_evasion'
  | 'def_block_suppress'
  | 'def_charges_flasks'
  | 'def_ailments_stun'
  | 'def_damage_taken';

export interface StatBreakdownFormulaStep {
  id: string;
  label: string;
  labelZh: string;
  labelZhTw?: string;
  /** Pre-formatted numeric or algebraic expression value (e.g. `"83% (167%)"`, `"×0.50"`, `"6,142"`). */
  value: string;
  /** Optional algebraic operator preceding this step (`'+' | '−' | '×' | '÷' | '→' | '='`). */
  op?: '+' | '−' | '×' | '÷' | '→' | '=';
}

export interface StatBreakdownTableColumn {
  key: string;
  label: string;
  labelZh: string;
  labelZhTw?: string;
  align?: 'left' | 'right';
}

export interface StatBreakdownTableRow {
  id: string;
  /** Optional damage-type tone tag for coloring the row's primary label cell. */
  damageType?: DefenceDamageType;
  cells: Record<string, string>;
}

export interface StatBreakdownTable {
  caption: string;
  captionZh: string;
  captionZhTw?: string;
  columns: StatBreakdownTableColumn[];
  rows: StatBreakdownTableRow[];
}

export interface StatBreakdownRow {
  label: string;
  labelZh: string;
  labelZhTw?: string;
  /** Optional grouping category for the Calcs Breakdown inspector (`offence` vs `defence`). */
  category?: 'offence' | 'defence';
  /** Optional fine-grained workbench section ID for 3-pane Calcs navigation. */
  section?: StatBreakdownSectionId;
  /** Optional display unit hint for total/base formatting in Calcs Breakdown UI. */
  unit?: '%' | 'x' | '/s' | 'count' | '';
  /** Optional concise contextual explanation (e.g. sheet vs effective crit, accuracy vs enemy evasion). */
  note?: string;
  noteZh?: string;
  noteZhTw?: string;
  /** Optional structured multi-column breakdown table (e.g. PoB-style Reverse Max-Hit Split Table). */
  breakdownTable?: StatBreakdownTable;
  /** Optional step-by-step algebraic formula breakdown for the provenance inspector. */
  formulaSteps?: StatBreakdownFormulaStep[];
  base: number;
  incPct: number;
  moreMultiplier: number;
  total: number;
  sources: Array<ModOrigin & { source: string; type: ModType; value: number | string; nodeId?: number }>;
}

export interface ItemGrantedSupportSummary {
  gemId: string;
  name: LocalizedText;
  level: number;
  slot: EquipmentSlotId;
  itemName: string;
  requiredScope?: string;
  applied: boolean;
  inactiveReason?: 'scope' | 'higher_socketed' | 'incompatible' | 'no_active';
}

export interface CalcOffenceSummary {
  baseCritChance: number;
  incCritChancePct: number;
  moreCritChanceMult: number;
  preEffectiveCritChance: number;
  effectiveCritChance: number;
  dominantDamageType?: DamageType;
  dominantIncDamagePct: number;
  dominantMoreDamageMult: number;
  dominantEnemyResistPct?: number;
  dominantPenetrationPct?: number;
  dominantEnemyDamageTakenPct?: number;
  doubleDamageChance?: number;
  tripleDamageChance?: number;
  doubleDamageMult?: number;
  accuracyRating?: number;
  enemyEvasion?: number;
  cannotBeEvaded?: boolean;
  projectileCount?: number;
  secondaryProjectileCount?: number;
  itemGrantedSupports?: ItemGrantedSupportSummary[];
}

export interface DamageRange {
  min: number;
  max: number;
  average: number;
}

export interface CalcOffenceOutput {
  mainSkillName: LocalizedText;
  /** Exact `GemInstance.instanceId` of the chosen active skill gem (avoids ambiguity when multiple active gems share the same base quality). */
  mainSkillGemInstanceId?: string;
  mainSkillLevel?: number;
  mainSkillBaseLevel?: number;
  mainSkillQuality?: number;
  mainSkillBaseQuality?: number;
  /** Global `+X% to Quality of all Skills` bonus (e.g. PoE 2 Gemling + Fox Idol + Amulet + Paragon). */
  globalSkillQualityBonus?: number;
  /** Exact effective quality bonus (`effectiveQuality - baseQuality`) per active `GemInstance.instanceId` across all skill groups. */
  activeGemQualityBonusByInstanceId?: Record<string, number>;
  skillType: 'Attack' | 'Spell' | 'None';
  damageByType: Record<DamageType, DamageRange>;
  averageHit: number;
  /** Average number of hits in a single attack/repeat burst (e.g. Eviscerate or dual-wield double hits). */
  averageBurstHits?: number;
  /** Average total damage dealt across a single attack/repeat burst. */
  averageBurstDamage?: number;
  speed: number;
  critChance: number;
  /** Sheet / unconfirmed Critical Strike Chance % before Attack Accuracy confirmation (`critChance / hitChance`). */
  preEffectiveCritChance?: number;
  critMultiplier: number;
  hitChance: number;
  /** Effective Accuracy Rating for Attack skills (rounded integer). */
  accuracyRating?: number;
  /** Effective Enemy Evasion Rating used to compute Attack Hit Chance (rounded integer). */
  enemyEvasion?: number;
  /** True when hits cannot be evaded (Resolute Technique, Hits can't be Evaded, etc.). */
  cannotBeEvaded?: boolean;
  /** Total primary projectiles fired per use (set for projectile skills). */
  projectileCount?: number;
  /** Secondary projectiles fired per primary projectile (e.g. Tornado Shot: 3 base + Helmet/Gloves enchants). */
  secondaryProjectileCount?: number;
  /** Effective chance % to deal Double Damage (including on-crit double damage weighted by crit chance). */
  doubleDamageChance?: number;
  /** Compact offence multiplier pipeline summary for the Calcs tab. */
  offenceSummary?: CalcOffenceSummary;
  /** Structured offence breakdown rows assembled into `CalcOutput.breakdowns` for the main skill. */
  offenceBreakdowns?: StatBreakdownRow[];
  effectiveCritMultiplier: number;
  hitDps: number;
  impaleDps?: number;
  igniteDps: number;
  bleedDps: number;
  poisonDps: number;
  totalDps: number;
  /** True when the primary metric (`totalDps`) displays Average Damage per hit/use instead of DPS (e.g., skills with `showAverage` or Warcry Max Hit mode). */
  showAverage?: boolean;
  /** PoB-compatible multi-skill / multi-entity Full DPS sum across all `includeInFullDps` groups. */
  fullDps?: number;
  fullDpsBreakdown?: Array<{
    groupId: string;
    label: string;
    skillName: LocalizedText;
    count: number;
    dps: number;
  }>;
  triggerRate?: number;
  /** PoE 2 Meta trigger maximum Energy required to trigger all socketed skills (or Invocation cost). */
  maxEnergy?: number;
  /** PoE 2 Meta trigger Energy gained per second from the trigger source. */
  energyPerSecond?: number;
  /** PoE 2 Meta trigger rate cap imposed by skill/invocation cooldowns & Energy storage. */
  triggerRateCap?: number;
  /** Human-readable trigger source summary (e.g. `Cast on Dodge`, `Elemental Invocation`). */
  triggerSource?: string;
  /** Total Energy cost summed across all socketed payload skills in a PoE 2 Meta group. */
  energyCostTotal?: number;
  /** Diagnostic message when a PoE 2 Meta trigger cannot fire (e.g. over Energy capacity). */
  triggerInfoMessage?: string;
  manaCost: number;
  manaPerSecond: number;
  /** Continuous Life cost per second for channeling/per-minute skills converted to Life. */
  lifePerSecond?: number;
  /** Continuous Energy Shield cost per second for channeling/per-minute skills converted to ES. */
  energyShieldPerSecond?: number;
  /** Upfront Energy Shield cost per use (e.g. Mysticism SpellCostESInsteadOfMana, Derange). */
  energyShieldCost?: number;
  /** Upfront Energy Shield % cost per use (e.g. Mysticism converting ManaPercent cost). */
  energyShieldPercentCost?: number;
  /** Sustained Energy Shield % cost per second. */
  energyShieldPercentPerSecond?: number;
  /** Upfront Life cost per use (e.g. Exsanguinate, Reap, Blood Rage, Lifetap, Blood Magic). */
  lifeCost?: number;
  /** Effective Area of Effect multiplier for the active skill (e.g. 1.3 for +30% increased AoE). */
  areaOfEffectMod?: number;
  /** Effective movement speed percentage while using the active skill while moving (e.g. 50% base on Resonating Shield, 62.5% with 25% reduced blocking penalty). */
  movementSpeedWhileUsingSkillPercent?: number;
  /** Effective active totem limit for the active totem skill (including melee-attack and ballista scoped limits). */
  activeTotemLimit?: number;
  /** Effective revival time in seconds for reviving minions and companions (PoE 2). */
  minionRevivalTime?: number;
  /** Physical Thorns damage min/max (including % of maximum Life scaling such as Cat O' Nine Tails). */
  thornsPhysicalMin?: number;
  thornsPhysicalMax?: number;
  /** PoE 2 1.0 Decay debuff inflicted per second by the main skill. */
  decayInflicted?: number;
  /** PoE 2 1.0 build-wide total Decay inflicted per second. */
  decayInflictedTotal?: number;
  /** PoE 2 1.0 build-wide total Decay removed per second. */
  decayRemovedTotal?: number;
  /** PoE 2 1.0 Decay uptime percentage (0-100). */
  decayUptimeRatio?: number;
  /** PoE 2 1.0 Decay bonus uptime fraction (0-1) applied to consuming DoT skills. */
  decayBonusUptime?: number;
  /** PoE 2 1.0 Corrupted Blood inflicted per application (distinct from DoT DPS, scaled by MonsterPower when flagged). */
  corruptedBlood?: number;
  /** Upfront Ward cost per skill use (e.g. PoE 2 Constellation / `base_ward_cost_+`). */
  wardCost?: number;
  /** Stored cooldown uses available for cooldown skills (e.g. PoE 2 Constellation `AdditionalCooldownUses`). */
  storedUses?: number;
  /** Self-inflicted hit damage taken per skill use after mitigation (e.g. Oro's Sacrifice / Infernal Step Sacrificial Flame). */
  selfHitDamageTaken?: number;
  /** Breakdown lines for self-inflicted hit damage taken per skill use. */
  selfHitBreakdown?: string[];
  /** Secondary summoned-minion offence summary for hybrid player-damage + minion skills (e.g. PoE 2 Skyfall Verisium Octopus minions). */
  minionOffence?: {
    activeCount: number;
    maxCount: number;
    perMinionDps: number;
    totalDps: number;
    averageHit: number;
    speed: number;
    critChance: number;
  };
}

export interface Poe2DecaySummary {
  hasInteraction: boolean;
  inflictedTotal: number;
  removedTotal: number;
  uptimeRatio: number;
  inflictedBySkill: Array<{ id: string; name: LocalizedText; value: number }>;
  removedBySkill: Array<{ id: string; name: LocalizedText; value: number }>;
  extraInflicted: number;
  alwaysDecayed: boolean;
  perSkillInflicted: Record<string, number>;
}

export interface SpiritReservationEntry {
  groupId: string;
  instanceId?: string;
  gemId: string;
  skillName: LocalizedText;
  enabled: boolean;
  activeInWeaponSet: boolean;
  /** Base flat Spirit (active skill + linked ExtraSpirit supports), before efficiency/multipliers. */
  baseFlat: number;
  /** Base % Spirit reservation (e.g. Tamed Beast Companion), before efficiency/multipliers. */
  basePercent?: number;
  /** Minion / totem count multiplier (1 for normal persistent skills). */
  count: number;
  /** Free minion count deducted (e.g. Rattling Sceptre Skeletal Warriors). */
  freeCount?: number;
  /** Effective Spirit reserved in the active weapon set. */
  reserved: number;
  /** Optional reason why `reserved === 0` or inactive in current weapon set. */
  inactiveReason?: 'inactive_weapon_set' | 'weapon_requirement' | 'no_reservation' | 'converted_to_life';
}

export type DefenceDamageType = 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos';

export type EnemyDamageCategory = 'Average' | 'Melee' | 'Projectile' | 'Spell' | 'SpellProjectile';

export type EnemyDamageRollMode = 'Average' | 'Min' | 'Max';

export type EnemyCritMode = 'Average' | 'Never' | 'Always';

export type PlayerSelfCurseId =
  | 'None'
  | 'Vulnerability'
  | 'ElementalWeakness'
  | 'Flammability'
  | 'Frostbite'
  | 'Conductivity'
  | 'Despair'
  | 'TemporalChains';

export interface MultiHitSimulationStep {
  /** 1-based hit index (`1..hitCount`). */
  hitIndex: number;
  incomingRaw: number;
  damageTaken: number;
  nightguardReservedOnHit?: number;
  wardRemaining: number;
  guardRemaining: number;
  esRemaining: number;
  manaRemaining: number;
  lifeRemaining: number;
  survived: boolean;
}

export interface DefenceMitigationSourceEntry extends ModOrigin {
  source: string;
  nodeId?: number;
  value: number;
  type: 'BASE' | 'INC' | 'MORE' | 'OVERRIDE';
  stat?: string;
}

export interface DefenceMultiplicativeFactor extends ModOrigin {
  id: string;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  multiplier: number;
  pctDelta: number;
  source?: string;
  nodeId?: number;
  stat?: string;
}

export interface MaxHitSplitRow {
  toType: DefenceDamageType;
  /** Share % of original incoming hit converted or remaining as `toType` (`0..100`). */
  sharePct: number;
  /** Effective single-hit survivable post-mitigation pool for `toType` (including Guard, non-bypassed ES, MoM, Ward, Life-loss prevention). */
  usablePool: number;
  /** Shifted incoming damage of `toType` evaluated at the `maxHitTaken` lethal threshold. */
  incomingAtMax: number;
  /** Effective Armour DR % against `incomingAtMax` at the lethal threshold. */
  armourDrAtMaxPct: number;
  /** Combined post-cap DR % (Armour + Additional DR, capped at 90%, minus Overwhelm) at the lethal threshold. */
  totalDrAtMaxPct: number;
  /** Combined post-shift taken multiplier (`takenAtMax / incomingAtMax`) at the lethal threshold. */
  takenMultAtMax: number;
  /** Post-mitigation damage reaching pools from `toType` at the lethal threshold. */
  takenAtMax: number;
}

export interface MaxHitReverseBreakdown {
  /** Total post-mitigation damage absorbed across pools at the `maxHitTaken` lethal threshold. */
  usedPool: number;
  /** Combined ratio `usedPool / (maxHitTaken * enemyDamageMult)` across all shifted branches. */
  overallTakenMult: number;
  /** Enemy damage multiplier on the source damage type (`1` when unmodified, `< 1` with Enfeeble / reduced enemy damage). */
  enemyDamageMult: number;
  /** True when the character takes zero post-mitigation damage from this hit type (e.g. Chaos Inoculation). */
  immune?: boolean;
  /** True when survivable single-hit damage reaches the solver ceiling (`1e12`), e.g. single-hit lethal prevention. */
  solverCapped?: boolean;
  /** Effective finite companion damage-redirect share % evaluated at the `maxHitTaken` lethal threshold (omitted when 0). */
  companionRedirectPct?: number;
  /** Split rows across all destination types with `sharePct > 0` (ordered Physical, Fire, Cold, Lightning, Chaos). */
  splits: MaxHitSplitRow[];
}

export type DefenceMechanismStackingKind = 'additive_capped' | 'additive_signed' | 'multiplicative' | 'buffer';

export interface DefenceActiveBufferItem {
  id: string;
  kind: 'guard' | 'mom' | 'prevented_life_loss' | 'recoup' | 'es_bypass' | 'ward' | 'nightguard' | 'ally_transfer';
  stacking: DefenceMechanismStackingKind;
  labelEn: string;
  labelZh: string;
  labelZhTw?: string;
  /** Concise formatted primary value (e.g. `"75% · 5,000"`, `"30% · 1,240"`, `"40% (−186/s)"`, `"24%"`). */
  value: string;
  /** Optional hit-specific impact on the current simulated hit (e.g. `"Absorbs 186"`). */
  hitImpactEn?: string;
  hitImpactZh?: string;
  hitImpactZhTw?: string;
  /** Optional provenance sources contributing to this buffer. */
  sources?: DefenceMitigationSourceEntry[];
}

export interface DefenceDamageTypeBreakdown {
  damageType: DefenceDamageType;
  /** Raw incoming hit before Damage Taken As shifts (after enemy damage scaling & crit effect). */
  incomingRaw: number;
  /** Incoming hit after Damage Taken As shifts into/out of this type. */
  afterShift: number;
  /** Outgoing shifts from this type to other types (e.g. Phys -> Fire 40%). */
  shiftedOut: Array<{
    to: DefenceDamageType;
    pct: number;
    sources: DefenceMitigationSourceEntry[];
  }>;
  /** Effective resistance % after enemy penetration (0 for Physical). */
  effectiveResistPct: number;
  /** Raw resistance % before enemy penetration. */
  rawResistPct: number;
  /** Enemy penetration % applied to this type. */
  enemyPenPct: number;
  /** Origin of active `enemyPenPct` when `enemyPenPct > 0`: active boss skill preset, custom Config input, or generic Pinnacle/Uber boss-tier default. */
  enemyPenSource?: 'preset' | 'custom' | 'boss_tier';
  /** Active boss skill preset ID supplying `enemyPenPct` when `enemyPenSource === 'preset'`. */
  enemyPenPresetId?: string;
  /** Effective Armour rating applied to this type. */
  appliedArmour: number;
  /** Percentage of character Armour applied to hits of this type (`100` on Physical normally; `0` on Physical and `100` on Fire/Cold/Lightning with Transcendence). */
  appliedArmourPct?: number;
  /** DR % specifically from Armour against this simulated hit size (0-90). */
  armourDrPct: number;
  /** Additive additional DR % (e.g. Endurance Charges, flat PDR, Ele DR). */
  additionalDrPct: number;
  /** Uncapped sum `armourDrPct + additionalDrPct` before the DR hard cap and Overwhelm (shows overcap cushion). */
  uncappedDrPct?: number;
  /** Effective DR cap % (`90` by default; overridden by `Maximum Damage Reduction for any Damage Type is X%`). */
  drCapPct?: number;
  /** Sources contributing to additive additional DR %. */
  additionalDrSources: DefenceMitigationSourceEntry[];
  /** Enemy Physical Overwhelm % subtracted from Phys DR. */
  enemyOverwhelmPct: number;
  /** Combined post-cap DR % after Overwhelm (0-90). */
  totalDrPct: number;
  /** Additive Increased / Reduced Damage Taken % bucket (summed additively). */
  additiveTakenIncPct: number;
  /** Sources inside the additive Increased / Reduced Damage Taken bucket. */
  additiveTakenSources: DefenceMitigationSourceEntry[];
  /** Independent multiplicative Less / More Damage Taken factors (each multiplies independently). */
  multiplicativeFactors: DefenceMultiplicativeFactor[];
  /** Combined post-shift taken multiplier for this type (0 = fully mitigated, 1 = unmitigated). */
  totalTakenMult: number;
  /** Post-mitigation hit damage of this type for the current simulated hit. */
  finalTaken: number;
  /** Maximum single hit of this original damage type that the character can survive (non-crit baseline). */
  maxHitTaken: number;
  /** Maximum survivable single hit of this damage type under the active `critMode` (e.g. Always Crit). */
  effectiveMaxHitTaken?: number;
  /** PoB-style reverse max-hit split breakdown evaluated at `maxHitTaken`. */
  maxHitBreakdown?: MaxHitReverseBreakdown;
  /** DoT damage taken multiplier for this type. */
  dotTakenMult: number;
  /** Effective DoT pool against this type. */
  dotEhp: number;
  /** Optional step-by-step mitigation derivation steps for the Inspector. */
  formulaSteps?: StatBreakdownFormulaStep[];
}

export interface DefenceHitSimulationSummary {
  category: EnemyDamageCategory;
  isCustomHit: boolean;
  presetId: string;
  /** Active incoming damage roll mode (`Average` | `Min` | `Max`). */
  rollMode?: EnemyDamageRollMode;
  /** Active enemy critical strike evaluation mode (`Average` | `Never` | `Always`). */
  critMode?: EnemyCritMode;
  /** Number of consecutive hits simulated (`1..20`, default `1`). */
  hitCount?: number;
  /** Time interval in seconds between consecutive hits when `hitCount > 1`. */
  hitIntervalSec?: number;
  /** Whether inter-hit Life / ES / Mana regeneration is applied between hits in multi-hit simulation. */
  includeInterHitRecovery?: boolean;
  /** Average enemy crit damage multiplier applied to simulated incoming hits (e.g. 1.015 for 5% crit / +30% extra). Max Hit Taken is solved for non-crit hits. */
  enemyCritEffect?: number;
  totalIncomingRaw: number;
  totalMitigatedDamage: number;
  overallMitigationPct: number;
  survivesSingleHit: boolean;
  /** True when the character survives all `hitCount` consecutive hits. */
  survivesAllHits?: boolean;
  /** Number of full hits survived in the `1..hitCount` sequence (`0..hitCount`). */
  hitsSurvived?: number;
  /** Expected number of enemy hits survived before death (incorporating Evasion, Dodge, Block, Suppression, Deflection). */
  expectedHitsBeforeDeath?: number;
  /** Probability % that an enemy hit misses or is avoided before damage pools (Evasion/Dodge/Block). */
  enemyMissChancePct?: number;
  /** Expected post-avoidance & post-mitigation damage taken as % of raw incoming damage (`0..100+`). */
  unmitigatedDamagePct?: number;
  /** Estimated seconds before death against sustained hits at `hitIntervalSec` (incorporating avoidance & recovery). */
  timeBeforeDeathSec?: number;
  /** Active avoidance & block layer percentages applied to `category` (and preset flags). */
  avoidanceSummary?: {
    evadePct: number;
    dodgePct: number;
    blockPct: number;
    suppressPct: number;
    deflectPct?: number;
    cannotBeEvaded?: boolean;
    cannotBeDodged?: boolean;
    cannotBeBlocked?: boolean;
    cannotBeSuppressed?: boolean;
  };
  pools: {
    nightguardBefore?: number;
    nightguardRemaining?: number;
    wardBefore: number;
    wardRemaining: number;
    guardBefore: number;
    guardRemaining: number;
    esBefore: number;
    esRemaining: number;
    manaBefore: number;
    manaRemaining: number;
    lifeBefore: number;
    lifeRemaining: number;
    lifeRemainingPct: number;
  };
  /** Step-by-step pool trajectory across `1..hitCount` consecutive hits. */
  multiHitSteps?: MultiHitSimulationStep[];
  /** Active special hit buffers, pool splits, delayed life loss, and recoup mechanics (only populated for mechanics active on the build). */
  activeBuffers?: DefenceActiveBufferItem[];
  weakestMaxHitType: DefenceDamageType;
  /** Ordered: Physical, Fire, Cold, Lightning, Chaos. */
  byType: DefenceDamageTypeBreakdown[];
}

export interface CalcDefenceOutput {
  str: number;
  dex: number;
  int: number;
  /** Highest effective Strength requirement across active equipped gear (after global/martial/local modifiers). */
  attrReqStr?: number;
  /** Highest effective Dexterity requirement across active equipped gear (after global/martial/local modifiers). */
  attrReqDex?: number;
  /** Highest effective Intelligence requirement across active equipped gear (after global/martial/local modifiers). */
  attrReqInt?: number;
  /** Total Omniscience when Crystallised Omniscience is active (PoE 1). */
  omniscience?: number;
  /** All Elemental Resistances % bonus granted by Crystallised Omniscience (PoE 1). */
  omniscienceResBonus?: number;
  /** Elemental Penetration % bonus granted by Crystallised Omniscience (PoE 1). */
  omnisciencePenBonus?: number;
  life: number;
  lifeReserved?: number;
  lifeReservedPct?: number;
  lifeUnreserved: number;
  lifeRegen: number;
  lifeDegen?: number;
  netLifeRegen?: number;
  energyShield: number;
  esRegen: number;
  esDegen?: number;
  netEsRegen?: number;
  /** Energy Shield recharge recovery per second (0 when ES is 0, recharge disabled, or Eternal Youth redirects to Life). */
  esRecharge?: number;
  /** Seconds before Energy Shield recharge begins after taking damage (base 2.0s in PoE 1, 4.0s in PoE 2). */
  esRechargeDelay?: number;
  /** Life recharge recovery per second when Eternal Youth / EnergyShieldRechargeAppliesToLife is active. */
  lifeRecharge?: number;
  ward?: number;
  wardRegen?: number;
  wardDegen?: number;
  netWardRegen?: number;
  /** PoE 1 active Guard skill absorption pool (Molten Shell / Steelskin / Arcane Cloak). */
  poe1GuardPool?: number;
  /** PoE 1 active Guard skill damage absorption rate % (e.g. 75 for Molten Shell, 70 for Steelskin, 64 for Arcane Cloak). */
  poe1GuardAbsorbPct?: number;
  /** PoE 2 Guard hit absorption pool (max across manual/flask sources, capped at 200% of Life or ES). */
  guard?: number;
  /** PoE 2 maximum Guard cap (200% of maximum Life, or 200% of maximum ES with Decree of Flight). */
  maxGuard?: number;
  mana: number;
  manaReserved?: number;
  manaReservedPct?: number;
  manaUnreserved: number;
  manaRegen: number;
  manaDegen?: number;
  netManaRegen?: number;
  spirit: number;
  spiritReserved: number;
  spiritUnreserved: number;
  spiritReservations?: SpiritReservationEntry[];
  /** PoE 2 1.0 `Embrace the Night` Nightguard pool (or legacy Darkness absorption pool). */
  darkness?: number;
  /** PoE 2 maximum Nightguard pool (when `PlayerHasNightguard` is active). */
  nightguard?: number;
  /** PoE 2 reserved Nightguard amount (clamped to `[0, nightguard]`). */
  nightguardReserved?: number;
  /** PoE 2 unreserved Nightguard available to absorb whole hits (`nightguard - nightguardReserved`). */
  nightguardUnreserved?: number;
  /** PoE 2 defensive thresholds (Stun / Elemental Ailment / Freeze). */
  stunThreshold?: number;
  /** PoE 2 Light Stun chance against player (%) from enemy hit (>= 15% minimum threshold, scaled by stun avoidance). */
  selfStunChance?: number;
  /** PoE 2 Wildwood Empowerment bonuses granted per equipped Charm base or unique (e.g. Pragmatism). */
  charmEmpowerments?: Array<{ charmName: string; mods: string[] }>;
  ailmentThreshold?: number;
  freezeThreshold?: number;
  armour: number;
  /** Effective armour defence percentage when modified (e.g. Decree of Loyalty 212% while you have ES). */
  armourDefendPct?: number;
  physDamageReduction: number;
  /** Semantic flag indicating Damage over Time cannot bypass Energy Shield (e.g. Decree of Loyalty). */
  dotCannotBypassEs?: boolean;
  evasion: number;
  evadeChance: number;
  enemyAccuracy?: number;
  attackDodgeChance?: number;
  spellDodgeChance?: number;
  deflectionRating?: number;
  deflectChance?: number;
  deflectEffectPct?: number;
  blockChance: number;
  maxBlockChance?: number;
  spellBlockChance: number;
  maxSpellBlockChance?: number;
  blockEffectPct?: number;
  spellSuppressionChance: number;
  spellSuppressionEffectPct?: number;
  fireResist: number;
  fireResistOvercap: number;
  fireMaxResist: number;
  coldResist: number;
  coldResistOvercap: number;
  coldMaxResist: number;
  lightningResist: number;
  lightningResistOvercap: number;
  lightningMaxResist: number;
  chaosResist: number;
  /** Resistance before immunity, for comparison with the character sheet. */
  displayedChaosResist?: number;
  chaosResistOvercap: number;
  chaosMaxResist: number;
  movementSpeedPct: number;
  effectiveHitPool: number;
  maxPhysHitTaken: number;
  maxEleHitTaken: number;
  maxFireHitTaken?: number;
  maxColdHitTaken?: number;
  maxLightningHitTaken?: number;
  maxChaosHitTaken?: number;
  lifeLeechRate?: number;
  manaLeechRate?: number;
  esLeechRate?: number;
  lifeRecoupPct?: number;
  manaRecoupPct?: number;
  esRecoupPct?: number;
  /** Effective Recoup duration in seconds (4s/3s in PoE 1; 8s/4s/3s scaled by RecoupSpeed in PoE 2). */
  recoupDurationSec?: number;
  lifeRecoupDurationSec?: number;
  manaRecoupDurationSec?: number;
  esRecoupDurationSec?: number;
  /** Effective % of hit damage taken from Mana before Life (Mind Over Matter / Mana before Life). */
  momPct?: number;
  /** Player elemental, physical, chaos & stun avoidance chances (0–100) and strict immunity flags. */
  igniteAvoidChance?: number;
  shockAvoidChance?: number;
  chillAvoidChance?: number;
  freezeAvoidChance?: number;
  bleedAvoidChance?: number;
  poisonAvoidChance?: number;
  stunAvoidChance?: number;
  igniteImmune?: boolean;
  shockImmune?: boolean;
  chillImmune?: boolean;
  freezeImmune?: boolean;
  bleedImmune?: boolean;
  poisonImmune?: boolean;
  corruptedBloodImmune?: boolean;
  stunImmune?: boolean;
  curseEffectOnSelfPct?: number;
  shockEffectOnSelfPct?: number;
  maxEnduranceCharges?: number;
  maxFrenzyCharges?: number;
  maxPowerCharges?: number;
  maxRage?: number;
  /** Per-damage-type layered mitigation breakdown and single/multi-hit survival simulation. */
  mitigationBreakdown?: DefenceHitSimulationSummary;
}

export type UnparsedModCategory = 'tree' | 'item' | 'jewel' | 'flask' | 'custom';

export interface UnparsedModEntry {
  category: UnparsedModCategory;
  source: string;
  text: string;
}

export interface ModParseCoverage {
  totalLines: number;
  parsedLines: number;
  unparsedMods: UnparsedModEntry[];
  /** Conservative scan evidence; recognition never proves application or accuracy. */
  details?: {
    entries: ModCoverageEvidence[];
    /** Only non-unknown evidence may be omitted; unknown evidence is retained. */
    omittedKnownEntries: number;
    limitations: string[];
  };
}

export interface ModCoverageEvidence {
  category: UnparsedModCategory;
  source: string;
  /** Stable within the input: node ID, equipment slot/item ID, or socket/item ID. */
  sourceId: string;
  /** Exact text at the scan boundary, whose origin may already be effective/generated. */
  original: string;
  textOrigin?: 'input' | 'effective' | 'generated';
  canonical: string;
  effective?: string;
  occurrences: number;
  status: 'recognized' | 'local' | 'structured' | 'special-route' | 'inactive' | 'context-limited' | 'unknown' | 'ignored';
  parserStatus?: 'matched' | 'ignored' | 'unsupported';
  layer?: string;
  reason: string;
}

export type CalcContextReason = 'MANIFEST_UNAVAILABLE' | 'TREE_UNRESOLVED' | 'REQUIRED_DATA_UNAVAILABLE' | 'DATA_REVISION_UNKNOWN';
export interface CalcContextAsset {
  file: string;
  /** Observed manifest hash; absent for unavailable or unversioned data. */
  hash?: string;
  required: boolean;
  status: 'ready' | 'unavailable' | 'not-applicable';
}
/** Worker data resolution only; readiness does not certify numeric or mechanic accuracy. */
export interface CalcResolvedContext {
  requestedGame: GameId;
  resolvedGame: GameId;
  requestedTreeVersion: string;
  resolvedTreeVersion: string;
  dataRevision: string | null;
  status: 'ready' | 'partial' | 'unavailable';
  reasons: CalcContextReason[];
  assets: CalcContextAsset[];
}

export type CalcAllyKind =
  | 'minion'
  | 'companion'
  | 'spectre'
  | 'itemMinion'
  | 'ascendancyMinion';

export interface CalcAllySummary {
  /** Stable entity key (`${groupId}:${gemInstanceId}` or `grant:${grantKey}`). */
  id: string;
  /** Backing `SkillGroup.id` when mounted in `build.skills`; omitted for unmounted item/passive grants. */
  groupId?: string;
  /** Backing `DiscoveredGrantedSkill.key` when granted by equipment, ascendancy, or passive. */
  grantKey?: string;
  /** Backing `GemInstance.instanceId` when mounted in `build.skills`. */
  gemInstanceId?: string;
  gemId: string;
  name: LocalizedText;
  kind: CalcAllyKind;
  isTemporary?: boolean;
  isUndead?: boolean;
  level: number;
  effectiveLevel: number;
  quality: number;
  sourceKind: 'gem' | 'item' | 'ascendancy' | 'passive';
  sourceLabel?: LocalizedText;
  slot?: EquipmentSlotId;
  activeCount: number;
  maxCount?: number;
  spiritReserved?: number;
  manaReservedPct?: number;
  includeInFullDps: boolean;
  isMainSkill: boolean;
  /** Enables inline Spectre or Tame Beast / Companion monster picker when set. */
  monsterPickerKind?: 'spectre' | 'beast';
  selectedMonsterId?: string;
  selectedMonsterName?: LocalizedText;
  minionSkillIndex?: number;
  minionSkills?: Array<{ index: number; id: string; label: LocalizedText }>;
  perUnitDps: number;
  totalDps: number;
  hitDps: number;
  dotDps: number;
  bleedDps: number;
  igniteDps: number;
  poisonDps: number;
  averageHit: number;
  /** Average number of hits in a single attack/repeat burst (e.g. Eviscerate or dual-wield double hits). */
  averageBurstHits?: number;
  /** Average total damage dealt across a single attack/repeat burst. */
  averageBurstDamage?: number;
  speed: number;
  critChance: number;
  critMultiplier: number;
  hitChance: number;
  damageByType?: Record<DamageType, DamageRange>;
  life: number;
  energyShield: number;
  /** PoE 2 Runic Ward / Ward pool when equipped on an ally (e.g. Summon Squire). */
  runicWard?: number;
  armour: number;
  evasion: number;
  physDamageReduction: number;
  blockChance: number;
  spellBlockChance: number;
  fireResist: number;
  fireMaxResist: number;
  coldResist: number;
  coldMaxResist: number;
  lightningResist: number;
  lightningMaxResist: number;
  chaosResist: number;
  chaosMaxResist: number;
  lifeRegen: number;
  lifeLeechRate?: number;
  movementSpeedPct: number;
  effectiveHitPool: number;
  maxHitTaken: Record<DamageType, number>;
  /** Actual actor level when different from gem level (e.g. PoE 2 Summon Squire = player level - 1). */
  actorLevel?: number;
  /** Companion / Squire own evaluated attributes when applicable. */
  str?: number;
  dex?: number;
  int?: number;
  /** Companion / Squire own charge caps when applicable. */
  maxPowerCharges?: number;
  maxFrenzyCharges?: number;
  maxEnduranceCharges?: number;
  /** Effective generic damage taken modifier percentage (e.g. -77 for 77% less damage taken). */
  damageTakenModPct?: number;
  /** Mounted payload active skill metadata for meta companions like PoE 2 Summon Squire. */
  mountedSkillName?: LocalizedText;
  mountedSkillGemId?: string;
  mountedSkillGemInstanceId?: string;
  mountedSkillEffectiveLevel?: number;
  mountedSkillParts?: Array<{ index: number; label: LocalizedText }>;
  mountedSkillPartIndex?: number;
  supportGems: Array<{ gemId: string; name: LocalizedText; level: number; quality: number }>;
  monsterMods?: string[];
  /** Optional interpolated static skill stats for utility/healing minions (e.g. PoE 2 Skeletal Cleric). */
  staticStats?: { lifeRegenerationPerMinute: number };
  /** Optional base life healing per second granted by a healing minion action (e.g. Skeletal Cleric). */
  healPerSecond?: number;
}

export interface CalcAllyPresenceState {
  /** Effective `Ally in your Presence` / `NearbyAlly >= 1` state after auto-default & manual override. */
  allyInPresence: boolean;
  /** Effective `Multiplier:NearbyAlly` value (`>= 0`). */
  effectiveNearbyAllies: number;
  /** True when `rawInputs.multiplierNearbyAlly` is unset and active allies auto-enabled presence. */
  isAutoDefault: boolean;
  /** Total active ally unit count auto-detected on the active weapon set before manual override. */
  autoDetectedAllyCount: number;
  /** Active ally/party sources contributing to auto-presence. */
  autoSources: LocalizedText[];
  /** Whether an active Companion skill is configured on the active weapon set. */
  hasCompanion: boolean;
  /** Effective `Condition:CompanionInPresence` state. */
  companionInPresence: boolean;
  /** True when `rawInputs.companionInPresence` is unset and an active Companion auto-enabled presence. */
  isCompanionAutoDefault: boolean;
}

export interface CalcOutput {
  context?: CalcResolvedContext;
  game: GameId;
  offence: CalcOffenceOutput;
  defence: CalcDefenceOutput;
  breakdowns: StatBreakdownRow[];
  allocatedPoints: number;
  ascendancyPoints?: number;
  weaponSet1Points: number;
  weaponSet2Points: number;
  weaponSet3Points?: number;
  warnings: Array<{ code: string; message: LocalizedText }>;
  coverage?: ModParseCoverage;
  /** Active summonable minions, companions/beasts, spectres, and weapon/item/ascendancy pets on the active weapon set. */
  allies?: CalcAllySummary[];
  /** Engine-aggregated Full DPS across included allies only (sharing non-stacking ailment/DoT caps & cull/reservation multipliers, excluding player skills). */
  alliesFullDps?: number;
  /** Engine-aggregated combined DPS across all active allies (sharing non-stacking ailment/DoT caps & cull/reservation multipliers). */
  alliesArmyDps?: number;
  /** Resolved `Ally in your Presence` / `NearbyAlly` and `CompanionInPresence` state (including auto-default provenance). */
  allyPresence?: CalcAllyPresenceState;
}

export interface NodePowerDelta {
  nodeId: number;
  isAllocated: boolean;
  dpsDelta: number;
  dpsDeltaPct: number;
  lifeDelta: number;
  esDelta: number;
  ehpDelta: number;
}

export interface SkippedGemDiagnostic {
  /** Cleaned gem display name from the imported payload. */
  name: string;
  /** Whether this was an unrecognized active/primary skill or a support gem under a recognized skill. */
  kind: 'active' | 'support';
  /** When `kind === 'active'`, count of socketed support gems skipped alongside the unrecognized skill. */
  skippedSupportCount?: number;
  /** When `kind === 'support'`, the parent active skill name. */
  parentSkillName?: string;
  /** Optional equipment slot the skill group belonged to. */
  slot?: EquipmentSlotId;
}
