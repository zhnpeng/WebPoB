import { ModFlag, isShieldItemType, getCleanItemModLines, isOffHandWeaponSlot, getWeaponSlotsForSet } from '@webpob/core';
import type { Build, EquipmentSlotId, GameId, Item, Mod } from '@webpob/core';
import { getBaseItemStats, resolveBaseItemName } from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import type { ModDB } from './modDb.js';
import { parseModLines, type ParseModOptions } from './modParser.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { isPoe2LocalFlaskRecovery, poe2FlaskFitsSlot, poe2FlaskResource } from './poe2/poe2GuardAndFlasks.js';

/**
 * Extra equipment socket slots beyond standard `EquipmentSlotId`:
 * - PoE 1 Abyssal Sockets (Stygian Vise, Darkness Enthroned, Shroud of the Lightless, Bubonic Trail, etc.)
 * - PoE 2 0.5 Grafted Limbs (`Arm 1/2`, `Leg 1/2`)
 * - PoE 2 0.5 Equipment Jewel Sockets (`Gloves/Helmet/Boots/Body Armour Jewel Socket N`)
 */
export type ExtraEquipmentSlotId =
  | 'Belt Abyssal Socket 1'
  | 'Belt Abyssal Socket 2'
  | 'Body Armour Abyssal Socket 1'
  | 'Body Armour Abyssal Socket 2'
  | 'Body Armour Abyssal Socket 3'
  | 'Boots Abyssal Socket 1'
  | 'Boots Abyssal Socket 2'
  | 'Gloves Abyssal Socket 1'
  | 'Gloves Abyssal Socket 2'
  | 'Helmet Abyssal Socket 1'
  | 'Helmet Abyssal Socket 2'
  | 'Weapon 1 Abyssal Socket 1'
  | 'Weapon 1 Abyssal Socket 2'
  | 'Weapon 2 Abyssal Socket 1'
  | 'Weapon 2 Abyssal Socket 2'
  | 'Arm 1'
  | 'Arm 2'
  | 'Leg 1'
  | 'Leg 2'
  | 'Gloves Jewel Socket 1'
  | 'Helmet Jewel Socket 1'
  | 'Ring 1 Jewel Socket 1'
  | 'Ring 2 Jewel Socket 1'
  | 'Ring 3 Jewel Socket 1'
  | 'Amulet Jewel Socket 1'
  | 'Boots Jewel Socket 1'
  | 'Body Armour Jewel Socket 1'
  | 'Body Armour Jewel Socket 2';

/**
 * Complete canonical PoE 1 Utility Flask base buff table (matching official PoB1 `Data/Bases/flask.lua`),
 * plus `Progenesis` special unique entry.
 */
export const FULL_UTILITY_FLASK_BUFFS: Record<string, readonly string[]> = {
  'Granite Flask': ['+1500 to Armour'],
  'Jade Flask': ['+1500 to Evasion Rating'],
  'Quicksilver Flask': ['40% increased Movement Speed'],
  'Silver Flask': ['Onslaught'],
  'Diamond Flask': ['100% increased Global Critical Strike Chance'],
  'Amethyst Flask': ['+35% to Chaos Resistance'],
  'Ruby Flask': ['+5% to maximum Fire Resistance', '+40% to Fire Resistance'],
  'Sapphire Flask': ['+5% to maximum Cold Resistance', '+40% to Cold Resistance'],
  'Topaz Flask': ['+5% to maximum Lightning Resistance', '+40% to Lightning Resistance'],
  'Bismuth Flask': ['+35% to all Elemental Resistances'],
  'Quartz Flask': ['+10% chance to Suppress Spell Damage', 'Phasing'],
  'Sulphur Flask': ['40% increased Damage'],
  'Basalt Flask': ['20% more Armour'],
  'Stibnite Flask': ['20% more Evasion Rating'],
  'Aquamarine Flask': ['60% reduced Effect of Freeze on you'],
  'Corundum Flask': ['30% increased Stun Threshold'],
  'Gold Flask': ['+30% to Item Rarity'],
  'Iron Flask': ['+200 to Ward'],
  Progenesis: ['+35% to Chaos Resistance'],
};

const CANONICAL_UTILITY_FLASK_BASES: readonly string[] = [
  'Granite Flask',
  'Jade Flask',
  'Quicksilver Flask',
  'Silver Flask',
  'Diamond Flask',
  'Amethyst Flask',
  'Ruby Flask',
  'Sapphire Flask',
  'Topaz Flask',
  'Bismuth Flask',
  'Quartz Flask',
  'Sulphur Flask',
  'Basalt Flask',
  'Stibnite Flask',
  'Aquamarine Flask',
  'Corundum Flask',
  'Gold Flask',
  'Iron Flask',
];

const NON_UTILITY_FLASK_RE = /\b(?:Life|Mana|Hybrid)\s+Flask\b/i;

const FLASK_SLOTS: readonly EquipmentSlotId[] = [
  'Flask 1',
  'Flask 2',
  'Flask 3',
  'Flask 4',
  'Flask 5',
];

/**
 * Strip PoB XML metadata tags like `{enchant}`, `{crafted}`, `{fractured}`, `{range:0.5}`
 * and normalize localized lines to canonical English.
 */
export function cleanModLine(raw: string, game?: GameId): string {
  const stripped = raw
    .replace(/\{[^}]*\}/g, '')
    .trim();
  return game === 'poe2' && /[\u4e00-\u9fff]/.test(stripped)
    ? normalizeStatLineToPoe2En(stripped, { target: 'import', item: true }).trim()
    : normalizeStatLineToEn(stripped, game).trim();
}

/**
 * PoB-authentic integer truncation with IEEE-754 epsilon guard
 * (prevents e.g. `1.5 * 1.2 * 100 = 179.99999999999997` truncating to `179` instead of `180`).
 */
function truncPoB(n: number): number {
  return Math.trunc(n + Math.sign(n) * 1e-9);
}

/**
 * Scale only the magnitude. The tag evaluator owns divisors, conditions and limits.
 * Ring / flask deltas are differences of rounded totals. Focus scales the delta itself.
 */
export function scaleParsedMods(
  mods: readonly Mod[], multiplier: number, mode: 'full' | 'delta' | 'focus' = 'full',
): Mod[] {
  const result: Mod[] = [];
  for (const mod of mods) {
    const value = mod.value;
    if (multiplier === 1 && mode !== 'full') continue;
    if (!Number.isFinite(multiplier) || typeof value !== 'number' || !Number.isFinite(value) ||
        !['BASE', 'INC', 'MORE'].includes(mod.type) ||
        /(?:Duration|Threshold|Limit|Cap|Interval|Cooldown|Maximum|Radius|Divisor|Seconds)$/.test(mod.name) ||
        mod.name === 'GuardAbsorbRate') {
      if (mode === 'full') result.push(mod);
      continue;
    }
    const precision = HIGH_PRECISION_MODS[mod.name]?.[mod.type] ?? String(value).split('.')[1]?.length ?? 0;
    const unit = 10 ** precision;
    const total = multiplier === 1 ? value : mode === 'focus'
      ? scaleModNumericValue(mod.name, mod.type, value, multiplier - 1)
      : truncPoB(value * multiplier * unit) / unit;
    const scaled = mode === 'delta' ? Math.round((total - value) * unit) / unit : total;
    if (scaled !== 0 || mode === 'full') result.push({ ...mod, value: scaled || 0 });
  }
  return result;
}

export function parseScaledItemMods(
  lines: readonly string[], source: string, options: ParseModOptions, multiplier: number,
): Mod[] {
  return scaleParsedMods(parseModLines(lines, source, options), multiplier);
}

/**
 * Returns true if the matched numeric token at `offset` is a fixed constant
 * (divisor, interval, duration, or cap) that must NOT be scaled by effect multipliers:
 * e.g. `per 100 Accuracy`, `every 4 seconds`, `each 10 Strength`,
 * `in the past 4 seconds`, `within 3 metres`, `up to 40%`, `for 4 seconds`.
 */
function isFixedConstantToken(line: string, offset: number, matchLen: number): boolean {
  const before = line.slice(0, offset);
  const after = line.slice(offset + matchLen);
  if (/(?:\b(?:per|every|each)\s+|\b(?:in\s+the\s+(?:past|last)|within|up\s+to(?:\s+a\s+maximum\s+of)?)\s+)$/i.test(before)) {
    return true;
  }
  if (/\bfor\s+$/i.test(before) && /^\s*(?:seconds?|secs?|s\b|minutes?|mins?)/i.test(after)) {
    return true;
  }
  return false;
}

/**
 * Scales every numeric token in a modifier line by `mult` using PoB integer truncation (`Math.trunc`),
 * preserving leading `+`/`-` signs and decimal precision only when `preserveDecimals` is true.
 * Skips fixed divisor/duration/cap tokens (`per N`, `every N`, `in the past N`, `within N`, `up to N`, `for N seconds`).
 */
export function scaleModLineByMultiplier(
  line: string,
  mult: number,
  preserveDecimals = false,
): string {
  if (!Number.isFinite(mult) || Math.abs(mult - 1) < 1e-9) return line;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (match, sign: string, numStr: string, offset: number) => {
    if (isFixedConstantToken(line, offset, match.length)) {
      return match;
    }
    const raw = Number(numStr);
    const scaled = preserveDecimals
      ? truncPoB(raw * mult * 100) / 100
      : truncPoB(raw * mult);
    return `${sign}${scaled}`;
  });
}

/**
 * Matches ANY normal, magic (prefixed/suffixed), or unique flask item to its canonical
 * utility flask base name in `FULL_UTILITY_FLASK_BUFFS`.
 * Returns `null` for Life, Mana, Hybrid flasks, or non-flask items.
 */
export function resolveUtilityFlaskBaseName(item: Item): string | null {
  const baseText = (item.baseName ?? '').trim();
  const nameText = (item.name ?? '').trim();

  if (NON_UTILITY_FLASK_RE.test(baseText) || NON_UTILITY_FLASK_RE.test(nameText)) {
    return null;
  }

  const baseLower = baseText.toLowerCase();
  const nameLower = nameText.toLowerCase();

  for (const canonical of CANONICAL_UTILITY_FLASK_BASES) {
    const needle = canonical.toLowerCase();
    if (baseLower.includes(needle) || nameLower.includes(needle)) {
      return canonical;
    }
  }

  if (baseLower === 'progenesis' || nameLower === 'progenesis') {
    return 'Progenesis';
  }

  return null;
}

/**
 * Extracts local per-flask increased/reduced effect percentage from a flask's implicits & explicits
 * (e.g. Enkindling Orb `70% increased effect`, Alchemist's `25% increased effect`, or `X% reduced effect`).
 */
export function extractLocalFlaskEffectPct(item: Item, game?: GameId): number {
  let localEffect = 0;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = cleanModLine(raw, game);
    const mInc = line.match(/^(\d+)% increased effect(?: of Flask)?$/i);
    if (mInc) {
      localEffect += Number(mInc[1]);
      continue;
    }
    const mRed = line.match(/^(\d+)% reduced effect(?: of Flask)?$/i);
    if (mRed) {
      localEffect -= Number(mRed[1]);
    }
  }
  return localEffect;
}

const FLASK_META_LINE_RE =
  /^(?:\d+% (?:increased|reduced) (?:effect(?: of Flask)?$|Duration|Charge Recovery|Charges per use|Charges used)|Used when Charges reach full|Gains no Charges during Effect|Reused at the end of this Flask's effect|Use when you (?:become|take|hit|start|use)|Gain \d+ Charges? when you are Hit|\d+% chance to gain a Flask Charge|Creates (?:Consecrated|Chilled) Ground on Use|Creates a Smoke Cloud on Use|Taunts Enemies|Restores Ward on use|Consecrated Ground created by this Flask|Inflicts Mana Burn every \d+(?:\.\d+)? Seconds?|\d+(?:\.\d+)? Second Cooldown when Deactivated)/i;

const TINCTURE_LOCAL_META_LINE_RE = /^\d+% (?:increased|reduced) (?:Cooldown Recovery Rate|Mana Burn rate)$/i;

// Legacy imports may store the entire magic item name as the base name.
const POE1_TINCTURE_BASE_RE =
  /\b(?:Prismatic|Rosethorn|Ironwood|Ashbark|Borealwood|Fulgurite|Poisonberry|Blood Sap|Oakbranch|Sporebloom) Tincture\b/i;

function resolveTinctureBaseName(item: Item, game: GameId): string | undefined {
  const resolved = game === 'poe1' ? resolveBaseItemName(item.baseName, game) : undefined;
  const baseName = resolved ?? item.baseName;
  return baseName.match(POE1_TINCTURE_BASE_RE)?.[0] ??
    item.name.match(POE1_TINCTURE_BASE_RE)?.[0] ??
    (/\btincture\b/i.test(baseName) ? baseName : undefined) ??
    (/\btincture\b/i.test(item.name) ? item.name : undefined);
}

const RANGED_OR_OFFHAND_BASE_RE =
  /\b(?:bow|wand|horn|crossbow|quiver|shield|buckler|targe|bundle|focus)\b/i;

const RANGED_WEAPON_BASE_RE = /\b(?:bow|wand|crossbow)\b/i;

/**
 * Returns true if the character currently has a Melee Weapon equipped in their active weapon set
 * (excludes Bows, Wands, Crossbows, Quivers, Shields, Focuses, and Unarmed).
 */
function hasEquippedMeleeWeapon(build: Build): boolean {
  const mainSlot: EquipmentSlotId = getWeaponSlotsForSet(build.activeWeaponSet).main;
  const offSlot: EquipmentSlotId = getWeaponSlotsForSet(build.activeWeaponSet).off;
  for (const slot of [mainSlot, offSlot]) {
    const itemId = build.equipped[slot];
    if (!itemId) continue;
    const item = build.items[itemId];
    if (!item) continue;
    const baseText = (item.baseName || item.name || '').trim();
    if (!baseText || RANGED_OR_OFFHAND_BASE_RE.test(baseText) ||
      isShieldItemType(getBaseItemStats(baseText, 0, build.game)?.itemType)) continue;
    return true;
  }
  return false;
}

function hasEquippedRangedWeapon(build: Build): boolean {
  const mainSlot: EquipmentSlotId = getWeaponSlotsForSet(build.activeWeaponSet).main;
  const offSlot: EquipmentSlotId = getWeaponSlotsForSet(build.activeWeaponSet).off;
  for (const slot of [mainSlot, offSlot]) {
    const itemId = build.equipped[slot];
    if (!itemId) continue;
    const item = build.items[itemId];
    if (!item) continue;
    const baseText = (item.baseName || item.name || '').trim();
    if (RANGED_WEAPON_BASE_RE.test(baseText)) return true;
  }
  return false;
}

/**
 * Normalizes PoE 1 Tincture weapon-coating lines when a Melee Weapon is equipped
 * (or a Ranged Weapon with Warden `Seasoned Hunter` / `TinctureAppliesToRangedWeapons`).
 * In official PoB 1 (`ModFlag.WeaponMelee`), Tincture modifiers apply to ALL attacks made
 * with a coated weapon — including projectile/area sub-parts such as `Lightning Strike`
 * projectiles, `Frost Blades` projectiles, `Smite` area, and `Molten Strike` balls, as well as
 * Bleeding/Ignite/Poison inflicted by coated weapon attacks.
 * Mapping `with Melee Weapons` / `Melee Weapon ...` to Attack/Ailment scope prevents
 * `ModFlag.Melee` from falsely dropping Tincture buffs on non-melee parts or ranged weapons.
 */
function normalizeTinctureWeaponLine(line: string, tinctureWeaponEquipped: boolean): string {
  if (!tinctureWeaponEquipped) return line;
  const mDotMulti = line.match(
    /^\+(\d+(?:\.\d+)?)% to Damage over Time Multiplier with Melee Weapon Attacks$/i,
  );
  if (mDotMulti) {
    return `+${mDotMulti[1]}% to Damage over Time Multiplier with Ailments`;
  }
  const mAilmentDmg = line.match(
    /^(\d+(?:\.\d+)?)% increased Damage with (Bleeding|Ignite|Poison) from Melee Weapons$/i,
  );
  if (mAilmentDmg) {
    return `${mAilmentDmg[1]}% increased Damage with ${mAilmentDmg[2]}`;
  }
  const mChanceAil = line.match(
    /^(\d+(?:\.\d+)?)% chance to (Ignite|Poison|Bleed|Freeze|Shock) with Melee Weapons$/i,
  );
  if (mChanceAil) {
    return `${mChanceAil[1]}% chance to ${mChanceAil[2]} with Attacks`;
  }
  const mFromMeleeAtk = line.match(/^(.+)\s+from Melee Weapon Attacks$/i);
  if (mFromMeleeAtk) {
    return `${mFromMeleeAtk[1]} from Attacks`;
  }
  const mPen = line.match(/^Melee Weapon Damage Penetrates (.+)$/i);
  if (mPen) {
    return `Attack Damage Penetrates ${mPen[1]}`;
  }
  const mAtkSpd = line.match(/^(\d+(?:\.\d+)?)% increased Melee Weapon Attack Speed$/i);
  if (mAtkSpd) {
    return `${mAtkSpd[1]}% increased Attack Speed`;
  }
  const mCritMulti = line.match(/^\+(\d+(?:\.\d+)?)% to Melee Weapon Critical Strike Multiplier$/i);
  if (mCritMulti) {
    return `+${mCritMulti[1]}% to Critical Strike Multiplier with Attacks`;
  }
  const mAilmentEffect = line.match(
    /^(\d+(?:\.\d+)?)% increased Effect of (Chill|Shock|Blind|Non-Damaging Ailments) from Melee Weapons$/i,
  );
  if (mAilmentEffect) {
    return `${mAilmentEffect[1]}% increased Effect of ${mAilmentEffect[2]}`;
  }
  const mWithMeleeWeap = line.match(/^(.+)\s+with Melee Weapons$/i);
  if (mWithMeleeWeap) {
    return `${mWithMeleeWeap[1]} with Attacks`;
  }
  return line
    .replace(/^(\d+(?:\.\d+)?% increased) Melee Weapon Damage( against Enemies that are on Low Life)$/i, '$1 Attack Damage$2')
    .replace(/^Melee Weapon Hits ignore Enemy Physical Damage Reduction$/i, 'Attack Hits ignore Enemy Physical Damage Reduction')
    .replace(/^(Gain \d+ Rage on) Melee Weapon Hit$/i, '$1 Attack Hit')
    .replace(/^Melee Weapon Attacks /i, 'Attacks ');
}

/**
 * Normalizes a flask explicit/implicit buff line so `parseModLines` can parse it cleanly
 * (e.g. `19% additional Elemental Resistances during Effect` -> `+19% to all Elemental Resistances`,
 * and strips trailing `during Effect`).
 */
function normalizeFlaskBuffLine(line: string): string {
  const mAddEleRes = line.match(/^(\d+)% additional Elemental Resistances(?: during Effect)?$/i);
  if (mAddEleRes) {
    return `+${mAddEleRes[1]}% to all Elemental Resistances`;
  }
  return line.replace(/\s+during Effect$/i, '').trim();
}

export interface EvaluatedFlaskEntry {
  slot: EquipmentSlotId;
  itemName: string;
  baseName: string | null;
  autoActivatedByMageblood: boolean;
  localEffectPct: number;
  totalEffectPct: number;
  effectMult: number;
  baseBuffLines: string[];
  explicitLines: string[];
  implicitLines: string[];
}

export interface ActiveFlaskEvaluation {
  mods: Mod[];
  /** Display only. Calculation uses mods. */
  modLines: string[];
  sources: string[];
  grantsOnslaught: boolean;
  grantsConsecratedGround: boolean;
  bottledFaithBaseCrit: number;
  progenesisDelayPct: number;
  activeSlots: EquipmentSlotId[];
  perFlask: EvaluatedFlaskEntry[];
}

/**
 * Detects PoE 1 Mageblood leftmost/rightmost Magic Utility Flask auto-activation counts
 * from equipped items (typically `Belt`).
 */
function detectEquippedFlaskRules(build: Build) {
  let left = 0;
  let right = 0;
  let blocksFifthFlask = false;
  const equippedMap = build.equipped as Record<string, string | undefined>;
  for (const itemId of Object.values(equippedMap)) {
    if (!itemId) continue;
    const item = build.items[itemId];
    if (!item) continue;
    for (const raw of [...item.implicits, ...item.explicits]) {
      const line = cleanModLine(raw, build.game);
      const mLeft = line.match(
        /^Leftmost (\d+) Magic Utility Flasks constantly apply their Flask Effects to you$/i,
      );
      if (mLeft) {
        left = Math.max(left, Number(mLeft[1]));
      }
      const mRight = line.match(
        /^Rightmost (\d+) Magic Utility Flasks constantly apply their Flask Effects to you$/i,
      );
      if (mRight) {
        right = Math.max(right, Number(mRight[1]));
      }
      if (build.game === 'poe1' && /^Can['’]t use Flask in Fifth Slot$/i.test(line)) {
        blocksFifthFlask = true;
      }
    }
  }
  return { left, right, blocksFifthFlask };
}

interface FlaskActivationOptions {
  disableUtilityFlasks?: boolean;
  cannotUseLifeFlasks?: boolean;
  nonUniqueLifeFlasksConstant?: boolean;
  cannotUseFlaskInFifthSlot?: boolean;
  tinctureLimit?: number;
}

export function resolveActiveFlaskSlots(build: Build, options?: FlaskActivationOptions) {
  const { left, right, blocksFifthFlask } = detectEquippedFlaskRules(build);
  const utilityFlasksDisabled = options?.disableUtilityFlasks ||
    (build.game === 'poe1' && build.tree?.allocatedNodeIds?.includes(44903));
  const cannotUseFlaskInFifthSlot = build.game === 'poe1' &&
    (blocksFifthFlask || options?.cannotUseFlaskInFifthSlot);
  const equippedFlasks = FLASK_SLOTS.flatMap((slot) => {
    const itemId = build.equipped[slot];
    const item = itemId ? build.items[itemId] : undefined;
    if (!item) return [];
    const tinctureBase = resolveTinctureBaseName(item, build.game);
    const baseName = tinctureBase ? null : resolveUtilityFlaskBaseName(item);
    return [{ slot, item, baseName, tinctureBase }];
  });
  const usableFlasks = equippedFlasks.filter(({ slot, baseName, tinctureBase }) =>
    !(cannotUseFlaskInFifthSlot && slot === 'Flask 5' && !tinctureBase) &&
    !(utilityFlasksDisabled && baseName !== null),
  );
  const magicUtilitySlots = usableFlasks
    .filter(({ item, baseName }) => item.rarity === 'MAGIC' && baseName !== null)
    .map(({ slot }) => slot);
  const magebloodActive = new Set([
    ...magicUtilitySlots.slice(0, left),
    ...magicUtilitySlots.slice(Math.max(0, magicUtilitySlots.length - right)),
  ]);

  const activeTinctureBases = new Set<string>();
  const tinctureLimit = Math.max(1, options?.tinctureLimit ?? 1);
  const activeFlasks = usableFlasks.flatMap((entry) => {
    const { slot, item, tinctureBase } = entry;
    const autoActivatedByMageblood = magebloodActive.has(slot);
    let isActive = autoActivatedByMageblood || Boolean(build.activeFlaskSlots?.[slot]);
    if (build.game === 'poe2') {
      if (!poe2FlaskFitsSlot(build, slot, item)) return [];
      if (options?.cannotUseLifeFlasks && poe2FlaskResource(item) === 'Life') {
        if (item.rarity === 'UNIQUE' || !options.nonUniqueLifeFlasksConstant) return [];
        isActive = true;
      }
    }
    if (!isActive) return [];
    if (build.game === 'poe1' && tinctureBase) {
      const key = tinctureBase.trim().toLowerCase();
      if (activeTinctureBases.size >= tinctureLimit || activeTinctureBases.has(key)) return [];
      activeTinctureBases.add(key);
    }
    return [{ ...entry, autoActivatedByMageblood }];
  });

  return { activeFlasks, emptyFlaskSlotCount: FLASK_SLOTS.length - equippedFlasks.length };
}

/**
 * Evaluates all active PoE 1 flasks, including:
 * - PoE 1 `Mageblood` auto-activation of the leftmost (or rightmost) N Magic Utility Flasks
 *   even when `build.activeFlaskSlots[slot]` is false/unset.
 * - Full Utility Flask base buff resolution for magic/normal/unique flasks.
 * - Local per-flask effect (`Enkindling Orb`, `Alchemist's`, `reduced effect`) + `globalFlaskEffectPct`
 *   scaling on BOTH base buffs and explicit flask modifiers using PoB integer truncation.
 * - Special unique flask effects (`Silver Flask` Onslaught, `Bottled Faith` Consecrated Ground & crit,
 *   `Progenesis` 25% delayed life loss).
 */
export function evaluateActiveFlasks(
  build: Build,
  globalFlaskEffectPct = 0,
  extraOptions?: FlaskActivationOptions & {
    ironFlaskEffectPct?: number;
    magicUtilityFlaskEffectPct?: number;
    tinctureEffectPct?: number;
    magicTinctureEffectPct?: number;
    tinctureAppliesToRangedWeapons?: boolean;
    allowBonded?: boolean;
  },
  { activeFlasks } = resolveActiveFlaskSlots(build, extraOptions),
): ActiveFlaskEvaluation {
  const meleeWeaponEquipped =
    hasEquippedMeleeWeapon(build) ||
    Boolean(extraOptions?.tinctureAppliesToRangedWeapons && hasEquippedRangedWeapon(build));
  const mainGroup =
    build.skills.find((g) => g.id === build.mainSkillGroupId) ?? build.skills[0];
  const mainSkillIsVaal = Boolean(
    mainGroup?.gems.some(
      (g) => g.enabled !== false && /^poe[12]_vaal/i.test(g.gemId),
    ),
  );
  const enemyIsIgnited = Boolean(
    build.config?.rawInputs?.conditionEnemyIgnited ||
      (build.config as { enemyIgnited?: boolean } | undefined)?.enemyIgnited,
  );
  let grantedFlaskMalediction = false;

  const mods: Mod[] = [];
  const modLines: string[] = [];
  const parseOpts = { game: build.game, allowBonded: extraOptions?.allowBonded };
  const sources: string[] = [];
  const nonUniqueFlaskExplicitCands: Array<{ tpl: string; mag: number; line: string; src: string; mods: Mod[] }> = [];
  const activeSlots: EquipmentSlotId[] = [];
  const perFlask: EvaluatedFlaskEntry[] = [];
  let grantsOnslaught = false;
  let grantsConsecratedGround = false;
  let bottledFaithBaseCrit = 0;
  let progenesisDelayPct = 0;

  for (const { slot, item, tinctureBase, baseName, autoActivatedByMageblood } of activeFlasks) {
    const isTincture = Boolean(tinctureBase);
    activeSlots.push(slot);
    const localEffectPct = extractLocalFlaskEffectPct(item, build.game);
    const magicUtilityEffectPct = build.game === 'poe1' && baseName !== null && item.rarity === 'MAGIC'
      ? (extraOptions?.magicUtilityFlaskEffectPct ?? 0) : 0;
    const tinctureEffectInc = isTincture
      ? (extraOptions?.tinctureEffectPct ?? 0) +
        localEffectPct +
        (item.rarity === 'MAGIC' ? (extraOptions?.magicTinctureEffectPct ?? 0) : 0)
      : 0;
    // PoB1 CalcPerform.lua:1931-1938: Tincture quality multiplies (1 + tinctureEffectInc/100)
    // and truncates to 2 decimal places: floor((1 + effectInc/100) * (1 + quality/100) * 100) / 100
    const effectMult = isTincture
      ? Math.max(
          0,
          Math.floor(
            (1 + tinctureEffectInc / 100) * (1 + Math.max(0, item.quality) / 100) * 100 + 1e-9,
          ) / 100,
        )
      : Math.max(
          0,
          1 +
            (globalFlaskEffectPct +
              magicUtilityEffectPct +
              (baseName === 'Iron Flask' ? (extraOptions?.ironFlaskEffectPct ?? 0) : 0) +
              localEffectPct) /
              100,
        );
    const totalEffectPct = isTincture
      ? Math.round((effectMult - 1) * 100)
      : globalFlaskEffectPct +
        magicUtilityEffectPct +
        (baseName === 'Iron Flask' ? (extraOptions?.ironFlaskEffectPct ?? 0) : 0) +
        localEffectPct;
    const src = `Flask (${slot}): ${item.name}`;

    const scaledMods = (line: string, source = src) =>
      parseScaledItemMods([line], source, { ...parseOpts, slotName: slot }, effectMult);
    const addCandidate = (line: string, display: string) => {
      const parsed = scaledMods(line);
      const tpl = parsed.length ? JSON.stringify(parsed.map(buildBuffKey))
        : line.replace(/[+-]?\d+(?:\.\d+)?/g, '#').trim().toLowerCase();
      const value = parsed.find(mod => typeof mod.value === 'number')?.value;
      const mag = typeof value === 'number' ? Math.abs(value) : 1;
      nonUniqueFlaskExplicitCands.push({ tpl, mag, line: display, src, mods: parsed });
    };
    const grant = (name: string, type: 'BASE' | 'INC', value: number, source = src, target?: Mod['target']) =>
      mods.push({ name, type, value, source, flags: 0, keywordFlags: 0, ...(target && { target }) });
    const baseBuffLines: string[] = [];
    const implicitLines: string[] = [];
    const explicitLines: string[] = [];

    if (baseName) {
      if (baseName === 'Silver Flask') {
        grantsOnslaught = true;
      }
      if (baseName === 'Sulphur Flask') {
        grantsConsecratedGround = true;
      }
      const rawBuffs = FULL_UTILITY_FLASK_BUFFS[baseName] ?? [];
      for (const buffLine of rawBuffs) {
        if (/^Onslaught$/i.test(buffLine)) {
          grantsOnslaught = true;
          baseBuffLines.push(buffLine);
          // Do NOT push raw 'Onslaught' into modLines — engine.ts injects
          // scaled Onslaught via flaskEval.grantsOnslaught & silverFlask.effectMult,
          // so emitting raw 'Onslaught' here double-counted +20% Attack/Cast/Move Speed.
          continue;
        }
        if (/^Phasing$/i.test(buffLine)) {
          baseBuffLines.push(buffLine);
          modLines.push(buffLine);
          mods.push(...scaledMods(buffLine, `${src} [Base]`));
          sources.push(`${src} [Base]`);
          continue;
        }
        const scaled = scaleModLineByMultiplier(buffLine, effectMult);
        baseBuffLines.push(scaled);
        mods.push(...scaledMods(buffLine, `${src} [Base]`));
        modLines.push(scaled);
        sources.push(`${src} [Base]`);
      }
    }

    const isBottledFaith = item.name.toLowerCase().includes('bottled faith');
    const isProgenesis = item.name.toLowerCase().includes('progenesis');
    if (isBottledFaith) {
      grantsConsecratedGround = true;
    }

    // Implicits (skip meta/enchant/effect lines; detect Consecrated Ground)
    for (const raw of item.implicits) {
      const line = cleanModLine(raw, build.game);
      if (!line) continue;
      if (/Creates Consecrated Ground on Use/i.test(line)) {
        grantsConsecratedGround = true;
        continue;
      }
      if (FLASK_META_LINE_RE.test(line) || (isTincture && TINCTURE_LOCAL_META_LINE_RE.test(line)) ||
        (build.game === 'poe2' && isPoe2LocalFlaskRecovery(line)) ||
        (build.game === 'poe1' && /^\d+% (?:more|less) Duration$/i.test(line))) continue;
      const normalizedBase = normalizeFlaskBuffLine(line);
      const normalized = isTincture
        ? normalizeTinctureWeaponLine(normalizedBase, meleeWeaponEquipped)
        : normalizedBase;
      if (/^Onslaught$/i.test(normalized)) {
        grantsOnslaught = true;
        implicitLines.push(normalized);
        continue;
      }
      const scaled = scaleModLineByMultiplier(normalized, effectMult);
      implicitLines.push(scaled);
      mods.push(...scaledMods(normalized, `${src} [Implicit]`));
      modLines.push(scaled);
      sources.push(`${src} [Implicit]`);
    }

    // Explicits
    let foundProgenesisLine = false;
    for (const raw of item.explicits) {
      const line = cleanModLine(raw, build.game);
      if (!line) continue;
      if (build.game === 'poe1' && item.rarity !== 'UNIQUE' &&
          /^\d+% chance to gain a Flask Charge when you deal a Critical Strike$/i.test(line)) {
        const scaled = scaleModLineByMultiplier(line, effectMult);
        addCandidate(line, scaled);
        continue;
      }
      if (FLASK_META_LINE_RE.test(line) || (isTincture && TINCTURE_LOCAL_META_LINE_RE.test(line)) ||
        (build.game === 'poe2' && isPoe2LocalFlaskRecovery(line)) ||
        (build.game === 'poe1' && /^\d+% (?:more|less) Duration$/i.test(line))) continue;

      // Progenesis delayed life loss
      const mProg = line.match(
        /(\d+)% of Life loss from Damage taken occurs over \d+ seconds instead/i,
      );
      if (mProg) {
        foundProgenesisLine = true;
        const delayPct = truncPoB(Number(mProg[1]) * effectMult);
        progenesisDelayPct = Math.max(progenesisDelayPct, delayPct);
        const scaledProg = line.replace(mProg[1]! + '%', delayPct + '%');
        explicitLines.push(scaledProg);
        modLines.push(scaledProg);
        mods.push(...scaledMods(line));
        sources.push(src);
        continue;
      }

      // Bottled Faith flat base crit (legacy variant)
      const mBfBaseCrit = line.match(
        /^\+(\d+(?:\.\d+)?)% to Critical Strike Chance against Enemies on Consecrated Ground(?: during Effect)?$/i,
      );
      if (mBfBaseCrit) {
        grantsConsecratedGround = true;
        const scaledCrit = truncPoB(Number(mBfBaseCrit[1]) * effectMult * 100) / 100;
        bottledFaithBaseCrit += scaledCrit;
        const outLine = `+${scaledCrit}% to Critical Strike Chance`;
        grant('BaseCritChance', 'BASE', scaledCrit);
        explicitLines.push(outLine);
        modLines.push(outLine);
        sources.push(src);
        continue;
      }

      // Bottled Faith % increased crit against enemies on Consecrated Ground (current variant)
      const mBfIncCrit = line.match(
        /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground(?: during Effect)?$/i,
      );
      if (mBfIncCrit) {
        grantsConsecratedGround = true;
        const scaledVal = Math.trunc(Number(mBfIncCrit[1]) * effectMult);
        const outLine = `${scaledVal}% increased Critical Strike Chance`;
        grant('CritChance', 'INC', scaledVal);
        explicitLines.push(outLine);
        modLines.push(outLine);
        sources.push(src);
        continue;
      }

      // Bottled Faith Consecrated Ground increased damage taken (preserves DamageTakenConsecratedGround so ConsecratedGroundEffect scales it)
      const mBfDmgTaken = line.match(
        /^Consecrated Ground created during Effect applies (\d+)% increased Damage taken to Enemies$/i,
      );
      if (mBfDmgTaken) {
        grantsConsecratedGround = true;
        const scaledVal = Math.trunc(Number(mBfDmgTaken[1]) * effectMult + 1e-9);
        const outLine = `Consecrated Ground created during Effect applies ${scaledVal}% increased Damage taken to Enemies`;
        grant('DamageTakenConsecratedGround', 'INC', scaledVal, src, 'enemy');
        explicitLines.push(outLine);
        modLines.push(outLine);
        sources.push(src);
        continue;
      }

      // Cinderswallow Urn: Malediction (binary +10% enemy damage taken, unscaled by flask effect) & increased damage taken on Ignited enemies
      if (/^Enemies Ignited by you during Effect have Malediction$/i.test(line)) {
        if (enemyIsIgnited && !grantedFlaskMalediction) {
          grantedFlaskMalediction = true;
          const outLine = 'Enemies take 10% increased Damage';
          grant('EnemyDamageTaken', 'INC', 10, `${src} (Malediction)`);
          explicitLines.push(outLine);
          modLines.push(outLine);
          sources.push(`${src} (Malediction)`);
        }
        continue;
      }
      const mCinderTaken = line.match(
        /^Enemies Ignited by you during Effect take (\d+)% increased Damage$/i,
      );
      if (mCinderTaken) {
        if (enemyIsIgnited) {
          const scaledVal = Math.trunc(Number(mCinderTaken[1]) * effectMult + 1e-9);
          if (scaledVal > 0) {
            const outLine = `Enemies take ${scaledVal}% increased Damage`;
            grant('EnemyDamageTaken', 'INC', scaledVal);
            explicitLines.push(outLine);
            modLines.push(outLine);
            sources.push(src);
          }
        }
        continue;
      }

      // Soul Catcher (and Vaal-scoped flask buffs): scale by effectMult and emit when main active skill is a Vaal skill
      const mVaalFlaskCrit = line.match(
        /^(\d+)% increased Critical Strike Chance with Vaal Skills(?: during Effect)?$/i,
      );
      if (mVaalFlaskCrit) {
        if (mainSkillIsVaal) {
          const scaledVal = Math.trunc(Number(mVaalFlaskCrit[1]) * effectMult + 1e-9);
          if (scaledVal > 0) {
            const outLine = `${scaledVal}% increased Critical Strike Chance`;
            grant('CritChance', 'INC', scaledVal);
            explicitLines.push(outLine);
            modLines.push(outLine);
            sources.push(src);
          }
        }
        continue;
      }
      const mVaalFlaskDmg = line.match(
        /^(\d+)% increased Damage with Vaal Skills(?: during Effect)?$/i,
      );
      if (mVaalFlaskDmg) {
        if (mainSkillIsVaal) {
          const scaledVal = Math.trunc(Number(mVaalFlaskDmg[1]) * effectMult + 1e-9);
          if (scaledVal > 0) {
            const outLine = `${scaledVal}% increased Damage`;
            grant('Damage', 'INC', scaledVal);
            explicitLines.push(outLine);
            modLines.push(outLine);
            sources.push(src);
          }
        }
        continue;
      }

      const normalizedBase = normalizeFlaskBuffLine(line);
      const normalized = isTincture
        ? normalizeTinctureWeaponLine(normalizedBase, meleeWeaponEquipped)
        : normalizedBase;
      if (/^Onslaught$/i.test(normalized)) {
        grantsOnslaught = true;
        explicitLines.push(normalized);
        continue;
      }
      if (/Onslaught/i.test(line) && !/Effect of Onslaught/i.test(line)) {
        grantsOnslaught = true;
      }

      const scaled = scaleModLineByMultiplier(normalized, effectMult);
      explicitLines.push(scaled);
      if (!isTincture && item.rarity !== 'UNIQUE') {
        addCandidate(normalized, scaled);
      } else {
        mods.push(...scaledMods(normalized));
        modLines.push(scaled);
        sources.push(src);
      }
    }

    if (isProgenesis && !foundProgenesisLine) {
      const delayPct = truncPoB(25 * effectMult);
      progenesisDelayPct = Math.max(progenesisDelayPct, delayPct);
      const line = delayPct + '% of Life loss from Damage taken occurs over 4 seconds instead';
      baseBuffLines.push(line);
      mods.push(...scaledMods('25% of Life loss from Damage taken occurs over 4 seconds instead'));
      modLines.push(line);
      sources.push(src);
    }

    perFlask.push({
      slot,
      itemName: item.name,
      baseName,
      autoActivatedByMageblood,
      localEffectPct,
      totalEffectPct,
      effectMult,
      baseBuffLines,
      explicitLines,
      implicitLines,
    });
  }

  // CalcPerform groups non-unique flask buffs by the complete modifier list.
  // Different buff lists can share a stat without becoming the same buff.
  if (nonUniqueFlaskExplicitCands.length > 0) {
    const buffKeys = new Map<string, string>();
    if (build.game === 'poe1') {
      for (const cand of nonUniqueFlaskExplicitCands) {
        buffKeys.set(cand.src, nonUniqueFlaskExplicitCands.filter(other => other.src === cand.src)
          .map(other => other.tpl).sort().join('|'));
      }
    }
    const bestByTpl = new Map<string, typeof nonUniqueFlaskExplicitCands[number]>();
    for (const cand of nonUniqueFlaskExplicitCands) {
      const key = `${buffKeys.get(cand.src) ?? ''}|${cand.tpl}`;
      const prev = bestByTpl.get(key);
      if (!prev || cand.mag > prev.mag) {
        bestByTpl.set(key, cand);
      }
    }
    for (const best of bestByTpl.values()) {
      mods.push(...best.mods);
      modLines.push(best.line);
      sources.push(best.src);
    }
  }

  return {
    mods,
    modLines,
    sources,
    grantsOnslaught,
    grantsConsecratedGround,
    bottledFaithBaseCrit,
    progenesisDelayPct,
    activeSlots,
    perFlask,
  };
}

/**
 * Canonical PoE 2 Charm base buff definitions (upstream PoB2 `Data/Bases/flask.lua` + `CalcPerform.lua:1998-2075`).
 */
export const POE2_CHARM_BASE_BUFFS: Record<string, readonly string[]> = {
  'Thawing Charm': ['Immune to Freeze'],
  'Staunching Charm': ['You are Immune to Bleeding'],
  'Antidote Charm': ['Immune to Poison'],
  'Dousing Charm': ['Immune to Ignite'],
  'Grounding Charm': ['Immune to Shock'],
  'Stone Charm': ['Cannot be Stunned'],
  'Silver Charm': ['Your speed is unaffected by Slows'],
  'Ruby Charm': ['+25% to Fire Resistance'],
  'Sapphire Charm': ['+25% to Cold Resistance'],
  'Topaz Charm': ['+25% to Lightning Resistance'],
  'Amethyst Charm': ['+18% to Chaos Resistance'],
  'Golden Charm': ['15% increased Rarity of Items found'],
  'Cleansing Charm': ['Immune to Curses'],
  'Warding Charm': ['Immune to Curses'],
};

const POE2_CHARM_IMMUNITY_FLAGS: Readonly<Record<string, string>> = {
  'immune to freeze': 'FreezeImmune',
  'you are immune to bleeding': 'BleedImmune',
  'immune to bleeding': 'BleedImmune',
  'immune to poison': 'PoisonImmune',
  'immune to ignite': 'IgniteImmune',
  'immune to shock': 'ShockImmune',
  'cannot be stunned': 'StunImmune',
  'your speed is unaffected by slows': 'UnaffectedBySlows',
  'immune to curses': 'CurseImmune',
};

const CANONICAL_POE2_CHARM_BASES: readonly string[] = Object.keys(POE2_CHARM_BASE_BUFFS);

const CHARM_SLOTS: readonly EquipmentSlotId[] = [
  'Charm 1',
  'Charm 2',
  'Charm 3',
  'Charm 4',
  'Charm 5',
  'Charm 6',
];

/** Equipped charms can grant Wildwood bonuses even while their buffs are off. */
export function collectEquippedPoe2Charms(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  if (build.game !== 'poe2') return [];
  const equipped = [];
  const seen = new Set<string>();
  for (const slot of CHARM_SLOTS) {
    const id = build.equipped[slot];
    const item = id && build.items[id];
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      equipped.push({ slot, item });
    }
  }
  return equipped;
}

const CHARM_META_LINE_RE =
  /^(?:(?:\d+(?:\.\d+)?)% (?:increased|reduced) (?:effect(?: of Charm)?|Charm effect|Duration|Charges? gained|Charges? per use|Charges? used|Charge Recovery)|Used when |Triggered when |Gains? \d+(?:\.\d+)? Charges? per second|\+\d+ to Maximum Charges?|Has \d+ Charges?|Lasts \d|Consumes \d|Requires Level|Corrupted$|Mirrored$|Unidentified$)/i;

/**
 * Resolves a PoE 2 Charm item to its canonical base name in `POE2_CHARM_BASE_BUFFS`.
 */
export function resolvePoe2CharmBaseName(item: Item): string | null {
  const baseLower = (item.baseName ?? '').trim().toLowerCase();
  const nameLower = (item.name ?? '').trim().toLowerCase();
  for (const canonical of CANONICAL_POE2_CHARM_BASES) {
    const needle = canonical.toLowerCase();
    if (baseLower.includes(needle) || nameLower.includes(needle)) {
      return canonical;
    }
  }
  return null;
}

/**
 * Extracts local per-charm increased/reduced effect percentage from a charm's implicits & explicits.
 */
export function extractLocalCharmEffectPct(item: Item): number {
  let localEffect = 0;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = cleanModLine(raw, 'poe2');
    const mInc = line.match(/^(\d+)% increased (?:effect(?: of Charm)?|Charm effect)$/i);
    if (mInc) {
      localEffect += Number(mInc[1]);
      continue;
    }
    const mRed = line.match(/^(\d+)% reduced (?:effect(?: of Charm)?|Charm effect)$/i);
    if (mRed) {
      localEffect -= Number(mRed[1]);
    }
  }
  return localEffect;
}

export interface EvaluatedCharmEntry {
  slot: EquipmentSlotId;
  itemName: string;
  baseName: string | null;
  localEffectPct: number;
  totalEffectPct: number;
  effectMult: number;
}

export interface ActiveCharmEvaluation {
  mods: Mod[];
  activeSlots: EquipmentSlotId[];
  usingCharm: boolean;
  usingCharmNames: string[];
  grantsOnslaught: boolean;
  grantsConsecratedGround: boolean;
  perCharm: EvaluatedCharmEntry[];
}

function scaleCharmParsedMod(mod: Mod, effectMult: number): Mod | null {
  if (
    typeof mod.value !== 'number' ||
    !Number.isFinite(mod.value) ||
    (mod.type !== 'BASE' && mod.type !== 'INC' && mod.type !== 'MORE' && mod.type !== 'MAX')
  ) {
    return mod;
  }
  // Guard absorption rate (100% of Hit Damage) is fixed; only GuardAbsorbLimit scales with charm effect.
  if (mod.name === 'GuardAbsorbRate') {
    return mod;
  }
  if (Math.abs(effectMult - 1) <= 1e-9) {
    return mod;
  }
  const scaled = scaleModNumericValue(mod.name, mod.type, mod.value, effectMult);
  if (scaled === 0) return null;
  return { ...mod, value: scaled };
}

function buildBuffKey(mod: Mod): string {
  return `${mod.name}|${mod.type}|${mod.flags}|${mod.keywordFlags}|${mod.target ?? ''}|${mod.omniDiv ?? ''}|${JSON.stringify(mod.tags ?? [])}`;
}

/**
 * Evaluates active PoE 2 Charms (`Charm 1`..`Charm 6`) up to `charmLimit`,
 * matching upstream PoB2 `CalcPerform.lua:1998-2075`:
 * - Applies canonical charm base buffs + non-meta implicit/explicit mods.
 * - Scales numeric modifiers by `1 + (globalCharmEffectPct + localEffectPct + magicCharmEffectPct) / 100`.
 * - Deduplicates base buffs by charm base name (highest effect wins) and explicit/implicit buffs
 *   by unique name (for `UNIQUE` charms) or modifier key (keeping highest magnitude).
 * - Emits `UsingCharm` & `Using<CharmBase>` conditions.
 */
export function evaluateActiveCharms(
  build: Build,
  charmLimit: number,
  globalCharmEffectPct: number,
  magicCharmEffectPct = 0,
): ActiveCharmEvaluation {
  const mods: Mod[] = [];
  const activeSlots: EquipmentSlotId[] = [];
  const usingCharmNameSet = new Set<string>();
  const perCharm: EvaluatedCharmEntry[] = [];
  let grantsOnslaught = false;
  let grantsConsecratedGround = false;

  if (build.game !== 'poe2' || charmLimit <= 0) {
    return {
      mods,
      activeSlots,
      usingCharm: false,
      usingCharmNames: [],
      grantsOnslaught,
      grantsConsecratedGround,
      perCharm,
    };
  }

  const bestBaseByCanonical = new Map<string, { effectMult: number; src: string; lines: readonly string[] }>();
  const bestUniqueByName = new Map<string, { effectMult: number; mods: Mod[] }>();
  const bestNonUniqueByKey = new Map<string, { mag: number; mod: Mod }>();

  for (const { slot, item } of collectEquippedPoe2Charms(build)) {
    const slotNumber = Number(slot.replace(/^Charm\s+/i, ''));
    if (Number.isFinite(slotNumber) && slotNumber > charmLimit) continue;
    if (activeSlots.length >= charmLimit) break;
    if (!build.activeFlaskSlots?.[slot]) continue;

    const baseName = resolvePoe2CharmBaseName(item);
    const localEffectPct = extractLocalCharmEffectPct(item);
    const isMagic = item.rarity === 'MAGIC';
    const totalEffectPct = globalCharmEffectPct + localEffectPct + (isMagic ? magicCharmEffectPct : 0);
    const effectMult = Math.max(0, 1 + totalEffectPct / 100);
    const src = `Charm (${slot}): ${item.name}`;

    activeSlots.push(slot);
    perCharm.push({
      slot,
      itemName: item.name,
      baseName,
      localEffectPct,
      totalEffectPct,
      effectMult,
    });
    const canonicalBaseBuffLines = new Set<string>();
    if (baseName) {
      usingCharmNameSet.add(baseName.replace(/\s+/g, ''));
      const canonicalBuffs = POE2_CHARM_BASE_BUFFS[baseName];
      if (canonicalBuffs) {
        for (const cb of canonicalBuffs) {
          canonicalBaseBuffLines.add(normalizeFlaskBuffLine(cleanModLine(cb, build.game)).toLowerCase());
        }
        const prev = bestBaseByCanonical.get(baseName);
        if (!prev || effectMult > prev.effectMult) {
          bestBaseByCanonical.set(baseName, { effectMult, src, lines: canonicalBuffs });
        }
      }
    }

    const itemMods: Mod[] = [];
    const charmModSources: Array<{ raw: string; isImplicit: boolean }> = [
      ...item.implicits.map((raw) => ({ raw, isImplicit: true })),
      ...item.explicits.map((raw) => ({ raw, isImplicit: false })),
    ];
    for (const { raw, isImplicit } of charmModSources) {
      const cleaned = cleanModLine(raw, build.game);
      if (!cleaned || CHARM_META_LINE_RE.test(cleaned)) continue;
      if (/\b(?:grants\s+)?onslaught\b/i.test(cleaned)) {
        grantsOnslaught = true;
        continue;
      }
      if (/\bcreates?\s+consecrated\s+ground\b/i.test(cleaned)) {
        grantsConsecratedGround = true;
        continue;
      }
      const normalized = normalizeFlaskBuffLine(cleaned);
      // Skip canonical base buff lines already duplicated into `item.implicits` (e.g. GGG `utilityMods`
      // or clipboard paste), since `bestBaseByCanonical` owns emitting and deduplicating them.
      if (isImplicit && canonicalBaseBuffLines.has(normalized.toLowerCase())) {
        continue;
      }
      const parsed = parseModLines([normalized], src, { game: build.game });
      const immuneFlag = POE2_CHARM_IMMUNITY_FLAGS[normalized.toLowerCase()];
      if (immuneFlag && !parsed.some((m) => m.name === immuneFlag && m.type === 'FLAG')) {
        itemMods.push({
          name: immuneFlag,
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
      }
      for (const m of parsed) {
        const scaled = scaleCharmParsedMod(m, effectMult);
        if (scaled) itemMods.push(scaled);
      }
    }

    if (item.rarity === 'UNIQUE') {
      const uKey = item.name.trim().toLowerCase();
      const prev = bestUniqueByName.get(uKey);
      if (!prev || effectMult > prev.effectMult) {
        bestUniqueByName.set(uKey, { effectMult, mods: itemMods });
      }
    } else {
      for (const m of itemMods) {
        const key = buildBuffKey(m);
        const mag = typeof m.value === 'number' ? Math.abs(m.value) : 1;
        const prev = bestNonUniqueByKey.get(key);
        if (!prev || mag > prev.mag) {
          bestNonUniqueByKey.set(key, { mag, mod: m });
        }
      }
    }
  }

  // Emit deduplicated canonical base buffs (highest effectMult per charm base)
  for (const { effectMult, src, lines } of bestBaseByCanonical.values()) {
    for (const line of lines) {
      const parsed = parseModLines([line], src, { game: build.game });
      const immuneFlag = POE2_CHARM_IMMUNITY_FLAGS[line.toLowerCase()];
      if (immuneFlag && !parsed.some((m) => m.name === immuneFlag && m.type === 'FLAG')) {
        mods.push({
          name: immuneFlag,
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
      }
      for (const m of parsed) {
        const scaled = scaleCharmParsedMod(m, effectMult);
        if (scaled) mods.push(scaled);
      }
    }
  }
  for (const { mods: uniqueMods } of bestUniqueByName.values()) {
    mods.push(...uniqueMods);
  }
  for (const { mod } of bestNonUniqueByKey.values()) {
    mods.push(mod);
  }

  return {
    mods,
    activeSlots,
    usingCharm: activeSlots.length > 0,
    usingCharmNames: [...usingCharmNameSet],
    grantsOnslaught,
    grantsConsecratedGround,
    perCharm,
  };
}

/**
 * Official PoE 2 `Mageblood` Legacy base stat definitions (verified against upstream PoB2 `CalcPerform.lua`).
 */
interface Poe2LegacyEffect {
  stat: string;
  type: 'BASE' | 'INC';
  template: (val: number) => string;
  baseValue: number;
}

const POE2_MAGEBLOOD_LEGACIES: Record<string, readonly Poe2LegacyEffect[]> = {
  amethyst: [{ stat: 'ChaosResist', type: 'BASE', template: (v) => `+${v}% to Chaos Resistance`, baseValue: 45 }],
  basalt: [{ stat: 'Armour', type: 'INC', template: (v) => `${v}% increased Armour`, baseValue: 150 }],
  bismuth: [{ stat: 'ElementalResist', type: 'BASE', template: (v) => `+${v}% to all Elemental Resistances`, baseValue: 45 }],
  diamond: [{ stat: 'CritChance', type: 'INC', template: (v) => `${v}% increased Global Critical Hit Chance`, baseValue: 75 }],
  gold: [{ stat: 'LootRarity', type: 'INC', template: (v) => `${v}% increased Rarity of Items found`, baseValue: 45 }],
  granite: [{ stat: 'Armour', type: 'BASE', template: (v) => `+${v} to Armour`, baseValue: 2000 }],
  jade: [{ stat: 'Evasion', type: 'BASE', template: (v) => `+${v} to Evasion Rating`, baseValue: 2000 }],
  quicksilver: [{ stat: 'MovementSpeed', type: 'INC', template: (v) => `${v}% increased Movement Speed`, baseValue: 30 }],
  ruby: [
    { stat: 'FireResist', type: 'BASE', template: (v) => `+${v}% to Fire Resistance`, baseValue: 60 },
    { stat: 'FireResistMax', type: 'BASE', template: (v) => `+${v}% to maximum Fire Resistance`, baseValue: 5 },
  ],
  sapphire: [
    { stat: 'ColdResist', type: 'BASE', template: (v) => `+${v}% to Cold Resistance`, baseValue: 60 },
    { stat: 'ColdResistMax', type: 'BASE', template: (v) => `+${v}% to maximum Cold Resistance`, baseValue: 5 },
  ],
  silver: [{ stat: 'Speed', type: 'INC', template: (v) => `${v}% increased Attack and Cast Speed`, baseValue: 30 }],
  stibnite: [{ stat: 'Evasion', type: 'INC', template: (v) => `${v}% increased Evasion Rating`, baseValue: 150 }],
  sulphur: [{ stat: 'Damage', type: 'INC', template: (v) => `${v}% increased Damage`, baseValue: 60 }],
  topaz: [
    { stat: 'LightningResist', type: 'BASE', template: (v) => `+${v}% to Lightning Resistance`, baseValue: 60 },
    { stat: 'LightningResistMax', type: 'BASE', template: (v) => `+${v}% to maximum Lightning Resistance`, baseValue: 5 },
  ],
};

/**
 * Evaluates PoE 2 `Mageblood` `Legacy of <Type>` explicit modifiers and scales them by
 * `All Mage's Legacies have (N)% increased effect [per duplicate Mage's Legacy you have]`.
 *
 * Matches official PoB2 `CalcPerform.lua`:
 * - Counts occurrences of each distinct Legacy on the item.
 * - `totalDuplicates = sum(Math.max(0, count - 1))`.
 * - When `per duplicate` is present: `effectMult = 1 + totalDuplicates * (effPct / 100)`.
 * - When flat `All Mage's Legacies have N% increased effect` (without `per duplicate`) is present:
 *   `effectMult = 1 + effPct / 100`.
 * - Each distinct Legacy applies once with `Math.floor(baseValue * effectMult)`.
 */
function scaledLegacies(item: Item): Array<{ def: Poe2LegacyEffect; value: number }> {
  const legacyCounts = new Map<string, number>();
  let perDuplicateEffectPct = 0;
  let flatEffectPct = 0;

  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = cleanModLine(raw, 'poe2');
    if (!line) continue;

    const mLegacy = line.match(
      /^Legacy of (Amethyst|Basalt|Bismuth|Diamond|Gold|Granite|Jade|Quicksilver|Ruby|Sapphire|Silver|Stibnite|Sulphur|Topaz)$/i,
    );
    if (mLegacy) {
      const key = mLegacy[1]!.toLowerCase();
      legacyCounts.set(key, (legacyCounts.get(key) ?? 0) + 1);
      continue;
    }

    const mPerDupe = line.match(
      /^All Mage's Legacies have (\d+)% increased effect per duplicate Mage's Legacy you have$/i,
    );
    if (mPerDupe) {
      perDuplicateEffectPct += Number(mPerDupe[1]);
      continue;
    }

    const mFlat = line.match(/^All Mage's Legacies have (\d+)% increased effect$/i);
    if (mFlat) {
      flatEffectPct += Number(mFlat[1]);
    }
  }

  if (legacyCounts.size === 0) return [];

  let totalDuplicates = 0;
  for (const stacks of legacyCounts.values()) {
    if (stacks > 1) {
      totalDuplicates += stacks - 1;
    }
  }

  const effectMult =
    1 + (totalDuplicates * perDuplicateEffectPct + flatEffectPct) / 100;

  const out: Array<{ def: Poe2LegacyEffect; value: number }> = [];
  for (const key of legacyCounts.keys()) {
    const defs = POE2_MAGEBLOOD_LEGACIES[key];
    if (!defs) continue;
    for (const def of defs) {
      const scaled = Math.floor(def.baseValue * effectMult + 1e-9);
      out.push({ def, value: scaled });
    }
  }

  return out;
}

export function evaluatePoe2MagebloodLegacies(item: Item): string[] {
  return scaledLegacies(item).map(({ def, value }) => def.template(value));
}

export function poe2MagebloodLegacyMods(item: Item, source: string): Mod[] {
  return scaledLegacies(item).flatMap(({ def, value }) => {
    const grant = (name: string, flags = 0): Mod =>
      ({ name, type: def.type, value, flags, keywordFlags: 0, source });
    if (def.stat === 'Speed') return [grant('Speed', ModFlag.Attack), grant('Speed', ModFlag.Spell)];
    if (def.stat === 'ElementalResist') return ['Fire', 'Cold', 'Lightning'].map(el => grant(el + 'Resist'));
    return [grant(def.stat)];
  });
}

const ABYSSAL_SOCKET_RE =
  /^(Belt|Body Armour|Boots|Gloves|Helmet|Weapon 1|Weapon 2|Weapon 1 Swap|Weapon 2 Swap|Weapon 1 Set 3|Weapon 2 Set 3) Abyssal Socket (\d+)$/i;
const GRAFTED_LIMB_RE = /^(Arm|Leg) (\d+)$/i;
const EQUIP_JEWEL_SOCKET_RE =
  /^(Gloves|Helmet|Boots|Body Armour|Belt|Ring [123]|Amulet|Weapon 1|Weapon 2|Weapon 1 Swap|Weapon 2 Swap|Weapon 1 Set 3|Weapon 2 Set 3) Jewel Socket (\d+)$/i;

function acceptsPoe2SocketJewel(parentLines: readonly string[], baseName: string): boolean {
  for (const raw of parentLines) {
    const line = /[\u3400-\u9fff]/.test(raw) ? normalizeStatLineToPoe2En(raw, { item: true }) : raw;
    const required = line.match(/^You can only Socket (Sapphire|Ruby|Emerald|Diamond|Time-Lost)(?: Jewels)? in this item$/i)?.[1];
    if (!required) continue;
    const base = (resolveBaseItemName(baseName, 'poe2', 'Jewel') ?? baseName).trim().toLowerCase();
    // The equipment inspector treats Time-Lost jewels as their underlying colour.
    if (required.toLowerCase() === 'time-lost') return base.startsWith('time-lost ');
    return base.replace(/^time-lost /, '') === required.toLowerCase();
  }
  return true;
}

/**
 * Extracts `(\d+)% increased Effect of Socketed (?:Abyss(?:al)? Jewels|Jewels|Items)` from a parent item
 * (e.g. `Darkness Enthroned` belt in PoE 1 & PoE 2).
 */
function extractSocketedAbyssalJewelEffectPct(item: Item | undefined, game: GameId): number {
  if (!item) return 0;
  let pct = 0;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = cleanModLine(raw, game);
    const m = line.match(
      /^(\d+)% increased Effect of Socketed (?:Abyss(?:al)? Jewels|Jewels|Items)$/i,
    );
    if (m) {
      pct += Number(m[1]);
    }
  }
  return pct;
}

export interface ExtraSocketedEquipmentEntry {
  slot: string;
  item: Item;
  effectMult: number;
  /** Equipment slot that must be active for the socketed jewel to apply. */
  parentSlot?: string;
}

/**
 * Collects all extra socketed equipment entries outside standard `ruleset.equipmentSlots`:
 * 1. PoE 1 Abyssal Sockets (`Belt/Body Armour/Boots/Gloves/Helmet/Weapon 1/Weapon 2 Abyssal Socket N`),
 *    scaling Belt Abyssal Socket jewels by `Darkness Enthroned`'s `increased Effect of Socketed Abyss(al) Jewels`
 *    (and any similar parent item abyssal jewel effect bonus).
 * 2. PoE 2 0.5 Grafted Limbs (`Arm 1`, `Arm 2`, `Leg 1`, `Leg 2`).
 * 3. PoE 2 0.5 Equipment Jewel Sockets (`Gloves/Helmet/Boots/Body Armour Jewel Socket N`).
 */
export function collectExtraSocketedEquipment(build: Build): ExtraSocketedEquipmentEntry[] {
  const equippedMap = build.equipped as Record<string, string | undefined>;
  const result: ExtraSocketedEquipmentEntry[] = [];

  for (const [slot, itemId] of Object.entries(equippedMap)) {
    if (!itemId) continue;
    const item = build.items[itemId];
    if (!item) continue;

    // 1. PoE 1 Abyssal Sockets
    const mAbyss = slot.match(ABYSSAL_SOCKET_RE);
    if (mAbyss) {
      const parentSlot = mAbyss[1]!;
      const socketIdx = Number(mAbyss[2]);
      const parentId = equippedMap[parentSlot];
      const parentItem = parentId ? build.items[parentId] : undefined;
      if (!parentItem) continue;
      const socketACount = parentItem.sockets
        ? (parentItem.sockets.match(/A/gi) ?? []).length
        : 0;
      let modAbyssCount = 0;
      for (const raw of [...parentItem.implicits, ...parentItem.explicits]) {
        const mHas = raw.replace(/\{[^}]*\}/g, '').match(/Has (\d+) Abyssal Sockets?/i);
        if (mHas) modAbyssCount += Number(mHas[1]) || 0;
      }
      const baseLower = parentItem.baseName.trim().toLowerCase();
      const nameLower = parentItem.name.trim().toLowerCase();
      const knownAbyssCount =
        nameLower === 'darkness enthroned'
          ? 2
          : baseLower === 'stygian vise'
            ? 1
            : 0;
      const abyssCount = Math.max(socketACount, modAbyssCount, knownAbyssCount);
      if (socketIdx > abyssCount) continue;
      const effectPct = extractSocketedAbyssalJewelEffectPct(parentItem, build.game);
      const effectMult = 1 + effectPct / 100;
      result.push({ slot, item, effectMult, parentSlot });
      continue;
    }

    // 2. PoE 2 0.5 Grafted Limbs (Arm 1/2, Leg 1/2)
    if (build.game === 'poe2' && GRAFTED_LIMB_RE.test(slot)) {
      result.push({ slot, item, effectMult: 1 });
      continue;
    }

    // 3. PoE 2 0.5 Equipment Jewel Sockets (Gloves/Belt/Boots/Helmet Jewel Socket 1, etc.)
    const mEquipJewel = slot.match(EQUIP_JEWEL_SOCKET_RE);
    if (mEquipJewel) {
      const parentSlot = mEquipJewel[1]!;
      const socketIdx = Number(mEquipJewel[2]);
      const parentId = equippedMap[parentSlot];
      const parentItem = parentId ? build.items[parentId] : undefined;
      if (/^(?:Ring [123]|Amulet)$/i.test(parentSlot) && (build.game !== 'poe2' || !parentItem)) continue;
      if (parentItem) {
        const socketStr =
          parentItem.sockets?.trim() ||
          parentItem.rawText?.match(/^(?:Sockets|插槽)[:：][ \t]*(.+)$/im)?.[1] ||
          '';
        const cleanLines = getCleanItemModLines(parentItem);
        if (build.game === 'poe2' && !acceptsPoe2SocketJewel(cleanLines, item.baseName)) continue;
        const hasExplicitAugmentOverride = cleanLines.some(line =>
          /(?:^Has \d+ Augment Sockets?$|^Destroys all Augment Sockets\b)/i.test(line));
        let modJewelCount = 0;
        for (const line of cleanLines) {
          const match = line.match(/^Has\s+(\d+)\s+Jewel\s+Sockets?$/i);
          if (match) {
            modJewelCount += Number(match[1]);
            continue;
          }
          if (/^Destroys all Augment Sockets on (?:the|this) item to create a Jewel Socket$/i.test(line)) {
            modJewelCount = Math.max(modJewelCount, 1);
          }
        }
        const explicitJ = (socketStr.match(/J/gi) ?? []).length;
        const jewelSocketCount = Math.max(
          explicitJ,
          modJewelCount,
          parentItem.jewelSocketCount ?? (socketStr.trim() || hasExplicitAugmentOverride
            ? 0
            : getBaseItemStats(parentItem.baseName, 0, build.game, parentItem)?.jewelSocketLimit ?? 0),
        );
        if (socketIdx > jewelSocketCount) continue;
      }
      const effectPct = extractSocketedAbyssalJewelEffectPct(parentItem, build.game);
      const effectMult = 1 + effectPct / 100;
      result.push({ slot, item, effectMult, parentSlot });
    }
  }

  return result;
}

/**
 * Heuristic classifier for PoE ring/amulet/item explicit affix lines as Suffix vs Prefix
 * (used for `Cogwork Ring`, `Helical Ring`, `Simplex Amulet`, and `increased Suffix/Prefix Modifier magnitudes`).
 */
const SUFFIX_MOD_PATTERNS: readonly RegExp[] = [
  /to (?:Fire|Cold|Lightning|Chaos|all Elemental) Resistance/i,
  /to (?:Fire|Cold|Lightning) and (?:Fire|Cold|Lightning|Chaos) Resistance/i,
  /to (?:Strength|Dexterity|Intelligence|all Attributes)/i,
  /to (?:Strength|Dexterity) and (?:Dexterity|Intelligence)/i,
  /increased (?:Attack|Cast|Attack and Cast) Speed/i,
  /Critical Strike (?:Chance|Multiplier)/i,
  /Critical (?:Hit Chance|Damage Bonus)/i,
  /to Accuracy Rating/i,
  /Regenerate .* (?:Life|Mana) per second/i,
  /increased Mana Regeneration Rate/i,
  /chance to Suppress Spell Damage/i,
  /increased Stun and Block Recovery/i,
  /increased Light Radius/i,
  /increased Rarity of Items found/i,
  /Damage over Time Multiplier/i,
];

const PREFIX_MOD_PATTERNS: readonly RegExp[] = [
  /to maximum (?:Life|Mana|Energy Shield)/i,
  /increased (?:Armour|Evasion Rating|Energy Shield|maximum Life|maximum Mana|maximum Energy Shield)/i,
  /Adds \d+ to \d+ .* Damage/i,
  /increased Elemental Damage with Attack Skills/i,
  /increased (?:Physical|Fire|Cold|Lightning|Chaos|Spell|Elemental) Damage/i,
  /increased Movement Speed/i,
  /to (?:Armour|Evasion Rating|Ward)/i,
  /to Level of all/i,
];

const DEFENCE_MOD_PATTERNS: readonly RegExp[] = [
  /(?:Armour|Evasion Rating|Energy Shield|Ward)/i,
];

function isSuffixModLine(line: string): boolean {
  return SUFFIX_MOD_PATTERNS.some((re) => re.test(line));
}

function isPrefixModLine(line: string): boolean {
  return PREFIX_MOD_PATTERNS.some((re) => re.test(line));
}

function isDefenceModLine(line: string): boolean {
  return DEFENCE_MOD_PATTERNS.some((re) => re.test(line));
}

const GENERIC_GEM_TAG_NAMES = new Set([
  'skill',
  'spell',
  'attack',
  'melee',
  'chaos',
  'fire',
  'cold',
  'lightning',
  'physical',
  'minion',
  'aura',
  'curse',
  'projectile',
  'elemental',
  'vaal',
  'all',
  'socketed',
  'bow',
  'wand',
  'brand',
  'totem',
  'trap',
  'mine',
  'warcry',
  'mark',
  'hex',
  'herald',
  'guard',
  'golem',
  'channelling',
  'strike',
  'slam',
  'nova',
  'area',
]);

export interface SpecialUniqueGearOptions {
  /** Let the engine evaluate equipment shrine flags together with other shrine buffs. */
  deferShrineBuffs?: boolean;
  /** Defer Melding of the Flesh max-resist synchronization until post-aura defence evaluation. */
  deferPostAuraResistSync?: boolean;
  /** Reserved life amount (for `The Ivory Tower` +30 ES per 100 Reserved Life). */
  reservedLife?: number;
  /** Optional socketed passive tree jewels (so `Melding of the Flesh` & `Prism of Belief` can also be passed here). */
  socketedJewels?: readonly Item[];
  /** Skip re-scaling Heist ring/amulet Suffix/Prefix/Defence magnitudes when explicits are already pre-baked (PoB XML / Ctrl+C). */
  skipHeistBaseMagnitudes?: boolean;
}

export interface SpecialUniqueGearResult {
  widowhailQuiverBonusPct: number;
  meldingOfTheFleshActive: boolean;
  meldingHighestMaxResist: number | null;
  ralakeshCharges: {
    power: boolean;
    frenzy: boolean;
    endurance: boolean;
  };
  ivoryTowerEsPer100ReservedLife: number;
  ivoryTowerBonusEs: number;
  skillSpecificGemLevels: Record<string, number>;
  enemyResistLowestElement: boolean;
  aegisAuroraEsOnBlockArmourPct: number;
  svalinnLuckyBlock: boolean;
  appliedSources: string[];
}

/**
 * Evaluates top PoE 1 & PoE 2 meta unique equipment/jewel mechanics and injects their
 * derived modifiers into `db`:
 * - `Widowhail` (`N% increased bonuses gained from Equipped Quiver`)
 * - `Melding of the Flesh` (syncs Fire/Cold/Lightning max resist to highest + applies max-res penalty)
 * - `Ralakesh's Impatience` (`Count as having maximum number of Power/Frenzy/Endurance Charges`)
 * - `The Ivory Tower` (`+30 to maximum Energy Shield per 100 Reserved Life`)
 * - `Prism of Belief` (`+N to Level of all <SkillName> Skills`)
 * - `Cogwork Ring` / `Helical Ring` / `Simplex Amulet` (`N% increased Suffix/Prefix/Explicit Defence Modifier magnitudes`)
 * - `Sacred Flame` (`Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance`)
 * - `Aegis Aurora` (`Recover Energy Shield equal to N% of Armour when you Block`)
 * - `Svalinn` (`Chance to Block is Lucky` & `-N% to maximum Chance to Block Attack/Spell Damage`)
 */
export function evaluateSpecialUniqueGearMechanics(
  equippedItems: ReadonlyArray<{ slot: string; item: Item }>,
  db: ModDB,
  game: GameId,
  opts?: SpecialUniqueGearOptions,
): SpecialUniqueGearResult {
  const appliedSources: string[] = [];
  // Item-granted Mind Over Matter parses as a keystone flag. The allocated
  // passive already supplies the keystone's numeric modifier.
  if (game === 'poe1' && db.flag('MindOverMatter') &&
      !db.calcStat('DamageTakenFromManaBeforeLife').sources.some(
        mod => mod.type === 'BASE' && /^(?:Tree|Keystone): Mind Over Matter$/i.test(mod.source),
      )) {
    const source = 'Keystone: Mind Over Matter';
    db.addMod({ name: 'DamageTakenFromManaBeforeLife', type: 'BASE', value: 40, flags: 0, keywordFlags: 0, source });
    appliedSources.push(source);
  }
  const allItems: Array<{ slot: string; item: Item }> = [
    ...equippedItems,
    ...(opts?.socketedJewels ?? []).map((item, idx) => ({
      slot: `Jewel ${idx + 1}`,
      item,
    })),
  ];

  let widowhailQuiverBonusPct = 0;
  const widowhailSourceItems = new Set<string>();
  let meldingOfTheFleshActive = false;
  let meldingHighestMaxResist: number | null = null;
  const ralakeshCharges = { power: false, frenzy: false, endurance: false };
  let ivoryTowerEsPer100ReservedLife = 0;
  let ivoryTowerBonusEs = 0;
  const skillSpecificGemLevels: Record<string, number> = {};
  let enemyResistLowestElement = false;
  let aegisAuroraEsOnBlockArmourPct = 0;
  let svalinnLuckyBlock = false;

  for (const { slot, item } of allItems) {
    const src = `Unique (${slot}): ${item.name}`;
    const allLines = [...item.implicits, ...item.explicits].map(raw => cleanModLine(raw, game)).filter(Boolean);

    let suffixMagPct = 0;
    let prefixMagPct = 0;
    let defenceMagPct = 0;

    for (const line of allLines) {
      // 1. Widowhail
      const mWidow = line.match(/^(\d+)% increased bonuses gained from Equipped Quiver$/i);
      if (mWidow) {
        widowhailQuiverBonusPct += Number(mWidow[1]);
        widowhailSourceItems.add(item.name.trim().toLowerCase());
        continue;
      }

      // 2. Melding of the Flesh
      if (
        /^Elemental Resistances are capped by your highest Maximum Elemental Resistance instead$/i.test(
          line,
        )
      ) {
        meldingOfTheFleshActive = true;
        appliedSources.push(src);
        continue;
      }
      const mNegMaxEle = line.match(/^-(\d+)% to all maximum Elemental Resistances$/i);
      if (mNegMaxEle) {
        const neg = -Number(mNegMaxEle[1]);
        const alreadyParsed = db
          .calcStat('FireResistMax')
          .sources.some((s) => s.type === 'BASE' && s.value === neg && s.source.includes(item.name));
        if (!alreadyParsed) {
          db.addMod({ name: 'FireResistMax', type: 'BASE', value: neg, flags: 0, keywordFlags: 0, source: src });
          db.addMod({ name: 'ColdResistMax', type: 'BASE', value: neg, flags: 0, keywordFlags: 0, source: src });
          db.addMod({ name: 'LightningResistMax', type: 'BASE', value: neg, flags: 0, keywordFlags: 0, source: src });
        }
        continue;
      }

      // 3. Ralakesh's Impatience (both single-charge 3.26+ and legacy all-3 variants)
      const mRalakeshSingle = line.match(
        /^Count as having maximum number of (Power|Frenzy|Endurance) Charges$/i,
      );
      if (mRalakeshSingle) {
        const kind = mRalakeshSingle[1]!.toLowerCase();
        if (kind === 'power') ralakeshCharges.power = true;
        if (kind === 'frenzy') ralakeshCharges.frenzy = true;
        if (kind === 'endurance') ralakeshCharges.endurance = true;
        appliedSources.push(src);
        continue;
      }
      if (/^Count as having maximum number of Endurance, Frenzy and Power Charges$/i.test(line)) {
        ralakeshCharges.power = true;
        ralakeshCharges.frenzy = true;
        ralakeshCharges.endurance = true;
        appliedSources.push(src);
        continue;
      }

      // 4. The Ivory Tower
      const mIvory = line.match(/^\+(\d+) to maximum Energy Shield per (\d+) Reserved Life$/i);
      if (mIvory) {
        const esGain = Number(mIvory[1]);
        const perLife = Math.max(1, Number(mIvory[2]));
        ivoryTowerEsPer100ReservedLife += (esGain * 100) / perLife;
        db.addMod({
          name: 'EsPer100ReservedLife',
          type: 'BASE',
          value: (esGain * 100) / perLife,
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
        if (opts?.reservedLife && opts.reservedLife > 0) {
          const bonusEs = Math.floor(opts.reservedLife / perLife) * esGain;
          ivoryTowerBonusEs += bonusEs;
          if (bonusEs > 0) {
            db.addMod({
              name: 'EnergyShield',
              type: 'BASE',
              value: bonusEs,
              flags: 0,
              keywordFlags: 0,
              source: src,
            });
          }
        }
        appliedSources.push(src);
        continue;
      }
      if (/^Chaos Damage is taken from Mana before Life$/i.test(line)) {
        db.addMod({
          name: 'ChaosTakenFromManaBeforeLife',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
        continue;
      }

      // 5. Prism of Belief (skill-name-specific +N to Level of all <SkillName> Skills)
      const mPrism = line.match(/^\+(\d+) to Level of all (.+?) Skills$/i);
      if (mPrism) {
        const bonus = Number(mPrism[1]);
        const rawSkill = mPrism[2]!.trim();
        const skillKey = rawSkill.toLowerCase();
        const words = skillKey.split(/\s+/).filter(Boolean);
        const isGeneric = words.length > 0 && words.every((w) => GENERIC_GEM_TAG_NAMES.has(w));
        if (!isGeneric && skillKey.length > 0) {
          const parsedGemLevelKey = `GemLevel:${words.join('+')}`;
          const alreadyParsedByModParser = db
            .calcStat(parsedGemLevelKey)
            .sources.some(
              (s) =>
                s.type === 'BASE' &&
                typeof s.value === 'number' &&
                Math.abs(s.value - bonus) < 1e-6,
            );
          if (!alreadyParsedByModParser) {
            skillSpecificGemLevels[skillKey] = (skillSpecificGemLevels[skillKey] ?? 0) + bonus;
          }
          db.addMod({
            name: `SkillLevel:${skillKey}`,
            type: 'BASE',
            value: bonus,
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          appliedSources.push(src);
        }
        continue;
      }

      // 6. Cogwork Ring / Helical Ring / Simplex Amulet / Tailoring Orb magnitude mods
      const mSuffixMag = line.match(/^(\d+)% increased Suffix Modifier magnitudes$/i);
      if (mSuffixMag) {
        suffixMagPct += Number(mSuffixMag[1]);
        continue;
      }
      const mPrefixMag = line.match(/^(\d+)% increased Prefix Modifier magnitudes$/i);
      if (mPrefixMag) {
        prefixMagPct += Number(mPrefixMag[1]);
        continue;
      }
      const mDefMag = line.match(/^(\d+)% increased Explicit Defence Modifier magnitudes$/i);
      if (mDefMag) {
        defenceMagPct += Number(mDefMag[1]);
        continue;
      }

      // 7. Sacred Flame
      if (
        /^Enemies in your Presence Resist Elemental Damage based on their Lowest (?:Elemental )?Resistance$/i.test(
          line,
        )
      ) {
        enemyResistLowestElement = true;
        db.addMod({
          name: 'EnemyResistLowestElement',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: src,
          ...(game === 'poe2' ? { tags: [{ type: 'Condition' as const, var: 'EnemyInPresence' }] } : {}),
        });
        appliedSources.push(src);
        continue;
      }

      // 8. Aegis Aurora
      const mAegis = line.match(/^Recover Energy Shield equal to (\d+)% of Armour when you Block$/i);
      if (mAegis) {
        const pct = Number(mAegis[1]);
        aegisAuroraEsOnBlockArmourPct += pct;
        const alreadyParsedAegis = db
          .calcStat('EsRecoverOnBlockPctArmour')
          .sources.some(
            (s) =>
              s.type === 'BASE' &&
              typeof s.value === 'number' &&
              Math.abs(s.value - pct) < 1e-6 &&
              s.source.includes(item.name),
          );
        if (!alreadyParsedAegis) {
          db.addMod({
            name: 'EsRecoverOnBlockPctArmour',
            type: 'BASE',
            value: pct,
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
        }
        appliedSources.push(src);
        continue;
      }

      // 9. Svalinn
      if (/^Chance to Block is Lucky$/i.test(line)) {
        svalinnLuckyBlock = true;
        db.addMod({
          name: 'BlockChanceLucky',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
        appliedSources.push(src);
        continue;
      }
      const mNegMaxBlock = line.match(
        /^-(\d+)% to maximum Chance to Block (Attack|Spell) Damage$/i,
      );
      if (mNegMaxBlock) {
        const statName =
          mNegMaxBlock[2]!.toLowerCase() === 'spell' ? 'MaxSpellBlockChance' : 'MaxBlockChance';
        db.addMod({
          name: statName,
          type: 'BASE',
          value: -Number(mNegMaxBlock[1]),
          flags: 0,
          keywordFlags: 0,
          source: src,
        });
        continue;
      }

      // Defer shrine magnitude to the shared shrine evaluator so shrine effect
      // also scales buffs granted by equipment.
      if (/^You have Massive Shrine Buff while affected by no Flasks$/i.test(line)) {
        if (!db.getEvalContext().conditions.UsingFlask) {
          if (opts?.deferShrineBuffs) {
            db.addMod({ name: 'ShrineBuff:Massive', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: `${src} (Massive Shrine)` });
          } else {
            const magnitude = Math.floor(40 * Math.max(0, 1 + db.sum('INC', ['ShrineBuffEffect', 'BuffEffectOnSelf']) / 100) + 1e-9);
            db.addMod({ name: 'Life', type: 'INC', value: magnitude, flags: 0, keywordFlags: 0, source: `${src} (Massive Shrine)` });
            db.addMod({ name: 'AreaOfEffect', type: 'INC', value: magnitude, flags: 0, keywordFlags: 0, source: `${src} (Massive Shrine)` });
          }
          appliedSources.push(`${src} (Massive Shrine)`);
        }
      }
    }

    // Apply Suffix / Prefix / Explicit Defence magnitude deltas on this item's explicit lines
    if (!opts?.skipHeistBaseMagnitudes && (suffixMagPct > 0 || prefixMagPct > 0 || defenceMagPct > 0)) {
      for (const rawExplicit of item.explicits) {
        const cleanExp = cleanModLine(rawExplicit, game);
        if (!cleanExp) continue;
        // Skip magnitude meta-lines themselves
        if (/Modifier magnitudes$/i.test(cleanExp)) continue;

        let extraPct = 0;
        if (suffixMagPct > 0 && isSuffixModLine(cleanExp)) {
          extraPct += suffixMagPct;
        } else if (prefixMagPct > 0 && isPrefixModLine(cleanExp)) {
          extraPct += prefixMagPct;
        }
        if (defenceMagPct > 0 && isDefenceModLine(cleanExp)) {
          extraPct += defenceMagPct;
        }
        if (extraPct <= 0) continue;

        // Scale the parsed magnitude only. Divisors and condition thresholds stay intact.
        const source = `${src} [+${extraPct}% Magnitude]`;
        for (const mod of parseModLines([cleanExp], source, { game })) {
          if (typeof mod.value !== 'number' || !Number.isFinite(mod.value) ||
              (mod.type !== 'BASE' && mod.type !== 'INC' && mod.type !== 'MORE')) continue;
          const delta = scaleModNumericValue(mod.name, mod.type, mod.value, 1 + extraPct / 100) - mod.value;
          if (delta !== 0) db.addMod({ ...mod, value: delta });
        }
      }
      appliedSources.push(`${src} [Magnitude]`);
    }
  }

  // Apply Widowhail + Passive Tree / Jewel QuiverEffect bonuses (parse-then-scale via applySlotBonusEffect)
  const dbQuiverSources = [
    ...db.calcStat('QuiverEffect').sources,
    ...db.calcStat('EffectOfBonusesFromQuiver').sources,
  ];
  const widowhailAlreadyInDb =
    widowhailQuiverBonusPct !== 0 &&
    dbQuiverSources.some(
      (s) =>
        s.type === 'INC' &&
        typeof s.value === 'number' &&
        widowhailSourceItems.size > 0 &&
        [...widowhailSourceItems].some((nm) => s.source.toLowerCase().includes(nm)),
    );
  const totalQuiverBonusPct =
    db.sum('INC', ['QuiverEffect', 'EffectOfBonusesFromQuiver']) +
    (widowhailAlreadyInDb ? 0 : widowhailQuiverBonusPct);
  const totalQuiverMore = db.more(['QuiverEffect', 'EffectOfBonusesFromQuiver']);
  const quiverMult = Math.max(0, (1 + totalQuiverBonusPct / 100) * totalQuiverMore);
  if (Math.abs(quiverMult - 1) > 1e-9) {
    const quiverEntry = equippedItems.find(
      ({ slot, item }) =>
        isOffHandWeaponSlot(slot) &&
        item.baseName.toLowerCase().includes('quiver'),
    );
    if (quiverEntry) {
      const effPct = Math.round((quiverMult - 1) * 100);
      const signLabel = effPct >= 0 ? `+${effPct}%` : `${effPct}%`;
      applySlotBonusEffect({
        db,
        item: quiverEntry.item,
        slotSrc: `Quiver Effect (${signLabel} Quiver: ${quiverEntry.item.name})`,
        slotItemSourcePrefix: `Item (${quiverEntry.slot}): `,
        game,
        scale: quiverMult - 1,
        appliedSources,
      });
    }
  }

  // Apply Passive Tree / Jewel AmuletEffect bonuses (`% increased/reduced Bonus gained from Equipped Amulet`)
  const totalAmuletBonusPct = db.sum('INC', ['AmuletEffect', 'EffectOfBonusesFromAmulet']);
  const totalAmuletMore = db.more(['AmuletEffect', 'EffectOfBonusesFromAmulet']);
  const amuletMult = Math.max(0, (1 + totalAmuletBonusPct / 100) * totalAmuletMore);
  if (Math.abs(amuletMult - 1) > 1e-9) {
    const amuletEntry = equippedItems.find(({ slot }) => slot === 'Amulet');
    if (amuletEntry) {
      const effPct = Math.round((amuletMult - 1) * 100);
      const signLabel = effPct >= 0 ? `+${effPct}%` : `${effPct}%`;
      applySlotBonusEffect({
        db,
        item: amuletEntry.item,
        slotSrc: `Amulet Effect (${signLabel} Amulet: ${amuletEntry.item.name})`,
        slotItemSourcePrefix: 'Item (Amulet): ',
        game,
        scale: amuletMult - 1,
        appliedSources,
      });
    }
  }

  // Apply Passive Tree / Ascendancy FocusEffect bonuses (e.g. Disciple of Varashta `Instruments of Power`:
  // `50% reduced bonuses gained from Equipped Focus` -> `EffectOfBonusesFromFocus` = -50).
  const totalFocusBonusPct = db.sum('INC', ['FocusEffect', 'EffectOfBonusesFromFocus']);
  const totalFocusMore = db.more(['FocusEffect', 'EffectOfBonusesFromFocus']);
  const focusMult = Math.max(0, (1 + totalFocusBonusPct / 100) * totalFocusMore);
  if (Math.abs(focusMult - 1) > 1e-9 && !db.flag('FocusEffectApplied')) {
    const focusEntry = equippedItems.find(
      ({ slot, item }) =>
        isOffHandWeaponSlot(slot) &&
        /\bfocus\b/i.test(item.baseName),
    );
    if (focusEntry) {
      const effPct = Math.round((focusMult - 1) * 100);
      const signLabel = effPct >= 0 ? `+${effPct}%` : `${effPct}%`;
      applySlotBonusEffect({
        db,
        item: focusEntry.item,
        slotSrc: `Focus Effect (${signLabel} Focus: ${focusEntry.item.name})`,
        slotItemSourcePrefix: `Item (${focusEntry.slot}): `,
        game,
        scale: focusMult - 1,
        skipLocalDefences: true,
        flagName: 'FocusEffectApplied',
        appliedSources,
      });
    }
  }

  applyEquippedGlovesBootsBonusEffect(db, equippedItems, appliedSources);

  // Apply Ralakesh's Impatience charge flags & min-equals-max syncing
  if (ralakeshCharges.power) {
    db.addMod({
      name: 'CountAsMaxPowerCharges',
      type: 'FLAG',
      value: true,
      flags: 0,
      keywordFlags: 0,
      source: "Ralakesh's Impatience",
    });
    const maxPower = Math.max(0, 3 + Math.round(db.sum('BASE', 'MaxPowerCharges')));
    const curMin = Math.max(0, Math.round(db.sum('BASE', 'MinPowerCharges')));
    if (maxPower > curMin) {
      db.addMod({
        name: 'MinPowerCharges',
        type: 'BASE',
        value: maxPower - curMin,
        flags: 0,
        keywordFlags: 0,
        source: "Ralakesh's Impatience",
      });
    }
  }
  if (ralakeshCharges.frenzy) {
    db.addMod({
      name: 'CountAsMaxFrenzyCharges',
      type: 'FLAG',
      value: true,
      flags: 0,
      keywordFlags: 0,
      source: "Ralakesh's Impatience",
    });
    const maxFrenzy = Math.max(0, 3 + Math.round(db.sum('BASE', 'MaxFrenzyCharges')));
    const curMin = Math.max(0, Math.round(db.sum('BASE', 'MinFrenzyCharges')));
    if (maxFrenzy > curMin) {
      db.addMod({
        name: 'MinFrenzyCharges',
        type: 'BASE',
        value: maxFrenzy - curMin,
        flags: 0,
        keywordFlags: 0,
        source: "Ralakesh's Impatience",
      });
    }
  }
  if (ralakeshCharges.endurance) {
    db.addMod({
      name: 'CountAsMaxEnduranceCharges',
      type: 'FLAG',
      value: true,
      flags: 0,
      keywordFlags: 0,
      source: "Ralakesh's Impatience",
    });
    const maxEndurance = Math.max(0, 3 + Math.round(db.sum('BASE', 'MaxEnduranceCharges')));
    const curMin = Math.max(0, Math.round(db.sum('BASE', 'MinEnduranceCharges')));
    if (maxEndurance > curMin) {
      db.addMod({
        name: 'MinEnduranceCharges',
        type: 'BASE',
        value: maxEndurance - curMin,
        flags: 0,
        keywordFlags: 0,
        source: "Ralakesh's Impatience",
      });
    }
  }

  // Apply Melding of the Flesh max elemental resistance synchronization
  if (meldingOfTheFleshActive) {
    const cap = game === 'poe1' ? 90 : 90;
    const fireMax = Math.min(cap, Math.round(db.sum('BASE', 'FireResistMax')));
    const coldMax = Math.min(cap, Math.round(db.sum('BASE', 'ColdResistMax')));
    const lightMax = Math.min(cap, Math.round(db.sum('BASE', 'LightningResistMax')));
    const highestMax = Math.max(fireMax, coldMax, lightMax);
    meldingHighestMaxResist = highestMax;

    if (!opts?.deferPostAuraResistSync) {
      const elems: Array<{ name: 'FireResistMax' | 'ColdResistMax' | 'LightningResistMax'; cur: number }> = [
        { name: 'FireResistMax', cur: fireMax },
        { name: 'ColdResistMax', cur: coldMax },
        { name: 'LightningResistMax', cur: lightMax },
      ];
      for (const el of elems) {
        if (el.cur < highestMax) {
          db.addMod({
            name: el.name,
            type: 'BASE',
            value: highestMax - el.cur,
            flags: 0,
            keywordFlags: 0,
            source: 'Melding of the Flesh',
          });
        }
        db.addMod({
          name: el.name,
          type: 'OVERRIDE',
          value: highestMax,
          flags: 0,
          keywordFlags: 0,
          source: 'Melding of the Flesh',
        });
      }
    }
  }

  return {
    widowhailQuiverBonusPct,
    meldingOfTheFleshActive,
    meldingHighestMaxResist,
    ralakeshCharges,
    ivoryTowerEsPer100ReservedLife,
    ivoryTowerBonusEs,
    skillSpecificGemLevels,
    enemyResistLowestElement,
    aegisAuroraEsOnBlockArmourPct,
    svalinnLuckyBlock,
    appliedSources,
  };
}

// Upstream PoB1 `Modules/Data.lua:434-554` (`data.defaultHighPrecision` & `data.highPrecisionMods`)
const DEFAULT_HIGH_PRECISION = 1;
const HIGH_PRECISION_MODS: Readonly<Record<string, Readonly<Partial<Record<Mod['type'], number>>>>> = {
  CritChance: { BASE: 2 },
  BaseCritChance: { BASE: 2 },
  SelfCritChance: { BASE: 2 },
  LifeRegenPercent: { BASE: 2 },
  ManaRegenPercent: { BASE: 2 },
  EnergyShieldRegenPercent: { BASE: 2 },
  LifeRegen: { BASE: 1 },
  ManaRegen: { BASE: 1 },
  EnergyShieldRegen: { BASE: 1 },
  RageRegen: { BASE: 1 },
  LifeDegenPercent: { BASE: 2 },
  LifeDegenPercentTincture: { BASE: 2 },
  ManaDegenPercent: { BASE: 2 },
  ManaDegenPercentTincture: { BASE: 2 },
  EnergyShieldDegenPercent: { BASE: 2 },
  LifeDegen: { BASE: 1 },
  ManaDegen: { BASE: 1 },
  EnergyShieldDegen: { BASE: 1 },
  LifeLeech: { BASE: 2 },
  ManaLeech: { BASE: 2 },
  EsLeech: { BASE: 2 },
  EnergyShieldLeech: { BASE: 2 },
  DamageLifeLeech: { BASE: 2 },
  PhysicalDamageLifeLeech: { BASE: 2 },
  ElementalDamageLifeLeech: { BASE: 2 },
  FireDamageLifeLeech: { BASE: 2 },
  ColdDamageLifeLeech: { BASE: 2 },
  LightningDamageLifeLeech: { BASE: 2 },
  ChaosDamageLifeLeech: { BASE: 2 },
  DamageManaLeech: { BASE: 2 },
  PhysicalDamageManaLeech: { BASE: 2 },
  ElementalDamageManaLeech: { BASE: 2 },
  FireDamageManaLeech: { BASE: 2 },
  ColdDamageManaLeech: { BASE: 2 },
  LightningDamageManaLeech: { BASE: 2 },
  ChaosDamageManaLeech: { BASE: 2 },
  DamageEnergyShieldLeech: { BASE: 2 },
  PhysicalDamageEnergyShieldLeech: { BASE: 2 },
  ElementalDamageEnergyShieldLeech: { BASE: 2 },
  FireDamageEnergyShieldLeech: { BASE: 2 },
  ColdDamageEnergyShieldLeech: { BASE: 2 },
  LightningDamageEnergyShieldLeech: { BASE: 2 },
  ChaosDamageEnergyShieldLeech: { BASE: 2 },
  SupportManaMultiplier: { MORE: 4 },
};

/**
 * Upstream PoB1 `ModStoreClass:ScaleAddMod` (`ModStore.lua:76-84`) + `Common.lua:710-716`:
 * - Uses `HIGH_PRECISION_MODS[name][type]` when defined, else `DEFAULT_HIGH_PRECISION` (1) for
 *   non-integer values, applying `Math.floor(value * scale * 10^p) / 10^p`.
 * - Otherwise truncates `round(value * scale, 2)` toward zero (`Math.trunc`).
 */
export function scaleModNumericValue(
  name: string,
  type: Mod['type'],
  value: number,
  scale: number,
): number {
  const precision =
    HIGH_PRECISION_MODS[name]?.[type] ??
    (Math.floor(value) !== value ? DEFAULT_HIGH_PRECISION : undefined);
  if (precision !== undefined) {
    const power = 10 ** precision;
    return Math.floor(value * scale * power) / power;
  }
  const rounded2 = Math.floor(value * scale * 100 + 0.5) / 100;
  return Math.trunc(rounded2);
}

/**
 * Shared upstream PoB `CalcSetup.lua` + `ModStore:ScaleAddMod` slot-bonus scaling helper.
 * Parses an item's non-local modifiers FIRST, merges identical numeric `BASE`/`INC`/`MORE` mods,
 * then scales ONLY `mod.value` by `scale` (`mult - 1`) so `PerStat.div`, `Multiplier.limit`,
 * durations, and `Condition` tags remain intact.
 */
function applySlotBonusEffect(opts: {
  db: ModDB;
  item: Item;
  slotSrc: string;
  slotItemSourcePrefix: string;
  game: GameId;
  scale: number;
  skipLocalDefences?: boolean;
  flagName?: string;
  appliedSources: string[];
}): boolean {
  const { db, item, slotSrc, slotItemSourcePrefix, game, scale, skipLocalDefences, flagName, appliedSources } = opts;
  if (Math.abs(scale) <= 1e-9) return false;
  const mergedMods = new Map<string, { mod: Mod; count: number }>();
  const resolved = resolveItemEffectiveStats(item, game);
  for (const raw of [...resolved.globalImplicits, ...resolved.globalExplicits]) {
    const line = cleanModLine(raw, game);
    if (
      !line ||
      /^(?:Grants Skill:|Corrupted$|Mirrored$|Unidentified$|Requires Level|Socketed )/i.test(line)
    ) {
      continue;
    }
    if (
      skipLocalDefences &&
      (/^\+\d+ to (?:Armour|Evasion Rating|maximum Energy Shield)$/i.test(line) ||
        /^\d+% (?:increased|reduced) (?:Armour|Evasion(?: Rating)?|(?:maximum )?Energy Shield)(?: and (?:Armour|Evasion(?: Rating)?|Energy Shield))*$/i.test(line))
    ) {
      continue;
    }
    const parsed = parseModLines([line], slotSrc, { game });
    for (const mod of parsed) {
      if (
        typeof mod.value !== 'number' ||
        !Number.isFinite(mod.value) ||
        (mod.type !== 'BASE' && mod.type !== 'INC' && mod.type !== 'MORE')
      ) {
        continue;
      }
      const key = `${mod.name}|${mod.type}|${mod.flags}|${mod.keywordFlags}|${mod.target ?? ''}|${mod.omniDiv ?? ''}|${JSON.stringify(mod.tags ?? [])}`;
      const existing = mergedMods.get(key);
      if (existing && typeof existing.mod.value === 'number') {
        existing.mod.value += mod.value;
        existing.count += 1;
      } else {
        mergedMods.set(key, { mod: { ...mod, source: slotSrc }, count: 1 });
      }
    }
  }
  let appliedAny = false;
  for (const { mod, count } of mergedMods.values()) {
    const rawVal = mod.value as number;
    if (rawVal === 0) continue;
    const delta = scaleModNumericValue(mod.name, mod.type, rawVal, scale);
    if (mod.type === 'MORE') {
      if (delta === 0 && count <= 1) continue;
      const mergedVal = rawVal + delta;
      if (db.mergeSlotMoreMod(slotItemSourcePrefix, mod, mergedVal, slotSrc)) {
        appliedAny = true;
      } else if (delta !== 0) {
        db.addMod({ ...mod, value: delta, source: slotSrc });
        appliedAny = true;
      }
      continue;
    }
    if (delta === 0) continue;
    db.addMod({ ...mod, value: delta, source: slotSrc });
    appliedAny = true;
  }
  if (appliedAny) {
    if (flagName) {
      db.addMod({
        name: flagName,
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: slotSrc,
      });
    }
    appliedSources.push(slotSrc);
  }
  return appliedAny;
}

/**
 * Applies PoE 1 `EffectOfBonusesFromGloves` / `EffectOfBonusesFromBoots` scaling
 * (e.g. `Runegraft of the Bound` or custom modifiers; upstream `CalcSetup.lua:1278-1305`).
 * Idempotent per slot via `GlovesBonusEffectApplied` / `BootsBonusEffectApplied` flags.
 */
export function applyEquippedGlovesBootsBonusEffect(
  db: ModDB,
  equippedItems: ReadonlyArray<{ slot: string; item: Item }>,
  appliedSources: string[],
): void {
  for (const slotCfg of [
    { slot: 'Gloves' as const, stat: 'EffectOfBonusesFromGloves', flag: 'GlovesBonusEffectApplied' },
    { slot: 'Boots' as const, stat: 'EffectOfBonusesFromBoots', flag: 'BootsBonusEffectApplied' },
  ]) {
    const bonusPct = db.sum('INC', slotCfg.stat);
    const bonusMore = db.more(slotCfg.stat);
    const mult = Math.max(0, (1 + bonusPct / 100) * bonusMore);
    if (Math.abs(mult - 1) <= 1e-9 || db.flag(slotCfg.flag)) continue;
    const slotEntry = equippedItems.find(({ slot }) => slot === slotCfg.slot);
    if (!slotEntry) continue;
    const scale = mult - 1;
    const effPct = Math.round(scale * 100);
    const signLabel = effPct >= 0 ? `+${effPct}%` : `${effPct}%`;
    applySlotBonusEffect({
      db,
      item: slotEntry.item,
      slotSrc: `${slotCfg.slot} Effect (${signLabel} ${slotCfg.slot}: ${slotEntry.item.name})`,
      slotItemSourcePrefix: `Item (${slotCfg.slot}): `,
      game: 'poe1',
      scale,
      skipLocalDefences: true,
      flagName: slotCfg.flag,
      appliedSources,
    });
  }
}
