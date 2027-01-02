import { isShieldItemType } from '@webpob/core';
import type { ArmourBaseStats, GameId, Item, ItemModLine, WeaponBaseStats } from '@webpob/core';
import { getBaseItemStats, getPoe2RunesData, resolvePoe2BaseEvasion, resolvePoe2RuneNameToEn } from '@webpob/data';
import { normalizeNumericRangeSeparators, normalizeStatLineToEn, normalizeStatLineToPoe2En, stripRolledValueRanges } from '@webpob/i18n';
import { genericShieldRuneKey, resolveShieldRuneKey } from './poe2/poe2RuneSlots.js';
import { normalizeWeaponType } from './offenceUpgrade.js';
import {
  EXPLICIT_RESISTANCE_MAGNITUDE, RESISTANCE_BONUS, hasPoe2RollMetadata, poe2ResistanceCatalyst,
  poe2ResistanceSources, type Poe2ResistanceSources,
} from './poe2/resistanceMagnitude.js';
export { POE2_RECOVERY_FLASK_BASES } from './poe2/poe2GuardAndFlasks.js';

export interface ResolvedItemStats {
  armourStats?: ArmourBaseStats;
  weaponStats?: WeaponBaseStats;
  globalImplicits: string[];
  globalExplicits: string[];
}

interface LocalArmourAccum {
  flatArmour: number;
  flatEvasion: number;
  flatEs: number;
  flatBlock: number;
  incBlock: number;
  flatWard: number;
  incArmour: number;
  incEvasion: number;
  incEs: number;
  incWard: number;
  noQualityDefences: boolean;
  noEnergyShield: boolean;
}

export const CROSSBOW_BASE_RELOAD_TABLE: Readonly<Record<string, number>> = {
  'alloy crossbow': 0.7,
  'blackfire crossbow': 0.85,
  'bleak crossbow': 1,
  'bombard crossbow': 0.75,
  'cannonade crossbow': 0.75,
  'conscripted instrument': 0.7,
  'construct crossbow': 1,
  'cumbrous crossbow': 0.9,
  'dedalian crossbow': 0.85,
  'desolate crossbow': 1,
  'dyad crossbow': 0.8,
  'elegant crossbow': 0.85,
  'engraved crossbow': 0.6,
  'esoteric crossbow': 0.95,
  'extravagant crossbow': 0.95,
  'flexed crossbow': 0.85,
  'gemini crossbow': 0.8,
  'infernal crossbow': 0.85,
  'intricate crossbow': 0.7,
  'makeshift crossbow': 0.8,
  'painted crossbow': 0.6,
  'piercing crossbow': 0.85,
  'robust crossbow': 0.75,
  'runeforged bombard crossbow': 0.75,
  'runeforged dyad crossbow': 0.8,
  'runeforged makeshift crossbow': 0.8,
  'runeforged sturdy crossbow': 0.75,
  'runeforged tense crossbow': 0.85,
  'runemastered dyad crossbow': 0.5,
  'runemastered tense crossbow': 0.6,
  'siege crossbow': 0.75,
  'stout crossbow': 0.75,
  'sturdy crossbow': 0.75,
  'taut crossbow': 0.85,
  'tense crossbow': 0.85,
  'twin crossbow': 0.8,
  'varnished crossbow': 0.6,
};

interface LocalWeaponAccum {
  flatPhysMin: number;
  flatPhysMax: number;
  incPhys: number;
  incEle: number;
  incFire: number;
  incCold: number;
  incLightning: number;
  incAttackSpeed: number;
  incReloadSpeed: number;
  flatCrit: number;
  incCrit: number;
  noQualityPhys: boolean;
  eleDamage: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>;
}

function normalizeLocalItemModLine(line: string, game: GameId): string {
  return game === 'poe2' && /[\u4e00-\u9fff]/.test(line)
    ? normalizeStatLineToPoe2En(line, { target: 'import', item: true })
    : normalizeStatLineToEn(line, game);
}

function cleanLocalItemModLine(raw: string, game: GameId): string {
  return normalizeLocalItemModLine(raw.replace(/\{[^}]*\}/g, '').trim(), game).trim();
}

function tryConsumeLocalArmourMod(
  rawLine: string,
  game: GameId,
  acc: LocalArmourAccum,
  allowBonded?: boolean,
  isShield?: boolean,
  playerLevel?: number,
  globalMaximumEs = false,
): boolean {
  let line = cleanLocalItemModLine(rawLine, game);
  if (!line || /\bGlobal\b/i.test(line)) return false;
  if (/^Bonded\s*:/i.test(line)) {
    if (!allowBonded) return false;
    line = line.replace(/^Bonded\s*:\s*/i, '').trim();
  }
  if (playerLevel !== undefined) {
    const perLevel = line.match(/^(?:Has )?\+(\d+(?:\.\d+)?) to (?:maximum )?(Armour|Evasion Rating|Energy Shield|Runic Ward) per (?:(\d+) player levels|(?:player )?level)$/i);
    if (perLevel) {
      const stat = perLevel[2]!.toLowerCase();
      const step = Number(perLevel[3] ?? 1);
      if (step <= 0) return false;
      // PoB2 floors the level-scaled flat defence before local increases and quality.
      const amount = Math.floor(Number(perLevel[1]) * Math.max(0, playerLevel) / step);
      if (stat === 'armour') acc.flatArmour += amount;
      else if (stat === 'evasion rating') acc.flatEvasion += amount;
      else if (stat === 'energy shield') acc.flatEs += amount;
      else acc.flatWard += amount;
      return true;
    }
  }

  if (/^Has no Energy Shield$/i.test(line)) {
    acc.noEnergyShield = true;
    return true;
  }

  // PoE 1 Harvest Alternate Quality armour enchant (`ModParser.lua` & `Item.lua`):
  // "Quality does not increase Defences" disables the default armour Quality multiplier.
  if (/^Quality does not increase Defences$/i.test(line)) {
    acc.noQualityDefences = true;
    return true;
  }

  let m = line.match(/^\+(\d+) to Armour$/i);
  if (m) {
    acc.flatArmour += Number(m[1]);
    return true;
  }
  m = line.match(/^\+(\d+) to Evasion Rating$/i);
  if (m) {
    acc.flatEvasion += Number(m[1]);
    return true;
  }
  m = line.match(/^\+(\d+) to maximum Energy Shield$/i);
  if (m) {
    acc.flatEs += Number(m[1]);
    return true;
  }
  m = line.match(/^\+(\d+) to Armour and Evasion(?: Rating)?$/i);
  if (m) {
    const v = Number(m[1]);
    acc.flatArmour += v;
    acc.flatEvasion += v;
    return true;
  }
  m = line.match(/^\+(\d+) to Armour and Energy Shield$/i);
  if (m) {
    const v = Number(m[1]);
    acc.flatArmour += v;
    acc.flatEs += v;
    return true;
  }
  m = line.match(/^\+(\d+) to Evasion(?: Rating)? and Energy Shield$/i);
  if (m) {
    const v = Number(m[1]);
    acc.flatEvasion += v;
    acc.flatEs += v;
    return true;
  }
  m = line.match(/^\+(\d+) to Armour, Evasion(?: Rating)? and Energy Shield$/i);
  if (m) {
    const v = Number(m[1]);
    acc.flatArmour += v;
    acc.flatEvasion += v;
    acc.flatEs += v;
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Armour$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incArmour += s * Number(m[1]);
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Evasion Rating$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incEvasion += s * Number(m[1]);
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) (?:maximum )?Energy Shield$/i);
  if (m) {
    if (globalMaximumEs && /maximum Energy Shield$/i.test(line)) return false;
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incEs += s * Number(m[1]);
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Armour and Evasion(?: Rating)?$/i);
  if (m) {
    const v = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
    acc.incArmour += v;
    acc.incEvasion += v;
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Armour and Energy Shield$/i);
  if (m) {
    const v = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
    acc.incArmour += v;
    acc.incEs += v;
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Evasion(?: Rating)? and Energy Shield$/i);
  if (m) {
    const v = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
    acc.incEvasion += v;
    acc.incEs += v;
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Armour, Evasion(?: Rating)? and Energy Shield$/i);
  if (m) {
    const v = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
    acc.incArmour += v;
    acc.incEvasion += v;
    acc.incEs += v;
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) Defences$/i);
  if (m) {
    const v = (m[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(m[1]);
    acc.incArmour += v;
    acc.incEvasion += v;
    acc.incEs += v;
    acc.incWard += v;
    return true;
  }
  if (isShield) {
    m = line.match(/^\+(\d+)% Chance to Block$/i);
    if (m) {
      acc.flatBlock += Number(m[1]);
      return true;
    }
    m = line.match(/^(\d+)% (increased|reduced) (?:Block Chance|Chance to Block)$/i);
    if (m) {
      const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
      acc.incBlock += s * Number(m[1]);
      return true;
    }
  }
  m = line.match(/^\+(\d+) to (?:maximum )?(?:Runic )?Ward$/i);
  if (m) {
    acc.flatWard += Number(m[1]);
    return true;
  }
  m = line.match(/^(\d+)% (increased|reduced) (?:maximum )?(?:Runic )?Ward$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incWard += s * Number(m[1]);
    return true;
  }
  return false;
}

function tryConsumeLocalWeaponMod(
  rawLine: string,
  game: GameId,
  acc: LocalWeaponAccum,
  allowBonded?: boolean,
  quality = 0,
  isCrossbow = false,
): boolean {
  let line = cleanLocalItemModLine(rawLine, game);
  if (!line) return false;
  if (/^Bonded\s*:/i.test(line)) {
    if (!allowBonded) return false;
    line = line.replace(/^Bonded\s*:\s*/i, '').trim();
  }

  // PoE 1 Harvest Alternate Quality weapon enchants (`ModParser.lua:5956-5961` & `Item.lua:2329, 2360`):
  // - "Quality does not increase Physical Damage" disables the default weapon Quality multiplier.
  // - "[Grants ]X% increased Critical Strike Chance per Y% Quality" scales LOCAL weapon crit chance.
  // - "[Grants ]X% increased Attack Speed per Y% Quality" scales LOCAL weapon attack speed.
  if (/^Quality does not increase Physical Damage$/i.test(line)) {
    acc.noQualityPhys = true;
    return true;
  }
  const mQualCrit = line.match(
    /^(?:Grants\s+)?(\d+)% increased Critical (?:Strike|Hit) Chance per (\d+)% Quality$/i,
  );
  if (mQualCrit) {
    const step = Number(mQualCrit[2]);
    if (step > 0 && quality > 0) {
      acc.incCrit += Math.floor((quality * Number(mQualCrit[1])) / step);
    }
    return true;
  }
  const mQualAs = line.match(/^(?:Grants\s+)?(\d+)% increased Attack Speed per (\d+)% Quality$/i);
  if (mQualAs) {
    const step = Number(mQualAs[2]);
    if (step > 0 && quality > 0) {
      acc.incAttackSpeed += Math.floor((quality * Number(mQualAs[1])) / step);
    }
    return true;
  }
  if (/^(?:Grants\s+)?\+\d+(?:\.\d+)?\s*(?:metres?\s+to\s+|to\s+)?Weapon Range per \d+% Quality$/i.test(line)) {
    return true;
  }

  // Strictly global weapon modifiers must never be consumed into local weapon stats
  // (e.g. "83% increased Elemental Damage with Attacks", "increased Elemental Damage with Attack Skills",
  // "Adds X to Y Fire Damage to Attacks/Spells", "Global Critical Strike Chance").
  if (
    /\b(?:with\s+Attacks?|with\s+Attack\s+Skills?|to\s+Attacks?|to\s+Spells?|for\s+Spells?|Global)\b/i.test(
      line,
    )
  ) {
    return false;
  }

  // Local flat damage: "Adds X to Y <Type> Damage" (NOT "to Spells" / "to Attacks")
  let m = line.match(/^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/i);
  if (m) {
    const mn = Number(m[1]);
    const mx = Number(m[2]);
    const dt = m[3] as 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos';
    if (dt === 'Physical') {
      acc.flatPhysMin += mn;
      acc.flatPhysMax += mx;
    } else {
      const prev = acc.eleDamage[dt] ?? [0, 0];
      acc.eleDamage[dt] = [prev[0] + mn, prev[1] + mx];
    }
    return true;
  }

  m = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Physical Damage$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incPhys += s * Number(m[1]);
    return true;
  }

  // Upstream PoB2 ModParser.lua:3565 & Item.lua:2700,2713:
  // "Has X% increased Elemental Damage" (and explicit Local Elemental/Fire/Cold/Lightning Damage)
  m = line.match(/^Has (\d+(?:\.\d+)?)% (increased|reduced) Elemental Damage$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incEle += s * Number(m[1]);
    return true;
  }
  m = line.match(/^(?:Has )?(\d+(?:\.\d+)?)% (increased|reduced) (?:Local )?(Fire|Cold|Lightning) Damage$/i);
  if (m && (/^Has /i.test(line) || /\bLocal\b/i.test(line))) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    const el = m[3]!.toLowerCase();
    if (el === 'fire') acc.incFire += s * Number(m[1]);
    else if (el === 'cold') acc.incCold += s * Number(m[1]);
    else acc.incLightning += s * Number(m[1]);
    return true;
  }
  m = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Local Elemental Damage$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incEle += s * Number(m[1]);
    return true;
  }

  m = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Attack Speed$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incAttackSpeed += s * Number(m[1]);
    return true;
  }

  // Crossbow local Reload Speed combines additively with local Attack Speed (`Item.lua:2696-2699`).
  if (isCrossbow) {
    m = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Reload Speed$/i);
    if (m) {
      const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
      acc.incReloadSpeed += s * Number(m[1]);
      return true;
    }
  }

  // Local Crit Chance: "X% increased Critical Strike Chance" (NOT "Global" / "for Spells")
  m = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Critical (?:Strike|Hit) Chance$/i);
  if (m) {
    const s = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
    acc.incCrit += s * Number(m[1]);
    return true;
  }

  m = line.match(/^\+(\d+(?:\.\d+)?)% to Critical (?:Strike|Hit) Chance$/i);
  if (m) {
    acc.flatCrit += Number(m[1]);
    return true;
  }

  return false;
}

function normalizeBondedTemplate(line: string): string {
  return cleanLocalItemModLine(line, 'poe2')
    .replace(/^Bonded\s*:\s*/i, '')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .trim()
    .toLowerCase();
}

function extractItemRuneNames(item: Item): string[] {
  const runeNames: string[] = [];
  if (Array.isArray(item.runes)) {
    for (const r of item.runes) {
      const cleaned = resolvePoe2RuneNameToEn(r);
      if (cleaned && cleaned.toLowerCase() !== 'none') runeNames.push(cleaned);
    }
  }
  if (runeNames.length === 0 && item.rawText) {
    for (const raw of item.rawText.split(/\r?\n/)) {
      const m = raw.match(/^\s*Rune\s*:\s*(.+)$/i);
      if (m) {
        const cleaned = resolvePoe2RuneNameToEn(m[1]!);
        if (cleaned && cleaned.toLowerCase() !== 'none') runeNames.push(cleaned);
      }
    }
  }
  return runeNames;
}

/** Count identified socketed augments once, using the rune data contract's category. */
export function countPoe2EquipmentAugments(items: readonly Item[]): { idols: number; nonIdols: number; runes: number } {
  const runes = getPoe2RunesData()?.runes ?? {};
  const counts = { idols: 0, nonIdols: 0, runes: 0 };
  for (const item of items) {
    for (const name of extractItemRuneNames(item)) {
      const entry = Object.entries(runes).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
      const type = entry && Object.values(entry).find(value => value?.type)?.type;
      if (type === 'Idol' || (!type && /\bidol\b|雕像|神像|神偶|魔偶/i.test(name))) counts.idols++;
      else if (type || /\brune\b|\bsoul core\b|符文|魂核|灵魂核心|靈魂核心/i.test(name)) counts.nonIdols++;
      if (type === 'Rune' || (!entry && /\brune\b|符文/i.test(name) &&
          !/soul\s*core|idol|雕像|神像|魂核|[灵靈]魂核心|神偶|魔偶/i.test(name))) counts.runes++;
    }
  }
  return counts;
}

function getItemAugmentSlotTypes(item: Item, runes?: Record<string, unknown>): { broad: string; specific: string; extraSpecifics?: string[] } {
  const allLines = [...item.implicits, ...item.explicits];
  for (const raw of allLines) {
    const clean = cleanLocalItemModLine(raw, 'poe2').toLowerCase();
    const m = clean.match(/^this item gains bonuses from socketed items as though it (?:was|were) (?:an? )?(.+)$/);
    if (m) {
      const specific = m[1]!.trim();
      if (specific === 'martial weapon') return { broad: 'weapon', specific: 'weapon' };
      if (specific === 'shield') return { broad: 'armour', specific: genericShieldRuneKey(runes) };
      if (/^(?:wand|staff|sceptre)$/.test(specific)) return { broad: 'caster', specific };
      if (/^(?:buckler|targe|crest shield|tower shield)$/.test(specific)) {
        return { broad: 'armour', specific, extraSpecifics: ['shield'] };
      }
      return { broad: 'armour', specific };
    }
  }
  const slot = (item.slotType ?? '').toLowerCase();
  const base = item.baseName.toLowerCase();
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const casterType = catalogBase?.itemType?.toLowerCase();
  if (casterType === 'wand' || /\b(?:wand|runic fork)\b/.test(base)) return { broad: 'caster', specific: 'wand' };
  if (casterType === 'staff' || /\bstaff\b/.test(base)) return { broad: 'caster', specific: 'staff' };
  if (casterType === 'sceptre' || /\bsceptre\b/.test(base)) return { broad: 'caster', specific: 'sceptre' };
  const resolvedWeapon = item.weaponStats ?? catalogBase?.weapon;
  if (resolvedWeapon) {
    const wt = (resolvedWeapon.weaponType ?? '').toLowerCase();
    if (wt.includes('wand') || /\bwand\b/.test(base)) return { broad: 'weapon', specific: 'wand' };
    if (wt.includes('staff') || /\bstaff\b|quarterstaff|fork/.test(base)) {
      return { broad: 'weapon', specific: wt.includes('quarterstaff') || base.includes('quarterstaff') ? 'quarterstaff' : 'staff' };
    }
    if (wt.includes('bow') || /\bbow\b/.test(base)) return { broad: 'weapon', specific: 'bow' };
    if (wt.includes('crossbow') || /\bcrossbow\b/.test(base)) return { broad: 'weapon', specific: 'crossbow' };
    if (wt.includes('sceptre') || /\bsceptre\b/.test(base)) return { broad: 'weapon', specific: 'sceptre' };
    if (wt === 'sword' || wt === 'one hand sword' || wt === 'two hand sword') {
      const handed = resolvedWeapon.twoHanded || wt === 'two hand sword' ? 'two hand sword' : 'one hand sword';
      return { broad: 'weapon', specific: handed, extraSpecifics: ['sword'] };
    }
    if (wt === 'dagger') return { broad: 'weapon', specific: 'dagger' };
    if (wt === 'trap') return { broad: 'weapon', specific: 'trap' };
    return { broad: 'weapon', specific: wt || 'weapon' };
  }
  if (slot === 'body armour' || /\b(?:regalia|robe|cuirass|plate|garb|vestment|jacket|doublet|brigandine|coat|tunic|mail|raiment|mantle|garment)\b/.test(base)) {
    return { broad: 'armour', specific: 'body armour' };
  }
  if (slot === 'helmet' || /\b(?:helmet|helm|crown|tiara|circlet|cap|hood|mask|burgonet|bascinet|greathelm)\b/.test(base)) {
    return { broad: 'armour', specific: 'helmet' };
  }
  if (slot === 'gloves' || /\b(?:gloves|gauntlets|mitts|bracers|wraps|cuffs)\b/.test(base)) {
    return { broad: 'armour', specific: 'gloves' };
  }
  if (slot === 'boots' || /\b(?:boots|greaves|sandals|shoes|slippers|sabatons|leggings)\b/.test(base)) {
    return { broad: 'armour', specific: 'boots' };
  }
  if (/\b(?:focus)\b/.test(base)) return { broad: 'armour', specific: 'focus' };
  if (isShieldItemType(catalogBase?.itemType) || /\b(?:shield|buckler|targe)\b/.test(base)) {
    return { broad: 'armour', specific: resolveShieldRuneKey(item.baseName, catalogBase?.craftTags, item.armourStats ?? catalogBase?.armour), extraSpecifics: ['shield'] };
  }
  if (/\bquiver\b/.test(base)) return { broad: 'quiver', specific: 'quiver' };
  return { broad: 'armour', specific: slot || 'armour' };
}

function extractNumericSignature(line: string): number[] {
  const nums: number[] = [];
  for (const m of line.matchAll(/[+-]?(\d+(?:\.\d+)?)/g)) {
    nums.push(Number(m[1]));
  }
  return nums;
}

function scaleRuneLineByEffect(line: string, mult: number, bakedCatalyst = 0, roundMagnitude = false): string {
  if ((mult === 1 && !bakedCatalyst) || !Number.isFinite(mult)) return line;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (full, sign: string, numStr: string, offset: number) => {
    const before = line.slice(0, offset);
    const after = line.slice(offset + full.length);
    if (
      /\b(?:per|every|each|in\s+the\s+past|in\s+the\s+last|within|up\s+to)\s+$/i.test(before) ||
      (/\bfor\s+$/i.test(before) && /^\s*seconds?\b/i.test(after))
    ) {
      return full;
    }
    const dotIdx = numStr.indexOf('.');
    const factor = dotIdx === -1 ? 1 : 10 ** (numStr.length - dotIdx - 1);
    const units = Number(numStr) * factor;
    // The codec truncates the Catalyst-adjusted integer units. Since the
    // scalar is >= 1, rounding up after division recovers the unique roll.
    const roll = bakedCatalyst ? Math.ceil(units / (1 + bakedCatalyst) - 1e-9) : units;
    const scaled = roll * mult + 1e-9;
    return `${sign}${(roundMagnitude ? Math.round(scaled) : Math.trunc(scaled)) / factor}`;
  });
}

/**
 * Upstream PoB 2 `Classes/Item.lua:1280, 1499-1615, 2179-2228, 2825-2840`:
 * 1. `"This item gains bonuses from Socketed Soul Cores as though it was also a <SlotType>"`
 *    (e.g. `Atziri's Splendour` -> `Helmet`): injects Soul Core lines for that additional slot type
 *    when they are absent from the item's exported `{rune}` implicits.
 * 2. `"X% increased effect of Socketed (Augment Items|Runes|Soul Cores)"`:
 *    scales `{rune}` lines whose numeric values match the raw unscaled sum of socketed runes
 *    (leaving already-scaled in-game item copies untouched so there is zero double-scaling).
 */
function applyPoe2SocketedAugmentBonuses(
  item: Item,
  game: GameId,
  implicits: readonly string[],
  explicits: readonly string[],
): { implicits: string[]; explicits: string[] } {
  if (game !== 'poe2') return { implicits: [...implicits], explicits: [...explicits] };

  const runeNames = extractItemRuneNames(item);
  const hasRuneTaggedImplicits =
    implicits.some((l) => /\{rune\}/i.test(l)) ||
    Boolean(item.rawText && /\{rune\}/i.test(item.rawText));
  if (runeNames.length === 0 && !hasRuneTaggedImplicits) {
    return { implicits: [...implicits], explicits: [...explicits] };
  }

  const allClean = [...implicits, ...explicits].map((l) =>
    cleanLocalItemModLine(l, game),
  );

  const extraSoulCoreTypes = new Set<string>();
  let augmentEffectPct = 0;
  let runeEffectPct = 0;
  let soulCoreEffectPct = 0;
  let idolEffectPct = 0;

  for (const clean of allClean) {
    const mSc = clean.match(
      /^This item gains bonuses from Socketed Soul Cores as though it (?:was|were) also a? ?(.+)$/i,
    );
    if (mSc) {
      const scType = mSc[1]!.trim().toLowerCase();
      extraSoulCoreTypes.add(scType);
      continue;
    }
    let mEff = clean.match(/^(\d+)% increased effect of Socketed Augment Items$/i);
    if (mEff) {
      augmentEffectPct += Number(mEff[1]);
      continue;
    }
    mEff = clean.match(/^(\d+)% increased effect of Socketed Runes$/i);
    if (mEff) {
      runeEffectPct += Number(mEff[1]);
      continue;
    }
    mEff = clean.match(/^(\d+)% increased effect of Socketed Soul Cores$/i);
    if (mEff) {
      soulCoreEffectPct += Number(mEff[1]);
      continue;
    }
    mEff = clean.match(/^(\d+)% increased effect of Socketed Idols$/i);
    if (mEff) {
      idolEffectPct += Number(mEff[1]);
      continue;
    }
  }

  const hasEffect = augmentEffectPct + runeEffectPct + soulCoreEffectPct + idolEffectPct > 0;
  if (!hasRuneTaggedImplicits && extraSoulCoreTypes.size === 0 && !hasEffect) {
    return { implicits: [...implicits], explicits: [...explicits] };
  }

  // When PoB2 XML carries `{rune}` implicits without `Rune:` headers (e.g. Darkness Enthroned),
  // `{rune}` lines in PoB XML are always unscaled raw augment lines (`Item.lua:2218-2228`).
  // Note: `itemParser.ts` strips `{enchant}{rune}` tags from `item.implicits`, so also check `item.rawText`!
  if (runeNames.length === 0) {
    if (!hasEffect) {
      return { implicits: [...implicits], explicits: [...explicits] };
    }
    const rawRuneNormalized = new Set<string>();
    if (item.rawText) {
      for (const rl of item.rawText.split(/\r?\n/)) {
        if (!/\{rune\}/i.test(rl)) continue;
        const norm = cleanLocalItemModLine(rl, game).toLowerCase();
        if (norm) rawRuneNormalized.add(norm);
      }
    }
    const mult = 1 + (augmentEffectPct + Math.max(runeEffectPct, soulCoreEffectPct, idolEffectPct)) / 100;
    const preserveSettledEnchantRune = augmentEffectPct === 0;
    const settled = preserveSettledEnchantRune
      ? new Set((item.rawText ?? '').split(/\r?\n/).filter(l => /\{enchant\}\{rune\}/i.test(l)).map(l => cleanLocalItemModLine(l, game).toLowerCase()))
      : new Set<string>();
    const scaledImps = implicits.map((rawLine) => {
      if (preserveSettledEnchantRune && (/\{enchant\}\{rune\}/i.test(rawLine) || settled.has(cleanLocalItemModLine(rawLine, game).toLowerCase()))) return rawLine;
      const clean = cleanLocalItemModLine(rawLine, game);
      const isRuneLine =
        /\{rune\}/i.test(rawLine) || (clean.length > 0 && rawRuneNormalized.has(clean.toLowerCase()));
      if (!isRuneLine) return rawLine;
      const isBonded = /^Bonded\s*:/i.test(clean);
      const body = isBonded ? clean.replace(/^Bonded\s*:\s*/i, '').trim() : clean;
      const scaled = scaleRuneLineByEffect(body, mult);
      return isBonded ? `Bonded: ${scaled}` : scaled;
    });
    return { implicits: scaledImps, explicits: [...explicits] };
  }

  const ds = getPoe2RunesData();
  if (!ds?.runes) {
    return { implicits: [...implicits], explicits: [...explicits] };
  }
  const { broad, specific, extraSpecifics } = getItemAugmentSlotTypes(item, ds.runes);
  if (specific !== 'shield' && extraSoulCoreTypes.size === 0 && !hasEffect) {
    return { implicits: [...implicits], explicits: [...explicits] };
  }

  const byLower = new Map<
    string,
    Record<string, { type?: string; lines?: string[]; bonded?: string[] }>
  >();
  for (const [k, v] of Object.entries(ds.runes)) {
    if (v && typeof v === 'object') {
      byLower.set(
        k.trim().toLowerCase(),
        v as Record<string, { type?: string; lines?: string[]; bonded?: string[] }>,
      );
    }
  }

  const outImplicits = [...implicits];
  const outExplicits = [...explicits];
  for (const scType of extraSoulCoreTypes) {
    if (scType === broad || scType === specific ||
      (scType === 'shield' && (broad === 'shield' ||
        ['targe', 'buckler', 'crest shield', 'tower shield'].includes(specific)))) {
      extraSoulCoreTypes.delete(scType);
    }
  }
  if (extraSoulCoreTypes.has('shield') && genericShieldRuneKey(ds.runes) === 'tower shield') {
    extraSoulCoreTypes.delete('shield');
    extraSoulCoreTypes.add('tower shield');
  }
  const rebuiltSoulCoreTemplates = new Set<string>();

  // 1. Inject extra Soul Core slot bonuses (e.g. Atziri's Splendour "as though it was also a Helmet")
  if (extraSoulCoreTypes.size > 0) {
    const existingTemplates = new Set(implicits.map(normalizeBondedTemplate));
    const gathered = new Map<string, { line: string; nums: number[] }>();
    const scMult = 1 + (augmentEffectPct + soulCoreEffectPct) / 100;
    for (const rn of runeNames) {
      const entry = byLower.get(rn.toLowerCase());
      if (!entry) continue;
      for (const scType of new Set([broad, specific, ...(extraSpecifics ?? []), ...extraSoulCoreTypes])) {
        if (scType === 'shield' && extraSpecifics?.includes('shield') && entry[specific]?.lines?.length) continue;
        const sub = entry[scType];
        if (!sub || sub.type !== 'SoulCore' || !Array.isArray(sub.lines)) continue;
        for (const scLine of sub.lines) {
          const tpl = normalizeBondedTemplate(scLine);
          // Native effects without exported implicits are supplied by the
          // unbaked rune runtime. Additional slot effects belong here.
          if (!existingTemplates.has(tpl)) {
            if (extraSoulCoreTypes.has(scType)) {
              outImplicits.push(scaleRuneLineByEffect(scLine, scMult));
              rebuiltSoulCoreTemplates.add(tpl);
            }
            continue;
          }
          const nums = extractNumericSignature(scLine);
          const previous = gathered.get(tpl);
          if (previous && previous.nums.length === nums.length) {
            // Zeroing scalable values leaves fixed divisors ("per 3") intact.
            const fixedNums = extractNumericSignature(scaleRuneLineByEffect(scLine, 0));
            nums.forEach((value, i) => { previous.nums[i]! += value - fixedNums[i]!; });
          } else if (!previous) gathered.set(tpl, { line: scLine, nums });
        }
      }
    }
    // Combine by provenance/type before combining identical text: Ticaba's
    // Body Armour and Shield effects both count. Rebuilding also handles
    // already-combined exports and switching the extra slot variant.
    for (const [tpl, { line, nums }] of gathered) {
      for (let i = outImplicits.length - 1; i >= 0; i--) {
        if (normalizeBondedTemplate(outImplicits[i]!) === tpl) outImplicits.splice(i, 1);
      }
      outImplicits.push(scaleRuneLineByEffect(replaceNumericValues(line, nums), scMult));
      rebuiltSoulCoreTemplates.add(tpl);
    }
  }

  // 2. Scale unscaled {rune} lines when item has Socketed Augment/Rune/SoulCore/Idol effect
  // Direct item previews can still contain tagged subtype effects before the setup refresh.
  const validateShield = specific === 'shield' && hasRuneTaggedImplicits &&
    runeNames.every(name => byLower.has(name.toLowerCase()));
  if (validateShield || hasEffect) {
    // Aggregate raw unscaled numeric sums per (template, isBonded) across all socketed runes
    const rawSums = new Map<string, { nums: number[]; augType: string }>();
    for (const rn of runeNames) {
      const entry = byLower.get(rn.toLowerCase());
      if (!entry) continue;
      const slotEntries: Array<{ type?: string; lines?: string[]; bonded?: string[] }> = [];
      const slotKeys = new Set([broad, specific, ...(extraSpecifics ?? [])]);
      for (const key of new Set([...slotKeys, ...extraSoulCoreTypes])) {
        const sub = entry[key];
        if (!sub || !(slotKeys.has(key) || sub.type === 'SoulCore')) continue;
        if (key === 'shield' && extraSpecifics?.includes('shield') && entry[specific]) {
          // New catalogs include the shared Shield bucket alongside native subtype entries.
          const native = entry[specific]!;
          slotEntries.push({ ...sub, lines: native.lines?.length ? [] : sub.lines,
            bonded: native.bonded?.length ? [] : sub.bonded });
        } else slotEntries.push(sub);
      }
      for (const sub of slotEntries) {
        const augType = sub.type ?? 'Rune';
        for (const rl of sub.lines ?? []) {
          const key = `0:${normalizeBondedTemplate(rl)}`;
          const nums = extractNumericSignature(rl);
          if (nums.length === 0 && !validateShield) continue;
          const prev = rawSums.get(key);
          if (prev && prev.nums.length === nums.length) {
            for (let i = 0; i < nums.length; i++) prev.nums[i] = (prev.nums[i] ?? 0) + nums[i]!;
          } else if (!prev) {
            rawSums.set(key, { nums: [...nums], augType });
          }
        }
        for (const bl of sub.bonded ?? []) {
          const key = `1:${normalizeBondedTemplate(bl)}`;
          const nums = extractNumericSignature(bl);
          if (nums.length === 0 && !validateShield) continue;
          const prev = rawSums.get(key);
          if (prev && prev.nums.length === nums.length) {
            for (let i = 0; i < nums.length; i++) prev.nums[i] = (prev.nums[i] ?? 0) + nums[i]!;
          } else if (!prev) {
            rawSums.set(key, { nums: [...nums], augType });
          }
        }
      }
    }

    const taggedShieldLines = validateShield ? new Set((item.rawText ?? '').split(/\r?\n/)
      .filter(line => /\{rune\}/i.test(line))
      .map(line => cleanLocalItemModLine(line, game))) : undefined;
    const scaleIfUnscaled = (rawLine: string): string | undefined => {
      const clean = cleanLocalItemModLine(rawLine, game);
      if (rebuiltSoulCoreTemplates.has(normalizeBondedTemplate(clean))) return rawLine;
      const isBonded = /^Bonded\s*:/i.test(clean);
      const key = `${isBonded ? '1' : '0'}:${normalizeBondedTemplate(clean)}`;
      const expected = rawSums.get(key);
      if (!expected) {
        if (taggedShieldLines && (/\{rune\}/i.test(rawLine) || taggedShieldLines.has(clean))) return undefined;
        return rawLine;
      }
      const actualNums = extractNumericSignature(clean);
      if (actualNums.length !== expected.nums.length) return rawLine;
      const matchesRaw = actualNums.every((v, idx) => Math.abs(v - expected.nums[idx]!) < 1e-6);
      if (!matchesRaw) return rawLine;

      let effPct = augmentEffectPct;
      if (expected.augType === 'Rune') effPct += runeEffectPct;
      else if (expected.augType === 'SoulCore') effPct += soulCoreEffectPct;
      else if (expected.augType === 'Idol') effPct += idolEffectPct;
      if (effPct <= 0) return rawLine;

      const body = isBonded ? clean.replace(/^Bonded\s*:\s*/i, '').trim() : clean;
      const scaled = scaleRuneLineByEffect(body, 1 + effPct / 100);
      return isBonded ? `Bonded: ${scaled}` : scaled;
    };

    for (let i = outImplicits.length - 1; i >= 0; i--) {
      const scaled = scaleIfUnscaled(outImplicits[i]!);
      if (scaled === undefined) outImplicits.splice(i, 1);
      else outImplicits[i] = scaled;
    }
  }

  return { implicits: outImplicits, explicits: outExplicits };
}

function replaceNumericValues(line: string, newNums: readonly number[]): string {
  let idx = 0;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (full, sign: string) => {
    if (idx >= newNums.length) return full;
    const val = newNums[idx++]!;
    const rounded = Math.round(val * 10000) / 10000;
    return `${sign}${rounded}`;
  });
}

function getIdolSlotSubEntries(
  item: Item,
  entry: Record<string, { type?: string; lines?: string[]; bonded?: string[] }>,
  runes: Record<string, unknown>,
): Array<{ type?: string; lines?: string[]; bonded?: string[] }> {
  const { broad, specific } = getItemAugmentSlotTypes(item, runes);
  const candidateKeys: string[] = [];
  if (specific) candidateKeys.push(specific);
  if (['buckler', 'targe', 'crest shield', 'tower shield'].includes(specific)) candidateKeys.push('shield');
  if (specific === 'wand' || specific === 'staff' || specific === 'sceptre') {
    candidateKeys.push('caster');
  }
  if (broad && !candidateKeys.includes(broad)) candidateKeys.push(broad);

  const out: Array<{ type?: string; lines?: string[]; bonded?: string[] }> = [];
  const seen = new Set<object>();
  for (const key of candidateKeys) {
    const sub = entry[key];
    if (sub && !seen.has(sub)) {
      seen.add(sub);
      out.push(sub);
    }
  }
  return out;
}

const LOCAL_IDOL_BONDED_UNLOCK_RE =
  /(?:Other\s+)?Idols\s+socketed\s+in\s+this\s+item\s+gain\s+the\s+benefits\s+of\s+their\s+Bonded\s+modifiers/i;

function isLocalIdolBondedUnlockLine(rawLine: string): boolean {
  const clean = cleanLocalItemModLine(rawLine, 'poe2');
  return LOCAL_IDOL_BONDED_UNLOCK_RE.test(clean);
}

/**
 * Upstream PoB 2 `Classes/Item.lua` (`GetActiveModListForSlotNum` / `fromIdolUnlockSource`):
 * When an item carries `"(Other )Idols socketed in this item gain the benefits of their Bonded modifiers"`
 * (e.g. `Fox Idol` or `The Brass Dome` / `Darkness Enthroned`), bonded modifiers originating from
 * OTHER socketed `Idol`-type augments are unlocked even on non-Shaman characters, while:
 * - Bonded modifiers from the Idol that grants the local unlock itself (e.g. `Fox Idol`'s own
 *   `+5% to Quality of all Skills`) stay locked unless `allowBonded` is true;
 * - Bonded modifiers from non-Idol Runes (e.g. `Rune of the Blossom`, `Emergent Possibility`)
 *   remain locked unless `allowBonded` is true.
 *
 * Uses slot-scoped, value-budgeted provenance matching so non-Idol runes that share the same stat
 * template as a socketed Idol (e.g. `Panther Idol` +8% Chaos Res alongside `Emergent Possibility`
 * +13% Chaos Res) are never falsely unlocked.
 */
function unlockSocketedIdolBondedLines(
  item: Item,
  game: GameId,
  lines: readonly string[],
  allowBonded?: boolean,
): string[] {
  if (game !== 'poe2' || allowBonded) return [...lines];
  const allClean = [...item.implicits, ...item.explicits].map((l) =>
    cleanLocalItemModLine(l, game),
  );
  const hasIdolBondedEnabler = allClean.some((clean) =>
    LOCAL_IDOL_BONDED_UNLOCK_RE.test(clean),
  );
  if (!hasIdolBondedEnabler) return [...lines];

  const runeNames = extractItemRuneNames(item);
  if (runeNames.length === 0) {
    // Imported PoB text can contain baked rune lines without identifying the
    // augments. The local Idol unlock does not prove those lines came from
    // Idols: preserve Bonded gating unless their provenance is known.
    if (item.rawText) return [...lines];
    // Synthetic / manually constructed item with explicit Fox Idol unlock line and no `Rune:` metadata
    return lines.map((rawLine) => {
      const en = cleanLocalItemModLine(rawLine, game);
      if (!/^Bonded\s*:/i.test(en)) return rawLine;
      return en.replace(/^Bonded\s*:\s*/i, '').trim();
    });
  }

  let augmentEffectPct = 0;
  let actsAsOtherSlot = false;
  for (const clean of allClean) {
    if (/Socketed Items.*as though it was|Socketed Items act as/i.test(clean)) {
      actsAsOtherSlot = true;
    }
    const mEff = clean.match(/^(\d+)% increased effect of Socketed Augment Items$/i);
    if (mEff) augmentEffectPct += Number(mEff[1]);
  }
  const idolMult = 1 + augmentEffectPct / 100;

  const exactIdolCounts = new Map<string, { count: number; tpl: string; nums: number[] }>();
  const idolTemplateBudgets = new Map<string, { nums: number[]; count: number }>();
  const nonIdolTemplateSums = new Map<string, number[]>();

  const registerIdolLine = (rawBonded: string): void => {
    const scaled = idolMult !== 1 ? scaleRuneLineByEffect(rawBonded, idolMult) : rawBonded;
    const body = cleanLocalItemModLine(scaled, game).replace(/^Bonded\s*:\s*/i, '').trim();
    if (!body) return;
    const tpl = normalizeBondedTemplate(body);
    const nums = extractNumericSignature(body);
    const exactKey = body.toLowerCase();
    const prevExact = exactIdolCounts.get(exactKey);
    if (prevExact) {
      prevExact.count += 1;
    } else {
      exactIdolCounts.set(exactKey, { count: 1, tpl, nums });
    }
    const prevBudget = idolTemplateBudgets.get(tpl);
    if (prevBudget && prevBudget.nums.length === nums.length) {
      for (let i = 0; i < nums.length; i++) prevBudget.nums[i] = (prevBudget.nums[i] ?? 0) + nums[i]!;
      prevBudget.count += 1;
    } else if (!prevBudget) {
      idolTemplateBudgets.set(tpl, { nums: [...nums], count: 1 });
    }
  };

  const registerNonIdolLine = (rawBonded: string): void => {
    const scaled = idolMult !== 1 ? scaleRuneLineByEffect(rawBonded, idolMult) : rawBonded;
    const body = cleanLocalItemModLine(scaled, game).replace(/^Bonded\s*:\s*/i, '').trim();
    if (!body) return;
    const tpl = normalizeBondedTemplate(body);
    const nums = extractNumericSignature(body);
    if (nums.length === 0) return;
    const prev = nonIdolTemplateSums.get(tpl);
    if (prev && prev.length === nums.length) {
      for (let i = 0; i < nums.length; i++) prev[i] = (prev[i] ?? 0) + nums[i]!;
    } else if (!prev) {
      nonIdolTemplateSums.set(tpl, [...nums]);
    }
  };

  const ds = getPoe2RunesData();
  if (ds?.runes) {
    const byLower = new Map<string, Record<string, { type?: string; lines?: string[]; bonded?: string[] }>>();
    for (const [k, v] of Object.entries(ds.runes)) {
      if (v && typeof v === 'object') {
        byLower.set(k.trim().toLowerCase(), v as Record<string, { type?: string; lines?: string[]; bonded?: string[] }>);
      }
    }
    for (const rn of runeNames) {
      const entry = byLower.get(rn.trim().toLowerCase());
      if (!entry) continue;
      for (const sub of getIdolSlotSubEntries(item, entry, ds.runes)) {
        if (!Array.isArray(sub.bonded)) continue;
        // Upstream PoB2 #2827 (`fromIdolUnlockSource`): exclude the Idol granting the local unlock
        // itself so its own Bonded modifiers are not unlocked without global `allowBonded`.
        const isIdolUnlockSource =
          Array.isArray(sub.lines) && sub.lines.some(isLocalIdolBondedUnlockLine);
        if (sub.type === 'Idol' && !isIdolUnlockSource) {
          for (const bl of sub.bonded) registerIdolLine(bl);
        } else {
          for (const bl of sub.bonded) registerNonIdolLine(bl);
        }
      }
    }
  } else {
    // Minimal built-in fallback when poe2-runes.json dataset is not loaded (e.g. isolated unit tests).
    // Fox Idol's Body Armour slot grants the local unlock itself and must not unlock its own Bonded
    // quality; other Idols (e.g. Hawk Idol) and Fox Idol's Sceptre slot remain eligible.
    const { specific } = getItemAugmentSlotTypes(item);
    for (const rn of runeNames) {
      const lower = rn.trim().toLowerCase();
      if (lower === 'fox idol') {
        if (specific === 'sceptre' && !actsAsOtherSlot) {
          registerIdolLine('Minions have 30% increased Area of Effect');
        } else {
          registerNonIdolLine('+5% to Quality of all Skills');
        }
      } else if (lower === 'hawk idol') {
        if (specific === 'sceptre' && !actsAsOtherSlot) {
          registerIdolLine('8% increased Attack Speed while your Companion is in your Presence');
        } else {
          registerIdolLine('+12% to Cold Resistance');
        }
      }
    }
  }
  if (idolTemplateBudgets.size === 0) return [...lines];

  const resolved: Array<string[] | null> = new Array(lines.length).fill(null);

  // Pass 1: Consume exact individual Idol Bonded lines first so sibling non-Idol lines with the
  // same template cannot steal an Idol's budget.
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const en = cleanLocalItemModLine(rawLine, game);
    if (!/^Bonded\s*:/i.test(en)) {
      resolved[i] = [rawLine];
      continue;
    }
    const body = en.replace(/^Bonded\s*:\s*/i, '').trim();
    const exactEntry = exactIdolCounts.get(body.toLowerCase());
    if (exactEntry && exactEntry.count > 0) {
      exactEntry.count -= 1;
      const budget = idolTemplateBudgets.get(exactEntry.tpl);
      if (budget && budget.count > 0) {
        budget.count -= 1;
        for (let j = 0; j < exactEntry.nums.length && j < budget.nums.length; j++) {
          budget.nums[j] = Math.max(0, (budget.nums[j] ?? 0) - exactEntry.nums[j]!);
        }
      }
      resolved[i] = [body];
    }
  }

  // Pass 2: Handle remaining Bonded lines (multi-Idol aggregates, boolean Idol mods, or aggregated
  // Idol + non-Idol lines where only the proven Idol portion is unlocked).
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const pass1 = resolved[i];
    if (pass1) {
      out.push(...pass1);
      continue;
    }
    const rawLine = lines[i]!;
    const en = cleanLocalItemModLine(rawLine, game);
    const body = en.replace(/^Bonded\s*:\s*/i, '').trim();
    const tpl = normalizeBondedTemplate(body);
    const budget = idolTemplateBudgets.get(tpl);
    if (!budget || budget.count <= 0) {
      out.push(rawLine);
      continue;
    }
    const actualNums = extractNumericSignature(body);
    if (actualNums.length === 0 && budget.nums.length === 0) {
      budget.count -= 1;
      out.push(body);
      continue;
    }
    if (actualNums.length === budget.nums.length && budget.nums.every((v) => v > 1e-6)) {
      const matchesBudget = actualNums.every((v, idx) => Math.abs(v - budget.nums[idx]!) < 1e-6);
      if (matchesBudget) {
        budget.count = 0;
        for (let j = 0; j < budget.nums.length; j++) budget.nums[j] = 0;
        out.push(body);
        continue;
      }
      const nonIdolNums = nonIdolTemplateSums.get(tpl);
      if (
        nonIdolNums &&
        nonIdolNums.length === actualNums.length &&
        actualNums.every((v, idx) => Math.abs(v - (budget.nums[idx]! + nonIdolNums[idx]!)) < 1e-6)
      ) {
        const unlockedIdolPart = replaceNumericValues(body, budget.nums);
        const lockedNonIdolPart = `Bonded: ${replaceNumericValues(body, nonIdolNums)}`;
        budget.count = 0;
        for (let j = 0; j < budget.nums.length; j++) budget.nums[j] = 0;
        out.push(unlockedIdolPart, lockedNonIdolPart);
        continue;
      }
    }
    out.push(rawLine);
  }
  return out;
}

const ARMOUR_BASE_NAME_RE =
  /\b(?:shield|buckler|focus|targe|cuirass|plate|robe|garb|vestment|vestments|jacket|doublet|brigandine|coat|tunic|mail|regalia|raiment|mantle|garment|helmet|helm|crown|tiara|circlet|cap|hood|mask|burgonet|bascinet|greathelm|gloves|gauntlets|mitts|bracers|wraps|cuffs|boots|greaves|sandals|shoes|slippers|sabatons|leggings)\b/i;

const ZERO_BASE_DEFENCE_UNIQUES = new Set([
  'tabula rasa',
  'skin of the loyal',
  'skin of the lords',
  'the apostate',
  'foulborn the apostate',
]);

const CRAFTED_ITEM_RE = /^[^\S\r\n]*Crafted\s*:\s*true\b/im;
const ADVANCED_MAGNITUDE_HEADER_RE =
  /^[^\S\r\n]*\{\s*(?:(?:Prefix|Suffix|Unique|Implicit|Explicit|Crafted|Fractured|Enchant|Mutated|Veiled|Unveiled|Master)\s+Modifier\b|(?:[前后後][缀綴]|[传傳]奇|加密|[隐隱]匿)[词詞][缀綴])/im;
const UNROLLED_ITEM_RANGE_RE = /\{range:|\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/i;

interface ModMagnitudeRule {
  poe2Resistance?: Poe2ResistanceSources;
  modType?: 'implicit' | 'explicit' | 'enchant';
  tags: string[];
  anyTags?: [string, string];
  quality: number;
  multiplier?: number;
}

const MOD_MAGNITUDE_LINE_RE =
  /(?:\d+%\s+(?:increased|reduced)\s+(?:(?:.+?)\s+)?Modifier\s+magnitudes|\d+%\s+(?:increased|reduced)\s+effect\s+of\s+(?:Prefix|Suffix)es|Modifier\s+magnitudes\s+are\s+doubled)/i;

const MOD_MAGNITUDE_TAG_MAP: Record<string, string> = {
  defence: 'defences',
  enchantment: 'enchant',
  veiled: 'unveiled',
};

const HEURISTIC_SUFFIX_LINE_RE: readonly RegExp[] = [
  /to (?:Fire|Cold|Lightning|Chaos|all Elemental) Resistance/i,
  /to (?:Fire|Cold|Lightning) and (?:Fire|Cold|Lightning|Chaos) Resistance/i,
  /to (?:Strength|Dexterity|Intelligence|all Attributes)/i,
  /to (?:Strength|Dexterity) and (?:Dexterity|Intelligence)/i,
  /increased (?:Attack|Cast|Attack and Cast) Speed/i,
  /Critical (?:Strike|Hit) (?:Chance|Multiplier|Damage Bonus)/i,
  /Critical Damage Bonus/i,
  /to Accuracy Rating/i,
  /Regenerate .* (?:Life|Mana) per second/i,
  /increased Mana Regeneration Rate/i,
  /chance to Suppress Spell Damage/i,
  /increased Stun and Block Recovery/i,
  /increased Light Radius/i,
  /increased Rarity of Items found/i,
  /Damage over Time Multiplier/i,
];

const HEURISTIC_PREFIX_LINE_RE: readonly RegExp[] = [
  /to maximum (?:Life|Mana|Energy Shield)/i,
  /increased (?:Armour|Evasion Rating|Energy Shield|maximum Life|maximum Mana|maximum Energy Shield)/i,
  /Adds \d+ to \d+ .* Damage/i,
  /increased Elemental Damage with Attack Skills/i,
  /increased (?:Physical|Fire|Cold|Lightning|Chaos|Spell|Elemental) Damage/i,
  /increased Movement Speed/i,
  /to (?:Armour|Evasion Rating|Ward|Runic Ward)/i,
  /to Level of all/i,
];

/**
 * Parses upstream PoB 1 & PoB 2 modifier magnitude rules (`Classes/Item.lua:1299-1371`):
 * - `X% increased/reduced [Explicit|Implicit|Enchant|<tags>] Modifier magnitudes`
 * - `X% increased/reduced effect of Prefixes/Suffixes`
 * - `[Implicit|Explicit|Enchantment|<tags>] Modifier magnitudes are doubled` (`Eyes of the Greatwolf`)
 */
function extractModMagnitudeRules(lines: readonly string[], allowGeneral: boolean, game: GameId, item: Item): ModMagnitudeRule[] {
  const rules: ModMagnitudeRule[] = [];
  for (const raw of lines) {
    const clean = cleanLocalItemModLine(raw, game);
    if (!clean) continue;
    const resistance = game === 'poe2' && clean.match(EXPLICIT_RESISTANCE_MAGNITUDE);
    if (resistance) {
      rules.push({ modType: 'explicit', tags: ['resistance'], quality: Number(resistance[1]), poe2Resistance: poe2ResistanceSources(item) });
      continue;
    }
    if (!allowGeneral) continue;

    let amount = 0;
    let isReduced = false;
    let modTagsString = '';
    let multiplier: number | undefined;

    let m = clean.match(
      /^(\d+)%\s+(increased|reduced)\s+(?:(.+?)\s+)?Modifier\s+magnitudes$/i,
    );
    if (m) {
      amount = Number(m[1]);
      isReduced = m[2]!.toLowerCase() === 'reduced';
      modTagsString = (m[3] ?? '').trim().toLowerCase();
    } else if ((m = clean.match(/^(\d+)%\s+(increased|reduced)\s+effect\s+of\s+(Prefix|Suffix)es$/i))) {
      amount = Number(m[1]);
      isReduced = m[2]!.toLowerCase() === 'reduced';
      modTagsString = `explicit ${m[3]!.toLowerCase()}`;
    } else if ((m = clean.match(/^(?:(.+?)\s+)?Modifier\s+magnitudes\s+are\s+doubled$/i))) {
      amount = 100;
      multiplier = 2;
      modTagsString = (m[1] ?? '').trim().toLowerCase();
    } else {
      continue;
    }

    const quality = isReduced ? -amount : amount;
    if (modTagsString === 'explicit physical and chaos damage') {
      rules.push({
        modType: 'explicit',
        tags: ['damage'],
        anyTags: ['physical', 'chaos'],
        quality,
        multiplier,
      });
      continue;
    }

    let modType: 'implicit' | 'explicit' | 'enchant' | undefined;
    const tags: string[] = [];
    for (const rawWord of modTagsString.split(/\s+/).filter(Boolean)) {
      const word = MOD_MAGNITUDE_TAG_MAP[rawWord] ?? rawWord;
      if (word === 'implicit' || word === 'explicit' || word === 'enchant') {
        modType = word;
      } else {
        tags.push(word);
      }
    }
    if (!modType && tags.some(tag => tag === 'prefix' || tag === 'suffix' || tag === 'unveiled')) {
      modType = 'explicit';
    }
    rules.push({ modType, tags, quality, multiplier });
  }
  return rules;
}

function inferLineMagnitudeTags(
  rawLine: string,
  clean: string,
  bucket: 'implicit' | 'explicit',
  item: Item,
  game: GameId,
  poe2Resistance: boolean,
  atIndex?: ItemModLine,
) {
  const tagSet = new Set<string>();
  let matched: ItemModLine | undefined;
  const unscalableSuffixRe = /\s[-–—]\s*(?:Unscalable Value|无法缩放的数值|無法縮放的數值|数值不可调整|數值不可調整)\s*$/i;
  let unscalable = unscalableSuffixRe.test(rawLine) || unscalableSuffixRe.test(clean) ||
    (poe2Resistance && /\{unscalable\}/i.test(rawLine));
  let isEnchant = /\{enchant\}/i.test(rawLine);
  let isRune = /\{rune\}/i.test(rawLine);

  if (/\{desecrated\}|\(desecrated\)/i.test(rawLine)) tagSet.add('desecrated');
  if (/\{(?:veiled|unveiled)\}|\((?:veiled|unveiled)\)/i.test(rawLine)) tagSet.add('unveiled');
  if (
    game === 'poe1' &&
    bucket === 'explicit' &&
    item.rarity === 'UNIQUE' &&
    item.name.trim().toLowerCase() === 'cane of kulemak' &&
    !/magnitude/i.test(clean)
  ) {
    const rawText = item.rawText ?? '';
    const isPoe1AdvancedCopy =
      ADVANCED_MAGNITUDE_HEADER_RE.test(rawText) ||
      UNROLLED_ITEM_RANGE_RE.test(normalizeNumericRangeSeparators(stripRolledValueRanges(rawText)));
    if (isPoe1AdvancedCopy) {
      tagSet.add('unveiled');
    }
  }
  if (/\{prefix\}/i.test(rawLine)) tagSet.add('prefix');
  if (/\{suffix\}/i.test(rawLine)) tagSet.add('suffix');
  for (const mTags of rawLine.matchAll(/\{tags:([^}]+)\}/gi)) {
    for (const t of (mTags[1] ?? '').split(/[,\s]+/)) {
      const tl = t.trim().toLowerCase();
      if (tl) tagSet.add(MOD_MAGNITUDE_TAG_MAP[tl] ?? tl);
    }
  }

  if (Array.isArray(item.modLines) && item.modLines.length > 0) {
    const cleanLower = clean.toLowerCase();
    const matches = (ml: ItemModLine) => {
      if (bucket === 'explicit' && ml.bucket !== 'explicit') return false;
      if (bucket === 'implicit' && ml.bucket !== 'implicit' && ml.bucket !== 'enchant' && ml.bucket !== 'rune') {
        return false;
      }
      return cleanLocalItemModLine(ml.line, game).toLowerCase() === cleanLower;
    };
    // Identical rolls can have distinct scaling and Catalyst metadata.
    matched = atIndex && matches(atIndex) ? atIndex : item.modLines.find(matches);
    if (matched) {
      if (matched.unscalable) unscalable = true;
      if (matched.desecrated) tagSet.add('desecrated');
      if (matched.veiled) tagSet.add('unveiled');
      if (matched.bucket === 'enchant') isEnchant = true;
      if (matched.bucket === 'rune') isRune = true;
      for (const t of matched.modTags ?? []) {
        const tl = t.trim().toLowerCase();
        if (tl) tagSet.add(MOD_MAGNITUDE_TAG_MAP[tl] ?? tl);
      }
    }
  }

  // Affix side and domain are independent. Clipboard headers may supply one or both.
  if (bucket === 'explicit' && !tagSet.has('prefix') && !tagSet.has('suffix')) {
    if (HEURISTIC_SUFFIX_LINE_RE.some((re) => re.test(clean))) tagSet.add('suffix');
    else if (HEURISTIC_PREFIX_LINE_RE.some((re) => re.test(clean))) tagSet.add('prefix');
  }
  const affixTags = ['prefix', 'suffix', 'desecrated', 'unveiled'];
  const hasDomainTags = [...tagSet].some(tag => !affixTags.includes(tag));
  if (game === 'poe1' && hasDomainTags) return { tagSet, unscalable, isEnchant, isRune, matched };

  if (/\b(?:Armour|Evasion|Energy Shield|Ward|Defences)\b/i.test(clean)) tagSet.add('defences');
  if (/\bPhysical\b/i.test(clean)) tagSet.add('physical');
  if (/\bFire\b/i.test(clean)) {
    tagSet.add('fire');
    tagSet.add('elemental');
  }
  if (/\bCold\b/i.test(clean)) {
    tagSet.add('cold');
    tagSet.add('elemental');
  }
  if (/\bLightning\b/i.test(clean)) {
    tagSet.add('lightning');
    tagSet.add('elemental');
  }
  if (/\bElemental\b/i.test(clean)) tagSet.add('elemental');
  if (/\bChaos\b/i.test(clean)) tagSet.add('chaos');
  if (/\bDamage\b/i.test(clean)) tagSet.add('damage');
  if (/\b(?:Attack Speed|Cast Speed|Speed)\b/i.test(clean)) tagSet.add('speed');
  if (/\bCritical\b/i.test(clean)) tagSet.add('critical');
  if (/\b(?:Attack|Attacks|Physical|Fire|Cold|Lightning|Chaos)\b/i.test(clean) && /\b(?:Damage|Attack Speed|Accuracy)\b/i.test(clean)) {
    tagSet.add('attack');
  }
  if (/\b(?:Spell|Cast Speed)\b/i.test(clean)) tagSet.add('caster');
  if (/\bLife\b/i.test(clean)) tagSet.add('life');
  if (/\bMana\b/i.test(clean)) tagSet.add('mana');
  if (poe2Resistance ? RESISTANCE_BONUS.test(clean) : /\bResistance/i.test(clean)) tagSet.add('resistance');
  if (/\b(?:Strength|Dexterity|Intelligence|Attributes)\b/i.test(clean)) tagSet.add('attribute');
  return { tagSet, unscalable, isEnchant, isRune, matched };
}

function applyModMagnitudeRulesToLine(
  rawLine: string,
  bucket: 'implicit' | 'explicit',
  rules: readonly ModMagnitudeRule[],
  item: Item,
  game: GameId,
  index: number,
  modLine?: ItemModLine,
): string {
  if (rules.length === 0) return rawLine;
  const resistance = bucket === 'explicit' ? rules.find(rule => rule.poe2Resistance)?.poe2Resistance : undefined;
  const clean = resistance
    ? normalizeLocalItemModLine(rawLine, game).replace(/\{[^}]*\}/g, '').trim()
    : cleanLocalItemModLine(rawLine, game);
  if (!clean) return rawLine;
  if (MOD_MAGNITUDE_LINE_RE.test(clean) || (resistance && EXPLICIT_RESISTANCE_MAGNITUDE.test(clean))) return rawLine;
  if (/^Grants (?:Skill:|Level \d+ |[^\d]+$)/i.test(clean)) return rawLine;

  const { tagSet, unscalable, isEnchant, isRune, matched } = inferLineMagnitudeTags(
    rawLine, clean, bucket, item, game, Boolean(resistance), resistance?.modLines?.[index] ?? modLine,
  );
  if (unscalable || isRune) return rawLine;

  const catalystRoll = game === 'poe1'
    ? matched as (ItemModLine & { appliedCatalystQuality?: number; unscaledCatalystLine?: string }) | undefined
    : undefined;
  const poe1Catalyst = (catalystRoll?.appliedCatalystQuality ?? 0) / 100;
  const initialScalar = 1 + poe1Catalyst;
  let scalar = initialScalar;
  for (const rule of rules) {
    if (rule.modType === 'explicit' && bucket !== 'explicit') continue;
    if (rule.modType === 'implicit' && (bucket !== 'implicit' || isEnchant)) continue;
    if (rule.modType === 'enchant' && !isEnchant) continue;

    let match = true;
    for (const reqTag of rule.tags) {
      if (!tagSet.has(reqTag)) {
        match = false;
        break;
      }
    }
    if (match && rule.anyTags && !(tagSet.has(rule.anyTags[0]) || tagSet.has(rule.anyTags[1]))) {
      match = false;
    }
    if (!match) continue;
    if (rule.poe2Resistance && !hasPoe2RollMetadata(rule.poe2Resistance, rawLine, index, matched)) continue;

    if (rule.multiplier !== undefined) {
      scalar *= rule.multiplier;
    } else {
      scalar += rule.quality / 100;
    }
  }

  if (Math.abs(scalar - initialScalar) < 1e-9) return rawLine;
  const poe2Catalyst = resistance && tagSet.has('resistance') ? poe2ResistanceCatalyst(item, matched) : 0;
  const clamped = Math.max(0, scalar + poe2Catalyst);
  const isBonded = /^Bonded\s*:/i.test(clean);
  const body = isBonded ? clean.replace(/^Bonded\s*:\s*/i, '').trim() : clean;
  const unscaledBody = catalystRoll?.unscaledCatalystLine?.replace(/^Bonded\s*:\s*/i, '').trim();
  const bakedCatalyst = unscaledBody ? 0 : poe1Catalyst + poe2Catalyst;
  const scaled = scaleRuneLineByEffect(unscaledBody ?? body, clamped, bakedCatalyst, poe1Catalyst > 0);
  if (scaled === body) return rawLine;
  return isBonded ? `Bonded: ${scaled}` : scaled;
}

/**
 * Resolves Path of Building-authentic Local Armour & Local Weapon stats
 * (PoE 1 3.25+/3.30 & PoE 2 0.5 multiplicative quality formula) and returns
 * only the non-local modifiers that should be fed to the global `ModDB`.
 */
export function resolveItemEffectiveStats(
  item: Item,
  game: GameId,
  opts?: { allowBonded?: boolean; legacyAdditiveQuality?: boolean; playerLevel?: number },
): ResolvedItemStats {
  if (game === 'poe1' && (
    /cloak of defiance|卫道之袍|衛道之袍/i.test(`${item.name} ${item.nameZh ?? ''} ${item.nameZhTw ?? ''}`) ||
    (item.rarity === 'UNIQUE' && /^(?:lacquered garb|漆彩束衣)$/i.test(item.baseName))
  )) {
    // Tencent also uses these names for the Crown of the Inward Eye's Transfiguration of Mind.
    const resolveKeystone = (raw: string): string => raw.split(/\r?\n/).map(line =>
      /^(?:心灵升华|心靈昇華|Transfiguration of Mind)$/i.test(line.replace(/\{[^}]*\}/g, '').trim())
        ? 'Mind Over Matter'
        : line,
    ).join('\n');
    item = { ...item, implicits: item.implicits.map(resolveKeystone), explicits: item.explicits.map(resolveKeystone) };
  }
  const isNoPhysicalDamage = (line: string): boolean =>
    /^No Physical Damage$/i.test(cleanLocalItemModLine(line, game));
  const noPhysicalDamage = [...item.implicits, ...item.explicits].some(isNoPhysicalDamage);
  const zeroLocalPhysical = (weapon: WeaponBaseStats | undefined): WeaponBaseStats | undefined =>
    noPhysicalDamage && weapon ? { ...weapon, physicalMin: 0, physicalMax: 0 } : weapon;
  const isPoe2Sceptre = game === 'poe2' && /\bsceptre\b/i.test(item.baseName);
  const hasInherentSpiritBase =
    isPoe2Sceptre || (game === 'poe2' && typeof item.spiritBase === 'number' && item.spiritBase > 0);
  const hasModMagnitudeLine = [...item.implicits, ...item.explicits].some((l) => {
    const clean = cleanLocalItemModLine(l, game);
    return MOD_MAGNITUDE_LINE_RE.test(clean) || (game === 'poe2' && EXPLICIT_RESISTANCE_MAGNITUDE.test(clean));
  });
  // Hand-crafted starter presets & non-armour/non-weapon items (e.g. Darkness Enthroned belt) without `localStatsPrecomputed`
  const lazyPoe2Base = game === 'poe2' && (item.rawText || item.baseTypeId ||
    item.implicits.some(line => /Bejewelled|珠宝镶嵌|珠寶鑲嵌/i.test(line))) && !item.weaponStats && !item.armourStats
    ? getBaseItemStats(item.baseName, 0, game, item) : undefined;
  // Hand Wraps have no base defence array; their implicit supplies all local defences.
  const isNonArmourSlot = Boolean(item.weaponStats) ||
    ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3', 'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt'].includes(item.slotType ?? '');
  const needsPoe2LocalArmour = game === 'poe2' && !isNonArmourSlot && (
    (!item.armourStats && ['Body Armour', 'Helmet', 'Gloves', 'Boots'].includes(item.slotType ?? '')) ||
    [...item.implicits, ...item.explicits].some(raw => {
      const line = cleanLocalItemModLine(raw, game);
      return /^Has no Energy Shield$/i.test(line) ||
        /^(?:Has )?\+[\d.]+ to (?:maximum )?(?:Armour|Evasion Rating|Energy Shield|Runic Ward) per (?:(?:\d+) player levels|(?:player )?level)$/i.test(line);
    })
  );
  const isLocalAttrReqLine = (l: string): boolean => {
    const clean = cleanLocalItemModLine(l, game);
    return /^(?:\d+(?:\.\d+)?%\s+(?:reduced|increased)\s+Attribute Requirements|Has no Attribute Requirements)$/i.test(clean);
  };
  const isEquipAttrReqItem = !/Jewel$/i.test(item.baseName);
  if (
    item.localStatsPrecomputed === undefined &&
    !item.weaponStats &&
    !item.armourStats &&
    !lazyPoe2Base?.weapon &&
    !lazyPoe2Base?.armour &&
    !needsPoe2LocalArmour &&
    !hasInherentSpiritBase &&
    !hasModMagnitudeLine
  ) {
    const augNoPre = applyPoe2SocketedAugmentBonuses(item, game, item.implicits, item.explicits);
    return {
      armourStats: item.armourStats,
      weaponStats: zeroLocalPhysical(item.weaponStats),
      globalImplicits: unlockSocketedIdolBondedLines(item, game, augNoPre.implicits, opts?.allowBonded)
        .filter(line => (!item.weaponStats || !isNoPhysicalDamage(line)) && (!isEquipAttrReqItem || !isLocalAttrReqLine(line))),
      globalExplicits: unlockSocketedIdolBondedLines(item, game, augNoPre.explicits, opts?.allowBonded)
        .filter(line => (!item.weaponStats || !isNoPhysicalDamage(line)) && (!isEquipAttrReqItem || !isLocalAttrReqLine(line))),
    };
  }

  // Items with populated weaponStats/armourStats and omitted `localStatsPrecomputed` keep their
  // precomputed stats while still stripping local mods and running Sceptre Spirit / reloadTime.
  const treatAsPrecomputed =
    item.localStatsPrecomputed === true ||
    (item.localStatsPrecomputed === undefined && Boolean(item.armourStats || item.weaponStats));

  const augResolved = applyPoe2SocketedAugmentBonuses(item, game, item.implicits, item.explicits);
  const rawEffectiveImplicits = unlockSocketedIdolBondedLines(item, game, augResolved.implicits, opts?.allowBonded);
  const rawEffectiveExplicits = unlockSocketedIdolBondedLines(item, game, augResolved.explicits, opts?.allowBonded);

  const rawText = item.rawText ?? '';
  const isPobCrafted = CRAFTED_ITEM_RE.test(rawText);
  const isAdvancedCopy = game === 'poe1' && ADVANCED_MAGNITUDE_HEADER_RE.test(rawText);
  const hasUnrolledRangeMarker = hasModMagnitudeLine && [rawText, ...rawEffectiveImplicits, ...rawEffectiveExplicits].some(line =>
    UNROLLED_ITEM_RANGE_RE.test(normalizeNumericRangeSeparators(stripRolledValueRanges(line))),
  );
  const isUnbakedPoe1MagnitudeItem = game === 'poe1' &&
    (isPobCrafted || hasUnrolledRangeMarker || isAdvancedCopy || (!rawText && !item.localStatsPrecomputed));
  const canApplyModMagnitude = isUnbakedPoe1MagnitudeItem ||
    (game === 'poe2' && !treatAsPrecomputed && (!rawText || isPobCrafted || hasUnrolledRangeMarker));
  const modMagnitudeRules = hasModMagnitudeLine && (!treatAsPrecomputed || isUnbakedPoe1MagnitudeItem)
    ? extractModMagnitudeRules([...rawEffectiveImplicits, ...rawEffectiveExplicits], canApplyModMagnitude, game, item)
    : [];
  const applyMagnitude = (lines: string[], bucket: 'implicit' | 'explicit'): string[] => {
    if (modMagnitudeRules.length === 0) return lines;
    const modLines = game === 'poe1' ? item.modLines?.filter(mod => bucket === 'explicit'
      ? mod.bucket === 'explicit'
      : mod.bucket === 'implicit' || mod.bucket === 'enchant' || mod.bucket === 'rune') : undefined;
    return lines.map((line, index) =>
      applyModMagnitudeRulesToLine(line, bucket, modMagnitudeRules, item, game, index, modLines?.[index]),
    );
  };
  const effectiveImplicits = applyMagnitude(rawEffectiveImplicits, 'implicit');
  const effectiveExplicits = applyMagnitude(rawEffectiveExplicits, 'explicit');
  const canRecomputeMagnitudeStats = isUnbakedPoe1MagnitudeItem && (isPobCrafted || isAdvancedCopy);

  const hasPrecomputedSpiritHeader = Boolean(
    item.rawText && /^(?:Spirit|精魂)\s*[:：]\s*\+?\d+/im.test(item.rawText),
  );
  // A local "Has No Spirit" also suppresses a saved panel or pre-baked flat implicit.
  const noSpirit = hasInherentSpiritBase && [...effectiveImplicits, ...effectiveExplicits].some((line) =>
    /^Has No Spirit$/i.test(cleanLocalItemModLine(line, game)),
  );
  const hasImplicitFlatSpirit = effectiveImplicits.some((l) =>
    /^\+\d+\s+to\s+Spirit$/i.test(cleanLocalItemModLine(l, game)),
  );
  // Upstream PoB2 Item.lua:2493-2496: Sceptre inherent 100 base Spirit (or `item.spiritBase`) + local flat Spirit
  // is scaled by local `% increased/reduced Spirit` (and NOT scaled by weapon quality).
  // Preserve `!hasImplicitFlatSpirit` when `!item.rawText` so synthetic/WeGame items with pre-baked `+100` do not double-count.
  const injectSceptreBaseSpirit =
    hasInherentSpiritBase && (Boolean(item.rawText) || !hasImplicitFlatSpirit);
  const isLocalSceptreSpiritLine = (l: string): boolean => {
    const clean = cleanLocalItemModLine(l, game);
    if (/^Has No Spirit$/i.test(clean)) return true;
    if (/^\d+%\s+(?:increased|reduced)\s+Spirit$/i.test(clean)) return true;
    if ((noSpirit || injectSceptreBaseSpirit) && /^\+\d+\s+to\s+Spirit$/i.test(clean)) return true;
    return false;
  };
  // Only items with an inherent Spirit base (Sceptres / `item.spiritBase`) have local Spirit;
  // never strip global `% increased Spirit` from non-Sceptre items!
  // Also strip local `reduced/increased Attribute Requirements` on weapons/armour so they stay local to the item.
  const stripLocalSpirit = (lines: readonly string[]): string[] => {
    const stripSpirit = hasInherentSpiritBase && (noSpirit || hasPrecomputedSpiritHeader || injectSceptreBaseSpirit);
    if (!stripSpirit && !isEquipAttrReqItem) return [...lines];
    return lines.filter((l) => (!stripSpirit || !isLocalSceptreSpiritLine(l)) && (!isEquipAttrReqItem || !isLocalAttrReqLine(l)));
  };

  const extraSceptreImplicits: string[] = [];
  if (injectSceptreBaseSpirit && !noSpirit) {
    let localFlatSpirit = 0;
    let localSpiritInc = 0;
    const spiritHeaderMatch = item.rawText?.match(/^(?:Spirit|精魂)\s*[:：]\s*\+?(\d+)/im);
    const spiritHeaderVal = spiritHeaderMatch ? Number(spiritHeaderMatch[1]) : undefined;
    for (const l of [...effectiveImplicits, ...effectiveExplicits]) {
      const clean = cleanLocalItemModLine(l, game);
      const mFlat = clean.match(/^\+(\d+)\s+to\s+Spirit$/i);
      if (mFlat) {
        // The codec adds the saved panel header as an implicit. Rebuild local
        // Spirit from the actual modifiers, as PoB does, rather than counting
        // the imported header as an additional local flat modifier.
        if (spiritHeaderVal !== undefined && effectiveImplicits.includes(l) && Number(mFlat[1]) === spiritHeaderVal) continue;
        localFlatSpirit += Number(mFlat[1]);
        continue;
      }
      const mSp = clean.match(/^(\d+)%\s+(increased|reduced)\s+Spirit$/i);
      if (mSp) {
        localSpiritInc += (mSp[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mSp[1]);
      }
    }
    // When `item.spiritBase` came from a precomputed panel header (`Spirit: 150`) on a Sceptre
    // that also has local Spirit modifiers, rebuild from the inherent 100 base so XML round-trips
    // never double-apply `% increased Spirit`.
    const isPrecomputedPanelSpirit =
      isPoe2Sceptre &&
      spiritHeaderVal !== undefined &&
      item.spiritBase === spiritHeaderVal &&
      (localSpiritInc !== 0 || localFlatSpirit !== 0);
    const baseSpirit = isPrecomputedPanelSpirit ? 100 : (item.spiritBase ?? 100);
    const totalSceptreSpirit = Math.round(
      (baseSpirit + localFlatSpirit) * Math.max(0, 1 + localSpiritInc / 100),
    );
    extraSceptreImplicits.push(`+${totalSceptreSpirit} to Spirit`);
  }

  const isWeapon = Boolean(item.weaponStats || lazyPoe2Base?.weapon);
  const isArmour =
    !isWeapon &&
    (Boolean(item.armourStats || lazyPoe2Base?.armour) || needsPoe2LocalArmour ||
      item.slotType === 'Body Armour' ||
      item.slotType === 'Helmet' ||
      item.slotType === 'Gloves' ||
      item.slotType === 'Boots' ||
      ARMOUR_BASE_NAME_RE.test(item.baseName));

  if (!isWeapon && !isArmour) {
    return {
      armourStats: item.armourStats,
      weaponStats: item.weaponStats,
      globalImplicits: [...extraSceptreImplicits, ...stripLocalSpirit(effectiveImplicits)],
      globalExplicits: stripLocalSpirit(effectiveExplicits),
    };
  }

  const globalImplicits: string[] = [];
  const globalExplicits: string[] = [];

  // PoE 1 Harvest Alternate Quality enchants on both Armour and Weapons (`ModParser.lua:5958-5972`):
  // "[Grants ]<stat> per <N>% Quality" (e.g. "Grants +1 to Strength per 2% Quality",
  // "1% increased Elemental Damage per 2% Quality", "1% increased Area of Effect per 4% Quality").
  // Local weapon enchants (Attack Speed / Crit Chance / Weapon Range per Quality) are already
  // consumed by `tryConsumeLocalWeaponMod` before `expandQualityGrant` runs.
  // PoB loads the effective quality from its header, including on Crafted items.
  const qualityIncludesLocalBonus = /^\s*(?:Quality|品质|品質)\s*[:：]\s*\+?\d+/im.test(rawText);
  const localBonusQuality = game === 'poe1' && !qualityIncludesLocalBonus
    ? [...effectiveImplicits, ...effectiveExplicits].reduce((total, line) => {
        const clean = cleanLocalItemModLine(line, game);
        return total + Number(clean.match(/^\+(\d+)%\s+to\s+Quality$/i)?.[1] ?? 0);
      }, 0)
    : 0;
  const effectiveQuality = item.quality + localBonusQuality;
  const expandQualityGrant = (rawLine: string): string => {
    const clean = cleanLocalItemModLine(rawLine, game);
    const mGrant = clean.match(/^(?:Grants\s+)?(.+?)\s+per\s+(\d+)%\s+Quality$/i);
    if (!mGrant) return rawLine;
    const step = Number(mGrant[2]);
    const steps = step > 0 ? Math.floor(effectiveQuality / step) : 0;
    if (steps <= 0) return '';
    const stat = mGrant[1]!.trim();
    const accuracy = game === 'poe1' && stat.match(/^(\d+)% increased Accuracy(?: Rating)?$/i);
    return accuracy ? `${Number(accuracy[1]) * steps}% increased Global Accuracy Rating` : scaleRuneLineByEffect(stat, steps);
  };

  if (isArmour) {
    let baseArmourFromDb = getBaseItemStats(item.baseName, 0, game, item)?.armour;
    if (game === 'poe2' && !treatAsPrecomputed) {
      const evasion = resolvePoe2BaseEvasion(item);
      if (evasion !== undefined) baseArmourFromDb = { ...baseArmourFromDb, evasion };
    }
    const baseBlockFromDb = baseArmourFromDb?.blockChance;
    const isShield =
      /\b(?:shield|buckler|targe)\b/i.test(item.baseName) ||
      Boolean(baseBlockFromDb || item.armourStats?.blockChance);

    const acc: LocalArmourAccum = {
      flatArmour: 0,
      flatEvasion: 0,
      flatEs: 0,
      flatBlock: 0,
      incBlock: 0,
      flatWard: 0,
      incArmour: 0,
      incEvasion: 0,
      incEs: 0,
      incWard: 0,
      noQualityDefences: false,
      noEnergyShield: item.name.trim().toLowerCase() === "geofri's sanctuary",
    };
    let scaledLocalDefences = false;
    for (const [index, line] of effectiveImplicits.entries()) {
      if (!tryConsumeLocalArmourMod(line, game, acc, opts?.allowBonded, isShield, game === 'poe2' ? opts?.playerLevel ?? 0 : undefined, game === 'poe1')) {
        const expanded = expandQualityGrant(line);
        if (expanded) globalImplicits.push(expanded);
      } else if (line !== rawEffectiveImplicits[index]) {
        scaledLocalDefences = true;
      }
    }
    for (const [index, line] of effectiveExplicits.entries()) {
      if (!tryConsumeLocalArmourMod(line, game, acc, opts?.allowBonded, isShield, game === 'poe2' ? opts?.playerLevel ?? 0 : undefined, game === 'poe1')) {
        const expanded = expandQualityGrant(line);
        if (expanded) globalExplicits.push(expanded);
      } else if (line !== rawEffectiveExplicits[index]) {
        scaledLocalDefences = true;
      }
    }

    const zeroBaseDefences = ZERO_BASE_DEFENCE_UNIQUES.has(item.name.trim().toLowerCase());
    if (treatAsPrecomputed && !zeroBaseDefences && !(canRecomputeMagnitudeStats && scaledLocalDefences && baseArmourFromDb)) {
      let preArmour = item.armourStats;
      if (game === 'poe2' && preArmour?.ward === undefined && acc.flatWard > 0) {
        const baseWard = getBaseItemStats(item.baseName, 0, game, item)?.armour?.ward ?? 0;
        const qMult = acc.noQualityDefences ? 1 : 1 + Math.max(0, item.quality) / 100;
        preArmour = { ...preArmour,
          ward: Math.round((baseWard + acc.flatWard) * Math.max(0, 1 + acc.incWard / 100) * qMult) };
      }
      if (acc.noEnergyShield) preArmour = { ...preArmour, energyShield: 0 };
      if (game === 'poe1' && preArmour && item.quality > 0 && !acc.noQualityDefences) {
        const rebase = (
          key: 'armour' | 'evasion' | 'energyShield' | 'ward',
          localInc: number, flat: number, percentileName: string,
        ) => {
          const header = preArmour?.[key];
          if (!header) return;
          const quality = item.quality / 100;
          const inc = localInc / 100;
          const percentile = item.rawText?.match(new RegExp(`^\\s*${percentileName}BasePercentile\\s*:\\s*([\\d.]+)`, 'im'));
          // PoB's explicit base percentile takes precedence over a saved panel
          // value. Maximum rolls can be reconstructed exactly from base data,
          // including bases whose defences changed since the item was saved.
          if (Number(percentile?.[1]) === 1 && baseArmourFromDb?.[key]) {
            preArmour = { ...preArmour,
              [key]: Math.round((baseArmourFromDb[key]! + flat) * (1 + inc) * (1 + quality)) };
            return;
          }
          if (!opts?.legacyAdditiveQuality || localInc === 0) return;
          const rebased = Math.round(header * (1 + inc) * (1 + quality) / (1 + inc + quality));
          preArmour = { ...preArmour, [key]: rebased };
        };
        rebase('armour', acc.incArmour, acc.flatArmour, 'Armour');
        rebase('evasion', acc.incEvasion, acc.flatEvasion, 'Evasion');
        rebase('energyShield', acc.incEs, acc.flatEs, 'EnergyShield');
        rebase('ward', acc.incWard, acc.flatWard, 'Ward');
      }
      const hasPrecomputedBlockHeader = Boolean(
        item.rawText && /^\s*(?:Chance to Block|Block Chance|格挡几率)\s*[:：]\s*\d+/im.test(item.rawText),
      );
      if (preArmour && isShield && !hasPrecomputedBlockHeader) {
        const baseBlock = baseBlockFromDb ?? preArmour.blockChance;
        if (baseBlock || acc.flatBlock) {
          preArmour = {
            ...preArmour,
            blockChance: Math.min(
              100,
              Math.floor(
                ((baseBlock ?? 0) + acc.flatBlock) * Math.max(0, 1 + acc.incBlock / 100) + 1e-9,
              ),
            ),
          };
        }
      }
      return {
        armourStats: preArmour,
        weaponStats: undefined,
        globalImplicits: stripLocalSpirit(globalImplicits),
        globalExplicits: stripLocalSpirit(globalExplicits),
      };
    }

    // Compute exact PoB 3.30 / PoE 2 0.5 local Armour/Evasion/ES/Ward with multiplicative Quality
    const rawBase = zeroBaseDefences ? {} : (baseArmourFromDb ?? item.armourStats ?? {});
    const qMult = acc.noQualityDefences ? 1 : 1 + Math.max(0, item.quality) / 100;
    const baseArm = (rawBase.armour ?? 0) + acc.flatArmour;
    const baseEva = (rawBase.evasion ?? 0) + acc.flatEvasion;
    const baseEs = acc.noEnergyShield ? 0 : (rawBase.energyShield ?? 0) + acc.flatEs;
    const baseWard = (rawBase.ward ?? 0) + acc.flatWard;
    const rawBlock = (rawBase.blockChance ?? 0) + acc.flatBlock;

    const computedArmour: ArmourBaseStats = {
      ...(baseArm > 0 ? { armour: Math.round(baseArm * Math.max(0, 1 + acc.incArmour / 100) * qMult) } : {}),
      ...(baseEva > 0 ? { evasion: Math.round(baseEva * Math.max(0, 1 + acc.incEvasion / 100) * qMult) } : {}),
      ...(acc.noEnergyShield ? { energyShield: 0 } : baseEs > 0 ? { energyShield: Math.round(baseEs * Math.max(0, 1 + acc.incEs / 100) * qMult) } : {}),
      ...(baseWard > 0 ? { ward: Math.round(baseWard * Math.max(0, 1 + acc.incWard / 100) * qMult) } : {}),
      ...(rawBlock > 0
        ? {
            blockChance: Math.min(
              100,
              Math.floor(rawBlock * Math.max(0, 1 + acc.incBlock / 100) + 1e-9),
            ),
          }
        : {}),
    };

    return {
      armourStats: Object.keys(computedArmour).length > 0 ? computedArmour : undefined,
      weaponStats: undefined,
      globalImplicits: stripLocalSpirit(globalImplicits),
      globalExplicits: stripLocalSpirit(globalExplicits),
    };
  }

  // Weapon local computation
  const baseWeaponFromDb = getBaseItemStats(item.baseName, 0, game, item)?.weapon;
  const rawBaseWeapon = baseWeaponFromDb ?? item.weaponStats;
  const resolvedWeaponType = normalizeWeaponType(
    item.baseName,
    rawBaseWeapon?.weaponType ?? item.weaponStats?.weaponType ?? '',
  ) as WeaponBaseStats['weaponType'];
  const isCrossbow =
    resolvedWeaponType === 'Crossbow' || /\bcrossbow\b/i.test(item.baseName);

  const acc: LocalWeaponAccum = {
    flatPhysMin: 0,
    flatPhysMax: 0,
    incPhys: 0,
    incEle: 0,
    incFire: 0,
    incCold: 0,
    incLightning: 0,
    incAttackSpeed: 0,
    incReloadSpeed: 0,
    flatCrit: 0,
    incCrit: 0,
    noQualityPhys: false,
    eleDamage: {},
  };
  let scaledLocalWeapon = false;
  for (const [index, line] of effectiveImplicits.entries()) {
    if (isNoPhysicalDamage(line)) continue;
    if (!tryConsumeLocalWeaponMod(line, game, acc, opts?.allowBonded, item.quality, isCrossbow)) {
      const expanded = expandQualityGrant(line);
      if (expanded) globalImplicits.push(expanded);
    } else if (line !== rawEffectiveImplicits[index]) {
      scaledLocalWeapon = true;
    }
  }
  for (const [index, line] of effectiveExplicits.entries()) {
    if (isNoPhysicalDamage(line)) continue;
    if (!tryConsumeLocalWeaponMod(line, game, acc, opts?.allowBonded, item.quality, isCrossbow)) {
      const expanded = expandQualityGrant(line);
      if (expanded) globalExplicits.push(expanded);
    } else if (line !== rawEffectiveExplicits[index]) {
      scaledLocalWeapon = true;
    }
  }

  const baseReloadTime =
    isCrossbow
      ? (rawBaseWeapon?.reloadTime ?? CROSSBOW_BASE_RELOAD_TABLE[item.baseName.trim().toLowerCase()])
      : undefined;

  if (treatAsPrecomputed && !(canRecomputeMagnitudeStats && scaledLocalWeapon && baseWeaponFromDb)) {
    let preReloadTime = item.weaponStats?.reloadTime;
    if (isCrossbow && preReloadTime === undefined && baseReloadTime) {
      let localAsInc = acc.incAttackSpeed;
      if (localAsInc === 0 && rawBaseWeapon?.attacksPerSecond && item.weaponStats?.attacksPerSecond) {
        localAsInc = (item.weaponStats.attacksPerSecond / rawBaseWeapon.attacksPerSecond - 1) * 100;
      }
      const reloadSpeedInc = acc.incReloadSpeed + localAsInc;
      preReloadTime = Math.round((baseReloadTime / Math.max(0.05, 1 + reloadSpeedInc / 100)) * 100) / 100;
    }
    let preEleDamage = item.weaponStats?.elementalDamage;
    // Synthetic items with `localStatsPrecomputed === undefined` and populated `weaponStats`
    // may still declare flat elemental/chaos damage only in `explicits`/`implicits` rather than
    // baking it into `weaponStats.elementalDamage`. Fold any missing damage types into `weaponStats`
    // before stripping them from `globalExplicits` so they neither vanish nor double-count.
    if (item.localStatsPrecomputed === undefined && item.weaponStats) {
      let mergedSyntheticEle: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> | undefined;
      for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const addR = acc.eleDamage[dt];
        if (!addR || preEleDamage?.[dt]) continue;
        let [mn, mx] = addR;
        if (dt !== 'Chaos') {
          const localInc =
            acc.incEle +
            (dt === 'Fire' ? acc.incFire : dt === 'Cold' ? acc.incCold : acc.incLightning);
          if (localInc !== 0) {
            const mult = Math.max(0, 1 + localInc / 100);
            mn = Math.round(mn * mult);
            mx = Math.round(mx * mult);
          }
        }
        if (mn > 0 || mx > 0) {
          mergedSyntheticEle ??= { ...(preEleDamage ?? {}) };
          mergedSyntheticEle[dt] = [mn, mx];
        }
      }
      if (mergedSyntheticEle) {
        preEleDamage = mergedSyntheticEle;
      }
    }
    const preWeapon = item.weaponStats
      ? {
          ...item.weaponStats,
          weaponType: resolvedWeaponType,
          ...(preEleDamage && Object.keys(preEleDamage).length > 0 ? { elementalDamage: preEleDamage } : {}),
          ...(preReloadTime !== undefined ? { reloadTime: preReloadTime } : {}),
        }
      : undefined;
    return {
      armourStats: undefined,
      weaponStats: zeroLocalPhysical(preWeapon),
      globalImplicits: [...extraSceptreImplicits, ...stripLocalSpirit(globalImplicits)],
      globalExplicits: stripLocalSpirit(globalExplicits),
    };
  }

  const rawBase = rawBaseWeapon!;
  const qMult = acc.noQualityPhys ? 1 : 1 + Math.max(0, item.quality) / 100;
  const physMin = Math.round((rawBase.physicalMin + acc.flatPhysMin) * (1 + acc.incPhys / 100) * qMult);
  const physMax = Math.round((rawBase.physicalMax + acc.flatPhysMax) * (1 + acc.incPhys / 100) * qMult);
  const attacksPerSecond = Math.round(rawBase.attacksPerSecond * (1 + acc.incAttackSpeed / 100) * 100) / 100;
  const critChance = Math.round((rawBase.critChance + acc.flatCrit) * (1 + acc.incCrit / 100) * 100) / 100;
  const reloadTime =
    isCrossbow && baseReloadTime !== undefined
      ? Math.round((baseReloadTime / Math.max(0.05, 1 + (acc.incReloadSpeed + acc.incAttackSpeed) / 100)) * 100) / 100
      : rawBase.reloadTime;

  const mergedEle: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> = {};
  for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const baseR = rawBase.elementalDamage?.[dt];
    const addR = acc.eleDamage[dt];
    if (baseR || addR) {
      let mn = (baseR?.[0] ?? 0) + (addR?.[0] ?? 0);
      let mx = (baseR?.[1] ?? 0) + (addR?.[1] ?? 0);
      if (dt !== 'Chaos') {
        const localInc =
          acc.incEle +
          (dt === 'Fire' ? acc.incFire : dt === 'Cold' ? acc.incCold : acc.incLightning);
        if (localInc !== 0) {
          const mult = Math.max(0, 1 + localInc / 100);
          mn = Math.round(mn * mult);
          mx = Math.round(mx * mult);
        }
      }
      if (mn > 0 || mx > 0) {
        mergedEle[dt] = [mn, mx];
      }
    }
  }

  const computedWeapon: WeaponBaseStats = {
    ...rawBase,
    weaponType: resolvedWeaponType,
    physicalMin: physMin,
    physicalMax: physMax,
    elementalDamage: Object.keys(mergedEle).length > 0 ? mergedEle : undefined,
    attacksPerSecond,
    critChance,
    ...(reloadTime !== undefined ? { reloadTime } : {}),
  };

  return {
    armourStats: undefined,
    weaponStats: zeroLocalPhysical(computedWeapon),
    globalImplicits: [...extraSceptreImplicits, ...stripLocalSpirit(globalImplicits)],
    globalExplicits: stripLocalSpirit(globalExplicits),
  };
}
