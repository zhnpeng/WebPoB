import type { Build, EquipmentSlotId, Item } from '@webpob/core';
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
};

export interface Poe2GuardResult {
  /** Active life flask recovery per use, before any excess is converted to Guard. */
  lifeFlaskRecovery: { instant: number; overTime: number };
  guardPool: number;
  maxGuardCap: number;
  capSource: 'life' | 'energyShield';
  rawMaxSource: number;
  sources: Array<{ source: string; type: 'MAX'; value: number }>;
}

function flaskRecovery(item: Item, resource: 'Life' | 'Mana'): number {
  const clean = (line: string) => normalizeStatLineToEn(line.replace(/\{[^}]*\}/g, '').trim());
  const mods = [...item.implicits, ...item.explicits].map(clean);
  const headers = [...(item.rawText?.split(/\r?\n/) ?? []).map(clean), ...mods];
  const header = headers.map(line => line.match(/^Recovers (\d+) (Life|Mana)\b/i))
    .find(match => match?.[2]?.toLowerCase() === resource.toLowerCase());
  if (header && item.localStatsPrecomputed !== false) return Number(header[1]);
  const base = Object.entries(POE2_RECOVERY_FLASK_BASES).find(([name]) =>
    name.includes(resource) && `${item.baseName} ${item.name}`.toLowerCase().includes(name.toLowerCase()));
  const recovery = header ? Number(header[1]) : base?.[1].recovery ?? 0;
  // Raw text repeats implicit/explicit mods in imported items; count each local line once.
  const localLines = [...mods, ...(item.rawText?.split(/\r?\n/).map(clean) ?? []).filter(line => !mods.includes(line))];
  let localRecoveryInc = 0;
  for (const line of localLines) {
    const match = line.match(/^(\d+)% (increased|reduced) (?:(?:Life|Mana) )?(?:Amount Recovered|Recovery)$/i);
    if (match) localRecoveryInc += Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1);
  }
  return Math.max(0, recovery * (1 + item.quality / 100) * (1 + localRecoveryInc / 100));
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
      if (!item) continue;
      const resource = `${item.baseName} ${item.name}`.match(/\b(Life|Mana) Flask\b/i)?.[1];
      if (!resource) continue;
      const kind = resource.toLowerCase() === 'life' ? 'Life' : 'Mana';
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
      const globalRecoveryMult = (1 + db.sum('INC', [`Flask${kind}Recovery`, 'FlaskRecovery']) / 100) *
        db.more(`Flask${kind}Recovery`) * db.more('FlaskRecovery');
      const base = flaskRecovery(item, kind) * globalRecoveryMult;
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
