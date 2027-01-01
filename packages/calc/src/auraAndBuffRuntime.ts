import { poe1CostMultiplier } from './poe1/gemTagProducersPoe1.js';
import { activeGrants, grantsForInstance, grantSourceId, hasEnabledEffect, orderedActiveEffects } from './grantedEffects.js';
import type { GrantV1 } from '@webpob/core';
import { parseItemCurse, type ItemCurse } from './poe2/itemCurses.js';
import {
  enduringLegacy, ezomyteCurseMultiplier, isPoe2BannerActive, resolvePoe2LinkedGemBonuses, supportsBanner,
} from './poe2/bannerSupports.js';
import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
import { refreshPoe2ItemRunesFromDataset } from './poe2/poe2RuneRuntime.js';
/** Aura candidate discovery, equipped-item hooks and pre-pass buff activation. */
import {
  isProsperoCoinSlot,
  isPoe2SquireSlot,
  POE2_EXTRA_RING_SLOT,
  hasPoe2ExtraRingSlotUnlock,
  getWeaponSetNodeIds,
  isSlotActiveForWeaponSet,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  KeywordFlag,
  ModFlag,
  type Build,
  type CompiledGemMod,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type Mod,
  type SkillGroup,
  type WeaponSetId,
} from '@webpob/core';
import { getGemById, getPoe2RunesData, getTreeForGame, resolveGemFromPobRef } from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { canWieldTwoHandedMartialInOneHand, getActiveEquippedItems, normalizeApostrophes, resolveItemWeaponHandedness } from './calcSharedHelpers.js';
import {
  collectExtraSocketedEquipment,
  poe2MagebloodLegacyMods,
  resolveActiveFlaskSlots,
  parseScaledItemMods,
} from './equipmentAndFlasks.js';
import { isSingleLevelSkill, parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { evaluatePoe2UnbakedSocketedRunes } from './timelessAndTattooRuntime.js';
import { applyPoe1AnimateGuardianBuffs } from './poe1/animateGuardianRuntime.js';

import { injectCompiledGemMods, isReaperMinionPenalty } from './actorBusRuntime.js';
import {
  collectCleanItemLines,
  hasStatSource,
  mkMod,
  normalizeName,
  stripPobTags,
} from './reservationHelpers.js';
import { resolvePoe2ActiveUndeadMinionCount, resolvePoe2PersistentUndeadMinionTypes } from './minionOffenceEngine.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
import { canSupportActiveSkill, parseSupportFamily } from './supportCompatibility.js';
import { meetsPoe2SkillWeaponRequirement, spiritSkillAvailability } from './poe2/spiritReservation.js';

export const WATCHERS_EYE_AURAS: readonly string[] = [
  'Purity of Lightning',
  'Purity of Elements',
  'Purity of Fire',
  'Purity of Ice',
  'Determination',
  'Malevolence',
  'Discipline',
  'Precision',
  'Vitality',
  'Zealotry',
  'Clarity',
  'Hatred',
  'Anger',
  'Grace',
  'Haste',
  'Pride',
  'Wrath',
];

export const WATCHERS_EYE_AURA_BY_LOWER = new Map<string, string>(
  WATCHERS_EYE_AURAS.map((name) => [name.toLowerCase(), name]),
);

export const AURA_ALTERNATION = WATCHERS_EYE_AURAS.map((a) =>
  a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
).join('|');

export const WATCHERS_EYE_PREFIX_RE = new RegExp(
  `^While (?:affected by|(?:you are )?using) (${AURA_ALTERNATION}),?\\s+(.+)$`,
  'i',
);
export const WATCHERS_EYE_SUFFIX_RE = new RegExp(
  `^(.+?)\\s+while (?:affected by|(?:you are )?using) (${AURA_ALTERNATION})$`,
  'i',
);
export const WATCHERS_EYE_INFIX_RE = new RegExp(
  `^(.+?)\\s+while (?:affected by|(?:you are )?using) (${AURA_ALTERNATION})\\s+(.+)$`,
  'i',
);

export interface AuraReservationEntry {
  sourceId?: string;
  gemId: string;
  gemName: string;
  pool: 'Mana' | 'Life';
  basePct: number;
  baseFlat: number;
  multiplier: number;
  localEfficiencyPct: number;
  reservationIncPct?: number;
  effectivePct: number;
  effectiveFlat: number;
  zeroedByBlessing: boolean;
  blessingName?: string;
}

export interface EvaluatedAuraEntry {
  gemId: string;
  gemName: string;
  canonicalAuraName: string | null;
  level: number;
  isAura: boolean;
  isCurseOrMark: boolean;
  isHerald: boolean;
  appliesToPlayer: boolean;
  appliesToMinions: boolean;
  blockedFromPlayerBy: Array<'Generosity' | 'The Hand of Phrecia' | 'EnemyOnlyAura'>;
  auraEffectPctForPlayer: number;
  auraEffectPctForMinions: number;
  generosityEffectPct: number;
  arroganceEffectPct: number;
  blessingEffectPct: number;
  reservesPool: 'Mana' | 'Life' | 'None';
  reservationMult: number;
  localReservationEfficiencyPct: number;
  zeroedByBlessing: boolean;
  playerMods: Mod[];
  minionMods: Mod[];
  /** Ally effects ready for import, with caster conditions already evaluated. */
  partyMods?: Mod[];
}

export interface WatchersEyeEvaluatedLine {
  jewelName: string;
  rawLine: string;
  requiredAura: string;
  strippedModLine: string;
  active: boolean;
  mods: Mod[];
}

export interface AuraAndWatchersEyeContext {
  /** Republish scalar charge values after non-curse buffs and before clipping curses. */
  refreshChargeLimits?: () => void;
  build: Build;
  activeFlaskSlots?: readonly EquipmentSlotId[];
  companionPresenceGroups?: Build['skills'];
  playerDb: ModDB;
  /** Optional separate Minion ModDB (a fresh ModDB is created if omitted). */
  minionDb?: ModDB;
  /** Optional separate Enemy ModDB for Curses, Marks, and enemy-debuff Auras like Pride. */
  enemyDb?: ModDB;
  /** Optional equipped main-hand weapon type (e.g. for PoE 2 Wind Dancer weapon restriction). */
  mainWeaponType?: string;
  /** Optional gem resolver override (defaults to `@webpob/data`'s `getGemById`). */
  getGemByIdFn?: (game: GameId, gemId: string) => GemDefinition | undefined;
  /** Optional socketed jewels override (defaults to resolving `build.tree.socketedJewels`). */
  socketedJewels?: ReadonlyArray<{ nodeId: number; jewel: Item } | Item>;
  /** Optional additional AuraEffect % (e.g. from custom modifiers). */
  extraAuraEffectPct?: number;
  /** Optional additional CurseEffect % (e.g. from custom modifiers). */
  extraCurseEffectPct?: number;
  /** Optional Maximum Mana for exact flat reserved Mana calculation. */
  maxMana?: number;
  /** Optional Maximum Life for exact flat reserved Life calculation. */
  maxLife?: number;
}

export interface AuraAndWatchersEyeResult {
  playerDb: ModDB;
  minionDb: ModDB;
  enemyDb: ModDB;
  hasHandOfPhrecia: boolean;
  activeAurasAffectingPlayer: Set<string>;
  activeAurasAffectingMinions: Set<string>;
  activeAurasAll: Set<string>;
  auras: EvaluatedAuraEntry[];
  /** Unique Aura skills affecting self; excludes reservation-only buffs and duplicate Vaal/base effects. */
  auraCountAffectingPlayer: number;
  manaReservations: AuraReservationEntry[];
  lifeReservations: AuraReservationEntry[];
  totalManaReservedPct: number;
  totalManaReservedFlat: number;
  totalLifeReservedPct: number;
  totalLifeReservedFlat: number;
  totalSpiritReserved: number;
  watchersEyeLines: WatchersEyeEvaluatedLine[];
  watchersEyeMods: Mod[];
}

export function resolveAuraLevelCompiledMods(def: GemDefinition, level: number): CompiledGemMod[] | undefined {
  if (!def.levelScaling || level === 20) return def.compiledMods;
  if (def.levelScaling[level]?.compiledMods) return def.levelScaling[level]!.compiledMods;
  const keys = Object.keys(def.levelScaling)
    .map(Number)
    .concat([20])
    .sort((a, b) => a - b);
  let bestKey = 20;
  let bestDist = Math.abs(level - 20);
  for (const k of keys) {
    const d = Math.abs(level - k);
    if (d < bestDist || (d === bestDist && k <= level)) {
      bestDist = d;
      bestKey = k;
    }
  }
  if (bestKey === 20) return def.compiledMods;
  return def.levelScaling[bestKey]?.compiledMods ?? def.compiledMods;
}

export function collectModsFromDb(db: ModDB): Mod[] {
  const out: Mod[] = [];
  for (const [, list] of db.entriesByPrefix('')) {
    out.push(...list);
  }
  return out;
}

export function resolveAuraLevelStats(def: GemDefinition, level: number): string[] {
  if (!def.levelScaling || level === 20) return def.stats;
  if (def.levelScaling[level]?.stats) return def.levelScaling[level]!.stats!;
  const keys = Object.keys(def.levelScaling)
    .map(Number)
    .concat([20])
    .sort((a, b) => a - b);
  let bestKey = 20;
  let bestDist = Math.abs(level - 20);
  for (const k of keys) {
    const d = Math.abs(level - k);
    if (d < bestDist || (d === bestDist && k <= level)) {
      bestDist = d;
      bestKey = k;
    }
  }
  if (bestKey === 20) return def.stats;
  return def.levelScaling[bestKey]?.stats ?? def.stats;
}

export function extractAuraEffectFromStats(lines: readonly string[]): number {
  let sum = 0;
  for (const raw of lines) {
    const line = stripPobTags(raw);
    const m = line.match(
      /^(\d+)% increased (?:Aura Effect|effect of Non-Curse Auras(?: from your Skills)?)$/i,
    );
    if (m) sum += Number(m[1]);
  }
  return sum;
}

export function stripSupportSuffix(name: string): string {
  return name.trim().toLowerCase().replace(/\s+support$/i, '').replace(/’/g, "'");
}

function getPoe1SocketColors(gems: readonly GemInstance[], item?: Item): Map<string, string> {
  const result = new Map<string, string>();
  if (!item) return result;
  const sockets = item.sockets || item.rawText?.match(/^Sockets:\s*([^\r\n]+)/mi)?.[1];
  let colors: string[] = sockets?.toUpperCase().match(/[RGBWA]/g) ?? [];
  if (!sockets) {
    const armour = item.armourStats;
    const weapon = item.weaponStats?.weaponType;
    const dominant = armour
      ? (armour.armour ?? 0) >= Math.max(armour.evasion ?? 0, armour.energyShield ?? 0) && (armour.armour ?? 0) > 0
        ? 'R' : (armour.evasion ?? 0) >= (armour.energyShield ?? 0) && (armour.evasion ?? 0) > 0 ? 'G' : (armour.energyShield ?? 0) > 0 ? 'B' : undefined
      : weapon ? /^(Wand|Staff)$/.test(weapon) ? 'B' : /^(Bow|Claw|Dagger)$/.test(weapon) ? 'G' : 'R' : undefined;
    if (dominant) colors = Array<string>(6).fill(dominant);
  }
  gems.filter(gem => !gem.fromItem).forEach((gem, index) => {
    const color = colors[index];
    if (color) result.set(gem.instanceId, color);
  });
  return result;
}

export function getActiveEquippedItemsSimple(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  const result: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  for (const [slotKey, itemId] of Object.entries(build.equipped)) {
    if (!itemId) continue;
    const slot = slotKey as EquipmentSlotId;
    if (isPoe2SquireSlot(slot)) continue;
    if (build.game === 'poe1') {
      const treeVer = build.tree.treeVersion || '';
      if ((slot === 'Graft 1' || slot === 'Graft 2') && !/3_27/.test(treeVer)) continue;
      if ((slot === 'Head' || slot === 'Body' || slot === 'Arm' || slot === 'Leg') && !/3_30/.test(treeVer)) continue;
    }
    if (build.game === 'poe2' && isProsperoCoinSlot(slot) && !hasPoe2ProsperosCoins(build)) continue;
    if (build.game === 'poe2' && slot === POE2_EXTRA_RING_SLOT && !hasPoe2ExtraRingSlotUnlock(build)) continue;
    if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) continue;
    const item = build.items[itemId];
    if (item) result.push({ slot, item });
  }
  return result;
}

export function detectAuraApplicationRestrictions(equipped: ReadonlyArray<{ slot: string; item: Item }>): {
  onlyAllies: boolean;
  onlyYouAndLinked: boolean;
} {
  let onlyAllies = false;
  let onlyYouAndLinked = false;
  for (const { item } of equipped) {
    let matchedExplicitRestriction = false;
    for (const line of collectCleanItemLines(item)) {
      if (/Non-Curse Auras from your Skills only apply to Allies/i.test(line)) {
        onlyAllies = true;
        matchedExplicitRestriction = true;
      } else if (/Non-Curse Auras from your Skills only apply to you and Linked Targets/i.test(line)) {
        onlyYouAndLinked = true;
        matchedExplicitRestriction = true;
      }
    }
    if (!matchedExplicitRestriction && normalizeName(item.name) === 'the hand of phrecia') {
      onlyYouAndLinked = true;
    }
  }
  return { onlyAllies, onlyYouAndLinked };
}

export function inspectSlotItemAuraModifiers(slotItem: Item | undefined): {
  reservesLifeInsteadOfMana: boolean;
  localReservationEfficiencyPct: number;
  costAndReservationMultiplier: number;
  zeroReservation: boolean;
  itemGrantedSupports: Array<{ name: string; level: number }>;
} {
  let reservesLifeInsteadOfMana = normalizeName(slotItem?.name ?? '') === 'prism guardian';
  let localReservationEfficiencyPct = 0;
  let costAndReservationMultiplier = 1;
  let zeroReservation = false;
  const itemGrantedSupports: Array<{ name: string; level: number }> = [];

  for (const line of slotItem ? collectCleanItemLines(slotItem) : []) {
    if (
      /Socketed Gems (?:Cost and )?Reserve Life instead of Mana/i.test(line) ||
      /Socketed Gems have Blood Magic/i.test(line)
    ) {
      reservesLifeInsteadOfMana = true;
    }
    const mEff = line.match(
      /^Socketed Gems have (\d+)% increased (?:Mana )?Reservation Efficiency$/i,
    );
    if (mEff) {
      localReservationEfficiencyPct += Number(mEff[1]);
    }
    const multiplier = line.match(/^Socketed (?:Skill )?Gems get a (\d+)% (?:Cost & Reservation|Mana) Multiplier$/i);
    if (multiplier) costAndReservationMultiplier *= Number(multiplier[1]) / 100;
    if (/^Socketed Gems (?:have no Reservation|Reserve No Mana)$/i.test(line)) zeroReservation = true;
    const mSup = line.match(
      /^Socketed Gems are Supported by Level (\d+) (Generosity|Awakened Generosity|Arrogance|Eternal Blessing|Divine Blessing|Guardian'?s Blessing|Enlighten|Empower)(?:\s+Support)?$/i,
    );
    if (mSup) {
      itemGrantedSupports.push({ name: mSup[2]!, level: Number(mSup[1]) });
    }
  }

  return {
    reservesLifeInsteadOfMana,
    localReservationEfficiencyPct,
    costAndReservationMultiplier,
    zeroReservation,
    itemGrantedSupports,
  };
}

export function hasSocketedNoReservation(playerDb: ModDB, slot: string | undefined): boolean {
  if (!slot) return false;
  const slotDb = playerDb.createChild();
  slotDb.setEvalContext({ ...playerDb.getEvalContext(), slotName: slot, socketedIn: slot });
  return slotDb.flag('SocketedNoReservation');
}

export function enlightenReservationMultiplier(level: number, awakened = false): number {
  return poe1CostMultiplier(awakened ? 'poe1_supportawakenedenlighten' : 'poe1_supportenlighten', level);
}

const ITEM_CURSE_NAMES = /^(?:Vulnerability|Temporal Chains|Flammability|Frostbite|Conductivity|Elemental Weakness|Despair|Enfeeble|Punishment|Poacher's Mark|Assassin's Mark|Sniper's Mark|Warlord's Mark)$/i;

function parsePoe1ItemCurse(line: string, source: string, slot?: EquipmentSlotId): (ItemCurse & { slot?: EquipmentSlotId }) | undefined {
  const match = line.match(/^(?:(?:\d+% chance to )?Curse (?:Non-Cursed )?Enemies with|Inflict) (?:Level (\d+) )?(.+?) on (?:Hit|Block)(?:,? with (\d+)% increased Effect)?$/i) ??
    line.match(/^Trigger Level (\d+) (.+?) when you Hit(?: (?:an Enemy|a Rare or Unique Enemy)(?: and have no Mark)?)?$/i) ??
    line.match(/^Grants Level (\d+) (.+?) Curse Aura during Effect$/i);
  const curseName = match?.[2]?.replace(/’/g, "'");
  if (!match || !curseName || !ITEM_CURSE_NAMES.test(curseName)) return;
  return { curseName, level: Number(match[1] ?? 1), effectPct: Number(match[3] ?? 0), source, slot };
}

/**
 * Extracts `{ requiredAura, strippedModLine }` from a Watcher's Eye conditional line.
 * Supports all three official/community formats:
 * - Prefix: `While affected by Determination, +1000 to Armour`
 * - Suffix: `+5% Chance to Block Attack Damage while affected by Determination`
 *           `10% chance to deal Double Damage while using Pride`
 * - Infix:  `18% of Damage taken while affected by Clarity Recouped as Mana`
 */
export function parseWatchersEyeCondition(
  rawLine: string,
): { requiredAura: string; strippedModLine: string } | null {
  const clean = stripPobTags(rawLine);
  if (!clean) return null;

  let m = clean.match(WATCHERS_EYE_PREFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[1]!.toLowerCase());
    if (canonical) {
      return { requiredAura: canonical, strippedModLine: m[2]!.trim() };
    }
  }

  m = clean.match(WATCHERS_EYE_SUFFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[2]!.toLowerCase());
    if (canonical) {
      return { requiredAura: canonical, strippedModLine: m[1]!.trim() };
    }
  }

  m = clean.match(WATCHERS_EYE_INFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[2]!.toLowerCase());
    if (canonical) {
      return {
        requiredAura: canonical,
        strippedModLine: `${m[1]!.trim()} ${m[3]!.trim()}`.replace(/\s+/g, ' '),
      };
    }
  }

  return null;
}

/**
 * Parses the stripped effect portion of an active Watcher's Eye modifier line into `Mod[]`,
 * delegating first to `parseModLines` and covering Watcher's Eye-specific phrasings.
 */
export function parseWatchersEyeEffectLine(strippedLine: string, source: string, game: GameId = 'poe1'): Mod[] {
  // Handle Zealotry Consecrated Ground CritChance BEFORE parseModLines, which otherwise emits
  // non-canonical `ConditionalCritChance` and drops the +100..120% INC CritChance.
  const mZealotryCrit = strippedLine.match(
    /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground$/i,
  );
  if (mZealotryCrit) return [mkMod('CritChance', 'INC', Number(mZealotryCrit[1]), source)];

  const direct = parseModLines([strippedLine], source, { game });
  if (direct.length > 0) return direct;

  let m: RegExpMatchArray | null;

  // Clarity: "(6-10)% of Damage taken from Mana before Life" (without "is")
  m = strippedLine.match(/^(\d+)% of Damage (?:is )?taken from Mana before Life$/i);
  if (m) return [mkMod('DamageTakenFromManaBeforeLife', 'BASE', Number(m[1]), source)];

  // Wrath/Anger/Vitality: "(1-1.5)% of [Element] Damage is Leeched as (Life|Mana|Energy Shield)"
  m = strippedLine.match(
    /^(\d+(?:\.\d+)?)% of (?:(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|Attack|Spell) )?Damage (?:is )?Leeched as (Life|Mana|Energy Shield)$/i,
  );
  if (m) {
    const target = m[2]!.toLowerCase() === 'energy shield' ? 'Es' : m[2]!;
    return [mkMod(`${target}Leech`, 'BASE', Number(m[1]), source)];
  }

  // Discipline: "Regenerate (1.5-2.5)% of Energy Shield per Second"
  m = strippedLine.match(/^Regenerate (\d+(?:\.\d+)?)% of Energy Shield per Second$/i);
  if (m) return [mkMod('EnergyShieldRegenPercent', 'BASE', Number(m[1]), source)];

  // Grace: "+(5-8)% chance to Evade Attack Hits"
  m = strippedLine.match(/^\+?(\d+)% chance to Evade Attack Hits$/i);
  if (m) return [mkMod('EvadeChance', 'BASE', Number(m[1]), source)];

  // Purity of Fire/Ice/Lightning: "(10-20)% of X and Y Damage taken as Z Damage"
  m = strippedLine.match(
    /^(\d+)% of (Fire|Cold|Lightning) and (Fire|Cold|Lightning) Damage taken as (Fire|Cold|Lightning) Damage$/i,
  );
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod(`${m[2]}TakenAs${m[4]}`, 'BASE', v, source),
      mkMod(`${m[3]}TakenAs${m[4]}`, 'BASE', v, source),
    ];
  }

  // Zealotry: "Critical Strikes Penetrate (8-10)% of Enemy Elemental Resistances"
  m = strippedLine.match(/^Critical Strikes Penetrate (\d+)% of Enemy Elemental Resistances$/i);
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod('FirePenetration', 'BASE', v, source),
      mkMod('ColdPenetration', 'BASE', v, source),
      mkMod('LightningPenetration', 'BASE', v, source),
    ];
  }

  // Malevolence: "(8-12)% increased Recovery rate of Life and Energy Shield"
  m = strippedLine.match(/^(\d+)% increased Recovery rate of Life and Energy Shield$/i);
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod('LifeRecoveryRate', 'INC', v, source),
      mkMod('EnergyShieldRecoveryRate', 'INC', v, source),
    ];
  }

  // Discipline/Vitality/Clarity: "(10-15)% increased (Life|Mana|Energy Shield) Recovery Rate"
  m = strippedLine.match(/^(\d+)% increased (Life|Mana|Energy Shield) Recovery Rate$/i);
  if (m) {
    const stat = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[2]!;
    return [mkMod(`${stat}RecoveryRate`, 'INC', Number(m[1]), source)];
  }

  // Clarity: "-(10-5) to Total Mana Cost of Skills"
  m = strippedLine.match(/^([+-]?\d+) to Total Mana Cost of Skills$/i);
  if (m) return [mkMod('ManaCost', 'BASE', Number(m[1]), source)];

  // Malevolence: "Damaging Ailments you inflict deal Damage (10-15)% Faster"
  m = strippedLine.match(/^Damaging Ailments you inflict deal Damage (\d+)% Faster$/i);
  if (m) return [mkMod('AilmentDealDamageFaster', 'INC', Number(m[1]), source)];

  // Zealotry: "Consecrated Ground you create causes enemies to take (8-10)% increased Damage"
  m = strippedLine.match(
    /^Consecrated Ground you create causes enemies to take (\d+)% increased Damage$/i,
  );
  if (m) return [mkMod('EnemyDamageTaken', 'INC', Number(m[1]), source)];

  // Zealotry: "(100-120)% increased Critical Strike Chance against Enemies on Consecrated Ground"
  m = strippedLine.match(
    /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground$/i,
  );
  if (m) return [mkMod('CritChance', 'INC', Number(m[1]), source)];

  // Precision/Anger/Hatred/Wrath attack/spell/crit/immunities
  m = strippedLine.match(/^Immune to (Ignite|Freeze|Shock)$/i);
  if (m) return [mkMod(`${m[1]}Immune`, 'FLAG', true, source)];

  m = strippedLine.match(/^Cannot be Blinded$/i);
  if (m) return [mkMod('BlindImmune', 'FLAG', true, source)];

  m = strippedLine.match(/^You have Phasing$/i);
  if (m) return [mkMod('Phasing', 'FLAG', true, source)];

  m = strippedLine.match(/^Your Hits Intimidate Enemies for \d+ seconds$/i);
  if (m) return [mkMod('IntimidateOnHit', 'FLAG', true, source)];

  m = strippedLine.match(/^(?:You are )?Unaffected by ([A-Za-z ]+)$/i);
  if (m) {
    const token = m[1]!.trim().replace(/\s+/g, '');
    return [mkMod(`UnaffectedBy${token}`, 'FLAG', true, source)];
  }

  // Impale Watcher's Eye lines (Pride)
  m = strippedLine.match(/^(\d+)% chance to Impale Enemies on Hit with Attacks$/i);
  if (m) return [mkMod('ImpaleChance', 'BASE', Number(m[1]), source, ModFlag.Attack)];

  return [];
}

export function computeReservationAmounts(
  basePct: number,
  baseFlat: number,
  mult: number,
  totalEfficiencyPct: number,
  poolMax: number,
  reservationIncPct = 0,
): { effectivePct: number; effectiveFlat: number } {
  const clampedEff = Math.max(-90, totalEfficiencyPct);
  const effDiv = 1 + clampedEff / 100;
  let effectivePct = 0;
  let effectiveFlat = 0;

  if (basePct > 0) {
    // Matches PoB1 CalcPerform.lua:2114-2120:
    // basePercentVal = trunc(pct * 100 * mult);
    // modifiedPercent = basePercentVal + trunc(basePercentVal * inc / 100);
    // reservedPercent = round(modifiedPercent / effDiv) / 100
    const basePercentVal = Math.trunc(basePct * 100 * mult + 1e-6);
    const incDeltaPct =
      reservationIncPct !== 0
        ? Math.trunc(
            (basePercentVal * reservationIncPct) / 100 +
              Math.sign(basePercentVal * reservationIncPct) * 1e-6,
          )
        : 0;
    const modifiedPercent = Math.max(0, basePercentVal + incDeltaPct);
    effectivePct = Math.max(0, Math.round(modifiedPercent / effDiv) / 100);
    if (poolMax > 0) {
      effectiveFlat += Math.ceil(poolMax * (effectivePct / 100) - 1e-9);
    }
  }
  if (baseFlat > 0) {
    const baseFlatVal = Math.trunc(baseFlat * mult + 1e-6);
    const incDeltaFlat =
      reservationIncPct !== 0
        ? Math.trunc(
            (baseFlatVal * reservationIncPct) / 100 +
              Math.sign(baseFlatVal * reservationIncPct) * 1e-6,
          )
        : 0;
    const modifiedFlat = Math.max(0, baseFlatVal + incDeltaFlat);
    const flatRes = Math.max(0, Math.round(modifiedFlat / effDiv));
    effectiveFlat += flatRes;
    if (poolMax > 0) {
      effectivePct += Math.round((flatRes / poolMax) * 10000) / 100;
    }
  }

  return {
    effectivePct: Math.round(effectivePct * 100) / 100,
    effectiveFlat,
  };
}

/** Publish the winning aura only on actors that actually received it. */
export function publishGrantedAura(grant: GrantV1 | undefined, recipient: ModDB): void {
  if (grant?.effectId === 'VaalSmite') recipient.setCondition('AffectedByVaalSmite', true);
}

/** Resolve level and quality once per comparison using the same stat buckets as injection. */
export function resolveAuraQuality(cand: CandidateAura, playerDb: ModDB) {
  const { def, effLevel, effQuality, isCurseOrMark, isMark, isGolemBuff } = cand;
  const lowerAuraName = def.name.en.trim().toLowerCase();
  const baseCompiledMods = resolveAuraLevelCompiledMods(def, effLevel);
  let qualCurseEffInc = 0;
  let qualGolemBuffEffInc = 0;
  let qualArcaneCloakBuffEffInc = 0;
  let qualOfferingBuffEffInc = 0;
  const isOfferingBuff = Boolean(def.skillTypes?.some((type) => type.toLowerCase() === 'offering'));
  const isArcaneCloakCand = def.game === 'poe1' && lowerAuraName === 'arcane cloak';
  const scaledQualityMods =
    effQuality > 0 && def.qualityCompiledMods
      ? def.qualityCompiledMods
          .map((qm) => {
            if (isOfferingBuff && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
              qualOfferingBuffEffInc += qm.value * effQuality;
              return null;
            }
            if (qm.name === 'CurseEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
              qualCurseEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
              return null;
            }
            if (isGolemBuff && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
              qualGolemBuffEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
              return null;
            }
            if (isArcaneCloakCand && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
              qualArcaneCloakBuffEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
              return null;
            }
            if (typeof qm.value === 'number') {
              const v = Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
              return v !== 0 ? { ...qm, value: v } : null;
            }
            return qm;
          })
          .filter((m): m is NonNullable<typeof m> => m !== null)
      : [];
  // PoE 2 Hex gems (`Despair`, `Elemental Weakness`, `Vulnerability`, `Temporal Chains`, `Enfeeble`,
  // `Flammability`, `Frostbite`, `Conductivity`) grant `+0.5%` increased Curse Effect per 1% Quality
  // in upstream PoB2 (`act_int.lua` `qualityStats = { { "curse_effect_+%", 0.5 } }`), even when `qcm`
  // is omitted from compact `poe2-gems.json`.
  if (def.game === 'poe2' && isCurseOrMark && !isMark && effQuality > 0 && qualCurseEffInc === 0) {
    qualCurseEffInc += Math.trunc(effQuality * 0.5 + 1e-9);
  }
  if (def.game === 'poe2' && def.id === 'poe2_archmage' && playerDb.flag('GemlingQuality')) {
    // ArchmagePlayer.altQualityStats: truncate the quality stat before its
    // per-100-Mana scaling, just like CalcTools.buildSkillInstanceStats.
    const tags = def.compiledMods?.find((mod) => mod.name === 'DamageGainAsLightning')?.tags;
    const extraGain = Math.trunc(effQuality * 0.05 + 1e-9);
    if (extraGain > 0) scaledQualityMods.push({ name: 'DamageGainAsLightning', type: 'BASE',
      value: extraGain, target: 'player', flags: 0, keywordFlags: 0, tags });
    const manaCostTags = def.compiledMods?.find((mod) => mod.name === 'ManaCostBase')?.tags;
    if (effQuality > 0) scaledQualityMods.push({ name: 'ManaCostBase', type: 'BASE',
      value: effQuality * 0.1, target: 'player', flags: 0, keywordFlags: 0, tags: manaCostTags });
  }
  if (def.game === 'poe2' && def.id === 'poe2_snipersmark' && playerDb.flag('GemlingQuality')) {
    // The mark applies its alternate-quality penalty to the marked enemy.
    const lessDamage = Math.trunc(effQuality * 0.5);
    if (lessDamage > 0) scaledQualityMods.push({ name: 'Damage', type: 'MORE', value: -lessDamage,
      target: 'enemy', flags: 0, keywordFlags: 0 });
  }
  const rawCombinedMods = (() => {
    const base = baseCompiledMods && baseCompiledMods.length > 0 ? baseCompiledMods : [];
    if (base.length === 0 && scaledQualityMods.length === 0) return undefined;
    if (base.length === 0) return scaledQualityMods;
    if (scaledQualityMods.length === 0) return base;
    // Upstream PoB (`CalcTools.buildSkillInstanceStats`) sums gem level + quality stat values
    // BEFORE `CalcPerform` scales and truncates by `AuraEffect` / `BuffEffect` / `CurseEffect`
    // (e.g. Purity of Fire Lv.21 Q20 with 6% AuraEffect: floor((42 + 10) * 1.06) = 55, not 44 + 10 = 54).
    const merged = base.map((m) => ({ ...m }));
    const modKey = (m: (typeof merged)[number]) =>
      `${m.name}|${m.type}|${m.flags ?? 0}|${m.keywordFlags ?? 0}|${m.target ?? ''}|${JSON.stringify(m.tags ?? [])}`;
    const idxByKey = new Map<string, number>();
    for (let i = 0; i < merged.length; i++) {
      const m = merged[i]!;
      if ((m.type === 'BASE' || m.type === 'INC') && typeof m.value === 'number') {
        idxByKey.set(modKey(m), i);
      }
    }
    for (const qm of scaledQualityMods) {
      if ((qm.type === 'BASE' || qm.type === 'INC') && typeof qm.value === 'number') {
        const hit = idxByKey.get(modKey(qm));
        if (hit !== undefined && typeof merged[hit]!.value === 'number') {
          merged[hit] = { ...merged[hit]!, value: (merged[hit]!.value as number) + qm.value };
          continue;
        }
      }
      merged.push(qm);
    }
    return merged;
  })();
  return { baseCompiledMods, rawCombinedMods, qualCurseEffInc, qualGolemBuffEffInc,
    qualArcaneCloakBuffEffInc, qualOfferingBuffEffInc, isOfferingBuff, isArcaneCloakCand };
}

/** Candidate state shared by aura discovery and the ordered application pass. */
export interface CandidateAura {
  sourceId: string;
  grant?: GrantV1;
  skipPlayer?: boolean;
  skipMinion?: boolean;
  reservationOnly?: boolean;
  def: GemDefinition;
  gemInst: GemInstance;
  effLevel: number;
  canonicalAuraName: string | null;
  isAura: boolean;
  isCurseOrMark: boolean;
  isHerald: boolean;
  isGolemBuff: boolean;
  isStanceBuff: boolean;
  isSpectralTigerBuff: boolean;
  isApproachingFlamesBuff: boolean;
  isEnemyOnlyAura: boolean;
  isMark: boolean;
  effQuality: number;
  enduringLegacyAuraMore?: number;
  groupCurseEffectInc: number;
  groupMarkEffectInc: number;
  groupCurseEffectMoreMult: number;
  groupHasBonechill: boolean;
  groupBonechillColdTakenInc: number;
  groupSkitterbotAilmentEffectInc: number;
  groupHasGenerosity: boolean;
  generosityEffectPct: number;
  groupHasArrogance: boolean;
  arroganceEffectPct: number;
  arroganceResMult: number;
  groupHasBlessing: boolean;
  blessingName?: string;
  blessingEffectPct: number;
  groupHasPrismGuardian: boolean;
  groupHasAtziriCommunion: boolean;
  localResEffPct: number;
  enlightenMult: number;
  zeroSocketedReservation: boolean;
  extraSpiritReservation: number;
  slotName?: string;
  socketIndex: number;
  isAuraCurse: boolean;
  ignoresCurseLimit?: boolean;
}

/**
 * Resolves the configured Sigil of Power stage count from raw config inputs,
 * accepting both `sigilOfPowerStages` (canonical) and `sigilOfPowerStage` (legacy alias)
 * as numeric or numeric-string values. Returns `undefined` when unset.
 */
export function resolveConfiguredSigilOfPowerStages(
  rawInputs?: Record<string, string | number | boolean>,
): number | undefined {
  const raw = rawInputs?.sigilOfPowerStages ?? rawInputs?.sigilOfPowerStage;
  if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') {
    return undefined;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(4, Math.max(0, Math.round(parsed)));
}

/**
 * Resolves the weapon set (1 or 2) that owns a PoE 2 skill group, based on its
 * equipped slot (`Weapon 1/2` vs `Weapon 1/2 Swap`) or explicit `weaponSets` binding.
 */
export function resolvePoe2SkillGroupSourceWeaponSet(
  group: SkillGroup,
  activeWeaponSet: WeaponSetId,
): WeaponSetId {
  const slotSet = getWeaponSetForSlot(group.slot);
  if (slotSet !== null) return slotSet;
  if (
    group.weaponSets &&
    group.weaponSets.length > 0 &&
    !group.weaponSets.includes(activeWeaponSet)
  ) {
    return group.weaponSets[0]!;
  }
  return activeWeaponSet;
}

function isGemLevelOrQualityMod(mod: Mod): boolean {
  return (
    mod.name.startsWith('GemLevel:') ||
    mod.name.startsWith('GemQuality:') ||
    mod.name === 'AllSkillGemLevel' ||
    mod.name === 'SpellSkillGemLevel'
  );
}

/**
 * Builds a scoped ModDB containing gem level & quality modifiers as seen when casting
 * from an inactive weapon set (e.g. Weapon Set 2 `Chiming Staff` casting `Sigil of Power`
 * while Weapon Set 1 is active): preserves all non-weapon gear/tree gem level bonuses,
 * excludes all active-weapon-slot sources (items, uniques, PoE 2 runes, extra weapon sockets,
 * and Focus/Quiver effect scaling), and evaluates the inactive weapon set's items, unbaked
 * PoE 2 runes, Mageblood Legacies, extra weapon sockets, and off-hand exceptions.
 */
export function buildInactiveWeaponSetGemBonusDb(
  build: Build,
  playerDb: ModDB,
  sourceWeaponSet: WeaponSetId,
): ModDB {
  if (sourceWeaponSet === build.activeWeaponSet) {
    return playerDb;
  }

  const scopedDb = new ModDB();
  const activeWeaponSlots: readonly EquipmentSlotId[] =
    Object.values(getWeaponSlotsForSet(build.activeWeaponSet));
  const isFromActiveWeaponSlot = (source: string): boolean =>
    source.startsWith('Focus Effect (') ||
    source.startsWith('Quiver Effect (') ||
    activeWeaponSlots.some(
      (slot) =>
        source.startsWith(`Item (${slot}):`) ||
        source.startsWith(`Unique (${slot}):`) ||
        source.startsWith(`PoE 2 Rune (${slot}):`) ||
        source.startsWith(`Socketed (${slot} `) ||
        source.startsWith(`Socketed (${slot}):`),
    );

  for (const prefix of ['GemLevel:', 'GemQuality:', 'AllSkillGemLevel', 'SpellSkillGemLevel'] as const) {
    for (const [key, mods] of playerDb.entriesByPrefix(prefix)) {
      if (
        (prefix === 'AllSkillGemLevel' || prefix === 'SpellSkillGemLevel') &&
        key !== prefix
      ) {
        continue;
      }
      for (const mod of mods) {
        if (!isFromActiveWeaponSlot(mod.source)) {
          scopedDb.addMod(mod);
        }
      }
    }
  }

  const sourceSlots: readonly EquipmentSlotId[] =
    Object.values(getWeaponSlotsForSet(sourceWeaponSet));
  const mainSlot = sourceSlots[0]!;
  const offSlot = sourceSlots[1]!;
  const mainSourceItem = build.equipped[mainSlot] ? build.items[build.equipped[mainSlot]!] : undefined;
  const offSourceItem = build.equipped[offSlot] ? build.items[build.equipped[offSlot]!] : undefined;

  const mainHandedness = resolveItemWeaponHandedness(mainSourceItem, build.game);
  const customModLines = build.game === 'poe2'
    ? (build.config.customMods ?? '')
      .split(/\r?\n/)
      .map(line => normalizeStatLineToPoe2En(line).replace(/\{[^}]*\}/g, '').trim())
      .filter(Boolean)
    : [];
  const sourceTreeNodeDefs = (() => {
    if (build.game !== 'poe2' || !mainHandedness?.twoHanded || !offSourceItem) return [];
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    const sourceTreeNodes = new Set<number>([
      ...build.tree.allocatedNodeIds,
      ...getWeaponSetNodeIds(build.tree, sourceWeaponSet),
    ]);
    return [...sourceTreeNodes].flatMap(id => (tree.nodes[id] ? [tree.nodes[id]!] : []));
  })();
  const hasSourcePermission = (keystoneName: string, modRe: RegExp): boolean =>
    sourceTreeNodeDefs.some(node =>
      node.name.en.trim().toLowerCase() === keystoneName ||
      (node.stats ?? [])
        .flatMap(rawLine => rawLine.split(/\r?\n/))
        .some(line => modRe.test(normalizeStatLineToPoe2En(line).replace(/\{[^}]*\}/g, '').trim())),
    ) ||
    customModLines.some(line => modRe.test(line));

  const allowOffHandWithTwoHander = (() => {
    if (!mainHandedness?.twoHanded || !offSourceItem) return true;
    const weaponType = mainHandedness.weaponType;
    if (weaponType === 'Bow' && /quiver/i.test(offSourceItem.baseName)) return true;
    if (
      (weaponType === 'Axe' || weaponType === 'Mace' || weaponType === 'Sword') &&
      (playerDb.flag('GiantsBlood') ||
        canWieldTwoHandedMartialInOneHand({ ...build, activeWeaponSet: sourceWeaponSet }, sourceTreeNodeDefs))
    ) {
      return true;
    }
    if (
      build.game === 'poe2' &&
      weaponType === 'Talisman' &&
      /Sceptre/i.test(offSourceItem.baseName) &&
      offSourceItem.rarity !== 'UNIQUE' &&
      (playerDb.flag('LordOfTheWilds') ||
        hasSourcePermission('lord of the wilds', /^You can equip a non-Unique Sceptre while wielding a Talisman$/i))
    ) {
      return true;
    }
    if (
      build.game === 'poe2' &&
      weaponType === 'Staff' &&
      /Focus/i.test(offSourceItem.baseName) &&
      (playerDb.flag('CanEquipFocusWithStaff') ||
        hasSourcePermission('instruments of power', /^You can equip a Focus while wielding a Staff$/i))
    ) {
      return true;
    }
    if (
      build.game === 'poe2' &&
      weaponType === 'Bow' &&
      (offSourceItem.weaponStats?.weaponType === 'Wand' || /\bwand\b/i.test(offSourceItem.baseName)) &&
      (playerDb.flag('ArcaneArchery') ||
        hasSourcePermission('arcane archery', /^You can equip a Wand while wielding a Bow$/i))
    ) {
      return true;
    }
    return false;
  })();

  const sourceEquipped: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  if (mainSourceItem) sourceEquipped.push({ slot: mainSlot, item: mainSourceItem });
  if (offSourceItem && allowOffHandWithTwoHander) {
    sourceEquipped.push({ slot: offSlot, item: offSourceItem });
  }

  if (build.game === 'poe2') {
    for (const entry of sourceEquipped) entry.item = refreshPoe2ItemRunesFromDataset(entry.item, getPoe2RunesData());
  }

  const allowBonded =
    build.game === 'poe2' &&
    (build.ascendancyId.toLowerCase().includes('shaman') || playerDb.flag('WisdomOfTheMaji'));
  const modOpts = { game: build.game, allowBonded, playerLevel: build.level };
  const addGemMods = (mods: readonly Mod[]) => {
    for (const mod of mods) {
      if (isGemLevelOrQualityMod(mod)) {
        scopedDb.addMod(mod);
      }
    }
  };

  for (const { slot, item } of sourceEquipped) {
    const src = `Item (${slot}): ${item.name}`;
    addGemMods(parseModLines(collectCleanItemLines(item), src, modOpts));
    if (build.game === 'poe2') {
      addGemMods(poe2MagebloodLegacyMods(item, `${src} [Mage's Legacy]`));
    }
  }

  // Evaluate unbaked PoE 2 socketed runes/idols/soul cores on inactive weapon slots
  if (build.game === 'poe2' && sourceEquipped.length > 0) {
    const poe2RunesEval = evaluatePoe2UnbakedSocketedRunes(sourceEquipped, 'poe2', {
      datasetRunes: getPoe2RunesData(),
      allowBonded,
    });
    for (const entry of poe2RunesEval.addedStatLines) {
      addGemMods(parseModLines(entry.lines, entry.source, modOpts));
    }
    if (poe2RunesEval.addedMods.length > 0) {
      addGemMods(poe2RunesEval.addedMods);
    }

    // Apply FocusEffect scaling (e.g. Disciple of Varashta `Instruments of Power`:
    // `EffectOfBonusesFromFocus` = -50), matching `equipmentAndFlasks.ts:1447-1485`
    // clamp (`Math.max(0, 1 + pct / 100) - 1`) and `m_modf(round(val * scale, 2))` rounding.
    const offFocus = sourceEquipped.find(
      ({ slot, item }) => slot === offSlot && /\bfocus\b/i.test(item.baseName),
    );
    const focusEffectPct = playerDb.sum('INC', ['FocusEffect', 'EffectOfBonusesFromFocus']);
    const focusScale = Math.max(0, 1 + focusEffectPct / 100) - 1;
    if (offFocus && Math.abs(focusScale) > 1e-9) {
      const focusSign = focusEffectPct >= 0 ? `+${focusEffectPct}%` : `${focusEffectPct}%`;
      const focusSrc = `Focus Effect (${focusSign} Focus: ${offFocus.item.name})`;
      for (const line of collectCleanItemLines(offFocus.item)) {
        const parsed = parseModLines([line], focusSrc, modOpts);
        for (const mod of parsed) {
          if (isGemLevelOrQualityMod(mod) && mod.type === 'BASE' && typeof mod.value === 'number') {
            const delta = Math.trunc(Math.round(mod.value * focusScale * 100) / 100);
            if (delta !== 0) {
              scopedDb.addMod({ ...mod, value: delta, source: focusSrc });
            }
          }
        }
      }
    }
  }

  // Extra abyssal / jewel sockets on inactive weapon slots
  for (const { slot, item: extraItem, effectMult } of collectExtraSocketedEquipment(build)) {
    if (getWeaponSetForSlot(slot) !== sourceWeaponSet) continue;
    const src = `Socketed (${slot}): ${extraItem.name}`;
    const lines = [...extraItem.implicits, ...extraItem.explicits];
    addGemMods(parseScaledItemMods(lines, src, modOpts, effectMult));
  }

  return scopedDb;
}

export function prepareAuraAndBuffs(ctx: AuraAndWatchersEyeContext) {
  const { build, playerDb } = ctx;
  const minionDb = ctx.minionDb ?? new ModDB();
  const enemyDb = ctx.enemyDb ?? new ModDB();
  const lookupGem = ctx.getGemByIdFn ?? getGemById;
  const enabledGem = (game: GameId, inst: GemInstance) => {
    const def = lookupGem(game, inst.gemId);
    return def && hasEnabledEffect(def, inst) ? def : undefined;
  };
  const activeFlaskSlots = new Set(ctx.activeFlaskSlots ?? (build.game === 'poe1'
    ? resolveActiveFlaskSlots(build, {
      cannotUseLifeFlasks: playerDb.flag('CannotUseLifeFlasks'),
      nonUniqueLifeFlasksConstant: playerDb.flag('NonUniqueLifeFlasksConstant'),
      cannotUseFlaskInFifthSlot: playerDb.flag('CannotUseFlaskInFifthSlot'),
      tinctureLimit: 1 + Math.max(0, Math.round(playerDb.sum('BASE', ['TinctureLimit', 'MaxActiveTinctures']))),
    }).activeFlasks.map(({ slot }) => slot)
    : []));

  const equipped = getActiveEquippedItemsSimple(build);
  const auraRestrict = detectAuraApplicationRestrictions(equipped);
  const globalBloodMagic = playerDb.flag('BloodMagic');
  const supremeEgo = playerDb.flag('SupremeEgo') || playerDb.flag('SelfAurasOnlyAffectYou');

  // Collect socketed jewels upfront (used for Sublime Vision, per-skill effect, and Watcher's Eye Pass 2)
  const jewelsToScan: Item[] = [];
  if (ctx.socketedJewels) {
    for (const entry of ctx.socketedJewels) {
      jewelsToScan.push('jewel' in entry ? entry.jewel : entry);
    }
  } else if (build.tree.socketedJewels) {
    for (const itemId of Object.values(build.tree.socketedJewels)) {
      const jewel = build.items[itemId];
      if (jewel) jewelsToScan.push(jewel);
    }
  }

  // Pre-scan equipped gear & socketed jewels for per-skill aura/herald/golem effect, reservation efficiency,
  // Sublime Vision restrictions, Curse-on-Hit gear mods, Replica Farrul's Fur, Annihilation's Approach, and item Exposure.
  const perSkillEffectPct = new Map<string, number>();
  const perSkillEffectScannedSources = new Set<string>();
  const perSkillResEffPct = new Map<string, number>();
  const perSkillResEffScannedSources = new Set<string>();
  let sublimeOnlyAuraLower: string | null = null;
  const curseOnHitEntries: Array<ItemCurse & { slot?: EquipmentSlotId }> = [];
  let hasReplicaFarrulOnslaught = false;
  let hasAnnihilationsApproachAdrenaline = false;
  const itemExposureBase: Record<'Fire' | 'Cold' | 'Lightning', number> = {
    Fire: 0,
    Cold: 0,
    Lightning: 0,
  };

  const scanItemsForAuraHooks: Array<{ label: string; item: Item; slot?: EquipmentSlotId }> = [
    ...equipped.map(({ slot, item }) => ({ label: `Item (${slot}): ${item.name}`, item, slot })),
    ...jewelsToScan.map((item) => ({ label: `Jewel: ${item.name}`, item })),
  ];
  for (const { label, item, slot } of scanItemsForAuraHooks) {
    if (build.game === 'poe1' && slot?.startsWith('Flask ') &&
        !activeFlaskSlots.has(slot)) continue;
    for (const line of collectCleanItemLines(item)) {
      const mSkillEff = line.match(
        /^([A-Za-z' ]+?) has (\d+)% increased (?:Aura|Buff) Effect$/i,
      );
      if (mSkillEff) {
        const key = mSkillEff[1]!.trim().toLowerCase();
        perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mSkillEff[2]));
        perSkillEffectScannedSources.add(`${key}|${label}`);
        continue;
      }
      // PoE 1 Eldritch / Enchant / Item per-curse & per-mark effect:
      // e.g. "11% increased Vulnerability Curse Effect",
      // "While a Unique Enemy is in your Presence, 17% increased Elemental Weakness Curse Effect",
      // "Vulnerability has 15% increased Curse Effect"
      const mPresencePrefix = line.match(
        /^While a Unique Enemy is in your Presence,\s*(.+)$/i,
      );
      const effCandidateLine = mPresencePrefix ? mPresencePrefix[1]!.trim() : line;
      const presenceActive =
        !mPresencePrefix ||
        build.config.enemyIsBoss !== 'None' ||
        Boolean(playerDb.getEvalContext().conditions.UniqueEnemyInPresence);
      if (presenceActive) {
        const mCurseEff = effCandidateLine.match(
          /^(\d+)% increased (Vulnerability|Despair|Flammability|Frostbite|Conductivity|Elemental Weakness|Punishment|Enfeeble|Temporal Chains|Assassin's Mark|Sniper's Mark|Poacher's Mark|Warlord's Mark|Alchemist's Mark) (?:Curse |Mark )?Effect$/i,
        );
        if (mCurseEff) {
          const key = mCurseEff[2]!.trim().toLowerCase();
          perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mCurseEff[1]));
          perSkillEffectScannedSources.add(`${key}|${label}`);
          continue;
        }
        const mCurseHasEff = effCandidateLine.match(
          /^(Vulnerability|Despair|Flammability|Frostbite|Conductivity|Elemental Weakness|Punishment|Enfeeble|Temporal Chains|Assassin's Mark|Sniper's Mark|Poacher's Mark|Warlord's Mark|Alchemist's Mark) has (\d+)% increased (?:Curse |Mark )?Effect$/i,
        );
        if (mCurseHasEff) {
          const key = mCurseHasEff[1]!.trim().toLowerCase();
          perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mCurseHasEff[2]));
          perSkillEffectScannedSources.add(`${key}|${label}`);
          continue;
        }
        if (mPresencePrefix) {
          const mPresAuraEff = effCandidateLine.match(
            /^([A-Za-z' ]+?) has (\d+)% increased (?:Aura|Buff) Effect$/i,
          );
          if (mPresAuraEff) {
            const key = mPresAuraEff[1]!.trim().toLowerCase();
            perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mPresAuraEff[2]));
            perSkillEffectScannedSources.add(`${key}|${label}`);
            continue;
          }
        }
      }
      const mGolemEff = line.match(
        /^(\d+)% increased Effect of (?:the )?Buffs? granted by your (Flame|Ice|Lightning|Chaos|Stone|Carrion) Golems$/i,
      );
      if (mGolemEff) {
        const key = `summon ${mGolemEff[2]!.toLowerCase()} golem`;
        perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mGolemEff[1]));
        if (key === 'summon stone golem') {
          const safeguarding = 'summon stone golem of safeguarding';
          perSkillEffectPct.set(safeguarding, (perSkillEffectPct.get(safeguarding) ?? 0) + Number(mGolemEff[1]));
        }
        continue;
      }
      const mSkillRes = line.match(
        /^([A-Za-z' ]+?) has (\d+)% increased (?:Mana )?Reservation Efficiency$/i,
      );
      if (mSkillRes) {
        const key = mSkillRes[1]!.trim().toLowerCase();
        perSkillResEffPct.set(key, (perSkillResEffPct.get(key) ?? 0) + Number(mSkillRes[2]));
        perSkillResEffScannedSources.add(`${key}|${label}`);
        continue;
      }
      const mSublime = line.match(/^Aura Skills other than ([A-Za-z' ]+?) are Disabled$/i);
      if (mSublime) {
        sublimeOnlyAuraLower = mSublime[1]!.trim().toLowerCase();
        continue;
      }
      const itemCurse = build.game === 'poe1'
        ? parsePoe1ItemCurse(line, label, slot)
        : parseItemCurse(line, label);
      if (itemCurse) {
        curseOnHitEntries.push(itemCurse);
        continue;
      }
      if (build.game === 'poe2') {
        const legacyCurse = line.match(/^Curse Enemies with (.+?) on Hit(?:, with (\d+)% increased Effect)?$/i);
        if (legacyCurse && ITEM_CURSE_NAMES.test(legacyCurse[1]!)) {
          curseOnHitEntries.push({ curseName: legacyCurse[1]!, effectPct: Number(legacyCurse[2] ?? 0), source: label });
          continue;
        }
      }
      if (build.game === 'poe1' && /^(?:Targets are Unaffected by your Hexes|Hexes you inflict have (?:-100% more|100% less) Curse Effect)$/i.test(line)) {
        if (playerDb.more('HexCurseEffect') !== 0) {
          playerDb.addMod(mkMod('HexCurseEffect', 'MORE', -100, label));
        }
        continue;
      }
      if (/^You have Onslaught while you have Cat's Agility$/i.test(line)) {
        hasReplicaFarrulOnslaught = true;
        continue;
      }
      if (/^Gain Adrenaline when you become Flame-Touched$/i.test(line)) {
        hasAnnihilationsApproachAdrenaline = true;
        continue;
      }
      const mExpApply = line.match(
        /^Inflict (Fire|Cold|Lightning) Exposure on Hit, applying -(\d+)% to (?:Fire|Cold|Lightning) Resistance$/i,
      );
      if (mExpApply) {
        const el = (mExpApply[1]!.charAt(0).toUpperCase() +
          mExpApply[1]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning';
        itemExposureBase[el] = Math.max(itemExposureBase[el], Number(mExpApply[2]));
        continue;
      }
      const mExpChance = line.match(
        /^(\d+)% chance to inflict (Fire|Cold|Lightning) Exposure on Hit$/i,
      );
      if (mExpChance) {
        const el = (mExpChance[2]!.charAt(0).toUpperCase() +
          mExpChance[2]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning';
        const cfgExposed =
          el === 'Fire'
            ? Boolean(build.config.enemyFireExposure)
            : el === 'Cold'
              ? Boolean(build.config.enemyColdExposure)
              : Boolean(build.config.enemyLightningExposure);
        if (Number(mExpChance[1]) >= 100 || cfgExposed) {
          itemExposureBase[el] = Math.max(itemExposureBase[el], 10);
        }
      }
    }
  }

  // Sync Blood/Sand Stance onto enemyDb so Flesh and Stone's enemy cmod (`Condition:BloodStance`) activates.
  // Honor explicit `rawInputs.bloodSandStance` case-insensitively (e.g. "SAND" / "BLOOD" / 1 / 2),
  // and otherwise mirror whatever stance engine.ts already resolved from `skillPart` onto enemyDb.
  if (build.game === 'poe1') {
    // An enabled Plague Bearer starts incubating until the configuration selects infecting.
    const plagueState = build.config.rawInputs?.plagueBearerState;
    const plagueStateKey = typeof plagueState === 'string' ? plagueState.trim().toUpperCase() : '';
    const hasPlagueBearer = build.skills.some(group => group.enabled && group.gems.some(gem =>
      gem.enabled && getGemById('poe1', gem.gemId)?.name.en === 'Plague Bearer'));
    playerDb.setCondition('PlagueBearerIncubating', plagueStateKey === 'INC' || (plagueStateKey === '' && hasPlagueBearer));
    playerDb.setCondition('PlagueBearerInfecting', plagueStateKey === 'INF');
    const pConds = playerDb.getEvalContext().conditions;
    const rawStance = build.config.rawInputs?.bloodSandStance;
    const rawStanceStr = typeof rawStance === 'string' ? rawStance.trim().toLowerCase() : '';
    if (rawStance !== undefined) {
      const isSand = rawStance === 2 || rawStanceStr === 'sand';
      const isBlood = !isSand;
      playerDb.setCondition('BloodStance', isBlood);
      playerDb.setCondition('SandStance', isSand);
      enemyDb.setCondition('BloodStance', isBlood);
      enemyDb.setCondition('SandStance', isSand);
    } else if (pConds.BloodStance || pConds.SandStance) {
      enemyDb.setCondition('BloodStance', Boolean(pConds.BloodStance));
      enemyDb.setCondition('SandStance', Boolean(pConds.SandStance));
    }
  }

  // Sync EnemyLowLife onto enemyDb (`Condition:LowLife`) so Punishment's enemy cmod
  // ("Cursed enemies take X% increased Damage while on Low Life") activates when configured.
  if (
    build.config.rawInputs?.conditionEnemyLowLife ||
    playerDb.getEvalContext().conditions.EnemyLowLife
  ) {
    playerDb.setCondition('EnemyLowLife', true);
    enemyDb.setCondition('LowLife', true);
  }

  // Apply PoE 1 Animate Guardian ally buffs & nearby-enemy debuffs BEFORE curse-effect aggregation
  // so `Dying Breath` (+18% Curse Effect on Nearby Enemies) scales Hexes & Marks automatically.
  applyPoe1AnimateGuardianBuffs({ build, playerDb, minionDb, enemyDb });

  const savedPlayerCtx = playerDb.getEvalContext();
  playerDb.setEvalContext({
    ...savedPlayerCtx,
    skillTypes: {
      ...(savedPlayerCtx.skillTypes ?? {}),
      Aura: true,
      aura: true,
      Spell: true,
      spell: true,
      Area: true,
      area: true,
      Buff: true,
      buff: true,
      HasReservation: true,
      hasreservation: true,
    },
  });
  const auraQueryFlags = ModFlag.Spell | ModFlag.Area;
  const auraQueryKw = KeywordFlag.Aura;
  const baseAuraEffectPct =
    playerDb.sum('INC', 'AuraEffect', auraQueryFlags, auraQueryKw) + (ctx.extraAuraEffectPct ?? 0);
  let selfOnlyAuraEffectPct = playerDb.sum(
    'INC',
    'AuraEffectOnSelf',
    auraQueryFlags,
    auraQueryKw,
  );
  const genericResEff = playerDb.sum('INC', 'ReservationEfficiency', auraQueryFlags, auraQueryKw);
  const globalManaResEff =
    playerDb.sum('INC', 'ManaReservationEfficiency', auraQueryFlags, auraQueryKw) + genericResEff;
  const globalLifeResEff =
    playerDb.sum('INC', 'LifeReservationEfficiency', auraQueryFlags, auraQueryKw) + genericResEff;
  playerDb.setEvalContext({
    ...savedPlayerCtx,
    skillTypes: {
      ...(savedPlayerCtx.skillTypes ?? {}),
      Curse: true,
      curse: true,
      Hex: true,
      hex: true,
      Mark: true,
      mark: true,
      Spell: true,
      spell: true,
    },
  });
  const baseCurseEffectPct =
    playerDb.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) +
    enemyDb.sum('INC', 'CurseEffectOnSelf') +
    (ctx.extraCurseEffectPct ?? 0);
  const baseMarkEffectPct = baseCurseEffectPct + playerDb.sum('INC', 'MarkEffect');
  playerDb.setEvalContext(savedPlayerCtx);



  const deduped = new Map<string, CandidateAura>();
  const minionWinners = new Map<string, CandidateAura>();
  const chargeable = new Map<string, CandidateAura>();
  let hasCombustionGroup = false;
  let skitterbotAppliedBonechill = false;
  let nonSkitterBonechillFound = false;
  let nonSkitterBonechillHasChillingArea = false;
  let nonSkitterBonechillLevel = 0;
  let nonSkitterBonechillAilmentInc = 0;
  let mainGroupHasMaim = false;
  let secondaryGroupMaimBonus = 0;
  let hasFeedingFrenzyMinionGroup = false;
  let hasAnyStanceSkill = false;
  const skillExposureBase: Record<'Fire' | 'Cold' | 'Lightning', number> = {
    Fire: 0,
    Cold: 0,
    Lightning: 0,
  };
  const activePacts: Array<{
    key: 'Beidat' | 'Ghorr' | 'Ktash' | 'Lycia';
    name: string;
    effLevel: number;
    effQuality: number;
    groupCdrInc: number;
  }> = [];
  const resolvedMainIdx = build.skills.findIndex((g) => g.id === build.mainSkillGroupId);
  const mainGroupIndex = resolvedMainIdx >= 0 ? resolvedMainIdx : 0;
  const mainDef = build.skills[mainGroupIndex]?.gems
    .filter((gem) => gem.enabled)
    .map((gem) => lookupGem(build.game, gem.gemId))
    .find((gem) => gem?.category === 'active');
  const mainTypes = new Set(mainDef?.skillTypes?.map((type) => type.toLowerCase()));
  const mainTags = new Set(mainDef?.tags.map((tag) => tag.toLowerCase()));
  const usedTemporaryMinionSkill =
    (mainTags.has('minion') || mainTypes.has('minion') || mainTypes.has('createsminion')) &&
    (mainTypes.has('duration') || (build.game === 'poe2' && mainTags.has('duration'))) &&
    !['triggered', 'trapped', 'triggeredbytrap', 'remotemined', 'summonstotem', 'permanentminion', 'persistent', 'hasreservation'].some(
      (type) => mainTypes.has(type),
    ) &&
    !['herald', 'aura', 'persistent', 'totem', 'trap', 'mine', 'trigger'].some((tag) => mainTags.has(tag));
  if (
    (usedTemporaryMinionSkill && build.config.rawInputs?.conditionUsedMinionSkillRecently !== false) ||
    playerDb.getEvalContext().conditions.UsedMinionSkillRecently
  ) {
    playerDb.setCondition('UsedMinionSkillRecently', true);
    minionDb.setCondition('UsedMinionSkillRecently', true);
  }
  // PoE 2 `Ice Bite I/II` GlobalEffect support buff:
  // Only applies when linked to an Attack/Warcry active skill (never spells like Orb of Storms / Ice Nova),
  // never stacks across multiple skill groups (keep single highest tier), and must NOT re-inject into
  // `playerDb` when already socketed on the main active skill group (where engine.ts already injects it
  // into `skillDb`, otherwise Attack skills like Ice Shot double-count +30% -> +60% DamageGainAsCold!).
  let poe2IceBiteOnMain = false;
  let poe2IceBiteBest: { def: GemDefinition; effLevel: number; tier: number; sourceId: string } | null = null;
  const poe2PersistentSupFamilyBest = new Map<string, { def: GemDefinition; effLevel: number; tier: number; sourceId: string }>();
  let innervation: { def: GemDefinition; level: number; sourceId: string } | undefined;
  const poe2OnHitSupportBuffs = new Map<string, { mod: CompiledGemMod; source: string; sourceId: string }>();
  const collectPoe2OnHitSupportBuff = (def: GemDefinition, level: number, family: string, sourceId: string) => {
    for (const compiled of resolveAuraLevelCompiledMods(def, level) ?? []) {
      if (compiled.target !== 'player') continue;
      // Older gem exports gate this buff on any recent crit.
      const mod = family === 'blazing critical'
        ? { ...compiled, flags: ModFlag.Attack, tags: [{ type: 'Condition' as const, var: 'BlazingCritical' }] }
        : compiled;
      const key = JSON.stringify([family, mod.name, mod.type, mod.flags, mod.keywordFlags, mod.tags]);
      const previous = poe2OnHitSupportBuffs.get(key);
      if (!previous || Number(mod.value) > Number(previous.mod.value)) {
        poe2OnHitSupportBuffs.set(key, { mod, sourceId, source: `Support Buff: ${def.name.en}` });
      }
    }
  };
  const resolvePoe2PersistentSupFamily = (
    supNameRaw: string,
  ): { family: string; tier: number } | null => {
    const supNameL = supNameRaw.toLowerCase();
    for (const fam of ['precision', 'clarity', 'vitality', 'mysticism', 'herbalism', 'cannibalism', 'direstrike'] as const) {
      if (supNameL === fam || supNameL === `${fam} i`) return { family: fam, tier: 1 };
      if (supNameL === `${fam} ii`) return { family: fam, tier: 2 };
    }
    return null;
  };

  const auraSkillGroups = [...build.skills];
  const equippedBySlot = new Map(equipped.map(({ slot, item }) => [slot, item]));
  const poe1SocketColors = new Map<EquipmentSlotId, Map<string, string>>();
  const poe1SlotSupports = new Map<EquipmentSlotId, Array<{ instance: GemInstance; def: GemDefinition; color?: string }>>();
  const poe1ItemAuraDefs = new Map<SkillGroup, GemDefinition>();
  // PoB activates innate Sceptre auras even before the player links supports.
  // A saved group owns its toggle and level, including when disabled.
  if (build.game === 'poe2') {
    for (const { slot, item } of equipped) {
      if (!/\bsceptre\b/i.test(item.baseName)) continue;
      for (const line of collectCleanItemLines(item)) {
        const grant = line.match(/^Grants Skill: Level (\d+) (.+)$/i);
        if (!grant) continue;
        const def = resolveGemFromPobRef('poe2', { nameSpec: grant[2]! });
        if (!def || !def.tags.some(tag => tag.toLowerCase() === 'aura')) continue;
        if (build.skills.some(group => group.slot === slot && group.gems.some(g => g.gemId === def.id))) continue;
        const id = `sceptre-${slot}-${def.id}`;
        const group: SkillGroup = {
          id, label: def.name.en, enabled: true, slot, source: `Item:${slot}:${item.name}`,
          gems: [{ instanceId: id, gemId: def.id, level: Number(grant[1]), quality: 0, enabled: true, fromItem: true }],
        };
        if (meetsPoe2SkillWeaponRequirement(build, group, group.gems[0]!, def, build.activeWeaponSet, playerDb)) {
          auraSkillGroups.push(group);
        }
      }
    }
  }
  if (build.game === 'poe1') {
    for (const { slot, item } of getActiveEquippedItems(build)) {
      if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, 'poe1')) continue;
      if (slot.startsWith('Flask ') && !activeFlaskSlots.has(slot)) continue;
      for (const line of collectCleanItemLines(item)) {
        const grant = line.match(/^Grants Level\s+(\d+)\s+(.+?)(?:\s+Skill)?$/i);
        if (!grant) continue;
        const def = resolveGemFromPobRef('poe1', { nameSpec: grant[2]! });
        if (def?.category !== 'active' || !(def.isAuraOrBuff ||
            [...def.tags, ...(def.skillTypes ?? [])].some(tag => /^(Aura|Herald|Aspect|Guard|Golem|Buff|AuraAffectsEnemies)$/i.test(tag)) ||
            /^(Summon Skitterbots|Aspect of the )/i.test(def.name.en))) continue;
        // Saved groups own their toggles, including disabled groups.
        if (auraSkillGroups.some(group => group.slot === slot &&
            (!group.sourceItemId || group.sourceItemId === item.id) &&
            group.gems.some(gem => gem.gemId === def.id))) continue;
        const id = `item-aura-${slot}-${def.id}`;
        auraSkillGroups.push({
          id, label: def.name.en, enabled: true, slot, source: `Item:${slot}:${item.name}`,
          sourceItemId: item.id,
          gems: [{ instanceId: id, gemId: def.id, level: Number(grant[1]), quality: 0, enabled: true, fromItem: true }],
        });
      }
    }

    const itemGroups: SkillGroup[] = [];
    for (const [index, group] of auraSkillGroups.entries()) {
      if (!group.enabled || !group.slot) continue;
      if (group.slot.startsWith('Flask ') && !activeFlaskSlots.has(group.slot)) {
        auraSkillGroups[index] = { ...group, enabled: false };
        continue;
      }
      const slotItem = equippedBySlot.get(group.slot);
      if (group.sourceItemId && group.sourceItemId !== slotItem?.id) {
        auraSkillGroups[index] = { ...group, enabled: false };
        continue;
      }
      let colors = poe1SocketColors.get(group.slot);
      if (!colors) {
        const slotGems = build.skills.filter(socketGroup => socketGroup.slot === group.slot).flatMap(socketGroup => socketGroup.gems);
        colors = getPoe1SocketColors(slotGems, slotItem);
        poe1SocketColors.set(group.slot, colors);
      }
      const socketedGems: GemInstance[] = [];
      let hasItemAura = false;
      const supports = poe1SlotSupports.get(group.slot) ?? [];
      for (const gem of group.gems) {
        const def = lookupGem('poe1', gem.gemId);
        if (def?.category === 'active' && (gem.fromItem || /^Item:/i.test(group.source ?? ''))) {
          hasItemAura = true;
          const itemGroup = { ...group, gems: [{ ...gem, fromItem: true }] };
          poe1ItemAuraDefs.set(itemGroup, def);
          itemGroups.push(itemGroup);
        } else {
          socketedGems.push(gem);
          if (def?.category === 'support' && hasEnabledEffect(def, gem) &&
              (!gem.fromItem || /^Item:/i.test(group.source ?? ''))) {
            supports.push({ instance: gem, def, color: colors.get(gem.instanceId) });
          }
        }
      }
      poe1SlotSupports.set(group.slot, supports);
      if (hasItemAura) auraSkillGroups[index] = { ...group, gems: socketedGems };
    }
    auraSkillGroups.push(...itemGroups);

    for (const { slot, item } of equipped) {
      if (!slot.startsWith('Flask ') || !activeFlaskSlots.has(slot)) continue;
      for (const line of collectCleanItemLines(item)) {
        const grant = line.match(/^Grants Level (\d+) (.+?) Curse Aura during Effect$/i);
        if (!grant) continue;
        const curse = resolveGemFromPobRef('poe1', { nameSpec: grant[2]! });
        if (!curse) continue;
        auraSkillGroups.push({ id: `flask-curse-${slot}`, label: 'Flask Curse Aura', enabled: true, slot,
          gems: [{ instanceId: `flask-curse-${slot}`, gemId: curse.id, level: Number(grant[1]), quality: 0, enabled: true, fromItem: true }] });
      }
    }
  }
  const configuredSigilStages = resolveConfiguredSigilOfPowerStages(build.config.rawInputs);
  const explicitSigilZeroBuild = configuredSigilStages === 0;
  const inactiveWeaponSetGemBonusCache = new Map<WeaponSetId, ModDB>();
  const getInactiveWeaponSetGemBonusDb = (sourceWeaponSet: WeaponSetId): ModDB => {
    if (sourceWeaponSet === build.activeWeaponSet) return playerDb;
    let cached = inactiveWeaponSetGemBonusCache.get(sourceWeaponSet);
    if (!cached) {
      cached = buildInactiveWeaponSetGemBonusDb(build, playerDb, sourceWeaponSet);
      inactiveWeaponSetGemBonusCache.set(sourceWeaponSet, cached);
    }
    return cached;
  };
  for (let groupIdx = 0; groupIdx < auraSkillGroups.length; groupIdx++) {
    const group = auraSkillGroups[groupIdx]!;
    if (!group.enabled) continue;
    if (build.game === 'poe1' && group.slot?.startsWith('Flask ') && !activeFlaskSlots.has(group.slot)) continue;
    const isInactiveWeaponSetGroup =
      build.game === 'poe2' &&
      Boolean(
        group.weaponSets &&
          group.weaponSets.length > 0 &&
          !group.weaponSets.includes(build.activeWeaponSet),
      );
    const isInactiveWeaponSlotGroup = !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game);
    const isInactiveWeaponContext = isInactiveWeaponSetGroup || isInactiveWeaponSlotGroup;
    // Blazing Critical's five-second attack buff can persist after a weapon swap,
    // provided the linked attack meets the source weapon set's weapon requirement.
    if (build.game === 'poe2' && isInactiveWeaponContext && playerDb.getEvalContext().conditions.BlazingCritical) {
      const sourceWeaponSet = resolvePoe2SkillGroupSourceWeaponSet(group, build.activeWeaponSet);
      for (const gem of group.gems) {
        const support = enabledGem('poe2', gem);
        if (support?.id !== 'poe2_blazingcriticalsupport') continue;
        if (group.gems.some(active => {
          const def = enabledGem('poe2', active);
          return def?.category === 'active' &&
            canSupportActiveSkill(support, def) &&
            meetsPoe2SkillWeaponRequirement(build, group, active, def, sourceWeaponSet, playerDb);
        })) {
          collectPoe2OnHitSupportBuff(support, gem.level, 'blazing critical', grantSourceId(gem));
        }
      }
    }
    // PoE 2 Sigil of Power is a persistent ground spell often cast via weapon swap
    // (e.g. Chiming Staff in Weapon Set 2) before switching back to Weapon Set 1.
    // Permit ONLY enabled Sigil of Power gems from an inactive weapon set/slot as
    // ground-buff candidates while strictly excluding all other skills/spirit auras/supports.
    const inactiveSigilOnlyMode =
      build.game === 'poe2' &&
      isInactiveWeaponContext &&
      !explicitSigilZeroBuild &&
      group.gems.some((gm) => {
        const gd = enabledGem('poe2', gm);
        return gd?.name.en.trim().toLowerCase() === 'sigil of power';
      });
    if (isInactiveWeaponContext && !inactiveSigilOnlyMode) {
      continue;
    }
    const groupGemBonusDb =
      inactiveSigilOnlyMode
        ? getInactiveWeaponSetGemBonusDb(
            resolvePoe2SkillGroupSourceWeaponSet(group, build.activeWeaponSet),
          )
        : playerDb;

    const slotItem =
      group.slot && build.equipped[group.slot]
        ? build.items[build.equipped[group.slot]!]
        : undefined;
    const groupSocketedRules = slotItem
      ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
      : [];
    const socketColorByGem = group.slot ? poe1SocketColors.get(group.slot) : undefined;
    let diallaRedLevels = 0;
    let diallaGreenQuality = 0;
    let alwaysSocketColorQuality = false;
    if (build.game === 'poe1' && group.slot === 'Body Armour' && slotItem) {
      const lines = collectCleanItemLines(slotItem);
      const red = lines.find(line => /^Gems Socketed in Red Sockets have \+\d+ to Level$/i.test(line));
      const green = lines.find(line => /^Gems Socketed in Green Sockets have \+\d+% (?:to )?Quality$/i.test(line));
      alwaysSocketColorQuality = lines.some(line => /^Gems Socketed always have the Quality bonus from Socket Colour$/i.test(line));
      const isDiallas = normalizeName(normalizeApostrophes(slotItem.name)) === "dialla's malefaction";
      diallaRedLevels = Number(red?.match(/\d+/)?.[0] ?? (isDiallas ? 2 : 0));
      diallaGreenQuality = Number(green?.match(/\d+/)?.[0] ?? (isDiallas ? (alwaysSocketColorQuality ? 20 : 30) : 0));
    }
    const slotAuraInfo = inspectSlotItemAuraModifiers(slotItem);
    const zeroSocketedReservation = build.game === 'poe1' &&
      (slotAuraInfo.zeroReservation || hasSocketedNoReservation(playerDb, group.slot));
    const socketedHexOnHit = build.game === 'poe1' && slotItem && collectCleanItemLines(slotItem)
      .some((line) => /^Curse Enemies with Socketed Hex Curse Gem on Hit$/i.test(line));

    let groupEmpowerBonus = 0;
    let groupEnhanceQualityBonus = 0;
    let groupAwakenedGenAuraLevelBonus = 0;
    let groupEnlightenMult = 1;
    let groupHasGenerosity = false;
    let generosityEffectPct = 0;
    let groupHasArrogance = false;
    let arroganceEffectPct = 0;
    let arroganceResMult = 1;
    let groupHasBlessing = false;
    let blessingName: string | undefined;
    let blessingEffectPct = 0;
    let groupCurseEffectInc = 0;
    let groupCurseEffectMoreMult = 1;
    let groupCursesIgnoreLimit = false;
    let groupHasBonechill = false;
    let groupBonechillColdTakenInc = 0;
    let groupSkitterbotAilmentEffectInc = 0;
    let groupHasAtziriCommunion = false;
    let groupHasCombustion = false;
    let groupHasMaim = false;
    let groupHasFeedingFrenzy = false;
    let groupCdrInc = 0;

    const applySupportByName = (
      rawName: string,
      effLevel: number,
      effQuality: number,
      resolvedStats?: readonly string[],
    ) => {
      const lower = stripSupportSuffix(rawName);
      if (lower === 'empower' || lower === 'awakened empower') {
        groupEmpowerBonus += Math.max(0, effLevel - 1);
      } else if (lower === 'enhance' || lower === 'awakened enhance') {
        groupEnhanceQualityBonus += Math.max(0, effLevel - 1) * 8;
      } else if (lower === 'mark on hit') {
        // Official PoB1 Mark On Hit Support (`Data/Skills/sup_dex.lua`):
        // Lv1 = -30%, Lv10 = -26%, Lv20 = -21%, Lv21 = -20% INC CurseEffect + 0.25% per quality
        const basePenalty = -(31 - Math.ceil(effLevel / 2));
        const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.25);
        groupCurseEffectInc += basePenalty + qualBonus;
      } else if (lower === 'hextouch' || lower === 'awakened hextouch') {
        // The curse-support variant applies 35% LESS curse effect (separate from duration).
        if (build.game === 'poe1') groupCurseEffectMoreMult *= 0.65;
      } else if (lower === 'blasphemy' || lower === 'awakened blasphemy') {
        if (build.game === 'poe1') {
          groupCurseEffectMoreMult *= 0.75;
        } else {
          const isAwk = lower === 'awakened blasphemy';
          const basePenalty = isAwk ? -(22 - Math.floor(effLevel / 2)) : -(25 - Math.floor(effLevel / 4));
          const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.5);
          groupCurseEffectInc += basePenalty + qualBonus;
        }
      } else if (lower === 'bonechill') {
        groupHasBonechill = true;
        // PoB1 Data/Skills/sup_int.lua:566-587: Bonechill grants (24 + effLevel)% increased Effect of Chill (Lv20 = 44%)
        groupBonechillColdTakenInc = Math.max(groupBonechillColdTakenInc, 24 + effLevel);
      } else if (lower === 'combustion') {
        groupHasCombustion = true;
      } else if (lower === 'maim') {
        groupHasMaim = true;
      } else if (lower === 'feeding frenzy') {
        groupHasFeedingFrenzy = true;
      } else if (lower === 'second wind') {
        groupCdrInc += Math.max(0, 5 + effLevel);
      } else if (lower === 'unbound ailments' || lower === 'awakened unbound ailments') {
        const isAwk = lower === 'awakened unbound ailments';
        const unboundDef = lookupGem(
          build.game,
          isAwk ? 'poe1_supportawakenedunboundailments' : 'poe1_supportunboundailments',
        );
        const unboundMods = unboundDef && resolveAuraLevelCompiledMods(unboundDef, effLevel);
        const effect = unboundMods?.find((mod) => mod.name === 'EnemyShockEffect' && mod.type === 'INC');
        groupSkitterbotAilmentEffectInc += typeof effect?.value === 'number' ? effect.value : 0;
      } else if (lower === 'enlighten' || lower === 'awakened enlighten') {
        groupEnlightenMult *= enlightenReservationMultiplier(effLevel, lower === 'awakened enlighten');
      } else if (lower === 'generosity' || lower === 'awakened generosity') {
        groupHasGenerosity = true;
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        const isAwakened = lower === 'awakened generosity';
        const fallback = isAwakened
          ? effLevel <= 6
            ? 39 + effLevel
            : 45 + Math.floor((effLevel - 6) / 2)
          : 19 + effLevel;
        generosityEffectPct += fromStats > 0 ? fromStats : fallback;
        if (isAwakened) groupAwakenedGenAuraLevelBonus += Math.floor(Math.min(20, effLevel) / 5);
      } else if (lower === 'arrogance') {
        groupHasArrogance = true;
        // Official PoB1 sup_str.lua: Lv.1 = +120% (2.20x), Lv.20 = +101% (2.01x), Lv.21 = +100% (2.00x)
        arroganceResMult *= Math.max(1.86, 1 + (121 - effLevel) / 100);
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        const baseEff = fromStats > 0 ? fromStats : Math.floor((effLevel + 19) / 2);
        const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.25);
        arroganceEffectPct += baseEff + qualBonus;
      } else if (
        lower === 'eternal blessing' ||
        lower === 'divine blessing' ||
        lower === "guardian's blessing" ||
        lower === 'guardians blessing'
      ) {
        groupHasBlessing = true;
        blessingName = rawName;
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        const isGuardiansBlessing =
          lower === "guardian's blessing" || lower === 'guardians blessing';
        let baseEff = isGuardiansBlessing
          ? (effLevel <= 30 ? -30 + (effLevel - 1) * 3 : 57 + Math.floor((effLevel - 30) * 1.5))
          : lower === 'eternal blessing'
            ? Math.max(0, effLevel - 1)
            : fromStats;
        if (baseEff === 0 && !isGuardiansBlessing && lower !== 'eternal blessing') {
          baseEff = lower === 'divine blessing' ? 9 + effLevel : 7 + effLevel;
        }
        const qualBonus =
          lower === 'eternal blessing' || isGuardiansBlessing
            ? Math.trunc(Math.max(0, effQuality) * 0.25)
            : 0;
        blessingEffectPct += baseEff + qualBonus;
      } else if (lower === "atziri's communion" || lower === 'atziris communion') {
        groupHasAtziriCommunion = true;
      }
    };

    // Item-granted supports in the skill group's slot
    if (!inactiveSigilOnlyMode) {
      for (const itemSup of slotAuraInfo.itemGrantedSupports) {
        applySupportByName(itemSup.name, itemSup.level, 0);
      }
    }

    if (build.game === 'poe2' && !inactiveSigilOnlyMode) {
      const inputs = build.config.rawInputs;
      const explicitCommanded = inputs?.conditionUsedCommandSkillRecently ?? inputs?.conditionCommand ?? inputs?.commandActive;
      // Upstream #2888 applies Kurgal's Leash Unholy Might on commandable minion groups by default unless explicitly disabled.
      const commanded = explicitCommanded !== false;
      const linked = group.gems.some(gem => gem.enabled && gem.gemId === 'poe2_kurgalsleashsupport');
      if (commanded && (linked || playerDb.flag('UnholyMightOnCommand'))) {
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const active = lookupGem('poe2', gem.gemId);
          if (active?.category !== 'active' ||
              !active.skillTypes?.some(type => type === 'CommandsMinions' || type === 'CommandableMinion')) continue;
          const buff = { type: 'FLAG' as const, value: true, flags: 0, keywordFlags: 0, source: "Kurgal's Leash" };
          playerDb.addMod({ ...buff, name: 'Condition:UnholyMight' });
          minionDb.addMod({ ...buff, name: 'CommandUnholyMight:' + gem.instanceId });
        }
      }
    }

    // Linked support gems in this skill group
    const poe2PersistentPlayerSupportMods: Array<{ def: GemDefinition; effLevel: number; effQuality: number; sourceId: string }> = [];
    const poe2GroupSpiritSupportByFamily = new Map<string, { def: GemDefinition; spiritCost: number }>();
    const itemAuraDef = poe1ItemAuraDefs.get(group);
    const inheritedSupports = new Map<string, {
      instance: GemInstance; def: GemDefinition; color?: string; level: number; quality: number; awakened: boolean;
    }>();
    if (itemAuraDef && group.slot) {
      for (const entry of poe1SlotSupports.get(group.slot) ?? []) {
        const { familyKey, isAwakened } = parseSupportFamily(entry.def);
        if (!canSupportActiveSkill(entry.def, itemAuraDef, { activeIsFromItem: true })) continue;
        const bonus = resolveGemBonuses(entry.def, groupGemBonusDb, groupSocketedRules);
        const level = entry.instance.level + bonus.levelBonus + (entry.color === 'R' ? diallaRedLevels : 0);
        const quality = entry.instance.quality + bonus.qualityBonus + (entry.color === 'G' ? diallaGreenQuality : 0);
        const prev = inheritedSupports.get(familyKey);
        if (!prev || (isAwakened && !prev.awakened) || (isAwakened === prev.awakened &&
            (level > prev.level || (level === prev.level && quality > prev.quality)))) {
          inheritedSupports.set(familyKey, { ...entry, level, quality, awakened: isAwakened });
        }
      }
    }
    const supportGems = itemAuraDef
      ? [...inheritedSupports.values()]
      : group.gems.flatMap(instance => {
        const def = instance.enabled ? lookupGem(build.game, instance.gemId) : undefined;
        return def?.category === 'support' ? [{ instance, def, level: undefined, quality: undefined }] : [];
      });
    const poe2LinkedSupports = build.game === 'poe2'
      ? supportGems.map(({ instance, def }) => ({ instance, gem: def }))
      : [];
    const poe2LinkedBonuses = (def: GemDefinition, gem: GemInstance) =>
      resolvePoe2LinkedGemBonuses(def, gem, group, poe2LinkedSupports, groupGemBonusDb, groupSocketedRules);
    for (const { instance: supInst, def: supDef, level, quality } of supportGems) {
      // Inactive Sigil of Power only inherits the direct gem bonuses calculated below.
      if (inactiveSigilOnlyMode) continue;
      if (build.game === 'poe2') {
        const supSpirit = supInst.spiritReservationOverride ?? supDef.spiritReservation ?? 0;
        if (supSpirit > 0) {
          const famKey = stripSupportSuffix(supDef.name.en)
            .replace(/\s+(?:i|ii|iii|iv|v)$/i, '')
            .trim();
          const prevSup = poe2GroupSpiritSupportByFamily.get(famKey);
          if (!prevSup || supSpirit > prevSup.spiritCost) {
            poe2GroupSpiritSupportByFamily.set(famKey, { def: supDef, spiritCost: supSpirit });
          }
        }
      }
      const supBon = resolveGemBonuses(supDef, groupGemBonusDb, groupSocketedRules);
      const color = socketColorByGem?.get(supInst.instanceId);
      const effSupLevel = Math.min(40, Math.max(1, level ??
        (supInst.level + supBon.levelBonus + (color === 'R' ? diallaRedLevels : 0))));
      const effSupQuality = quality ?? (supInst.quality + supBon.qualityBonus +
        (color === 'G' ? diallaGreenQuality : 0));
      const sourceId = grantSourceId(supInst, supDef.grants?.find(g => g.support)?.slot);
      const supStats = resolveAuraLevelStats(supDef, effSupLevel);
      applySupportByName(supDef.name.en, effSupLevel, effSupQuality, supStats);
      if (build.game === 'poe1' && supDef.id === 'poe1_supportinnervate' &&
          (!innervation || effSupLevel > innervation.level) && group.gems.some(gem => {
            const active = enabledGem('poe1', gem);
            return active?.category === 'active' && canSupportActiveSkill(supDef, active);
          })) innervation = { sourceId, def: supDef, level: effSupLevel };
      if (build.game === 'poe2') {
        if (supDef.compiledMods?.some((mod) => mod.name === 'CursesIgnoreCurseLimit' && mod.value === true)) {
          groupCursesIgnoreLimit = true;
          for (const mod of supDef.compiledMods) {
            if (mod.name === 'CurseEffect' && mod.type === 'MORE' && typeof mod.value === 'number') {
              groupCurseEffectMoreMult *= 1 + mod.value / 100;
            }
          }
        }
        const supNameL = stripSupportSuffix(supDef.name.en);
        if (
          supNameL === 'blazing critical' ||
          supNameL === 'direstrike' ||
          supNameL === 'direstrike i' ||
          supNameL === 'direstrike ii'
        ) {
          if (supNameL === 'blazing critical' && !group.gems.some((active) => {
            const def = enabledGem('poe2', active);
            return def && def.category !== 'support' && canSupportActiveSkill(supDef, def) &&
              spiritSkillAvailability(build, group, active, def, playerDb) !== 'weapon_requirement';
          })) continue;
          collectPoe2OnHitSupportBuff(supDef, effSupLevel, supNameL, sourceId);
        } else if (supNameL === 'ice bite' || supNameL === 'ice bite i' || supNameL === 'ice bite ii') {
          if (groupIdx === mainGroupIndex) {
            poe2IceBiteOnMain = true;
          } else {
            const groupHasAttackOrWarcry = group.gems.some((g) => {
              if (!g.enabled) return false;
              const gd = lookupGem('poe2', g.gemId);
              if (!gd || gd.category !== 'active') return false;
              return gd.tags.some((t) => /^(attack|warcry)$/i.test(t));
            });
            if (groupHasAttackOrWarcry) {
              const tier = supNameL === 'ice bite ii' ? 2 : 1;
              if (
                !poe2IceBiteBest ||
                tier > poe2IceBiteBest.tier ||
                (tier === poe2IceBiteBest.tier && effSupLevel > poe2IceBiteBest.effLevel)
              ) {
                poe2IceBiteBest = { sourceId, def: supDef, effLevel: effSupLevel, tier };
              }
            }
          }
        } else if (supNameL === 'refraction i' || supNameL === 'refraction ii') {
          const bannerActive = group.gems.some(gem => {
            const active = enabledGem('poe2', gem);
            return active && supportsBanner(active) && canSupportActiveSkill(supDef, active) &&
              isPoe2BannerActive(undefined, build.config.rawInputs?.bannerPlanted, playerDb.getEvalContext().conditions.BannerPlanted);
          });
          const tier = supNameL === 'refraction ii' ? 2 : 1;
          if (bannerActive && tier > (poe2PersistentSupFamilyBest.get('refraction')?.tier ?? 0)) {
            poe2PersistentSupFamilyBest.set('refraction', { sourceId, def: supDef, effLevel: effSupLevel, tier });
          }
        } else if (resolvePoe2PersistentSupFamily(supNameL)) {
          poe2PersistentPlayerSupportMods.push({ sourceId, def: supDef, effLevel: effSupLevel, effQuality: effSupQuality });
        }
      }
    }
    if (build.game === 'poe2' && poe2PersistentPlayerSupportMods.length > 0) {
      const groupHasPersistentActive = group.gems.some((g) => {
        if (!g.enabled) return false;
        const gd = lookupGem('poe2', g.gemId);
        if (!gd || gd.category !== 'active') return false;
        const tl = new Set(gd.tags.map((t) => t.toLowerCase()));
        return Boolean(gd.isAuraOrBuff || (gd.spiritReservation ?? 0) > 0 || tl.has('persistent') || tl.has('aura') || tl.has('herald'));
      });
      if (groupHasPersistentActive) {
        for (const ps of poe2PersistentPlayerSupportMods) {
          const fam = resolvePoe2PersistentSupFamily(stripSupportSuffix(ps.def.name.en));
          if (fam) {
            const prev = poe2PersistentSupFamilyBest.get(fam.family);
            if (!prev || fam.tier > prev.tier || (fam.tier === prev.tier && ps.effLevel > prev.effLevel)) {
              poe2PersistentSupFamilyBest.set(fam.family, { sourceId: ps.sourceId, def: ps.def, effLevel: ps.effLevel, tier: fam.tier });
            }
          }
        }
      }
    }

    // Track PoE 1 group-level global support effects (Combustion, Bonechill, Maim, Feeding Frenzy, Bane curse penalty)
    if (build.game === 'poe1') {
      for (const gm of group.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (gn === 'bane' || gn === 'bane of condemnation') {
          // Upstream PoB1 act_int.lua: Bane & Bane of Condemnation apply -25% MORE Curse Effect (0.75x) to linked Hexes;
          // base Bane quality also grants +1% INC Curse Effect per 1% Q.
          groupCurseEffectMoreMult *= 0.75;
          if (gn === 'bane') {
            const gBon = resolveGemBonuses(gd, playerDb, groupSocketedRules);
            const effQ = Math.max(0, (gm.quality ?? 0) + gBon.qualityBonus + groupEnhanceQualityBonus);
            groupCurseEffectInc += effQ;
          }
          break;
        }
      }
      const groupActiveDefs = group.gems
        .filter((g) => g.enabled)
        .map((g) => lookupGem('poe1', g.gemId))
        .filter((d): d is GemDefinition => Boolean(d && d.category === 'active'));
      if (groupHasCombustion && groupActiveDefs.length > 0) {
        const groupHasEleFocus = group.gems.some((g) => {
          if (!g.enabled) return false;
          const sd = lookupGem('poe1', g.gemId);
          const sn = sd ? stripSupportSuffix(sd.name.en) : '';
          return sn === 'elemental focus' || sn === 'awakened elemental focus';
        });
        if (!groupHasEleFocus) {
          hasCombustionGroup = true;
        }
      }
      if (groupHasMaim && groupActiveDefs.length > 0) {
        if (groupIdx === mainGroupIndex) {
          mainGroupHasMaim = true;
        } else {
          secondaryGroupMaimBonus = Math.max(secondaryGroupMaimBonus, 10);
        }
      }
      if (
        groupHasFeedingFrenzy &&
        groupActiveDefs.some((d) => d.tags.some((t) => /^(minion|golem)$/i.test(t)))
      ) {
        hasFeedingFrenzyMinionGroup = true;
      }
      if (groupHasBonechill) {
        const groupHasEleFocusForChill = group.gems.some((g) => {
          if (!g.enabled) return false;
          const sd = lookupGem('poe1', g.gemId);
          const sn = sd ? stripSupportSuffix(sd.name.en) : '';
          return sn === 'elemental focus' || sn === 'awakened elemental focus';
        });
        // PoB1 CalcPerform.lua:1433: Bonechill applies to ANY enabled attack/spell/chilling skill unless CannotChill
        const nonSkitterActive = groupActiveDefs.find(
          (d) => d.name.en.trim().toLowerCase() !== 'summon skitterbots',
        );
        if (nonSkitterActive && !groupHasEleFocusForChill) {
          nonSkitterBonechillFound = true;
          nonSkitterBonechillLevel = Math.max(nonSkitterBonechillLevel, groupBonechillColdTakenInc);
          nonSkitterBonechillAilmentInc = Math.max(
            nonSkitterBonechillAilmentInc,
            groupSkitterbotAilmentEffectInc,
          );
          const hasAreaChill = groupActiveDefs.some((d) => {
            const n = d.name.en.trim().toLowerCase();
            return (
              n.includes('cold snap') ||
              n.includes('vortex') ||
              n.includes('creeping frost') ||
              n.includes('arctic armour') ||
              n.includes('wintertide')
            );
          });
          if (hasAreaChill) {
            nonSkitterBonechillHasChillingArea = true;
          }
        }
      }
    }

    // In PoE 2, MetaDeadeyeMarks (Called Shots) cannot apply multiple Marks simultaneously
    // (e.g. Sniper's Mark + Freezing Mark in the same group). Keep only the highest-level Mark
    // (tie-breaking to last-socketed) in a MetaDeadeyeMarks group.
    let poe2DeadeyeMetaWinnerGemId: string | null = null;
    if (build.game === 'poe2') {
      const hasMetaDeadeyeMarks = group.gems.some(
        (g) => g.enabled && /metadeadeyemarks/i.test(g.gemId),
      );
      if (hasMetaDeadeyeMarks) {
        const markGemsInGroup = group.gems
          .filter((g) => {
            if (!g.enabled) return false;
            const d = lookupGem('poe2', g.gemId);
            return Boolean(d && d.category === 'active' && d.tags.some((t) => t.toLowerCase() === 'mark'));
          });
        if (markGemsInGroup.length > 1) {
          let best = markGemsInGroup[0]!;
          for (let mi = 1; mi < markGemsInGroup.length; mi++) {
            const cur = markGemsInGroup[mi]!;
            if (cur.level >= best.level) {
              best = cur;
            }
          }
          poe2DeadeyeMetaWinnerGemId = best.gemId;
        }
      }
    }

    // Evaluate active auras / buffs / curses in this skill group
    const legacy = build.game === 'poe2' && !inactiveSigilOnlyMode
      ? enduringLegacy(group, playerDb, groupSocketedRules, lookupGem) : undefined;
    const chayulaInstance =
      build.game === 'poe2' && !inactiveSigilOnlyMode
        ? group.gems.find(
            (gem) => gem.enabled && lookupGem('poe2', gem.gemId)?.id === 'poe2_handofchayula',
          )
        : undefined;
    const chayulaDefinition = chayulaInstance && lookupGem('poe2', chayulaInstance.gemId);
    let chayulaMarkEffect = 0;
    if (chayulaInstance && chayulaDefinition) {
      const bonus = resolveGemBonuses(chayulaDefinition, playerDb, groupSocketedRules);
      const linked = poe2LinkedBonuses(chayulaDefinition, chayulaInstance);
      const level = Math.max(1, Math.min(40, chayulaInstance.level + bonus.levelBonus + linked.levelBonus));
      const quality = Math.max(0, chayulaInstance.quality + bonus.qualityBonus + linked.qualityBonus);
      // SupportHandOfChayulaPlayer: 20..39% MarkEffect, plus 0.5% per quality.
      chayulaMarkEffect = 20 + Math.floor((level - 1) / 2) + Math.trunc(quality * 0.5);
    }
    const standard = build.game === 'poe2' && !inactiveSigilOnlyMode
      ? group.gems.find(gem => gem.enabled && gem.gemId === 'poe2_ezomytestandard') : undefined;
    const standardDef = standard && lookupGem('poe2', standard.gemId);
    const standardBonus = standardDef && resolveGemBonuses(standardDef, playerDb, groupSocketedRules);
    const standardLinked = standard && standardDef && poe2LinkedBonuses(standardDef, standard);
    const groupHasBlasphemy =
      !inactiveSigilOnlyMode &&
      group.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = lookupGem(build.game, gm.gemId);
        const ln = gd?.name.en.trim().toLowerCase() ?? '';
        return ln === 'blasphemy' || ln === 'awakened blasphemy' || ln === 'eldritch blasphemy';
      });
    if (build.game === 'poe2' && groupHasBlasphemy) {
      const instance = group.gems.find((gem) => gem.enabled && lookupGem('poe2', gem.gemId)?.id === 'poe2_blasphemy');
      const definition = instance && lookupGem('poe2', instance.gemId);
      if (instance && definition) {
        const bonus = resolveGemBonuses(definition, playerDb, groupSocketedRules);
        const linked = poe2LinkedBonuses(definition, instance);
        const level = Math.max(1, Math.min(40, instance.level + bonus.levelBonus + linked.levelBonus));
        // HiddenSupportBlasphemyPlayer applies MORE CurseEffect, not reduced effect.
        groupCurseEffectMoreMult *= 1 - (50 - Math.floor((level - 1) / 2)) / 100;
        groupCurseEffectInc += Math.max(0, instance.quality + bonus.qualityBonus + linked.qualityBonus);
      }
    }
    for (let gemIdx = 0; gemIdx < group.gems.length; gemIdx++) {
      const gemInst = group.gems[gemIdx]!;
      if (!gemInst.enabled) continue;
      if (poe2DeadeyeMetaWinnerGemId && gemInst.gemId !== poe2DeadeyeMetaWinnerGemId) {
        const maybeMark = lookupGem('poe2', gemInst.gemId);
        if (maybeMark && maybeMark.tags.some((t) => t.toLowerCase() === 'mark')) {
          continue;
        }
      }
      const rawDef = lookupGem(build.game, gemInst.gemId);
      if (!rawDef) continue;

      const subGems: Array<{ def: GemDefinition; fromVaalGem: boolean; grant?: GrantV1 }> = [];
      if (rawDef.grants?.length) {
        if (build.game === 'poe1') {
          for (const effect of orderedActiveEffects(rawDef, gemInst, id => lookupGem('poe1', id))) {
            subGems.push({ ...effect, fromVaalGem: Boolean(effect.grant.baseEffectId) });
          }
        } else if (rawDef.category === 'active') {
          // The compact PoE 2 aura table is on the socketable gem, even
          // when an additional effect owns its buff (Savage Fury, banners).
          const enabled = activeGrants(rawDef, gemInst);
          const grant = grantsForInstance(rawDef, gemInst).some(g => !g.support && g.global)
            ? enabled.find(g => g.global) : enabled.find(g => g.origin === 'primary');
          // A triggered mark has its own weapon restrictions independent of
          // the shapeshifting attack. The historical tree used the parent.
          const weaponDef = !/^0[._]/.test(build.tree.treeVersion) && grant?.effect?.skillTypes?.includes('Mark')
            ? grant.effect : rawDef;
          if (grant && (grant.origin === 'primary' || meetsPoe2SkillWeaponRequirement(build, group,
            { ...gemInst, skillIdAttr: grant.effectId }, weaponDef, build.activeWeaponSet, playerDb))) {
            subGems.push({ def: rawDef, grant, fromVaalGem: false });
          }
        }
      } else if (build.game === 'poe1' && /^Vaal\s+/i.test(rawDef.name.en)) {
        // Blight, Cleave, and Reap put the Vaal buff in the primary granted-effect slot (`enableGlobal1`).
        const vaalFirst =
          /^poe1_vaal(?:blight|cleave|reap)(?:alt[xy])?$/.test(rawDef.id) ||
          /^Vaal\s+(?:Blight|Cleave|Reap)(?:\s+of\s+.+)?$/i.test(rawDef.name.en);
        if ((vaalFirst ? gemInst.enableGlobal2 : gemInst.enableGlobal1) !== false) {
          const baseName = rawDef.name.en
            .replace(/^Vaal\s+Impurity\s+of\s+/i, 'Purity of ')
            .replace(/^Vaal\s+/i, '')
            .trim();
          const slug = `poe1_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
          const baseDef =
            lookupGem('poe1', slug) ??
            resolveGemFromPobRef('poe1', { nameSpec: baseName });
          if (baseDef && baseDef.id !== rawDef.id) {
            subGems.push({ def: baseDef, fromVaalGem: true });
          }
        }
        if (vaalFirst ? gemInst.enableGlobal1 !== false : gemInst.enableGlobal2 === true) {
          subGems.push({ def: rawDef, fromVaalGem: true });
        }
      } else {
        if (gemInst.enableGlobal1 === false) continue;
        // Upstream PoB 2 Data/Gems.lua: SavageFuryPlayer (enableGlobal1) only reserves 30 Spirit;
        // the frenzy buff (SavageFuryActivePlayer: MORE Damage + Onslaught + LifeDegen) lives on
        // additionalGrantedEffectId1 (enableGlobal2, default OFF unless explicitly enabled).
        if (build.game === 'poe2' && rawDef.id === 'poe2_savagefury' && gemInst.enableGlobal2 !== true) continue;
        subGems.push({ def: rawDef, fromVaalGem: false });
      }

      for (const { def, fromVaalGem, grant } of subGems) {
        const tags = new Set(def.tags.map((t) => t.toLowerCase()));
        const lowerGemName = def.name.en.trim().toLowerCase();
        const socketColor = socketColorByGem?.get(gemInst.instanceId);
        const diallaLevelBonus = socketColor === 'R' ? diallaRedLevels : 0;
        const diallaQualityBonus = socketColor === 'G' ? diallaGreenQuality : 0;
        if (inactiveSigilOnlyMode && lowerGemName !== 'sigil of power') {
          continue;
        }

        // PoE 1 Exposure utility skills & Pacts (even when not isGlobalBuff)
        if (build.game === 'poe1' && def.category === 'active') {
          const gemBonUtil = resolveGemBonuses(def, groupGemBonusDb, groupSocketedRules);
          const utilLevel = Math.min(40, Math.max(1, gemInst.level + gemBonUtil.levelBonus + groupEmpowerBonus + diallaLevelBonus));
          const utilQual = Math.max(0, (gemInst.quality ?? 0) + gemBonUtil.qualityBonus + groupEnhanceQualityBonus + diallaQualityBonus);
          if (lowerGemName === 'wave of conviction') {
            const rawWoc = build.config.rawInputs?.waveOfConvictionExposureType;
            const wocEl: 'Fire' | 'Cold' | 'Lightning' =
              rawWoc === 'Cold' || rawWoc === 2
                ? 'Cold'
                : rawWoc === 'Lightning' || rawWoc === 3
                  ? 'Lightning'
                  : 'Fire';
            skillExposureBase[wocEl] = Math.max(skillExposureBase[wocEl], 15);
          } else if (lowerGemName === 'frost bomb') {
            skillExposureBase.Cold = Math.max(skillExposureBase.Cold, 15);
          } else if (lowerGemName === 'scorching ray') {
            skillExposureBase.Fire = Math.max(
              skillExposureBase.Fire,
              25 + Math.floor(utilQual * 0.25 + 1e-9),
            );
          } else if (lowerGemName === 'hydrosphere') {
            skillExposureBase.Cold = Math.max(skillExposureBase.Cold, 10);
            skillExposureBase.Lightning = Math.max(skillExposureBase.Lightning, 10);
          } else if (lowerGemName === 'pact of beidat') {
            activePacts.push({ key: 'Beidat', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === 'pact of ghorr') {
            activePacts.push({ key: 'Ghorr', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === "pact of k'tash" || lowerGemName === 'pact of ktash') {
            activePacts.push({ key: 'Ktash', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === 'pact of lycia') {
            activePacts.push({ key: 'Lycia', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          }
          if (tags.has('stance')) {
            hasAnyStanceSkill = true;
          }
        }

        const canonicalAuraName =
          WATCHERS_EYE_AURA_BY_LOWER.get(lowerGemName) ?? null;
        const isMark = tags.has('mark');
        const isCurseOrMark = tags.has('curse') || isMark;
        const isHerald = tags.has('herald');
        const isGolemBuff =
          build.game === 'poe1' && tags.has('golem') && def.category === 'active';
        const isStanceBuff =
          build.game === 'poe1' && tags.has('stance') && !tags.has('aura');
        const isSpectralTigerBuff =
          build.game === 'poe1' && lowerGemName === 'summon spectral tiger';
        const isApproachingFlamesBuff =
          build.game === 'poe1' && lowerGemName === 'approaching flames';
        const isRighteousFireBuff =
          build.game === 'poe1' &&
          (lowerGemName === 'righteous fire' || lowerGemName === 'righteous fire of arcane devotion');
        const isSmiteBuff = build.game === 'poe1' && (grant
          ? grant.effectId === 'Smite' || grant.effectId === 'VaalSmite' : lowerGemName === 'smite');
        const isBloodRageBuff = build.game === 'poe1' && lowerGemName === 'blood rage';
        const isOfferingBuff = build.game === 'poe1' && def.skillTypes?.some((type) => type.toLowerCase() === 'offering');
        const isFlameSurgeBuff = build.game === 'poe1' && lowerGemName === 'flame surge';
        const isFlameWallBuff =
          build.game === 'poe2' &&
          lowerGemName === 'flame wall' &&
          Boolean(
            playerDb.getEvalContext().conditions.FlameWallAddedDamage ||
              build.config.rawInputs?.flameWallAddedDamage,
          );
        if (isFlameWallBuff) {
          playerDb.setCondition('FlameWallAddedDamage', true);
          playerDb.setCondition('FlameWallInfused', Boolean(build.config.rawInputs?.flameWallInfused));
        }
        const isArcaneCloakBuff =
          build.game === 'poe1' &&
          lowerGemName === 'arcane cloak' &&
          (Boolean(
            playerDb.getEvalContext().conditions.ArcaneCloakUsedRecently ||
              build.config.activeGuardSkill === 'ArcaneCloak',
          ) ||
            (build.config.activeGuardSkill !== 'MoltenShell' &&
              build.config.activeGuardSkill !== 'Steelskin' &&
              build.config.rawInputs?.arcaneCloakUsedRecentlyCheck !== false));
        // Upstream PoB 1 ConfigOptions.lua:263: `arcaneCloakUsedRecentlyCheck` defaults to false;
        // never auto-enable `ArcaneCloakUsedRecently` unless explicitly checked in Config!
        if (isArcaneCloakBuff && build.config.rawInputs?.arcaneCloakUsedRecentlyCheck === true) {
          playerDb.setCondition('ArcaneCloakUsedRecently', true);
        }
        const explicitSigilZero = configuredSigilStages === 0;
        const isSigilOfPowerBuff =
          lowerGemName === 'sigil of power' &&
          !explicitSigilZero &&
          (build.game === 'poe2' ||
            (playerDb.getEvalContext().multipliers.SigilOfPowerStage ?? 0) > 0 ||
            configuredSigilStages === undefined);
        if (
          isSigilOfPowerBuff &&
          (hasStatSource(playerDb, 'Damage', 'MORE', 'Sigil of Power') ||
            hasStatSource(playerDb, 'LightningMin', 'BASE', 'Sigil of Power'))
        ) {
          continue;
        }
        if (
          isSigilOfPowerBuff &&
          (playerDb.getEvalContext().multipliers.SigilOfPowerStage ?? 0) <= 0
        ) {
          playerDb.setMultiplier('SigilOfPowerStage', 1);
        }
        if (isCurseOrMark) {
          const cleanCurseKey = def.name.en.replace(/[^A-Za-z]/g, '');
          if (cleanCurseKey) {
            playerDb.setCondition(`SelfCast${cleanCurseKey}`, true);
          }
        }
        const isElementalConfluxBuff =
          build.game === 'poe2' && lowerGemName === 'elemental conflux';
        const hasGlobalEffectCmod =
          build.game === 'poe2' &&
          def.category === 'active' &&
          Boolean(
            def.compiledMods?.some(
              (m) =>
                m.target === 'enemy' &&
                (m.name.endsWith('Exposure') ||
                  m.name === 'DamageTaken' ||
                  m.name === 'SelfCritChance' ||
                  m.name === 'SelfCritMultiplier'),
            ) ||
              def.compiledMods?.some(
                (m) =>
                  m.target === 'player' &&
                  (lowerGemName === 'charged staff' ||
                    lowerGemName === 'war banner' ||
                    lowerGemName === 'electrocuting arrow' ||
                    lowerGemName === 'voltaic mark' ||
                    lowerGemName === 'freezing mark' ||
                    lowerGemName === 'pain offering' ||
                    lowerGemName === 'soul offering' ||
                    lowerGemName === 'covenant of beidat' ||
                    lowerGemName === 'covenant of ghorr' ||
                    (lowerGemName === 'demon form' && Boolean(playerDb.getEvalContext().conditions.DemonForm))),
              ) ||
              def.qualityCompiledMods?.some(
                (m) => m.target === 'player' && canonicalAuraName === null && !tags.has('aura') &&
                  (lowerGemName === 'electrocuting arrow' ||
                  (def.skillTypes ?? []).some((type) => ['Meta', 'Persistent'].includes(type))),
              ) ||
              def.compiledMods?.some(
                (m) =>
                  m.target === 'minion' &&
                  (lowerGemName === 'pain offering' || lowerGemName === "covenant of k'tash"),
              ),
          );
        const skillTypes = new Set(def.skillTypes?.map(type => type.toLowerCase()));
        const isPoe1ItemSkill = build.game === 'poe1' && gemInst.fromItem;
        const isItemGuard = isPoe1ItemSkill && (tags.has('guard') || skillTypes.has('guard')) &&
          (lowerGemName !== 'arcane cloak' || isArcaneCloakBuff);
        if (isItemGuard && !lowerGemName.startsWith('vaal ')) {
          playerDb.setCondition('AffectedByNonVaalGuardSkill', true);
        }
        const isNonAuraReservationBuff =
          build.game === 'poe1' &&
          (tags.has('buff') || skillTypes.has('buff')) &&
          !tags.has('aura') && !skillTypes.has('aura') &&
          !/^aspect of the\b/i.test(lowerGemName) &&
          canonicalAuraName === null &&
          !isSmiteBuff;
        const isAura =
          !isCurseOrMark &&
          !isHerald &&
          !isGolemBuff &&
          !isStanceBuff &&
          !isSpectralTigerBuff &&
          !isApproachingFlamesBuff &&
          !isRighteousFireBuff &&
          !isBloodRageBuff &&
          !isFlameWallBuff &&
          !isArcaneCloakBuff &&
          !isSigilOfPowerBuff &&
          !isElementalConfluxBuff &&
          !isNonAuraReservationBuff &&
          !hasGlobalEffectCmod &&
          (isSmiteBuff || tags.has('aura') || (isPoe1ItemSkill && skillTypes.has('aura')) ||
            (def.manaReservationPct ?? 0) > 0 || canonicalAuraName !== null);
        const isReaperBuff = build.game === 'poe1' && Boolean(def.compiledMods?.some(isReaperMinionPenalty));
        const isGlobalBuff =
          isReaperBuff ||
          (build.game === 'poe1' &&
            (['siphoning trap', 'summon holy relic'].includes(lowerGemName) ||
              /^poe1_vaal(?:blight|cleave|reap)(?:alt[xy])?$/.test(def.id) ||
              /^vaal\s+(?:blight|cleave|reap)(?:\s+of\s+.+)?$/.test(lowerGemName))) ||
          (build.game === 'poe2' && ['mana tempest', 'mana battery', 'attrition'].includes(lowerGemName)) ||
          isItemGuard ||
          (build.game === 'poe1' && (tags.has('buff') || (isPoe1ItemSkill && skillTypes.has('buff'))) &&
            Boolean(def.compiledMods?.some(mod => mod.target === 'player'))) ||
          Boolean(def.isAuraOrBuff) ||
          isOfferingBuff ||
          (build.game === 'poe1' && lowerGemName === 'thirst for blood') ||
          isHerald ||
          isGolemBuff ||
          isStanceBuff ||
          isSpectralTigerBuff ||
          isApproachingFlamesBuff ||
          isRighteousFireBuff ||
          isBloodRageBuff ||
          isFlameWallBuff ||
          isSmiteBuff ||
          isFlameSurgeBuff ||
          isArcaneCloakBuff ||
          isSigilOfPowerBuff ||
          isElementalConfluxBuff ||
          hasGlobalEffectCmod ||
          (def.category === 'active' &&
            (isAura || isCurseOrMark || (def.spiritReservation ?? 0) > 0 || (def.manaReservationPct ?? 0) > 0));
        if (!isGlobalBuff) continue;

        const isEnemyOnlyAura = canonicalAuraName === 'Pride' ||
          (build.game === 'poe1' && lowerGemName === 'stormblast mine') ||
          Boolean(isPoe1ItemSkill && skillTypes.has('auraaffectsenemies'));
        const defForBonus =
          fromVaalGem && !tags.has('vaal')
            ? { ...def, tags: [...def.tags, 'vaal'] }
            : def;
        const gemBon = resolveGemBonuses(defForBonus, groupGemBonusDb, groupSocketedRules);
        const awakenedBonus = isAura && !isEnemyOnlyAura && !gemInst.fromItem ? groupAwakenedGenAuraLevelBonus : 0;
        const linked = poe2LinkedSupports.length > 0 ? poe2LinkedBonuses(defForBonus, gemInst) : undefined;
        const effLevel = gemInst.fromItem && (build.game === 'poe1' || isSingleLevelSkill(def))
          ? gemInst.level
          : Math.min(
              40,
              Math.max(1, gemInst.level + gemBon.levelBonus + groupEmpowerBonus + (linked?.levelBonus ?? 0) + awakenedBonus + diallaLevelBonus),
            );
        if (socketedHexOnHit && isCurseOrMark && !isMark && !gemInst.fromItem) {
          curseOnHitEntries.push({ curseName: def.name.en, level: effLevel, effectPct: 0,
            source: `Item (${group.slot}): ${slotItem.name}`, slot: group.slot });
          continue;
        }
        const buffColor = def.color === 'green' ? 'G' : def.color === 'red' ? 'R' : def.color === 'blue' ? 'B' : undefined;
        const matchingSocketQuality =
          build.game === 'poe1' &&
          (isBloodRageBuff || isOfferingBuff || isArcaneCloakBuff || isGolemBuff || isAura) &&
          buffColor &&
          ((Boolean(socketColor) && alwaysSocketColorQuality) || socketColor === buffColor)
            ? 10
            : 0;
        const effQuality = gemInst.fromItem
          ? (gemInst.quality ?? 0)
          : Math.max(0, (gemInst.quality ?? 0) + gemBon.qualityBonus + groupEnhanceQualityBonus + (linked?.qualityBonus ?? 0) + matchingSocketQuality + diallaQualityBonus);

        let extraSpiritReservation = 0;
        if (build.game === 'poe2' && poe2GroupSpiritSupportByFamily.size > 0 && def.category === 'active') {
          const canReserveSpirit =
            (gemInst.spiritReservationOverride ?? def.spiritReservation ?? 0) > 0 ||
            tags.has('persistent') ||
            tags.has('aura') ||
            tags.has('herald') ||
            tags.has('companion') ||
            Boolean(def.minionBase);
          if (canReserveSpirit) {
            const activeIsFromItem = Boolean(gemInst.fromItem || group.slot);
            for (const supEntry of poe2GroupSpiritSupportByFamily.values()) {
              if (canSupportActiveSkill(supEntry.def, def, { activeIsFromItem })) {
                extraSpiritReservation += supEntry.spiritCost;
              }
            }
          }
        }

        const candidate: CandidateAura = {
          sourceId: grantSourceId(gemInst, grant?.slot), grant,
          def,
          gemInst,
          effLevel,
          effQuality,
          enduringLegacyAuraMore: supportsBanner(def) ? legacy?.auraMore : undefined,
          canonicalAuraName,
          isAura,
          isCurseOrMark,
          isMark,
          isHerald,
          isGolemBuff,
          isStanceBuff,
          isSpectralTigerBuff,
          isApproachingFlamesBuff,
          isEnemyOnlyAura,
          groupCurseEffectInc,
          groupMarkEffectInc: isMark ? chayulaMarkEffect : 0,
          groupCurseEffectMoreMult: groupCurseEffectMoreMult * (standard && standardBonus && standardLinked
            ? ezomyteCurseMultiplier(def, standard.level + standardBonus.levelBonus + standardLinked.levelBonus,
              standard.quality + standardBonus.qualityBonus + standardLinked.qualityBonus) ?? 1 : 1),
          groupHasBonechill,
          groupBonechillColdTakenInc,
          groupSkitterbotAilmentEffectInc,
          groupHasGenerosity,
          generosityEffectPct,
          groupHasArrogance,
          arroganceEffectPct,
          arroganceResMult,
          groupHasBlessing,
          blessingName,
          blessingEffectPct,
          groupHasPrismGuardian: slotAuraInfo.reservesLifeInsteadOfMana,
          groupHasAtziriCommunion,
          localResEffPct: slotAuraInfo.localReservationEfficiencyPct,
          enlightenMult: groupEnlightenMult * (build.game === 'poe1' ? slotAuraInfo.costAndReservationMultiplier : 1),
          zeroSocketedReservation,
          extraSpiritReservation,
          slotName: group.slot,
          socketIndex: Math.min(gemIdx + 1, 8),
          isAuraCurse: groupHasBlasphemy || tags.has('aura') ||
            Boolean(standard && ezomyteCurseMultiplier(def, standard.level, standard.quality)),
          ignoresCurseLimit: groupCursesIgnoreLimit,
        };

        const family = isReaperBuff ? 'ReaperPenalty' : grant?.familyId ?? grant?.effectId ?? def.id;
        const effectType = isCurseOrMark ? 'curse' : isAura ? 'aura' : 'buff';
        if (grant?.reservationRef) chargeable.set(candidate.sourceId, candidate);
        // Mines from different instances contribute independent stacks to one cap.
        const key = JSON.stringify([build.game, effectType, family,
          def.id === 'poe1_stormblastmine' ? candidate.sourceId : undefined]);
        const compete = (winners: Map<string, CandidateAura>) => {
          const prev = winners.get(key);
          const strength = (aura: CandidateAura, qualityEffect: number) => {
            if (build.game === 'poe2' && supportsBanner(def)) {
              return isPoe2BannerActive(aura.enduringLegacyAuraMore, build.config.rawInputs?.bannerPlanted,
                playerDb.getEvalContext().conditions.BannerPlanted) ? 100 + (aura.enduringLegacyAuraMore ?? 0) : 0;
            }
            if (isCurseOrMark) return (100 + aura.groupCurseEffectInc + aura.groupMarkEffectInc + qualityEffect) * (aura.isMark ? 1 : aura.groupCurseEffectMoreMult);
            return qualityEffect + aura.arroganceEffectPct + aura.blessingEffectPct + (winners === minionWinners ? aura.generosityEffectPct : 0);
          };
          // Compare the same stat at each effective level after linked
          // support scaling. Stable socket order breaks exact ties.
          const scaled = (aura: CandidateAura) => {
            const quality = resolveAuraQuality(aura, playerDb);
            const qualityEffect = isCurseOrMark ? quality.qualCurseEffInc :
              quality.qualGolemBuffEffInc + quality.qualOfferingBuffEffInc + quality.qualArcaneCloakBuffEffInc;
            const mod = quality.rawCombinedMods?.find(m =>
              m.target === (isCurseOrMark || isEnemyOnlyAura ? 'enemy' : 'player') &&
              typeof m.value === 'number' && m.value !== 0 && m.type !== 'FLAG');
            const amount = typeof mod?.value === 'number' ? Math.abs(mod.value) : aura.effLevel;
            return amount * (strength(aura, qualityEffect) + (isCurseOrMark || (build.game === 'poe2' && supportsBanner(def)) ? 0 : 100));
          };
          if (!prev || (scaled(candidate) - scaled(prev) || candidate.effLevel - prev.effLevel ||
              candidate.effQuality - prev.effQuality) > 0) winners.set(key, candidate);
        };
        if (isAura && !isEnemyOnlyAura) {
          if (!groupHasGenerosity) compete(deduped);
          compete(minionWinners);
        } else compete(deduped);
      }
    }
  }

  // Default stance when a stance skill is enabled and neither stance is explicitly set
  if (
    build.game === 'poe1' &&
    hasAnyStanceSkill &&
    !playerDb.getEvalContext().conditions.BloodStance &&
    !playerDb.getEvalContext().conditions.SandStance
  ) {
    playerDb.setCondition('BloodStance', true);
    enemyDb.setCondition('BloodStance', true);
  }

  // Pre-Pass-1: populate Herald count (for Herald of the Hive & Purposeful Harbinger),
  // GolemBuffEffect (with PoE 3.28+ Liege of the Primordial stale-source guard),
  // Aspect of the Cat, Summon Spectral Tiger, Approaching Flames, and RF Arcane Devotion thresholds.
  for (const [key, minion] of minionWinners) {
    const player = deduped.get(key);
    if (player === minion) continue;
    minion.skipPlayer = true;
    if (player) player.skipMinion = true;
  }
  const winners = new Set([...deduped.values(), ...minionWinners.values()]);
  const allCandidates = [...winners];
  const reservationOnly = [...chargeable.values()].filter(c => !winners.has(c)).map(c => ({ ...c, reservationOnly: true }));
  if (build.game === 'poe1') {
    const golemTypes = new Set(allCandidates.filter(candidate => candidate.isGolemBuff)
      .map(candidate => normalizeName(candidate.def.name.en).replace(/ of .+$/, '')));
    const summoned = Math.min(golemTypes.size, Math.max(0, 1 + playerDb.sum('BASE', 'ActiveGolemLimit')));
    playerDb.setMultiplier('SummonedGolemTypes', summoned);
    minionDb.setMultiplier('SummonedGolemTypes', summoned);
  }
  const activeHeraldCountPre = allCandidates.filter((c) => c.isHerald).length;
  if (activeHeraldCountPre > 0) {
    playerDb.setMultiplier('Herald', activeHeraldCountPre);
    const phPerHerald = playerDb.sum('BASE', 'PurposefulHarbingerPerHerald');
    if (phPerHerald > 0) {
      selfOnlyAuraEffectPct += Math.min(40, phPerHerald * activeHeraldCountPre);
    }
  }

  const maxMana = ctx.maxMana ?? Math.round(playerDb.calcStat('Mana').total);
  const maxLife = ctx.maxLife ?? Math.round(playerDb.calcStat('Life').total);

  if (!playerDb.flag('ChaosInoculation') && (playerDb.getEvalContext().stats.LifeUnreserved ?? 0) <= 0) {
    playerDb.setStat('LifeUnreserved', Math.max(2, maxLife));
  }
  if ((playerDb.getEvalContext().stats.ManaUnreserved ?? 0) <= 0 && maxMana > 0) {
    playerDb.setStat('ManaUnreserved', maxMana);
  }
  if (build.game === 'poe1') {
    const lifeUnres = playerDb.getEvalContext().stats.LifeUnreserved ?? (playerDb.flag('ChaosInoculation') ? 1 : maxLife);
    playerDb.setCondition('StatThreshold:LifeUnreserved:2', !playerDb.flag('ChaosInoculation') && lifeUnres >= 2);
    playerDb.setCondition('StatThreshold:Mana:1', maxMana >= 1);
  }

  // Compute PoE 1 GolemBuffEffect filtering legacy ascendancyMods.ts Liege of the Primordial values on 3.28+
  const treeVerMatch = (build.tree?.treeVersion ?? '').match(/^(\d+)_(\d+)/);
  const treeMajor = treeVerMatch ? Number(treeVerMatch[1]) : 3;
  const treeMinor = treeVerMatch ? Number(treeVerMatch[2]) : 28;
  let poe1GolemBuffEffectPct = 0;
  let seenLiegeLegacy = false;
  for (const s of playerDb.calcStat('GolemBuffEffect').sources) {
    if (s.type !== 'INC' || typeof s.value !== 'number') continue;
    if (s.source === 'Ascendancy: Liege of the Primordial') {
      if (!seenLiegeLegacy) {
        seenLiegeLegacy = true;
        if (treeMajor === 3 && treeMinor === 27) poe1GolemBuffEffectPct += 50;
        else if (treeMajor < 3 || (treeMajor === 3 && treeMinor <= 26)) poe1GolemBuffEffectPct += 100;
      }
      continue;
    }
    poe1GolemBuffEffectPct += s.value;
  }

  // Aspect of the Cat & Replica Farrul's Fur Onslaught
  if (
    build.game === 'poe1' &&
    allCandidates.some((c) => c.def.name.en.trim().toLowerCase() === 'aspect of the cat')
  ) {
    const raw = build.config.rawInputs;
    const stealth = Boolean(raw?.aspectOfTheCatCatsStealth);
    const agility =
      raw?.aspectOfTheCatCatsAgility !== undefined ? Boolean(raw.aspectOfTheCatCatsAgility) : !stealth;
    playerDb.setCondition('CatsAgilityActive', agility);
    playerDb.setCondition('CatsStealthActive', stealth);
    if (
      agility &&
      hasReplicaFarrulOnslaught &&
      !hasStatSource(playerDb, 'MovementSpeed', 'INC', 'Onslaught')
    ) {
      const onslaughtEffMult = Math.max(0, 1 + playerDb.sum('INC', 'OnslaughtEffect') / 100);
      const onslaughtVal = Math.floor(20 * onslaughtEffMult + 1e-9);
      if (onslaughtVal > 0) {
        playerDb.addMod(mkMod('Speed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)", ModFlag.Attack));
        playerDb.addMod(mkMod('Speed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)", ModFlag.Spell));
        playerDb.addMod(mkMod('MovementSpeed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)"));
        playerDb.setCondition('Onslaught', true);
      }
    }
  }

  // Soul Eater (Coiling Whisper / Headhunter / config multiplierSoulEater:
  // PoE 1: +5% Attack & Cast Speed per stack, max 45;
  // PoE 2: +1% Attack, Cast, Warcry & Totem Placement Speed per stack, max 50.)
  const soulEaterInput = build.config.rawInputs?.multiplierSoulEater;
  const canHavePoe2SoulEater = build.game !== 'poe2' ||
    playerDb.flag('Condition:CanHaveSoulEater') ||
    playerDb.flag('CanHaveSoulEater') ||
    Boolean(playerDb.getEvalContext().conditions.CanHaveSoulEater);
  const rawSoulEater = !canHavePoe2SoulEater
    ? 0
    : build.game === 'poe2'
      ? Number(soulEaterInput ?? build.config.rawInputs?.SoulEater ?? 0)
      : typeof soulEaterInput === 'number' ? soulEaterInput : 0;
  if (
    rawSoulEater > 0 &&
    (build.game === 'poe1' || (Number.isFinite(rawSoulEater) && playerDb.getEvalContext().conditions.Combat !== false)) &&
    !hasStatSource(playerDb, 'Speed', 'INC', 'Soul Eater')
  ) {
    const maxStacks =
      playerDb.override('SoulEaterMax') ??
      Math.max(0, (build.game === 'poe2' ? 50 : 45) + playerDb.sum('BASE', 'SoulEaterMax'));
    const seStacks = Math.min(maxStacks, Math.floor(rawSoulEater));
    if (seStacks > 0) {
      const seSrc = `Soul Eater (${seStacks} stacks)`;
      const perStack = build.game === 'poe2' ? 1 : 5;
      playerDb.addMod(mkMod('Speed', 'INC', seStacks * perStack, seSrc, ModFlag.Attack));
      playerDb.addMod(mkMod('Speed', 'INC', seStacks * perStack, seSrc, ModFlag.Spell));
      if (build.game === 'poe2') {
        playerDb.addMod(mkMod('WarcrySpeed', 'INC', seStacks * perStack, seSrc, 0, KeywordFlag.Warcry));
        playerDb.addMod(mkMod('TotemPlacementSpeed', 'INC', seStacks, seSrc));
      }
    }
  }

  if (innervation) {
    const mods = resolveAuraLevelCompiledMods(innervation.def, innervation.level)?.filter(mod => mod.target === 'player') ?? [];
    injectCompiledGemMods(playerDb, enemyDb, minionDb, mods, 'Support Buff: Innervate', { game: 'poe1', sourceId: innervation.sourceId });
  }
  // Inject deduplicated PoE 2 Ice Bite & persistent support buffs (one highest-tier entry per family;
  // skip Ice Bite when already socketed on the main active skill group so engine.ts never double-counts it).
  if (build.game === 'poe2') {
    for (const { mod, source, sourceId } of poe2OnHitSupportBuffs.values()) {
      injectCompiledGemMods(playerDb, enemyDb, minionDb, [mod], source, { game: 'poe2', sourceId });
    }
    if (poe2IceBiteBest && !poe2IceBiteOnMain) {
      const globalSupCmods = resolveAuraLevelCompiledMods(poe2IceBiteBest.def, poe2IceBiteBest.effLevel);
      if (globalSupCmods && globalSupCmods.length > 0) {
        const pMods = globalSupCmods.filter((m) => m.target === 'player');
        if (pMods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, pMods, `Support Buff: ${poe2IceBiteBest.def.name.en}`, {
            game: 'poe2', sourceId: poe2IceBiteBest.sourceId,
          });
        }
      }
    }
    for (const best of poe2PersistentSupFamilyBest.values()) {
      const cmods = resolveAuraLevelCompiledMods(best.def, best.effLevel);
      if (cmods && cmods.length > 0) {
        const pMods = cmods.filter((m) => m.target === 'player').map(m =>
          m.type === 'FLAG' && m.value === 1 ? { ...m, value: true } : m);
        if (pMods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, pMods, `Support Buff: ${best.def.name.en}`, {
            game: 'poe2', sourceId: best.sourceId,
          });
        }
      }
    }
  }

  if (build.game === 'poe2') {
    if (playerDb.flag('Mysticism')) {
      const effect = Math.floor(15 * (1 + playerDb.sum('INC', ['BuffEffectOnSelf', 'MysticismEffect']) / 100));
      playerDb.addMod(mkMod('Damage', 'MORE', effect, 'Mysticism', ModFlag.Spell));
      playerDb.addMod(mkMod('SpellCostESInsteadOfMana', 'FLAG', true, 'Mysticism'));
    }
    // Global debuffs belong to valid active effects, once per effect across groups.
    // Decaying Hex's support alone creates no debuff; a compatible Curse must trigger it.
    const chaosDebuffs = new Set<string>();
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
        (group.slot && !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet))) continue;
      for (const { def } of enumerateGroupActiveSkills('poe2', group, id => lookupGem('poe2', id))) {
        if (def.compiledMods?.some(mod => mod.name === 'Multiplier:ChaosDebuff' && mod.target === 'enemy' && !mod.tags?.length)) {
          chaosDebuffs.add(def.id);
        }
      }
    }
    for (const id of chaosDebuffs) {
      enemyDb.addMod(mkMod('Multiplier:ChaosDebuff', 'BASE', 1, `Skill Debuff: ${id}`));
    }
    const undeadTypes = resolvePoe2PersistentUndeadMinionTypes(build.skills, build.activeWeaponSet, id => lookupGem('poe2', id));
    const undeadCount = resolvePoe2ActiveUndeadMinionCount(build.skills, build.activeWeaponSet, id => lookupGem('poe2', id));
    playerDb.setMultiplier('PersistentUndeadMinionTypes', undeadTypes);
    minionDb.setMultiplier('PersistentUndeadMinionTypes', undeadTypes);
    playerDb.setMultiplier('ActiveUndeadMinion', undeadCount);
    minionDb.setMultiplier('ActiveUndeadMinion', undeadCount);
  }

  // Summon Spectral Tiger stack count & tree/item trigger synthesis (Huntleader node 35011 / Farrul's Chase)
  if (build.game === 'poe1') {
    const hasTigerCandidate = allCandidates.some((c) => c.isSpectralTigerBuff);
    const hasTigerFromTreeOrItem =
      !hasTigerCandidate &&
      (build.tree.allocatedNodeIds.includes(35011) ||
        getActiveEquippedItemsSimple(build).some(({ item }) =>
          collectCleanItemLines(item).some((l) => /Triggers?\s+Level\s+\d+\s+Summon\s+Spectral\s+Tiger/i.test(l)),
        ));
    if (hasTigerCandidate || hasTigerFromTreeOrItem) {
      const tigerCount =
        typeof build.config.rawInputs?.multiplierSpectralTigerCount === 'number'
          ? build.config.rawInputs.multiplierSpectralTigerCount
          : 5;
      playerDb.setMultiplier('SpectralTigerCount', Math.max(0, tigerCount));
      if (hasTigerFromTreeOrItem && tigerCount > 0) {
        const tigerSrc = `Skill: Summon Spectral Tiger (${tigerCount} tigers)`;
        playerDb.addMod(mkMod('Speed', 'INC', 7 * tigerCount, tigerSrc, ModFlag.Attack));
        playerDb.addMod(mkMod('Speed', 'INC', 7 * tigerCount, tigerSrc, ModFlag.Spell));
        playerDb.addMod(mkMod('CritChance', 'INC', 25 * tigerCount, tigerSrc));
      }
    }
  }

  // Approaching Flames (Annihilation's Approach boots) -> Adrenaline
  if (
    build.game === 'poe1' &&
    allCandidates.some((c) => c.isApproachingFlamesBuff) &&
    hasAnnihilationsApproachAdrenaline &&
    !hasStatSource(playerDb, 'Damage', 'INC', 'Adrenaline')
  ) {
    const src = "Annihilation's Approach (Adrenaline)";
    playerDb.addMod(mkMod('Damage', 'INC', 100, src));
    playerDb.addMod(mkMod('Speed', 'INC', 25, src, ModFlag.Attack));
    playerDb.addMod(mkMod('Speed', 'INC', 25, src, ModFlag.Spell));
    playerDb.addMod(mkMod('MovementSpeed', 'INC', 25, src));
    playerDb.addMod(mkMod('PhysDamageReduction', 'BASE', 10, src));
    playerDb.setCondition('Adrenaline', true);
  }

  return {
    build,
    playerDb,
    minionDb,
    enemyDb,
    lookupGem,
    equipped,
    auraRestrict,
    globalBloodMagic,
    supremeEgo,
    jewelsToScan,
    perSkillEffectPct,
    perSkillEffectScannedSources,
    perSkillResEffPct,
    perSkillResEffScannedSources,
    sublimeOnlyAuraLower,
    curseOnHitEntries,
    itemExposureBase,
    baseAuraEffectPct,
    selfOnlyAuraEffectPct,
    globalManaResEff,
    globalLifeResEff,
    baseCurseEffectPct,
    baseMarkEffectPct,
    hasCombustionGroup,
    skitterbotAppliedBonechill,
    nonSkitterBonechillFound,
    nonSkitterBonechillHasChillingArea,
    nonSkitterBonechillLevel,
    nonSkitterBonechillAilmentInc,
    mainGroupHasMaim,
    secondaryGroupMaimBonus,
    hasFeedingFrenzyMinionGroup,
    skillExposureBase,
    activePacts,
    mainGroupIndex,
    allCandidates, reservationOnly,
    maxMana,
    maxLife,
    poe1GolemBuffEffectPct,
  };
}
