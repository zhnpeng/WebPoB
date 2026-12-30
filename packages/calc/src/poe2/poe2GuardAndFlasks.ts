import { getCleanItemModLines } from '@webpob/core';
import { parseModLines } from '../modParser.js';
import type { Build, EquipmentSlotId, Item } from '@webpob/core';
import { getBaseItemStats } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import type { ModDB } from '../modDb.js';
import { applyModTagEval, evaluateModTags } from '../modTagEval.js';

/** Official PoB2 Data/Bases/flask.lua: local recovery amount and base duration. */
export const POE2_RECOVERY_FLASK_BASES: Readonly<Record<string, { recovery: number; duration: number }>> = {
  'Lesser Life Flask': { recovery: 50, duration: 3 },
  'Medium Life Flask': { recovery: 90, duration: 5 },
  'Greater Life Flask': { recovery: 150, duration: 4 },
  'Grand Life Flask': { recovery: 260, duration: 5 },
  'Giant Life Flask': { recovery: 340, duration: 4 },
  'Colossal Life Flask': { recovery: 450, duration: 4 },
  'Gargantuan Life Flask': { recovery: 710, duration: 5 },
  'Transcendent Life Flask': { recovery: 840, duration: 4 },
  'Ultimate Life Flask': { recovery: 920, duration: 3 },
  'Lesser Mana Flask': { recovery: 50, duration: 2 },
  'Medium Mana Flask': { recovery: 70, duration: 3 },
  'Greater Mana Flask': { recovery: 90, duration: 2.5 },
  'Grand Mana Flask': { recovery: 110, duration: 2.5 },
  'Giant Mana Flask': { recovery: 165, duration: 3.5 },
  'Colossal Mana Flask': { recovery: 165, duration: 2.5 },
  'Gargantuan Mana Flask': { recovery: 185, duration: 2 },
  'Transcendent Mana Flask': { recovery: 285, duration: 3.5 },
  'Ultimate Mana Flask': { recovery: 310, duration: 3 },
  'Anemic Flask': { recovery: 333, duration: 3 },
};

type Resource = 'Life' | 'Mana';

// Data/Bases/flask.lua supplies these when the compact base registry omits flasks.
const flaskChargeCaps: Record<string, number> = {
  'Anemic Flask': 50,
  'Lesser Life Flask': 60, 'Lesser Mana Flask': 60,
  'Medium Life Flask': 65, 'Medium Mana Flask': 65,
  'Greater Life Flask': 70, 'Greater Mana Flask': 70,
};

function recoveryBaseName(item: Item): string | undefined {
  const names = `${item.baseName} ${item.name}`.toLowerCase();
  return Object.keys(POE2_RECOVERY_FLASK_BASES).find(name => names.includes(name.toLowerCase()));
}

export function poe2FlaskResource(item: Item): Resource | undefined {
  const base = getBaseItemStats(item.baseName, 0, 'poe2');
  if (base?.subType === 'Mana' || base?.subType === 'Life') return base.subType;
  const tags = base?.tags ?? base?.craftTags;
  if (tags?.includes('mana_flask')) return 'Mana';
  if (tags?.includes('life_flask')) return 'Life';
  // Compact base exports may omit flasks, including hidden unique bases.
  const names = `${item.baseName} ${item.name}`;
  if (/\b(?:Anemic|Mana) Flask\b|魔力[药藥][剂劑]|贫血药剂|貧血藥劑/i.test(names)) return 'Mana';
  if (/\bLife Flask\b|生命[药藥][剂劑]/i.test(names)) return 'Life';
}

/** Only the equipped belt may change slot eligibility, including for standalone Guard queries. */
export function poe2FlaskFitsSlot(build: Build, slot: string, item: Item): boolean {
  const resource = poe2FlaskResource(item);
  if (!resource || (slot !== 'Flask 1' && slot !== 'Flask 2')) return true;
  if (slot === (resource === 'Life' ? 'Flask 1' : 'Flask 2')) return true;
  const belt = build.items[build.equipped.Belt ?? ''];
  if (!belt) return false;
  const lines = getCleanItemModLines(belt);
  return lines.some(line => /^生命[和與与]魔力[药藥][剂劑](?:可[装裝][备備][于於]任意[药藥][剂劑][栏欄]位[内內]|可以[装裝][备備]在任一[药藥][剂劑][栏欄]位)$/u.test(line)) ||
    parseModLines(lines.map(line => normalizeStatLineToEn(line, 'poe2')), 'Item: Belt', { game: 'poe2' })
      .some(mod => mod.name === 'LifeManaFlaskAnySlot');
}

export function poe2FlaskMaxCharges(item: Item): number {
  const header = item.rawText?.match(/Consumes \d+ of (\d+) Charges on use/i);
  if (header && item.localStatsPrecomputed !== false) return Number(header[1]);
  const base = header ? Number(header[1]) : flaskChargeCaps[recoveryBaseName(item) ?? ''] ?? 75;
  let increased = 0;
  for (const line of [...item.implicits, ...item.explicits]) {
    const match = line.replace(/\{[^}]*\}/g, '').trim().match(/^(\d+)% (increased|reduced) (?:Maximum )?Charges$/i);
    if (match) increased += Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1);
  }
  return Math.floor(base * Math.max(0, 100 + increased) / 100);
}

const localRecovery = /^(\d+(?:\.\d+)?)% (increased|reduced|more|less) (?:(Life|Mana) )?(?:Amount Recovered|Recovery|Recovered)$/i;
const normalizeFlaskLine = (line: string) => normalizeStatLineToEn(line, 'poe2');

/** Local amount modifiers must never scale another equipped flask. */
export function isPoe2LocalFlaskRecovery(line: string): boolean {
  return /^No Mana Recovery$/i.test(line) || localRecovery.test(line);
}

export interface Poe2GuardResult {
  /** Active life flask recovery per use, before any excess is converted to Guard. */
  lifeFlaskRecovery: { instant: number; overTime: number };
  guardPool: number;
  maxGuardCap: number;
  capSource: 'life' | 'energyShield';
  rawMaxSource: number;
  sources: Array<{ source: string; type: 'MAX'; value: number }>;
}

function flaskRecoveryAmount(item: Item, resource: Resource, preferExportedTotal: boolean): number {
  const mods = getCleanItemModLines(item).map(normalizeFlaskLine);
  const rawLines = item.rawText
    ? getCleanItemModLines({ ...item, implicits: [item.rawText], explicits: [] }).map(normalizeFlaskLine)
    : [];
  const lines = [...mods, ...rawLines.filter(line => !mods.includes(line))];
  const header = lines.map(line => line.match(/^Recovers (\d+(?:\.\d+)?) (Life|Mana)\b/i))
    .find(match => match?.[2]?.toLowerCase() === resource.toLowerCase());
  if (resource === 'Mana' && lines.some(line => /^No Mana Recovery$/i.test(line))) return 0;
  const base = POE2_RECOVERY_FLASK_BASES[recoveryBaseName(item) ?? ''];
  if (header && item.localStatsPrecomputed !== false && (preferExportedTotal || !base)) return Number(header[1]);
  const recovery = preferExportedTotal && header ? Number(header[1]) : base?.recovery ?? Number(header?.[1] ?? 0);
  let localRecoveryInc = 0;
  let localMore = 1;
  for (const line of lines) {
    const match = line.match(localRecovery);
    if (!match || (match[3] && match[3].toLowerCase() !== resource.toLowerCase())) continue;
    const amount = Number(match[1]) * (/reduced|less/i.test(match[2]!) ? -1 : 1);
    if (/more|less/i.test(match[2]!)) localMore *= 1 + amount / 100;
    else localRecoveryInc += amount;
  }
  const quality = Math.min(30, Math.max(0, item.quality ?? 0));
  return Math.max(0, recovery * (1 + quality / 100) * Math.max(0, 1 + localRecoveryInc / 100) * localMore);
}

export function poe2LocalFlaskRecovery(item: Item, resource: Resource): number {
  return flaskRecoveryAmount(item, resource, false);
}

export function resolvePoe2HighestLifeFlaskRecovery(build: Build): number {
  let recovery = 0;
  for (const slot of ['Flask 1', 'Flask 2'] as const) {
    const item = build.items[build.equipped[slot] ?? ''];
    if (item && poe2FlaskResource(item) === 'Life' && poe2FlaskFitsSlot(build, slot, item)) {
      recovery = Math.max(recovery, poe2LocalFlaskRecovery(item, 'Life'));
    }
  }
  return recovery;
}

export function poe2FlaskRecovery(item: Item, resource: Resource, db: ModDB): number {
  const globalRecoveryMult = (1 + db.sum('INC', [`Flask${resource}Recovery`, 'FlaskRecovery']) / 100) *
    db.more(`Flask${resource}Recovery`) * db.more('FlaskRecovery');
  return Math.max(0, flaskRecoveryAmount(item, resource, true) * globalRecoveryMult);
}

/** PoE 2 Guard sources replace one another, and absorb hits before the other pools. */
export function evaluatePoe2Guard(build: Build, db: ModDB, life: number, energyShield: number): Poe2GuardResult {
  const lifeFlaskRecovery = { instant: 0, overTime: 0 };
  const sources: Poe2GuardResult['sources'] = [];
  const manual = build.config.guardAmount ?? (typeof build.config.rawInputs?.guardAmount === 'number'
    ? build.config.rawInputs.guardAmount : Number(build.config.rawInputs?.guardAmount) || 0);
  if (manual > 0) sources.push({ source: 'Config: Guard', type: 'MAX', value: manual });
  for (const [, mods] of db.entriesByPrefix('GuardAbsorbLimit')) {
    for (const mod of mods) {
      if (mod.name !== 'GuardAbsorbLimit' || mod.type !== 'MAX' || typeof mod.value !== 'number' || mod.flags || mod.keywordFlags) continue;
      const evaluated = evaluateModTags(mod, db.getEvalContext());
      if (evaluated.active) sources.push({ source: mod.source, type: 'MAX', value: applyModTagEval(mod.value, evaluated) });
    }
  }
  if (!db.flag('FlasksDoNotApplyToPlayer')) {
    for (let i = 1; i <= 5; i++) {
      const slot = `Flask ${i}` as EquipmentSlotId;
      const itemId = build.equipped[slot];
      const item = itemId ? build.items[itemId] : undefined;
      if (!item || !poe2FlaskFitsSlot(build, slot, item)) continue;
      const kind = poe2FlaskResource(item);
      if (!kind) continue;
      const constantLifeFlask = kind === 'Life' && item.rarity !== 'UNIQUE' && db.flag('NonUniqueLifeFlasksConstant');
      if (kind === 'Life' && db.flag('CannotUseLifeFlasks') && !constantLifeFlask) continue;
      if (!constantLifeFlask && build.activeFlaskSlots?.[slot] !== true) continue;
      if (kind === 'Life' && db.flag(['CannotRecoverLifeOutsideLeech', 'CannotRecoverLifeOtherThanLeech', 'VaalPact'])) continue;
      const statName = `GuardFrom${kind}FlaskRecovery`;
      let maxPercent = 0;
      for (const [, mods] of db.entriesByPrefix(statName)) {
        for (const mod of mods) {
          if (mod.name !== statName || mod.type !== 'BASE' || typeof mod.value !== 'number' || mod.flags || mod.keywordFlags) continue;
          const evaluated = evaluateModTags(mod, db.getEvalContext());
          if (evaluated.active) {
            const grantPct = applyModTagEval(mod.value, evaluated);
            if (grantPct > maxPercent) maxPercent = grantPct;
          }
        }
      }
      if (kind !== 'Life' && maxPercent <= 0) continue;
      // Duration scales only the gradual part. Instant recovery replaces that share.
      const base = poe2FlaskRecovery(item, kind, db);
      const instantShare = kind === 'Life' ? Math.max(0, Math.min(1,
        db.sum('BASE', ['LifeFlaskInstantRecovery', 'FlaskInstantRecovery', 'FlaskInstantRecoveryPct']) / 100)) : 0;
      const instant = base * instantShare;
      const overTime = base * (1 - instantShare) * Math.max(0.1, 1 + db.sum('INC', 'FlaskDuration') / 100);
      if (kind === 'Life') {
        lifeFlaskRecovery.instant += instant;
        lifeFlaskRecovery.overTime += overTime;
      }
      const value = (instant + overTime) * maxPercent / 100;
      if (value > 0) sources.push({ source: item.name || item.baseName, type: 'MAX', value });
    }
  }
  const capSource = db.flag('GuardMaximumBasedOnEnergyShield') ? 'energyShield' : 'life';
  const maxGuardCap = 2 * (capSource === 'energyShield' ? energyShield : life);
  const rawMaxSource = Math.max(0, ...sources.map(source => source.value));
  return { guardPool: Math.floor(Math.min(rawMaxSource, maxGuardCap) + 1e-9), maxGuardCap, capSource, rawMaxSource, sources, lifeFlaskRecovery };
}
