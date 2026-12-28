import { getBaseWeaponSlotName, isMainHandWeaponSlot, isOffHandWeaponSlot, stripItemModTags } from '@webpob/core';
import type { Build, CalcOutput, EquipmentSlotId, GameId, Item, ItemModBucket, ItemModLine, Locale, PassiveTreeData } from '@webpob/core';
import type { CraftedCoreItem } from '@webpob/craft';
import { baseMatchesEquipmentSlot, getTreeForGame, type BaseItemStatsEntry } from '@webpob/data';
import { hasPoe2LifeManaFlaskAnySlot, naturalPoe2FlaskSlot } from './poe2/poe2FlaskSlots';
import { isJewelItem } from './jewelSockets';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { canWieldTwoHandedMartialInOneHand, canWieldWeaponInOneHand, isPoe2Sceptre, validatePoe2OffHandSlot } from './itemSlotRules';
import { verifiedOutputContext } from '../workers/calcContext';
import { normalizeTreeVersion } from '@webpob/data';
import { uiText } from '@webpob/i18n';
import { addItemToBuild, normalizeActiveBuildSets, socketJewelInBuild } from './itemBuildTransition';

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

const POE1_INFLUENCE_HEADER_RE =
  /^\s*(Shaper Item|Elder Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item|Searing Exarch Item|Eater of Worlds Item|Synthesised Item)\s*$/gim;
const JEWEL_METADATA_HEADER_RE =
  /^\s*(?:(?:Limited to|仅限|僅限)\s*[:：]?\s*\d+(?:[ \t]+[A-Za-z][A-Za-z0-9_-]*)?|Radius\s*[:：]\s*[^\r\n]+)\s*$/gim;

function extractPreservedInfluenceHeaders(rawText?: string, preserveJewelHeaders = false): string[] {
  if (!rawText) return [];
  const seen = new Set<string>();
  const headers: string[] = [];
  const patterns = preserveJewelHeaders ? [POE1_INFLUENCE_HEADER_RE, JEWEL_METADATA_HEADER_RE] : [POE1_INFLUENCE_HEADER_RE];
  for (const pattern of patterns) {
    for (const match of rawText.matchAll(pattern)) {
      const header = match[0]!.trim();
      const key = header.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        headers.push(header);
      }
    }
  }
  return headers;
}

function rebuildCandidateModLines(
  source: Item | undefined,
  implicits: readonly string[],
  explicits: readonly string[],
): ItemModLine[] {
  const sourceLines = source?.modLines ?? [];
  const impPool = sourceLines.filter((ml) => ml.bucket !== 'explicit' && ml.bucket !== 'classRequirement');
  const expPool = sourceLines.filter((ml) => ml.bucket === 'explicit' || ml.bucket === 'classRequirement');

  const buildEntry = (raw: string, pool: ItemModLine[], isExplicit: boolean): ItemModLine => {
    const clean = stripItemModTags(raw);
    const idx = pool.findIndex((ml) => stripItemModTags(ml.line) === clean);
    if (idx >= 0) {
      const reused = pool.splice(idx, 1)[0]!;
      return {
        ...reused,
        line: clean,
        ...(reused.modTags ? { modTags: [...reused.modTags] } : {}),
      };
    }
    const bucket: ItemModBucket = isExplicit
      ? /^Requires Class\b/i.test(clean)
        ? 'classRequirement'
        : 'explicit'
      : /\{rune\}/i.test(raw)
        ? 'rune'
        : /\{enchant\}/i.test(raw) || /^Allocates\s+(?!\d+\s+.*jewel\s+sockets?)/i.test(clean)
          ? 'enchant'
          : 'implicit';
    return {
      line: clean,
      bucket,
      ...(/\{crafted\}/i.test(raw) ? { crafted: true } : {}),
      ...(/\{fractured\}/i.test(raw) ? { fractured: true } : {}),
      ...(/\{desecrated\}/i.test(raw) ? { desecrated: true } : {}),
      ...(/\{mutated\}/i.test(raw) ? { mutated: true } : {}),
      ...(/\{unscalable\}/i.test(raw) ? { unscalable: true } : {}),
    };
  };

  return [
    ...implicits.map((line) => buildEntry(line, impPool, false)),
    ...explicits.map((line) => buildEntry(line, expPool, true)),
  ];
}

/** Preserve clipboard headers and subsockets only while they describe this draft. */
export function materializeCandidate(draft: CandidateDraft, base: BaseItemStatsEntry | undefined, slot: EquipmentSlotId, jewel: boolean): Item {
  const source = draft.source;
  const name = draft.name.trim() || source?.name.trim() || draft.baseName.trim();
  const sameBase = source?.baseName === draft.baseName;
  const sameImplicits = source !== undefined
    && renderedModifierText(source.implicits.join('\n')) === renderedModifierText(draft.implicits);
  const sameExplicits = source !== undefined
    && renderedModifierText(source.explicits.join('\n')) === renderedModifierText(draft.explicits);
  const sameStats = sameBase && source.quality === draft.quality
    && sameImplicits && sameExplicits;
  const nextImplicits = sameImplicits ? [...source.implicits] : candidateLines(draft.implicits);
  const nextExplicits = sameExplicits ? [...source.explicits] : candidateLines(draft.explicits);
  const sameUniqueIdentity =
    source !== undefined &&
    sameBase &&
    source.rarity === draft.rarity &&
    (draft.rarity !== 'UNIQUE' || source.name.trim().toLowerCase() === name.toLowerCase());
  const preservedInfluenceHeaders = !sameStats
    ? extractPreservedInfluenceHeaders(source?.rawText, jewel && sameUniqueIdentity)
    : [];
  const item: CraftedCoreItem = {
    ...(source ?? {}), id: draft.id, name, baseName: draft.baseName,
    rarity: draft.rarity, quality: draft.quality,
    slotType: sameBase ? source.slotType : jewel || !base ? 'Any' : slot,
    implicits: nextImplicits,
    explicits: nextExplicits,
    weaponStats: sameStats ? source.weaponStats : base?.weapon,
    armourStats: sameStats ? source.armourStats : base?.armour,
    localStatsPrecomputed: sameStats ? source.localStatsPrecomputed : false,
    rawText: sameStats
      ? source.rawText
      : preservedInfluenceHeaders.length > 0
        ? preservedInfluenceHeaders.join('\n')
        : undefined,
  };
  if (!sameStats) {
    delete item.craftState;
    const rebuiltModLines = rebuildCandidateModLines(source, nextImplicits, nextExplicits);
    if (rebuiltModLines.length > 0) {
      item.modLines = rebuiltModLines;
    } else {
      delete item.modLines;
    }
    const enchantCorrupted = rebuiltModLines
      .filter((ml) => ml.bucket === 'enchant' && !/^Allocates\s+/i.test(ml.line))
      .map((ml) => ml.line);
    const cleanImplicitSet = new Set(nextImplicits.map((line) => stripItemModTags(line)));
    const survivingSourceCorrupted = ((source as CraftedCoreItem | undefined)?.corruptedImplicits ?? [])
      .map((line) => stripItemModTags(line))
      .filter((line) => cleanImplicitSet.has(line) && !enchantCorrupted.includes(line));
    const syncedCorrupted = [...enchantCorrupted, ...survivingSourceCorrupted];
    if (syncedCorrupted.length > 0) {
      item.corruptedImplicits = syncedCorrupted;
    } else {
      delete item.corruptedImplicits;
    }
  }
  if (source && source.name.trim() !== name) { delete item.nameZh; delete item.nameZhTw; }
  if (!sameBase) {
    for (const key of ['baseNameZh', 'baseNameZhTw', 'baseTypeId', 'sockets', 'socketCount', 'jewelSocketCount', 'filledSocketCount', 'runes', 'catalyst', 'catalystQuality', 'levelReq', 'variant', 'selectedVariant'] as const) delete item[key];
  }
  return item;
}

export function candidateFitsSlot(item: Item, base: BaseItemStatsEntry | undefined, slot: EquipmentSlotId, game: GameId, jewel: boolean, build?: Build): boolean {
  if (jewel) return isJewelItem(item, game);
  if (isJewelItem(item, game)) return false;
  if (game === 'poe2' && (slot === 'Flask 1' || slot === 'Flask 2')) {
    const natural = naturalPoe2FlaskSlot(item);
    if (natural) return slot === natural || Boolean(build && hasPoe2LifeManaFlaskAnySlot(build));
  }
  if (build && (isOffHandWeaponSlot(slot)) &&
    !validatePoe2OffHandSlot(build, item, slot).valid) return false;
  if (isPoe2Sceptre(game, item.baseName)) return isMainHandWeaponSlot(slot) || isOffHandWeaponSlot(slot);
  const offhand = /(?:Shield|Buckler|Focus|Quiver)$|盾$|法器$|箭袋$/i.test(item.baseName);
  // Legacy/offline base entries contain properties without official type tags.
  if (offhand && !base?.itemType && !base?.craftTags?.length) return slot.startsWith('Weapon 2');
  if (base && baseMatchesEquipmentSlot(slot, base, game, item.baseName)) return true;
  if (slot.startsWith('Weapon 2') && item.weaponStats?.twoHanded && build
    && canWieldWeaponInOneHand(item.weaponStats, canWieldTwoHandedMartialInOneHand(build))) return true;
  if (base) return false;
  // Clipboard contracts may predate loaded official bases. Use the actual item
  // classification, retaining ring/flask/charm and alternate weapon-set families.
  const family = (value: string) => getBaseWeaponSlotName(value).replace(/^(Ring|Flask|Charm|Prospero's Coin) \d$/, '$1');
  if (slot.startsWith('Weapon')) {
    if (offhand) return slot.startsWith('Weapon 2');
    if (!item.weaponStats) return false;
    return slot.startsWith('Weapon 1') || !item.weaponStats.twoHanded;
  }
  return item.slotType !== 'Any' && family(item.slotType) === family(slot);
}

export interface CandidateTarget { slot: EquipmentSlotId; jewelSocketNodeId?: number }
export function buildWithCandidate(build: Build, item: Item, target: CandidateTarget, requestedTree?: PassiveTreeData): Build {
  const next = structuredClone(build);
  const candidate = structuredClone(item);
  const transitioned = target.jewelSocketNodeId !== undefined
    ? socketJewelInBuild(next, target.jewelSocketNodeId, candidate,
      requestedTree ?? getTreeForGame(build.game, build.tree.treeVersion))
    : addItemToBuild(next, candidate, target.slot);
  return normalizeActiveBuildSets(transitioned);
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

/** All entry points use this policy; optional caller guards can only restrict it. */
export function candidateComparisonError(before: CalcOutput, baseline: Build, after: CalcOutput, candidate: Build, locale: Locale): string | null {
  const invalid = (output: CalcOutput, expected: Build) => {
    try {
      if (output.game !== expected.game || !verifiedOutputContext(output, expected)
        || output.warnings.some(w => /(?:MISSING|UNAVAILABLE|FAILED|FALLBACK|INCOMPLETE)/i.test(w.code))) return true;
      const required = new Set(output.context!.assets.filter(a => a.required && a.status === 'ready').map(a => a.file));
      // Check the fixed public core contract as well as the producer's required flags.
      return ['classes', 'gems', 'bases', 'stat-matcher', 'passive-mods'].some(role => !required.has(`${expected.game}-${role}.json`))
        || !required.has(`${expected.game}-tree-${normalizeTreeVersion(expected.tree.treeVersion)}.json`);
    } catch { return true; }
  };
  if (invalid(before, baseline) || invalid(after, candidate)) return uiText(locale,
    '计算数据上下文未验证或不完整，暂不显示数值差异。仍可编辑并保存适用的装备。',
    'Calculation data context is unverified or incomplete; numeric differences are unavailable. Compatible items remain editable and saveable.');
  if (before.context!.dataRevision !== after.context!.dataRevision) return uiText(locale,
    '两侧计算的数据版本不同，暂不显示数值差异。请等待数据就绪后重试。',
    'The calculations use different data revisions; numeric differences are unavailable. Retry when data is ready.');
  const values = (out: CalcOutput) => [out.offence.fullDps ?? out.offence.totalDps, out.defence.effectiveHitPool,
    out.defence.life, out.defence.energyShield, out.defence.mana, out.defence.manaUnreserved,
    out.defence.spirit, out.defence.spiritUnreserved, out.defence.fireResist, out.defence.coldResist,
    out.defence.lightningResist, out.defence.chaosResist];
  if (![...values(before), ...values(after)].every(Number.isFinite)) return uiText(locale,
    '计算结果包含不可用数值，暂不显示数值差异。', 'The calculation contains unavailable values; numeric differences are unavailable.');
  const finite = (value: unknown): boolean => value === undefined || (typeof value === 'number'
    ? Number.isFinite(value) : value !== null && typeof value === 'object' && Object.values(value).every(finite));
  if (!finite(comparisonDelta(before, after))) return uiText(locale,
    '计算差异包含不可用数值，暂不显示数值差异。', 'The comparison contains unavailable values; numeric differences are unavailable.');
  return null;
}

/** One captured worker batch supplies both sides; cleanup rejects obsolete work. */
export function startCandidateComparison(build: Build, item: Item, target: CandidateTarget, locale: Locale, publish: (state: CandidateComparisonState) => void, contextGuard?: CandidateComparisonContextGuard): () => void {
  let active = true;
  const baseline = structuredClone(build);
  const requestedTree = target.jewelSocketNodeId !== undefined
    ? getTreeForGame(baseline.game, baseline.tree.treeVersion) : undefined;
  const candidate = buildWithCandidate(baseline, item, target, requestedTree);
  publish({ status: 'pending' });
  if (typeof Worker === 'undefined' && import.meta.env.MODE !== 'test') {
    publish({ status: 'error', error: uiText(locale, '计算工作线程不可用，暂不显示数值差异。', 'Calculation worker unavailable; numeric differences are unavailable.') });
    return () => { active = false; };
  }
  void calculateBatchInWorker([{ key: 'baseline', build: baseline }, { key: 'candidate', build: candidate }], locale).then(outputs => {
    if (!active) return;
    if (!outputs.baseline || !outputs.candidate) throw new Error(uiText(locale, '计算结果不完整，暂不显示数值差异。', 'Incomplete calculation result; numeric differences are unavailable.'));
    const contextError = candidateComparisonError(outputs.baseline, baseline, outputs.candidate, candidate, locale)
      ?? contextGuard?.(outputs.baseline, outputs.candidate);
    if (contextError) throw new Error(contextError);
    publish({ status: 'ready', delta: comparisonDelta(outputs.baseline, outputs.candidate) });
  }).catch(error => {
    if (active) publish({ status: 'error', error: error instanceof Error ? error.message : String(error) });
  });
  return () => { active = false; };
}
