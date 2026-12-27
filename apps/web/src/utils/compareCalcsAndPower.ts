import {
  getAllWeaponSetNodeIds, getCleanItemModLines, getWeaponSetNodeIds, getWeaponSlotsForSet,
  hasPoe2ExtraRingSlotUnlock, hasPoe2SquireUiState, hasProsperosBladeUnlock, hasThirdWeaponSetState,
  isPoe2SquireSlot, isShieldItemType, isSlotActiveForWeaponSet, POE2_PROSPERO_COIN_SLOTS, POE2_SQUIRE_SLOTS,
  stripPoe2ClientKeyMarkup,
  type Build, type CalcOutput, type EquipmentSlotId, type GameId, type GemInstance, type Item,
  type Locale, type PassiveTreeData, type SkillGroup, type StatBreakdownRow, type StatBreakdownSectionId,
} from '@webpob/core';
import { resolveActiveAlternateClassStartIds, resolveGroupActiveCandidates } from '@webpob/calc';
import {
  areNodeUnlockConstraintsMet, findGemByName, findMutuallyExclusiveMultipleChoiceOptionIds,
  findShortestPathToNode, getBaseItemStats, getGemById, getRuleset, getSelectedPassiveVariantEffect, getTreeForGame,
  hasOfficialTreeLoaded, isBloodlineAscendancyId, normalizeAscendancyTreeKey, normalizeTreeVersion,
  resolveCanonicalPassiveNodeId, resolvePassiveUnlockSet,
} from '@webpob/data';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';
import { classifyStatBreakdownSection } from '../components/CalcsSectionWorkbench';
import { isPoe1WickermanActive, POE1_WICKERMAN_SLOTS } from '../components/EquipmentPaperdoll';
import { verifiedOutputContext } from '../workers/calcContext';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import {
  buildPassiveNodeNameMap, extractBreakdownSortValue, localizeBreakdownModType, localizeBreakdownSource,
  localizeBreakdownValue, type BreakdownSourceContext,
} from './breakdownSourceLabel';
import { deltaPercent, semanticJson } from './buildExperience';
import { addItemToBuild, normalizeActiveBuildSets, socketJewelInBuild } from './itemBuildTransition';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import { hasCantUseBodyArmour, hasCantUseHelmet, resolveItemWeaponHandedness, validatePoe2OffHandSlot } from './itemSlotRules';
import { canSocketPoe2JewelInNode, isJewelItem, listBuildJewelSocketEntries } from './jewelSockets';
import { buildJumpAuthorizedNodeSet, canAllocateDisconnectedNode } from './passiveJumpAlloc';
import { hasPoe2LifeManaFlaskAnySlot, naturalPoe2FlaskSlot } from './poe2/poe2FlaskSlots';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';
import { candidateFitsSlot } from './tradeCandidate';

type Source = StatBreakdownRow['sources'][number];
const clean = stripPoe2ClientKeyMarkup;

function slotKey(src: Source) {
  const prefix = /^(Item|Socketed|Flask|PoE 2 Rune|Unique) \(([^)]+)\):/.exec(src.source.trim());
  return prefix && `${src.type}:${prefix[0]}`;
}

function uniqueSlotIndices(sources: Source[]) {
  const indices = new Map<string, number | null>();
  sources.forEach((src, i) => {
    const key = slotKey(src);
    if (key) indices.set(key, indices.has(key) ? null : i);
  });
  return indices;
}

export function diffBreakdownRowSources(
  currentRow: StatBreakdownRow | undefined, referenceRow: StatBreakdownRow | undefined,
  currentContext: BreakdownSourceContext | undefined, referenceContext: BreakdownSourceContext | undefined,
  game: GameId, locale: Locale,
) {
  const left = currentRow?.sources ?? [];
  const right = referenceRow?.sources ?? [];
  const matches = new Map<number, number>();
  const unused = new Set(right.keys());
  // Match identical contributions before changed ones so reordering repeated mods is a no-op.
  for (const sameValue of [true, false]) {
    const key = (s: Source) => JSON.stringify([s.type, s.source.trim(), sameValue ? String(s.value) : null]);
    const indices = new Map<string, number[]>();
    for (let j = right.length - 1; j >= 0; j--) {
      if (!unused.has(j)) continue;
      const k = key(right[j]!);
      const entries = indices.get(k) ?? [];
      entries.push(j);
      indices.set(k, entries);
    }
    left.forEach((src, i) => {
      if (matches.has(i)) return;
      const j = indices.get(key(src))?.pop();
      if (j !== undefined) {
        matches.set(i, j);
        unused.delete(j);
      }
    });
  }
  const rightSlots = uniqueSlotIndices(right);
  for (const [key, i] of uniqueSlotIndices(left)) {
    const j = rightSlots.get(key);
    if (i != null && j != null && !matches.has(i) && unused.has(j)) {
      matches.set(i, j);
      unused.delete(j);
    }
  }

  function localized(cur?: Source, ref?: Source) {
    const src = cur ?? ref!;
    const label = (s: Source, ctx?: BreakdownSourceContext) =>
      clean(localizeBreakdownSource(s.source.trim(), locale, game, ctx));
    const value = (s: Source) => clean(localizeBreakdownValue(
      typeof s.value === 'string' ? clean(s.value) : s.value, locale));
    const renamed = !!cur && !!ref && cur.source.trim() !== ref.source.trim();
    return {
      label: cur ? label(cur, currentContext) : label(ref!, referenceContext),
      referenceLabel: renamed ? label(ref, referenceContext) : undefined,
      type: localizeBreakdownModType(src.type, locale),
      curVal: cur && value(cur), refVal: ref && value(ref),
      valueChanged: !!cur && !!ref && String(cur.value) !== String(ref.value),
      weight: Math.max(extractBreakdownSortValue(src), ref ? extractBreakdownSortValue(ref) : 0),
    };
  }
  const common: ReturnType<typeof localized>[] = [];
  const currentOnly: ReturnType<typeof localized>[] = [];
  left.forEach((src, i) => {
    const j = matches.get(i);
    if (j === undefined) currentOnly.push(localized(src));
    else common.push(localized(src, right[j]));
  });
  common.sort((a, b) => Number(b.valueChanged) - Number(a.valueChanged) || b.weight - a.weight);
  return { common, currentOnly, referenceOnly: [...unused].map(j => localized(undefined, right[j])) };
}

export type BreakdownGroup = 'offence' | 'resources' | 'defence';
const numericFields = ['base', 'incPct', 'moreMultiplier', 'total'] as const;

export function diffCalcBreakdowns(
  currentCalc: CalcOutput, referenceCalc: CalcOutput, currentBuild: Build, referenceBuild: Build, locale: Locale,
) {
  const context = (build: Build, previous?: BreakdownSourceContext) => {
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    return { build, tree, nodeNameMap: previous?.tree === tree ? previous.nodeNameMap : buildPassiveNodeNameMap(tree) };
  };
  const left = context(currentBuild);
  const right = context(referenceBuild, left);
  type Pair = { key: string; current?: StatBreakdownRow; reference?: StatBreakdownRow };
  const sections = new Map<StatBreakdownSectionId, Pair[]>();
  for (const [side, calc] of [['current', currentCalc], ['reference', referenceCalc]] as const) {
    for (const row of calc.breakdowns) {
      const section = classifyStatBreakdownSection(row);
      const key = `${section}::${row.label.trim().toLowerCase()}`;
      const rows = sections.get(section) ?? [];
      const match = side === 'reference' && rows.find(pair => pair.key === key && !pair.reference);
      if (match) match.reference = row;
      else rows.push({ key, [side]: row });
      sections.set(section, rows);
    }
  }
  return [...sections].flatMap(([section, rows]) => rows.map(({ key, current, reference }, index) => {
    const row = current ?? reference!;
    const label = clean(uiText(locale, row.labelZh || row.label, row.label, row.labelZhTw || undefined)).trim();
    const group: BreakdownGroup = section.startsWith('offence_') ? 'offence'
      : section.startsWith('res_') ? 'resources' : 'defence';
    const sources = diffBreakdownRowSources(current, reference, left, right, currentBuild.game, locale);
    const hasSourceDiff = !!(sources.currentOnly.length || sources.referenceOnly.length ||
      sources.common.some(s => s.valueChanged || s.referenceLabel !== undefined));
    const hasNumericDiff = !current || !reference ||
      numericFields.some(field => Math.abs(current[field] - reference[field]) > 1e-4);
    return { key, id: `${key}:${index}`, section, group, label, current, reference, sources,
      hasNumericDiff, hasSourceDiff, changed: hasNumericDiff || hasSourceDiff };
  }));
}

export interface ComparePowerCandidate {
  id: string;
  category: 'item' | 'skill' | 'tree';
  label: string;
  detail: string;
  pointsCost?: number;
  apply: (cur: Build) => Build;
}

function freshId(prefix: string, used: Set<string>) {
  let id = prefix;
  for (let i = 2; used.has(id); i++) id = `${prefix}-${i}`;
  used.add(id);
  return id;
}

function itemSignature(item: Item) {
  const { id, nameZh, nameZhTw, baseNameZh, baseNameZhTw, slotType, rawText, modLines, implicits, explicits, ...rest } = item;
  return semanticJson({ ...rest, mods: getCleanItemModLines(item),
    text: rawText?.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n') || undefined });
}

function validPoe1WeaponPair(main: Item | undefined, off: Item) {
  const offHand = resolveItemWeaponHandedness(off, 'poe1');
  if (offHand?.twoHanded) return false;
  const base = getBaseItemStats(off.baseName, 0, 'poe1', off);
  const quiver = base?.itemType === 'Quiver' || /\bquiver\b/i.test(off.baseName);
  const shield = isShieldItemType(base?.itemType) || /\b(?:shield|buckler)\b/i.test(off.baseName);
  if (!main) return true;
  const mainHand = resolveItemWeaponHandedness(main, 'poe1');
  if (mainHand?.weaponType === 'Bow') return quiver;
  if (mainHand?.twoHanded || quiver) return false;
  return shield || !offHand || (mainHand?.weaponType === 'Wand') === (offHand.weaponType === 'Wand');
}

// Reconciliation retains the first three slots for planning even when they cannot grant effects.
function usablePoe2CharmCapacity(build: Build, tree: PassiveTreeData) {
  let slots = 0;
  function count(lines: readonly string[]) {
    for (const line of lines) {
      const match = /^(Has |\+)(\d+) Charm Slots?$/i.exec(line.replace(/\{[^}]*\}/g, '').trim());
      if (match) slots = match[1] === '+' ? slots + Number(match[2]) : Math.max(slots, Number(match[2]));
    }
  }
  const belt = build.items[build.equipped.Belt ?? ''];
  if (belt) {
    count(getCleanItemModLines(belt));
    slots ||= belt.charmSlots || Number(belt.rawText?.match(/^\s*Charm Slots\s*:\s*(\d+)/im)?.[1]) || 1;
  }
  for (const id of new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)])) {
    const node = tree.nodes[id];
    if (node) count(getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[id])?.stats ?? node.stats);
  }
  count((build.config.customMods ?? '').split(/\r?\n/));
  if (!build.tree.allocatedNodeIds.includes(22820)) slots += Number(build.config.rawInputs?.__questCharmSlots ?? 0);
  return Math.min(6, slots) || 0;
}

function equipmentCandidates(current: Build, ref: Build, tree: PassiveTreeData, locale: Locale, sharedTree: boolean) {
  const { game, activeWeaponSet } = current;
  const slots = new Set(getRuleset(game).equipmentSlots);
  const { main, off } = getWeaponSlotsForSet(activeWeaponSet);
  if (activeWeaponSet === 2 || (activeWeaponSet === 3 && hasThirdWeaponSetState(current))) {
    slots.add(main).add(off);
  }
  if (hasPoe2ExtraRingSlotUnlock(current)) slots.add('Ring 3');
  if (hasProsperosBladeUnlock(current)) POE2_PROSPERO_COIN_SLOTS.forEach(slot => slots.add(slot));
  if (hasPoe2SquireUiState(current)) POE2_SQUIRE_SLOTS.forEach(slot => slots.add(slot));
  if (game === 'poe1') {
    slots.add('Graft 1').add('Graft 2');
    if (current.equipped['Ring 3']) slots.add('Ring 3');
    if (isPoe1WickermanActive(current)) POE1_WICKERMAN_SLOTS.forEach(slot => slots.add(slot));
  }
  const nodes = [...current.tree.allocatedNodeIds, ...getWeaponSetNodeIds(current.tree, activeWeaponSet)]
    .flatMap(id => tree.nodes[id] ?? []);
  if (hasCantUseBodyArmour(current)) slots.delete('Body Armour');
  if (hasCantUseHelmet(current, nodes)) slots.delete('Helmet');

  const candidates: ComparePowerCandidate[] = [];
  const used = new Set([...Object.keys(current.items), ...Object.keys(ref.items)]);
  function offer(item: Item, oldId: string | undefined, id: string, detail: string,
    equip: (cur: Build, copy: Item) => Build) {
    const old = oldId && current.items[oldId];
    if (old && itemSignature(item) === itemSignature(old)) return;
    const copyId = freshId(`compare-${id}`, used);
    const label = clean(resolveLocalizedItemDisplay(item, locale, game).listTitle);
    candidates.push({ category: 'item', id, label, detail: clean(detail),
      apply: cur => equip(cur, { ...structuredClone(item), id: copyId }) });
  }
  const charmCapacity = game === 'poe2' ? usablePoe2CharmCapacity(current, tree) : 0;
  for (const slot of slots) {
    const item = ref.items[ref.equipped[slot] ?? ''];
    if (!item || !isSlotActiveForWeaponSet(slot, activeWeaponSet, game)) continue;
    if (game === 'poe1' && slot === off && !validPoe1WeaponPair(current.items[current.equipped[main] ?? ''], item)) continue;
    if (game === 'poe2' && (slot === 'Flask 1' || slot === 'Flask 2')) {
      const natural = naturalPoe2FlaskSlot(item);
      if (natural && natural !== slot && !hasPoe2LifeManaFlaskAnySlot(current)) continue;
    }
    if (game === 'poe2' && slot.startsWith('Charm ') && Number(slot.slice(-1)) > charmCapacity) continue;
    const base = getBaseItemStats(item.baseName, 0, game, item);
    // Reuse trade's base/slot family, flask and off-hand rules. Squire has its own slot mapping.
    const fits = isPoe2SquireSlot(slot) ? validatePoe2OffHandSlot(current, item, slot, locale).valid
      : POE1_WICKERMAN_SLOTS.includes(slot) ? item.slotType === slot
      : candidateFitsSlot(item, base, slot, game, false, current);
    if (!fits) continue;
    offer(item, current.equipped[slot], `item-${slot.replace(/[^a-z0-9]+/gi, '-')}`, getSlotLabel(locale, slot),
      (cur, copy) => {
        const next = addItemToBuild(cur, copy, slot);
        if (game !== 'poe1' || slot !== main) return next;
        const existing = next.items[next.equipped[off] ?? ''];
        if (!existing || validPoe1WeaponPair(copy, existing)) return next;
        const equipped = { ...next.equipped };
        delete equipped[off];
        return { ...next, equipped };
      });
  }
  if (!sharedTree || !ref.tree.socketedJewels) return candidates;
  const left = allocated(current);
  const right = allocated(ref);
  for (const { nodeId, label } of listBuildJewelSocketEntries(current, tree, locale)) {
    if (!left.has(nodeId) || !right.has(nodeId)) continue;
    const item = ref.items[ref.tree.socketedJewels[nodeId] ?? ''];
    if (!item || !isJewelItem(item, game) ||
        (game === 'poe2' && !canSocketPoe2JewelInNode(nodeId, item, tree))) continue;
    offer(item, current.tree.socketedJewels?.[nodeId], `jewel-${nodeId}`, label,
      (cur, copy) => socketJewelInBuild(cur, nodeId, copy, tree));
  }
  return candidates;
}

function skillCandidates(current: Build, ref: Build, locale: Locale) {
  const candidates: ComparePowerCandidate[] = [];
  const groups = [...current.skills, ...ref.skills];
  const used = new Set(groups.flatMap(g => [g.id, ...g.gems.map(gem => gem.instanceId)]));
  const definition = (gem: GemInstance) => getGemById(current.game, gem.gemId, current.tree.treeVersion)
    ?? findGemByName(current.game, gem.nameSpec || gem.gemId);
  const key = (gem: GemInstance) => definition(gem)?.id ?? gem.gemId;
  const copyGem = (gem: GemInstance): GemInstance => {
    const { skillMinionItemSet, fromItem, noReservation, spiritReservationOverride, ...data } = gem;
    return { ...data, instanceId: freshId('compare-gem', used) };
  };
  const main = ref.skills.find(g => g.id === ref.mainSkillGroupId && g.enabled);
  const available = ref.skills.filter(g => g.enabled);
  const activeId = (build: Build, group: SkillGroup) =>
    resolveGroupActiveCandidates(build, group).primary?.def.id ??
    group.gems.find(g => g.enabled && definition(g)?.category === 'active')?.gemId;
  const refActives = new Map(available.map(g => [g, activeId(ref, g)]));
  const targets = current.skills.filter(g => g.id === current.mainSkillGroupId || (g.enabled && g.includeInFullDps));
  for (const [index, target] of targets.entries()) {
    const active = activeId(current, target);
    const paired = (active && main && refActives.get(main) === active ? main : undefined)
      ?? available.find(g => active && refActives.get(g) === active)
      ?? (target.id === current.mainSkillGroupId ? main : undefined);
    if (!paired) continue;
    const changeGems = (cur: Build, change: (gems: GemInstance[]) => GemInstance[]): Build => ({
      ...cur, skills: cur.skills.map(g => g.id === target.id ? { ...g, gems: change(g.gems) } : g),
    });
    const offered = new Set<string>();
    const activeName = active && getGemById(current.game, active, current.tree.treeVersion)?.name;
    const suffix = activeName ? ` · ${localizeText(activeName, locale)}` : '';
    for (const [i, gem] of paired.gems.entries()) {
      const def = definition(gem);
      if (!gem.enabled || gem.fromItem || !def || offered.has(def.id)) continue;
      offered.add(def.id);
      const existing = target.gems.find(g => key(g) === def.id);
      const label = localizeText(def.name, locale);
      if (!existing && def.category === 'support' && target.gems.length < 6) {
        const support = copyGem(gem);
        candidates.push({
          id: `support-${index}-${i}`, category: 'skill', label,
          detail: uiText(locale, '添加辅助', 'Add support', '新增輔助') + suffix,
          apply: cur => changeGems(cur, gems => [...gems, { ...support }]),
        });
      } else if (existing && !existing.fromItem && (existing.level < gem.level || existing.quality < gem.quality)) {
        const level = uiText(locale, '等级', 'Level', '等級');
        const quality = uiText(locale, '品质', 'Quality', '品質');
        candidates.push({
          id: `upgrade-${index}-${i}`, category: 'skill', label,
          detail: `${level} ${existing.level} → ${gem.level} · ${quality} ${existing.quality}% → ${gem.quality}%${suffix}`,
          apply: cur => changeGems(cur, gems => gems.map(g => g.instanceId === existing.instanceId
            ? { ...g, level: gem.level, quality: gem.quality } : g)),
        });
      }
    }
  }

  const present = new Set(current.skills.flatMap(g => g.gems.map(key)));
  let added = 0;
  for (const group of available) {
    if (added === 8) break;
    if (group.source || group.sourceItemId || group.gems.some(g => g.fromItem)) continue;
    const actives = group.gems.filter(g => g.enabled).map(definition).filter(def => def?.category === 'active');
    if (actives.some(def => def && present.has(def.id))) continue;
    const buff = actives.find(def => def && (def.isAuraOrBuff ||
      [def.gemType, ...def.tags, ...(def.skillTypes ?? [])].some(t => /^(aura|buff|herald|curse|mark|companion)$/i.test(t ?? ''))));
    if (!buff) continue;
    actives.forEach(def => { if (def) present.add(def.id); });
    const label = localizeText(buff.name, locale);
    const copy: SkillGroup = {
      id: freshId('compare-group', used), label, enabled: true, gems: group.gems.map(copyGem),
      mainActiveSkillIndex: group.mainActiveSkillIndex, skillPart: group.skillPart,
      statSetIndex: group.statSetIndex, stageCount: group.stageCount,
    };
    candidates.push({
      id: `buff-${++added}`, category: 'skill', label,
      detail: uiText(locale, '添加技能组', 'Add skill group', '新增技能組'),
      apply: cur => ({ ...cur, skills: [...cur.skills, structuredClone(copy)] }),
    });
  }
  return candidates;
}

function allocated(build: Build) {
  return new Set([...build.tree.allocatedNodeIds, ...getAllWeaponSetNodeIds(build.tree), ...(build.tree.clusterNodeIds ?? [])]);
}

function treeCandidates(current: Build, ref: Build, tree: PassiveTreeData, locale: Locale) {
  const canonical = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const allAllocated = (build: Build) => new Set([...allocated(build)].map(canonical));
  // A set-specific allocation excludes an existing target, but cannot start a shared path.
  const left = allAllocated(current);
  const shared = new Set(current.tree.allocatedNodeIds.map(canonical));
  const starts = resolveActiveAlternateClassStartIds(current, tree, { mode: current.game === 'poe2' ? 0 : 'all' });
  const seeds = new Set(resolvePassiveUnlockSet(tree, new Set([...shared, ...starts]),
    current.tree.masteryEffects, current.ascendancyId));
  const precomputedJumpSet = buildJumpAuthorizedNodeSet(current, tree, shared);
  const ascendancy = normalizeAscendancyTreeKey(current.ascendancyId);
  const secondary = normalizeAscendancyTreeKey(current.tree.secondaryAscendancyId ?? current.secondaryAscendancyId);
  const eligible = (id: number) => {
    const node = tree.nodes[id];
    if (!node || node.isOnlyWeaponSet || (node.classStartId && node.classStartId !== current.classId)) return false;
    if (!node.ascendancyId) return true;
    if (isBloodlineAscendancyId(node.ascendancyId)) {
      return Boolean(secondary) && normalizeAscendancyTreeKey(node.ascendancyId) === secondary;
    }
    return normalizeAscendancyTreeKey(node.ascendancyId) === ascendancy;
  };
  const paths = [];
  for (const id of allAllocated(ref)) {
    const node = tree.nodes[id];
    if (id >= 65536 || left.has(id) || !node || !eligible(id) ||
        (node.kind !== 'notable' && node.kind !== 'keystone')) continue;
    let path = canAllocateDisconnectedNode(current, tree, id, shared, { precomputedJumpSet })
      ? [id] : findShortestPathToNode(tree, seeds, id).map(canonical);
    if (!path.length && canAllocateDisconnectedNode(current, tree, id, shared,
      { graphUnreachable: true, precomputedJumpSet })) path = [id];
    if (!path.length || path.length > 12 || !path.every(pid => eligible(pid) &&
      areNodeUnlockConstraintsMet(tree.nodes[pid], seeds, current.ascendancyId))) continue;
    if (path.some(pid => tree.nodes[pid]?.isMultipleChoiceOption) &&
        findMutuallyExclusiveMultipleChoiceOptionIds(tree, [...left, ...path], path).length) continue;
    paths.push({ node, path });
  }
  const normalUsed = current.game === 'poe2' && tree.isOfficialFull
    ? computePoe2PassivePoints(current, tree).normalUsed : undefined;
  return paths.sort((a, b) => a.path.length - b.path.length || a.node.id - b.node.id)
    .slice(0, 24).map<ComparePowerCandidate>(({ node, path }) => {
      const apply = (cur: Build): Build => {
        const merged = new Set([...cur.tree.allocatedNodeIds.map(canonical), ...path]);
        const strip = (ids: number[] = []) => ids.filter(id => !merged.has(canonical(id)));
        return { ...cur, tree: {
          ...cur.tree,
          allocatedNodeIds: [...merged],
          weaponSet1NodeIds: strip(cur.tree.weaponSet1NodeIds),
          weaponSet2NodeIds: strip(cur.tree.weaponSet2NodeIds),
          ...(cur.tree.weaponSet3NodeIds && { weaponSet3NodeIds: strip(cur.tree.weaponSet3NodeIds) }),
        } };
      };
      // Promoting travel can refund points from the largest weapon set.
      const delta = normalUsed === undefined ? 0 : computePoe2PassivePoints(apply(current), tree).normalUsed - normalUsed;
      return {
        id: `tree-${node.id}`, category: 'tree', label: localizeText(node.name, locale),
        detail: node.kind === 'keystone' ? uiText(locale, '基石天赋', 'Keystone', '關鍵天賦')
          : uiText(locale, '核心天赋', 'Notable', '核心天賦'),
        pointsCost: delta > 0 ? delta : path.length,
        apply,
      };
    });
}

export function buildComparePowerCandidates(current: Build, effectiveReference: Build, locale: Locale): ComparePowerCandidate[] {
  if (current.game !== effectiveReference.game) return [];
  const tree = getTreeForGame(current.game, current.tree.treeVersion);
  const sharedTree = hasOfficialTreeLoaded(current.game, current.tree.treeVersion) &&
    normalizeTreeVersion(current.tree.treeVersion) === normalizeTreeVersion(effectiveReference.tree.treeVersion);
  return [
    ...equipmentCandidates(current, effectiveReference, tree, locale, sharedTree),
    ...skillCandidates(current, effectiveReference, locale),
    ...(sharedTree ? treeCandidates(current, effectiveReference, tree, locale) : []),
  ];
}

export interface ComparePowerRow extends ComparePowerCandidate {
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  lifeDelta: number;
  esDelta: number;
  dpsPerPoint?: number;
  ehpPerPoint?: number;
}

export type ComparePowerSort = 'dps' | 'ehp' | 'life' | 'perPoint';
export function sortComparePowerRows(rows: readonly ComparePowerRow[], sort: ComparePowerSort) {
  const score = (row: ComparePowerRow) => sort === 'perPoint' ? row.dpsPerPoint ?? -Infinity
    : sort === 'life' ? row.lifeDelta : sort === 'ehp' ? row.ehpDelta : row.dpsDelta;
  return [...rows].sort((a, b) => score(b) - score(a) || b.dpsDelta - a.dpsDelta);
}

interface ReportOptions {
  current: Build;
  baselineCalc: CalcOutput;
  candidates: readonly ComparePowerCandidate[];
  locale: Locale;
  batch?: typeof calculateBatchInWorker;
  verify?: typeof verifiedOutputContext;
  chunkSize?: number;
  signal?: AbortSignal;
  isValid?: () => boolean;
  onProgress?: (completed: number, total: number) => void;
}

function isUsableCalcOutput(out: CalcOutput | undefined, build: Build, verify: typeof verifiedOutputContext):
  out is CalcOutput & { context: NonNullable<CalcOutput['context']> } {
  return Boolean(out && out.game === build.game && out.breakdowns.length > 0 && out.context?.dataRevision &&
    verify(out, build) && [out.offence.fullDps ?? out.offence.totalDps, out.offence.totalDps,
      out.defence.life, out.defence.energyShield, out.defence.mana, out.defence.effectiveHitPool].every(Number.isFinite) &&
    !out.warnings.some(w => /(?:MISSING|UNAVAILABLE|FAILED|FALLBACK|INCOMPLETE)/i.test(w.code)));
}

/** Each experiment starts from the same editor build. Never publish a partial, stale report. */
export async function evaluateComparePowerReport({
  current, baselineCalc: base, candidates, locale, batch = calculateBatchInWorker, verify = verifiedOutputContext,
  chunkSize = 12, signal, isValid, onProgress,
}: ReportOptions): Promise<ComparePowerRow[]> {
  const valid = () => !signal?.aborted && (isValid?.() ?? true);
  if (!isUsableCalcOutput(base, current, verify)) return [];
  const size = Number.isSafeInteger(chunkSize) && chunkSize > 0 ? chunkSize : 12;
  const rows: ComparePowerRow[] = [];
  const baseDps = base.offence.fullDps ?? base.offence.totalDps;
  const baseEhp = base.defence.effectiveHitPool;
  for (let start = 0; start < candidates.length; start += size) {
    if (!valid()) return [];
    const chunk = candidates.slice(start, start + size);
    const builds = chunk.map(c => ({ key: c.id, build: normalizeActiveBuildSets(c.apply(current)) }));
    const outputs = await batch(builds, locale);
    if (!valid()) return [];
    builds.forEach(({ key, build }, i) => {
      const out = outputs[key];
      if (!isUsableCalcOutput(out, build, verify) || out.context.dataRevision !== base.context.dataRevision) return;
      const candidate = chunk[i]!;
      const dps = out.offence.fullDps ?? out.offence.totalDps;
      const ehp = out.defence.effectiveHitPool;
      const dpsDelta = dps - baseDps;
      const ehpDelta = ehp - baseEhp;
      const lifeDelta = out.defence.life - base.defence.life;
      const esDelta = out.defence.energyShield - base.defence.energyShield;
      if (![dpsDelta, ehpDelta, lifeDelta, esDelta].every(Number.isFinite)) return;
      const points = candidate.pointsCost;
      rows.push({
        ...candidate, dpsDelta, dpsPct: deltaPercent(dps, baseDps), ehpDelta, ehpPct: deltaPercent(ehp, baseEhp),
        lifeDelta, esDelta,
        ...(points && points > 0 && { dpsPerPoint: dpsDelta / points, ehpPerPoint: ehpDelta / points }),
      });
    });
    onProgress?.(start + chunk.length, candidates.length);
  }
  return valid() ? rows : [];
}
