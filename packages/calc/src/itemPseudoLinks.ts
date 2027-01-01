/**
 * Shared parser & resolver for item-granted pseudo-link supports and socketed-gem bonuses
 * (PoE 1 influenced/essence/unique items like 8-link Gloves/Helmets, The Squire, Shako, Bitterdream).
 *
 * Used by both `activeSkillResolver.ts` (calculation engine) and `SkillsTab.tsx` (UI display)
 * so UI badges and effective calculation stay strictly aligned.
 */
import {
  ModFlag, getWeaponSlotsForSet, isSlotActiveForWeaponSet,
  type Build,
  type EquipmentSlotId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type ItemGrantedSupportSummary,
  type SkillGroup,
} from '@webpob/core';
import { getGemById, resolveGemFromPobRef } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { getActiveEquippedItems } from './calcSharedHelpers.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { collectSquireSupportsForMainHand } from './multiPartAndMetaRuntime.js';
import { parseSupportFamily, resolveCompatibleSupports } from './skillActorRuntime.js';

// CalcSetup normalizes the equipped hands only after filtering the physical slots.
// Feed a single normalized off-hand to the bridge, even for second-set groups.
export function activeSquireBridge(build: Build) {
  const { off } = getWeaponSlotsForSet(build.activeWeaponSet);
  const normalize = <T extends { slot?: EquipmentSlotId }>(entry: T) =>
    off === 'Weapon 2' ? entry : { ...entry, slot: 'Weapon 2' as const };
  const equipped = getActiveEquippedItems(build).filter(item => item.slot === off);
  const bridge = collectSquireSupportsForMainHand(
    build.skills.filter(group => group.slot === off && group.enabled).map(normalize),
    equipped.map(normalize),
    id => getGemById(build.game, id),
  );
  if (!bridge.hasSquire || build.game !== 'poe1') return bridge;
  const colors = equipped[0]?.item.sockets?.toUpperCase().match(/[RGBWA]/g);
  if (!colors) return bridge;
  const gems = build.skills.filter(group => group.slot === off).flatMap(group => group.gems);
  for (const gem of bridge.bridgedSupports) {
    const index = gems.findIndex(instance => instance.instanceId === gem.instanceId);
    const color = getGemById('poe1', gem.gemId)?.color;
    const socket = colors[index];
    if (socket && 'RGB'.includes(socket) && socket === color?.[0]?.toUpperCase()) gem.quality += 10;
  }
  return bridge;
}

// Keep all distinct instances until addBestSupport has compared effective levels and quality.
export function siblingSupports(build: Build, group: SkillGroup, slotItem: Item | undefined) {
  if (build.game !== 'poe1' || !slotItem || !group.slot || (group.sourceItemId && group.sourceItemId !== slotItem.id) ||
      !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) ||
      !(group.source?.startsWith('Item:') || group.gems.some(g => g.enabled && g.fromItem))) return [];
  return build.skills.flatMap(other => other.enabled && other.id !== group.id && other.slot === group.slot
    ? other.gems.filter(g => g.enabled && getGemById('poe1', g.gemId)?.category === 'support') : []);
}

export const LEGACY_ITEM_SUPPORT_ALIASES: Record<string, string> = {
  poison: 'Chance to Poison',
  'increased duration': 'More Duration',
  onslaught: 'Momentum',
  'melee damage on full life': 'Damage on Full Life',
  'weapon elemental damage': 'Elemental Damage with Attacks',
  hypothermia: 'Hypothermia',
};

const ITEM_SUPPORTED_BY_RE =
  /^Socketed (?:(Attack|Spell|Skill|Melee|Projectile|Bow|Minion|Trap and Mine|Trap|Mine|Movement|Vaal|Aura|Curse|Warcry|Golem|Fire|Cold|Lightning|Chaos|Physical) )?(?:Gems|Skills) are Supported by Level (\d+) (.+)$/i;

const SOCKETED_ITEM_BONUS_RE =
  /^(?:Socketed (?:(?:Attack|Spell|Skill|Melee|Projectile|Bow|Minion|Trap and Mine|Trap|Mine|Movement|Vaal|Aura|Curse|Warcry|Golem|Fire|Cold|Lightning|Chaos|Physical) )?(?:Gems|Skills|Attacks|Spells) (?:have|deal|gain|get)\b|\+\d+%? to (?:Level|Quality) of Socketed\b)/i;

export interface ParsedItemGrantedSupport {
  gem: GemDefinition;
  level: number;
  requiredScope?: string;
  slot: EquipmentSlotId;
  itemName: string;
  rawLine: string;
}

export interface SquireBridgedSupportSummary {
  gemId: string;
  name: GemDefinition['name'];
  level: number;
  quality: number;
  applied: boolean;
  inactiveReason?: 'incompatible' | 'higher_socketed' | 'no_active';
}

export interface SkillGroupPseudoLinksReport {
  supports: ItemGrantedSupportSummary[];
  socketedBonusLines: string[];
  squireBridgedSupports: SquireBridgedSupportSummary[];
  itemName?: string;
}

/**
 * Shared scope matcher for `Socketed <Scope> Gems are Supported by ...` used by BOTH
 * `activeSkillResolver.ts` and `resolveSkillGroupPseudoLinks`.
 */
export function activeMatchesItemSupportScope(
  scopeRaw: string | undefined,
  targetDef: GemDefinition | undefined,
): boolean {
  if (!scopeRaw || !targetDef) return true;
  const scope = scopeRaw.trim().toLowerCase();
  if (!scope || scope === 'skill') return true;
  const tags = new Set(targetDef.tags.map((t) => t.toLowerCase()));
  const stypes = new Set((targetDef.skillTypes ?? []).map((t) => t.toLowerCase()));
  if (scope === 'attack') return (targetDef.modFlags & ModFlag.Attack) !== 0 || tags.has('attack');
  if (scope === 'spell') return (targetDef.modFlags & ModFlag.Spell) !== 0 || tags.has('spell');
  if (scope === 'melee') return (targetDef.modFlags & ModFlag.Melee) !== 0 || tags.has('melee');
  if (scope === 'projectile') return (targetDef.modFlags & ModFlag.Projectile) !== 0 || tags.has('projectile');
  if (scope === 'bow') return (targetDef.modFlags & ModFlag.Bow) !== 0 || tags.has('bow');
  if (scope === 'trap and mine') return tags.has('trap') || tags.has('mine') || stypes.has('trap') || stypes.has('mine');
  if (scope === 'vaal') return tags.has('vaal') || /^vaal\s+/i.test(targetDef.name.en);
  return tags.has(scope) || stypes.has(scope);
}

/**
 * Shared upstream-PoB `addBestSupport` deduplication & winner selector:
 * - Same gem id: highest effective level, then highest effective quality, then first socket.
 * - PoE 1: Awakened variants supersede normal variants of the same support family.
 * - PoE 2: Distinct gems within a support family use the highest tier, then the last socket.
 */
export function selectBestSupportChoices<
  T extends { def: GemDefinition; lower: string; effSupLevel: number; effSupQuality: number },
>(candidates: readonly T[]): T[] {
  const bestSupports: T[] = [];
  for (const candidate of candidates) {
    let replacedOrSuperseded = false;
    const candFamily = parseSupportFamily(candidate.def);
    for (let idx = 0; idx < bestSupports.length; idx++) {
      const other = bestSupports[idx]!;
      const otherFamily = parseSupportFamily(other.def);
      if (candidate.def.id === other.def.id) {
        replacedOrSuperseded = true;
        if (
          candidate.effSupLevel > other.effSupLevel ||
          (candidate.effSupLevel === other.effSupLevel && candidate.effSupQuality > other.effSupQuality)
        ) {
          bestSupports[idx] = candidate;
        }
        break;
      }
      if (
        candidate.def.game === 'poe2' &&
        other.def.game === 'poe2' &&
        candFamily.familyKey === otherFamily.familyKey
      ) {
        replacedOrSuperseded = true;
        if (candFamily.tier >= otherFamily.tier) {
          bestSupports[idx] = candidate;
        }
        break;
      }
      if (candFamily.isAwakened && !otherFamily.isAwakened && candFamily.familyKey === otherFamily.familyKey) {
        replacedOrSuperseded = true;
        bestSupports[idx] = candidate;
        break;
      }
      if (otherFamily.isAwakened && !candFamily.isAwakened && otherFamily.familyKey === candFamily.familyKey) {
        replacedOrSuperseded = true;
        break;
      }
    }
    if (!replacedOrSuperseded) {
      bestSupports.push(candidate);
    }
  }
  return bestSupports;
}

/**
 * Parses all `Socketed [Scope] Gems/Skills are Supported by Level X <Support>` lines
 * on a PoE 1 equipped item into resolved support gem definitions.
 */
export function parseItemGrantedSupports(
  item: Item | undefined,
  slot: EquipmentSlotId,
): ParsedItemGrantedSupport[] {
  if (!item) return [];
  const results: ParsedItemGrantedSupport[] = [];
  const itemName = item.name && item.name !== 'Item' ? item.name : item.baseName;
  for (const rawLine of [...item.implicits, ...item.explicits]) {
    const clean = normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim());
    const mSup = clean.match(ITEM_SUPPORTED_BY_RE);
    if (!mSup) continue;
    const requiredScope = mSup[1]?.trim().toLowerCase() || undefined;
    const level = Math.max(1, Math.min(40, Number(mSup[2])));
    const strippedName = mSup[3]!.trim().replace(/\s+Support$/i, '');
    const canonicalSupName = LEGACY_ITEM_SUPPORT_ALIASES[strippedName.toLowerCase()] ?? strippedName;
    const supCandidates = [
      resolveGemFromPobRef('poe1', { nameSpec: canonicalSupName }),
      resolveGemFromPobRef('poe1', { nameSpec: `${canonicalSupName} Support` }),
    ];
    const supportMatches = supCandidates.filter(
      (d): d is GemDefinition => Boolean(d && d.category === 'support'),
    );
    const gem =
      supportMatches.find((d) => (d.skillTypes?.length ?? 0) > 0 || Boolean(d.levelScaling)) ??
      supportMatches[0];
    if (!gem) continue;
    results.push({
      gem,
      level,
      ...(requiredScope ? { requiredScope } : {}),
      slot,
      itemName,
      rawLine: clean,
    });
  }
  return results;
}

/**
 * Extracts non-support socketed-gem item bonus lines on a PoE 1 equipped item
 * (e.g. `Socketed Attacks have +90% to Critical Strike Multiplier`,
 * `Socketed Gems have 16% more Attack and Cast Speed`, `+2 to Level of Socketed AoE Gems`).
 */
export function extractSocketedItemBonusLines(item: Item | undefined): string[] {
  if (!item) return [];
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of [...item.implicits, ...item.explicits]) {
    const clean = normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim());
    if (!clean || ITEM_SUPPORTED_BY_RE.test(clean)) continue;
    if (!SOCKETED_ITEM_BONUS_RE.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    lines.push(clean);
  }
  return lines;
}

function resolvePrimaryActiveForGroup(
  group: SkillGroup,
): { inst: GemInstance; def: GemDefinition } | undefined {
  const activeCandidates: Array<{ inst: GemInstance; def: GemDefinition }> = [];
  for (const gemInst of group.gems) {
    if (!gemInst.enabled) continue;
    const def = getGemById('poe1', gemInst.gemId);
    if (!def || def.category !== 'active') continue;
    if (/^Vaal\s+/i.test(def.name.en)) {
      const baseName = def.name.en
        .replace(/^Vaal\s+Domination(?=\s+of\b|$)/i, 'Dominating Blow')
        .replace(/^Vaal\s+/i, '')
        .trim();
      const slug = `poe1_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
      const baseDef = getGemById('poe1', slug) ?? resolveGemFromPobRef('poe1', { nameSpec: baseName });
      if (baseDef && baseDef.id !== def.id) {
        if (gemInst.enableGlobal1 !== false) activeCandidates.push({ inst: gemInst, def });
        if (gemInst.enableGlobal2 !== false) activeCandidates.push({ inst: gemInst, def: baseDef });
        if (gemInst.enableGlobal1 === false && gemInst.enableGlobal2 === false) {
          activeCandidates.push({ inst: gemInst, def: baseDef });
        }
        continue;
      }
    }
    activeCandidates.push({ inst: gemInst, def });
  }
  if (activeCandidates.length === 0) return undefined;
  const pickIdx = Math.max(
    0,
    Math.min(activeCandidates.length - 1, (group.mainActiveSkillIndex ?? 1) - 1),
  );
  return activeCandidates[pickIdx] ?? activeCandidates[0];
}

function buildLightweightGlobalSupportDb(build: Build): ModDB {
  const db = new ModDB();
  const lines: string[] = [];
  for (const { item } of getActiveEquippedItems(build)) {
    for (const raw of [...item.implicits, ...item.explicits]) {
      if (/support\s+gems?/i.test(raw)) lines.push(raw);
    }
  }
  if (build.config.customMods) {
    for (const raw of build.config.customMods.split(/\r?\n/)) {
      if (/support\s+gems?/i.test(raw)) lines.push(raw);
    }
  }
  if (lines.length > 0) {
    db.addMods(parseModLines(lines, 'GlobalSupportLevel', { game: 'poe1' }));
  }
  return db;
}

function computeDiallaBonusesForGroup(
  slotItem: Item | undefined,
  group: SkillGroup,
  build: Build,
): Map<string, { diallaLevelBonus: number; diallaQualBonus: number }> {
  const out = new Map<string, { diallaLevelBonus: number; diallaQualBonus: number }>();
  if (!slotItem) return out;
  const allLines = [...slotItem.implicits, ...slotItem.explicits];
  let redLv = 0;
  let greenQual = 0;
  for (const rawL of allLines) {
    const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
    const mRed = cl.match(/^Gems Socketed in Red Sockets have \+(\d+) to Level$/i);
    if (mRed) redLv = Number(mRed[1]);
    const mGreen = cl.match(/^Gems Socketed in Green Sockets have \+(\d+)% Quality$/i);
    if (mGreen) greenQual = Number(mGreen[1]);
  }
  if (!slotItem.sockets && !redLv && !greenQual) return out;

  const slotSocketColors: string[] = [];
  if (slotItem.sockets) {
    for (const ch of slotItem.sockets.toUpperCase()) {
      if (ch === 'R' || ch === 'G' || ch === 'B' || ch === 'W' || ch === 'A') {
        slotSocketColors.push(ch);
      }
    }
  }
  const socketGroups = build.skills.filter(g => g.slot === group.slot);
  let sockCursor = 0;
  for (const sg of socketGroups) {
    for (const gm of sg.gems) {
      if (gm.fromItem) { sockCursor++; continue; }
      const def = getGemById('poe1', gm.gemId);
      const colorKey =
        def?.color === 'red' ? 'R' : def?.color === 'green' ? 'G' : def?.color === 'blue' ? 'B' : null;
      const sockCol = slotSocketColors[sockCursor];
      sockCursor++;
      let diallaLevelBonus = 0;
      let diallaQualBonus = colorKey && colorKey === sockCol ? 10 : 0;
      if (sockCol === 'R' || (!sockCol && colorKey === 'R')) diallaLevelBonus = redLv;
      else if (sockCol === 'G' || (!sockCol && colorKey === 'G')) diallaQualBonus += greenQual;
      out.set(gm.instanceId, { diallaLevelBonus, diallaQualBonus });
    }
  }
  return out;
}

/**
 * Resolves visible item-granted pseudo-link supports, Squire-bridged shield supports,
 * and socketed-gem item bonuses for a skill group using the EXACT SAME compatibility
 * (`resolveCompatibleSupports`), effective gem level (`parseSocketedGemBonuses` +
 * `resolveGemBonuses` + Dialla's), and `selectBestSupportChoices` winner rules as
 * `activeSkillResolver.ts`.
 */
export function resolveSkillGroupPseudoLinks(
  build: Build,
  group: SkillGroup,
  opts?: { engineItemSupports?: readonly ItemGrantedSupportSummary[] },
): SkillGroupPseudoLinksReport {
  if (build.game !== 'poe1' || !group.slot || !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) {
    return { supports: [], socketedBonusLines: [], squireBridgedSupports: [] };
  }
  const equippedItemId = build.equipped[group.slot];
  const slotItem = equippedItemId ? build.items[equippedItemId] : undefined;
  const parsedSupports = parseItemGrantedSupports(slotItem, group.slot);
  const socketedBonusLines = extractSocketedItemBonusLines(slotItem);

  const primaryActive = resolvePrimaryActiveForGroup(group);

  // Check The Squire off-hand shield bridging supports into Weapon 1 (matching activeSkillResolver.ts:533)
  const rawSquireBridged: Array<{
    inst: GemInstance;
    def: GemDefinition;
    syntheticId: string;
  }> = [];
  if (group.slot === getWeaponSlotsForSet(build.activeWeaponSet).main) {
    const squireBridge = activeSquireBridge(build);
    if (squireBridge.hasSquire && squireBridge.bridgedSupports.length > 0) {
      let sqSeq = 0;
      for (const supInst of squireBridge.bridgedSupports) {
        const def = getGemById('poe1', supInst.gemId);
        if (!def || def.category !== 'support') continue;
        rawSquireBridged.push({
          inst: supInst,
          def,
          syntheticId: `squire_sup_${supInst.instanceId}_${sqSeq++}`,
        });
      }
    }
  }

  // Build unified candidate list matching `activeSkillResolver.ts`
  type UnifiedCandidate = {
    gem: GemDefinition;
    instance: GemInstance;
    enabled: boolean;
    requiredScope?: string;
    isSquire?: boolean;
  };
  const allCandidates: UnifiedCandidate[] = [];
  for (const gemInst of [...group.gems, ...siblingSupports(build, group, slotItem)]) {
    if (!gemInst.enabled) continue;
    const def = getGemById('poe1', gemInst.gemId);
    if (!def || def.category !== 'support') continue;
    allCandidates.push({ gem: def, instance: gemInst, enabled: true });
  }
  for (const sq of rawSquireBridged) {
    allCandidates.push({
      gem: sq.def,
      instance: { ...sq.inst, instanceId: sq.syntheticId },
      enabled: true,
      isSquire: true,
    });
  }
  const itemSupportIds: string[] = [];
  parsedSupports.forEach((entry, idx) => {
    const instanceId = `item_sup_${slotItem?.id ?? group.slot}_${entry.gem.id}_${idx}`;
    itemSupportIds.push(instanceId);
    allCandidates.push({
      gem: entry.gem,
      instance: {
        instanceId,
        gemId: entry.gem.id,
        level: entry.level,
        quality: 0,
        enabled: true,
        fromItem: true,
      },
      enabled: true,
      requiredScope: entry.requiredScope,
    });
  });

  const compatibleInstanceIds = new Set<string>();
  const winningInstanceIds = new Set<string>();

  if (primaryActive) {
    const scopedCandidates = allCandidates.filter((c) =>
      activeMatchesItemSupportScope(c.requiredScope, primaryActive.def),
    );
    const supportResolution = resolveCompatibleSupports(primaryActive.def, scopedCandidates, {
      activeInstance: primaryActive.inst,
    });
    for (const c of supportResolution.compatible) {
      compatibleInstanceIds.add(c.instance.instanceId);
    }

    const socketedRules = slotItem
      ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
      : [];
    const globalSupDb = buildLightweightGlobalSupportDb(build);
    const diallaMap = computeDiallaBonusesForGroup(slotItem, group, build);
    const squireIdSet = new Set(rawSquireBridged.map((sq) => sq.syntheticId));

    const resolvedCompatible = supportResolution.compatible.map((supEntry) => {
      const gemInst = supEntry.instance;
      const def = supEntry.gem;
      const lower = def.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      if (gemInst.fromItem) {
        return {
          supEntry,
          def,
          lower,
          effSupLevel: Math.min(40, Math.max(1, gemInst.level)),
          effSupQuality: 0,
        };
      }
      const isSquire = squireIdSet.has(gemInst.instanceId);
      const explicitCorrupted = (gemInst as { corrupted?: boolean }).corrupted;
      const isCorrupted =
        explicitCorrupted !== undefined
          ? explicitCorrupted
          : Boolean(
              gemInst.level >= 21 ||
                gemInst.quality >= 21 ||
                def.tags.some((t) => t.toLowerCase() === 'vaal') ||
                (/^awakened\s+/i.test(def.name.en) && gemInst.level >= 6),
            );
      const supBonus = resolveGemBonuses(def, globalSupDb, isSquire ? [] : socketedRules, {
        isCorrupted,
      });
      const dialla = isSquire
        ? { diallaLevelBonus: 0, diallaQualBonus: 0 }
        : (diallaMap.get(gemInst.instanceId) ?? { diallaLevelBonus: 0, diallaQualBonus: 0 });
      const effSupLevel = Math.min(
        40,
        Math.max(1, gemInst.level + supBonus.levelBonus + dialla.diallaLevelBonus),
      );
      const effSupQuality = gemInst.quality + supBonus.qualityBonus + dialla.diallaQualBonus;
      return { supEntry, def, lower, effSupLevel, effSupQuality };
    });

    const bestSupports = selectBestSupportChoices(resolvedCompatible);
    for (const b of bestSupports) {
      winningInstanceIds.add(b.supEntry.instance.instanceId);
    }
  }

  const usedEngineIndices = new Set<number>();
  const supports: ItemGrantedSupportSummary[] = parsedSupports.map((entry, idx) => {
    const instId = itemSupportIds[idx]!;
    if (!primaryActive) {
      return {
        gemId: entry.gem.id,
        name: entry.gem.name,
        level: entry.level,
        slot: entry.slot,
        itemName: entry.itemName,
        ...(entry.requiredScope ? { requiredScope: entry.requiredScope } : {}),
        applied: false,
        inactiveReason: 'no_active' as const,
      };
    }
    // If engine output for this exact main skill group is available, consume each matching engine
    // entry at most once (preferring exact ordinal index) so duplicate equal-level entries never
    // reuse the first entry's `applied: true` status.
    let engineMatch: ItemGrantedSupportSummary | undefined;
    const engineList = opts?.engineItemSupports;
    if (engineList && engineList.length > 0) {
      const atIdx = engineList[idx];
      if (
        atIdx &&
        !usedEngineIndices.has(idx) &&
        atIdx.gemId === entry.gem.id &&
        atIdx.level === entry.level &&
        atIdx.slot === entry.slot
      ) {
        usedEngineIndices.add(idx);
        engineMatch = atIdx;
      } else {
        for (let eIdx = 0; eIdx < engineList.length; eIdx++) {
          if (usedEngineIndices.has(eIdx)) continue;
          const cand = engineList[eIdx]!;
          if (cand.gemId === entry.gem.id && cand.level === entry.level && cand.slot === entry.slot) {
            usedEngineIndices.add(eIdx);
            engineMatch = cand;
            break;
          }
        }
      }
    }
    if (engineMatch) {
      return {
        gemId: entry.gem.id,
        name: entry.gem.name,
        level: entry.level,
        slot: entry.slot,
        itemName: entry.itemName,
        ...(entry.requiredScope ? { requiredScope: entry.requiredScope } : {}),
        applied: engineMatch.applied,
        ...(engineMatch.inactiveReason ? { inactiveReason: engineMatch.inactiveReason } : {}),
      };
    }

    const scopeOk = activeMatchesItemSupportScope(entry.requiredScope, primaryActive.def);
    const isCompat = compatibleInstanceIds.has(instId);
    const isWinner = winningInstanceIds.has(instId);
    const applied = scopeOk && isCompat && isWinner;
    return {
      gemId: entry.gem.id,
      name: entry.gem.name,
      level: entry.level,
      slot: entry.slot,
      itemName: entry.itemName,
      ...(entry.requiredScope ? { requiredScope: entry.requiredScope } : {}),
      applied,
      ...(!applied
        ? {
            inactiveReason: !scopeOk
              ? ('scope' as const)
              : !isCompat
                ? ('incompatible' as const)
                : ('higher_socketed' as const),
          }
        : {}),
    };
  });

  const squireBridgedSupports: SquireBridgedSupportSummary[] = rawSquireBridged.map((sq) => {
    if (!primaryActive) {
      return {
        gemId: sq.def.id,
        name: sq.def.name,
        level: sq.inst.level,
        quality: sq.inst.quality,
        applied: false,
        inactiveReason: 'no_active' as const,
      };
    }
    const isCompat = compatibleInstanceIds.has(sq.syntheticId);
    const isWinner = winningInstanceIds.has(sq.syntheticId);
    const applied = isCompat && isWinner;
    return {
      gemId: sq.def.id,
      name: sq.def.name,
      level: sq.inst.level,
      quality: sq.inst.quality,
      applied,
      ...(!applied
        ? {
            inactiveReason: !isCompat ? ('incompatible' as const) : ('higher_socketed' as const),
          }
        : {}),
    };
  });

  const itemName = slotItem
    ? slotItem.name && slotItem.name !== 'Item'
      ? slotItem.name
      : slotItem.baseName
    : undefined;

  return {
    supports,
    socketedBonusLines,
    squireBridgedSupports,
    ...(itemName ? { itemName } : {}),
  };
}
