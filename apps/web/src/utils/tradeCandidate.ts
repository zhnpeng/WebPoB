import type { Build, CalcOutput, EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import { baseMatchesEquipmentSlot, type BaseItemStatsEntry } from '@webpob/data';
import { isJewelItem } from './jewelSockets';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { canWieldTwoHandedMartialInOneHand, canWieldWeaponInOneHand } from './itemSlotRules';

export interface CandidateDraft {
  id: string;
  name: string;
  baseName: string;
  rarity: Item['rarity'];
  quality: number;
  implicits: string;
  explicits: string;
  source?: Item;
}

export function candidateDraft(source: Item, id: string): CandidateDraft {
  return { ...source, id, source: structuredClone(source), implicits: source.implicits.join('\n'), explicits: source.explicits.join('\n') };
}

export function candidateLines(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

// Textareas render CRLF and CR as LF; packing and whitespace in the source
// arrays are still part of the item contract and must survive an untouched edit.
function renderedModifierText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** Preserve clipboard headers and subsockets only while they describe this draft. */
export function materializeCandidate(draft: CandidateDraft, base: BaseItemStatsEntry | undefined, slot: EquipmentSlotId, jewel: boolean): Item {
  const source = draft.source;
  const sameBase = source?.baseName === draft.baseName;
  const sameImplicits = source !== undefined
    && renderedModifierText(source.implicits.join('\n')) === renderedModifierText(draft.implicits);
  const sameExplicits = source !== undefined
    && renderedModifierText(source.explicits.join('\n')) === renderedModifierText(draft.explicits);
  const sameStats = sameBase && source.quality === draft.quality
    && sameImplicits && sameExplicits;
  const item: Item = {
    ...(source ?? {}), id: draft.id, name: draft.name, baseName: draft.baseName,
    rarity: draft.rarity, quality: draft.quality,
    slotType: sameBase ? source.slotType : jewel || !base ? 'Any' : slot,
    implicits: sameImplicits ? [...source.implicits] : candidateLines(draft.implicits),
    explicits: sameExplicits ? [...source.explicits] : candidateLines(draft.explicits),
    weaponStats: sameStats ? source.weaponStats : base?.weapon,
    armourStats: sameStats ? source.armourStats : base?.armour,
    localStatsPrecomputed: sameStats ? source.localStatsPrecomputed : false,
    rawText: sameStats ? source.rawText : undefined,
  };
  if (source && source.name !== draft.name) { delete item.nameZh; delete item.nameZhTw; }
  if (!sameBase) {
    for (const key of ['baseNameZh', 'baseNameZhTw', 'sockets', 'socketCount', 'filledSocketCount', 'runes', 'catalyst', 'catalystQuality', 'levelReq', 'variant', 'selectedVariant'] as const) delete item[key];
  }
  return item;
}

export function candidateFitsSlot(item: Item, base: BaseItemStatsEntry | undefined, slot: EquipmentSlotId, game: GameId, jewel: boolean, build?: Build): boolean {
  if (jewel) return isJewelItem(item, game);
  if (isJewelItem(item, game)) return false;
  const offhand = /(?:Shield|Buckler|Focus|Quiver)$|盾$|法器$|箭袋$/i.test(item.baseName);
  // Legacy/offline base entries contain properties without official type tags.
  if (offhand && !base?.itemType && !base?.craftTags?.length) return slot.startsWith('Weapon 2');
  if (base && baseMatchesEquipmentSlot(slot, base, game, item.baseName)) return true;
  if (slot.startsWith('Weapon 2') && item.weaponStats?.twoHanded && build
    && canWieldWeaponInOneHand(item.weaponStats, canWieldTwoHandedMartialInOneHand(build))) return true;
  if (base) return false;
  // Clipboard contracts may predate loaded official bases. Use the actual item
  // classification, retaining ring/flask/charm and alternate weapon-set families.
  const family = (value: string) => value.replace(/ Swap$/, '').replace(/^(Ring|Flask|Charm) \d$/, '$1');
  if (slot.startsWith('Weapon')) {
    if (offhand) return slot.startsWith('Weapon 2');
    if (!item.weaponStats) return false;
    return slot.startsWith('Weapon 1') || !item.weaponStats.twoHanded;
  }
  return item.slotType !== 'Any' && family(item.slotType) === family(slot);
}

export interface CandidateTarget { slot: EquipmentSlotId; jewelSocketNodeId?: number }
export function buildWithCandidate(build: Build, item: Item, target: CandidateTarget): Build {
  const next = structuredClone(build);
  next.items[item.id] = structuredClone(item);
  if (target.jewelSocketNodeId !== undefined) {
    next.tree.socketedJewels = { ...next.tree.socketedJewels, [target.jewelSocketNodeId]: item.id };
  } else next.equipped[target.slot] = item.id;
  return next;
}

export function comparisonDelta(before: CalcOutput, after: CalcOutput) {
  const dps = (out: CalcOutput) => out.offence.fullDps ?? out.offence.totalDps;
  const dpsDelta = dps(after) - dps(before);
  const ehpDelta = after.defence.effectiveHitPool - before.defence.effectiveHitPool;
  return {
    dpsDelta, dpsPct: dps(before) > 0 ? dpsDelta / dps(before) * 100 : undefined,
    lifeDelta: after.defence.life - before.defence.life,
    manaDelta: after.defence.mana - before.defence.mana,
    manaUnreservedDelta: after.defence.manaUnreserved - before.defence.manaUnreserved,
    spiritDelta: after.defence.spirit - before.defence.spirit,
    spiritUnreservedDelta: after.defence.spiritUnreserved - before.defence.spiritUnreserved,
    esDelta: after.defence.energyShield - before.defence.energyShield,
    ehpDelta, ehpPct: before.defence.effectiveHitPool > 0 ? ehpDelta / before.defence.effectiveHitPool * 100 : undefined,
    resistDelta: { fire: after.defence.fireResist - before.defence.fireResist, cold: after.defence.coldResist - before.defence.coldResist,
      lightning: after.defence.lightningResist - before.defence.lightningResist, chaos: after.defence.chaosResist - before.defence.chaosResist },
    nextResist: { fire: after.defence.fireResist, cold: after.defence.coldResist, lightning: after.defence.lightningResist, chaos: after.defence.chaosResist },
  };
}

export type CandidateComparisonState = { status: 'pending' } | { status: 'ready'; delta: ReturnType<typeof comparisonDelta> } | { status: 'error'; error: string };
export type CandidateComparisonContextGuard = (baseline: CalcOutput, candidate: CalcOutput) => string | null;

/** One captured worker batch supplies both sides; cleanup rejects obsolete work. */
export function startCandidateComparison(build: Build, item: Item, target: CandidateTarget, locale: Locale, publish: (state: CandidateComparisonState) => void, contextGuard?: CandidateComparisonContextGuard): () => void {
  let active = true;
  const baseline = structuredClone(build);
  const candidate = buildWithCandidate(baseline, item, target);
  publish({ status: 'pending' });
  if (typeof Worker === 'undefined' && import.meta.env.MODE !== 'test') {
    publish({ status: 'error', error: 'Web Worker unavailable' });
    return () => { active = false; };
  }
  void calculateBatchInWorker([{ key: 'baseline', build: baseline }, { key: 'candidate', build: candidate }], locale).then(outputs => {
    if (!active) return;
    if (!outputs.baseline || !outputs.candidate) throw new Error('Incomplete comparison result');
    const contextError = contextGuard?.(outputs.baseline, outputs.candidate);
    if (contextError) throw new Error(contextError);
    publish({ status: 'ready', delta: comparisonDelta(outputs.baseline, outputs.candidate) });
  }).catch(error => {
    if (active) publish({ status: 'error', error: error instanceof Error ? error.message : String(error) });
  });
  return () => { active = false; };
}
