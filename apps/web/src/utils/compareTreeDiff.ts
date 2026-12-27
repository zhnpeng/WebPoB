import {
  getCleanItemModLines, sliceUtf16Safe, stripPoe2ClientKeyMarkup,
  type Build, type Item, type Locale, type PassiveNode, type PassiveTreeData,
} from '@webpob/core';
import {
  getAscendancyStartNodeId, getSelectedPassiveVariantEffect, getTreeForGame, hasOfficialTreeLoaded,
  isBloodlineAscendancyId, normalizeAscendancyTreeKey, normalizeTreeVersion, POE1_TREE, POE2_TREE, resolvePassiveNodeForClass,
} from '@webpob/data';
import { localizeStatLine, localizeText, toTraditionalZh, uiText } from '@webpob/i18n';
import { localizePassiveNodeName } from './breakdownSourceLabel';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import { pruneInvalidJumpNodes } from './passiveJumpAlloc';
import { overrideLabel, overrideStatLabel } from './poe1/tattooEditor';
import { computePoe2PassivePoints } from './poe2/poe2PassivePoints';
import { collectCanonicalSpecNodeSet } from './treeSpecCompare';

type Mode = 'shared' | 'ws1' | 'ws2' | 'ws3';
export type TreeChange = 'added' | 'removed' | 'modified' | 'shared';

export interface ComparedNode {
  id: number;
  kind: PassiveNode['kind'];
  name: string;
  stats: string[];
  mode: string;
  jewel?: string;
}

export interface TreeDiffEntry {
  change: TreeChange;
  current?: ComparedNode;
  reference?: ComparedNode;
  changes: string[];
}

const clean = stripPoe2ClientKeyMarkup;
const normalized = (text: string) => clean(text).trim().replace(/\s+/g, ' ').toLowerCase();

function jewelKey(item?: Item) {
  return item && JSON.stringify([
    normalized(item.name), normalized(item.baseName), getCleanItemModLines(item).map(normalized).sort(),
  ]);
}

function canonicalRecord<T>(map: Record<number, T> | undefined, tree: PassiveTreeData) {
  const result: Record<number, T> = {};
  for (const [key, value] of Object.entries(map ?? {})) {
    const id = tree.nodes[+key]?.shadowOfNodeId ?? +key;
    if (+key === id || !(id in result)) result[id] = value;
  }
  return result;
}

function treeSide(build: Build, tree: PassiveTreeData, locale: Locale) {
  const spec = build.tree;
  const config = {
    attributeOverrides: canonicalRecord(spec.attributeOverrides, tree),
    masteryEffects: canonicalRecord(spec.masteryEffects, tree),
    nodeOverrides: canonicalRecord(spec.nodeOverrides, tree),
    socketedJewels: canonicalRecord(spec.socketedJewels, tree),
  };
  const starts = new Set(Object.values(tree.classStartNodeIds));
  for (const key of [build.ascendancyId, spec.secondaryAscendancyId]) {
    const id = getAscendancyStartNodeId(tree, key);
    if (id !== undefined) starts.add(id);
  }
  const nodes = Object.values(tree.nodes)
    .filter(node => !node.isClassOptionShadow && node.shadowOfNodeId == null)
    .map(node => resolvePassiveNodeForClass(node, build.game, build.classId, build.ascendancyId));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const modes = new Map<number, Mode[]>();
  function include(ids: number[], mode: Mode) {
    for (const raw of ids) {
      const id = tree.nodes[raw]?.shadowOfNodeId ?? raw;
      const node = byId.get(id);
      if (!node || starts.has(id) || node.kind === 'start' ||
          ('isAscendancyStart' in node && node.isAscendancyStart)) continue;
      const existing = modes.get(id) ?? [];
      if (!existing.includes('shared') && !existing.includes(mode)) modes.set(id, [...existing, mode]);
    }
  }
  include(spec.allocatedNodeIds, 'shared');
  if (build.game === 'poe2') {
    include(spec.weaponSet1NodeIds, 'ws1');
    include(spec.weaponSet2NodeIds, 'ws2');
    include(spec.weaponSet3NodeIds ?? [], 'ws3');
  }
  const labels = {
    shared: uiText(locale, '通用', 'Shared', '通用'),
    ws1: uiText(locale, '武器组 I', 'Weapon Set I', '武器組 I'),
    ws2: uiText(locale, '武器组 II', 'Weapon Set II', '武器組 II'),
    ws3: uiText(locale, '武器组 III', 'Weapon Set III', '武器組 III'),
  };
  const attributes = {
    str: uiText(locale, '力量', 'Strength', '力量'),
    dex: uiText(locale, '敏捷', 'Dexterity', '敏捷'),
    int: uiText(locale, '智慧', 'Intelligence', '智慧'),
  };
  function lines(source: Pick<PassiveNode, 'stats' | 'statsZh' | 'statsZhTw'>) {
    const { stats, statsZh, statsZhTw } = source;
    const localized = locale === 'zh-TW' && statsZhTw?.length ? statsZhTw
      : locale !== 'en' && statsZh?.length ? statsZh : stats;
    return localized.map((line, i) => {
      if (locale !== 'en' && /\p{Script=Han}/u.test(line)) {
        return clean(locale === 'zh-TW' && localized !== statsZhTw ? toTraditionalZh(line) : line);
      }
      return clean(localizeStatLine(stats[i] ?? line, locale, build.game));
    });
  }
  function socket(id: number) {
    const key = config.socketedJewels[id];
    return key && byId.get(id)?.kind === 'jewel' ? build.items[key] : undefined;
  }
  function describe(id: number): ComparedNode {
    const node = byId.get(id)!;
    const override = config.nodeOverrides[id];
    const chosen = config.masteryEffects[id];
    const attribute = config.attributeOverrides[id];
    const item = socket(id);
    let name = localizeText(node.name, locale);
    let stats = lines(node);
    let jewel: string | undefined;
    if (override) {
      const label = overrideLabel(override, locale);
      if (label) name = localizePassiveNodeName(label, locale, { tree });
      stats = override.stats.map(line => clean(overrideStatLabel(line, locale)));
    } else if (attribute) {
      stats = node.stats.map((line, i) => {
        const match = clean(line).match(/^\+(\d+) to any Attribute$/i);
        return match ? '+' + match[1] + (locale === 'en' ? ' to ' : ' ') + attributes[attribute] : stats[i]!;
      });
    } else if (chosen) {
      const variant = getSelectedPassiveVariantEffect(node, chosen);
      const mastery = node.masteryEffects?.find(effect => String(effect.id) === chosen ||
        effect.stats.join('\n') === chosen || effect.stats.includes(chosen));
      if (variant) stats = [...new Set([...stats, localizeText(variant.name, locale), ...lines(variant)])];
      else stats = lines(mastery ?? { stats: chosen.split('\n') });
    }
    if (item) {
      const display = resolveLocalizedItemDisplay(item, locale, build.game);
      jewel = clean(display.listTitle || display.displayName || display.displayBase);
      stats.push(jewel, ...lines({ stats: getCleanItemModLines(item) }));
    }
    const mode = modes.get(id)?.map(m => labels[m]).join(' / ') ?? '';
    return { id, kind: node.kind, name: clean(name), stats, mode, jewel };
  }
  const allocated = new Map([...modes.keys()].map(id => [id, describe(id)]));
  // Feed the same canonical allocations to the budget calculator. In particular,
  // a pair of weapon sets costs the larger allocation, not their sum.
  const idsFor = (mode: Mode) => [...modes].filter(([, values]) => values.includes(mode)).map(([id]) => id);
  const poe2 = build.game === 'poe2' ? computePoe2PassivePoints({
    ...build,
    tree: {
      ...spec, masteryEffects: config.masteryEffects, allocatedNodeIds: idsFor('shared'),
      weaponSet1NodeIds: idsFor('ws1'), weaponSet2NodeIds: idsFor('ws2'), weaponSet3NodeIds: idsFor('ws3'),
    },
  }, tree) : undefined;
  const ascendancy = poe2?.ascendancyUsed ?? [...allocated.keys()].filter(id => tree.nodes[id]?.ascendancyId).length;
  const points = {
    total: poe2?.normalUsed ?? allocated.size - ascendancy + new Set(spec.clusterNodeIds).size,
    ascendancy,
    ws1: poe2?.weaponSet1Used ?? 0, ws2: poe2?.weaponSet2Used ?? 0, ws3: poe2?.weaponSet3Used ?? 0,
  };
  return { tree, nodes, byId, config, allocated, points, describe, socket, attributes };
}

export type ComparedTreeSide = ReturnType<typeof treeSide>;

const notable = (node: ComparedNode) => node.kind === 'keystone' || node.kind === 'notable';

function configurationChanges(a: ComparedTreeSide, b: ComparedTreeSide, id: number, locale: Locale) {
  const left = a.allocated.get(id)!;
  const right = b.allocated.get(id)!;
  const changes: string[] = [];
  if (left.mode !== right.mode) changes.push(left.mode + ' → ' + right.mode);
  if (a.config.masteryEffects[id] !== b.config.masteryEffects[id]) {
    changes.push(uiText(locale, '专精选择', 'Mastery choice', '專精選擇'));
  }
  const attr = (side: ComparedTreeSide) => {
    const choice = side.config.attributeOverrides[id];
    return choice ? side.attributes[choice] : uiText(locale, '任意属性', 'Any attribute', '任意屬性');
  };
  if (a.config.attributeOverrides[id] !== b.config.attributeOverrides[id]) changes.push(attr(a) + ' → ' + attr(b));
  const override = (side: ComparedTreeSide) => {
    const ov = side.config.nodeOverrides[id];
    return ov && JSON.stringify([ov.name, ov.stats, ov.conqueredBy]);
  };
  if (override(a) !== override(b)) {
    changes.push(left.name !== right.name ? left.name + ' → ' + right.name
      : uiText(locale, '天赋替换', 'Passive override', '天賦替換'));
  }
  if (jewelKey(a.socket(id)) !== jewelKey(b.socket(id))) {
    const empty = uiText(locale, '空珠宝孔', 'Empty socket', '空珠寶洞');
    changes.push(left.jewel === right.jewel ? uiText(locale, '珠宝词缀', 'Jewel modifiers', '珠寶詞綴')
      : (left.jewel || empty) + ' → ' + (right.jewel || empty));
  }
  return changes;
}

function compareByName(a: ComparedTreeSide, b: ComparedTreeSide): TreeDiffEntry[] {
  // Treat repeated names (especially sockets) as a multiset, never as global node IDs.
  const key = (side: ComparedTreeSide, node: ComparedNode) =>
    node.kind + ':' + side.tree.nodes[node.id]!.name.en.trim().toLowerCase();
  const structural = (side: ComparedTreeSide) => [...side.allocated.values()].filter(n => notable(n) || n.jewel);
  const remaining = new Map<string, ComparedNode[]>();
  for (const node of structural(b)) {
    const name = key(b, node);
    const group = remaining.get(name) ?? [];
    group.push(node);
    remaining.set(name, group);
  }
  const entries: TreeDiffEntry[] = [];
  for (const current of structural(a)) {
    const group = remaining.get(key(a, current));
    const reference = group?.shift();
    entries.push({ current, reference, change: reference ? 'shared' : 'removed', changes: [] });
  }
  for (const group of remaining.values()) {
    for (const reference of group) entries.push({ reference, change: 'added', changes: [] });
  }
  return entries;
}

function isTreeResolved(build: Build, tree: PassiveTreeData) {
  // The built-in samples carry real version numbers. Exact registered test trees are usable.
  if (tree === POE1_TREE || tree === POE2_TREE) return false;
  const version = normalizeTreeVersion(build.tree.treeVersion);
  if (!version || version === 'latest') return hasOfficialTreeLoaded(build.game, build.tree.treeVersion);
  return version === normalizeTreeVersion(tree.version);
}

export function computeCrossBuildTreeDiff(current: Build, effectiveReference: Build, locale: Locale) {
  const sameGame = current.game === effectiveReference.game;
  const version = normalizeTreeVersion(current.tree.treeVersion);
  const sameTreeVersion = sameGame && Boolean(version) && version === normalizeTreeVersion(effectiveReference.tree.treeVersion);
  const currentTree = getTreeForGame(current.game, current.tree.treeVersion);
  const referenceTree = getTreeForGame(effectiveReference.game, effectiveReference.tree.treeVersion);
  const currentTreeResolved = isTreeResolved(current, currentTree);
  const referenceTreeResolved = isTreeResolved(effectiveReference, referenceTree);
  const context = { sameGame, sameTreeVersion, currentTree, referenceTree, currentTreeResolved, referenceTreeResolved };
  if (!currentTreeResolved || !referenceTreeResolved) {
    return { ...context, resolved: false as const, overlaySupported: false };
  }
  const a = treeSide(current, currentTree, locale);
  const b = treeSide(effectiveReference, sameTreeVersion ? currentTree : referenceTree, locale);
  const entries: TreeDiffEntry[] = [];
  const sets = { added: new Set<number>(), removed: new Set<number>(), modified: new Set<number>(), shared: new Set<number>() };
  if (sameTreeVersion) {
    for (const id of new Set([...a.allocated.keys(), ...b.allocated.keys()])) {
      const left = a.allocated.get(id);
      const right = b.allocated.get(id);
      const changes = left && right ? configurationChanges(a, b, id, locale) : [];
      const change = !left ? 'added' : !right ? 'removed' : changes.length ? 'modified' : 'shared';
      sets[change].add(id);
      entries.push({ current: left, reference: right, change, changes });
    }
  } else {
    entries.push(...compareByName(a, b));
  }
  const ofKind = (change: TreeChange) => entries.filter(e => e.change === change);
  const notables = (change: TreeChange) => ofKind(change).filter(e => notable((e.reference ?? e.current)!));
  return {
    ...context, resolved: true as const, overlaySupported: sameTreeVersion,
    current: a, reference: b, entries, ...sets,
    currentTotalPoints: a.points.total, referenceTotalPoints: b.points.total,
    currentAscendancyPoints: a.points.ascendancy, referenceAscendancyPoints: b.points.ascendancy,
    currentWeaponSetCounts: { ws1: a.points.ws1, ws2: a.points.ws2, ws3: a.points.ws3 },
    referenceWeaponSetCounts: { ws1: b.points.ws1, ws2: b.points.ws2, ws3: b.points.ws3 },
    addedCount: ofKind('added').length, removedCount: ofKind('removed').length,
    modifiedCount: ofKind('modified').length, sharedCount: ofKind('shared').length,
    addedNotableEntries: notables('added'), removedNotableEntries: notables('removed'),
    sharedNotableEntries: notables('shared'), modifiedEntries: ofKind('modified'),
    jewelEntries: entries.filter(e => e.current?.jewel || e.reference?.jewel),
  };
}

type GraftCheck = { ok: false; reason: string } |
  { ok: true; omittedForeignAscendancy: boolean; omittedJewelsOrClusters: boolean };

function foreignPrimary(node: PassiveNode, current: Build) {
  return Boolean(node.ascendancyId && !isBloodlineAscendancyId(node.ascendancyId) &&
    normalizeAscendancyTreeKey(node.ascendancyId) !== normalizeAscendancyTreeKey(current.ascendancyId));
}

export function canGraftReferenceTreeSpec(current: Build, effectiveReference: Build, locale: Locale): GraftCheck {
  if (current.game !== effectiveReference.game) return { ok: false, reason: uiText(locale,
    '仅可复制同一游戏的天赋方案。', 'Copying requires the same game.', '僅可複製同一遊戲的天賦方案。') };
  const spec = effectiveReference.tree;
  const version = normalizeTreeVersion(current.tree.treeVersion);
  if (!version || version !== normalizeTreeVersion(spec.treeVersion) || !hasOfficialTreeLoaded(current.game, current.tree.treeVersion)) {
    return { ok: false, reason: uiText(locale,
      '复制需要相同的天赋树版本，且官方天赋树已加载。', 'Copying requires the same tree version and a loaded official tree.',
      '複製需要相同的天賦樹版本，且官方天賦樹已載入。') };
  }
  if (current.classId !== effectiveReference.classId) return { ok: false, reason: uiText(locale,
    '可跨职业对比天赋树。角色的所有方案共用基础职业，复制需要相同的基础职业。',
    'You can compare trees across classes. Copying requires the same base class because all tree specs share the character’s class.',
    '可跨職業對比天賦樹。角色的所有方案共用基礎職業，複製需要相同的基礎職業。') };
  const tree = getTreeForGame(current.game, current.tree.treeVersion);
  const ids = [...collectCanonicalSpecNodeSet(spec)];
  return {
    ok: true,
    omittedForeignAscendancy: ids.some(id => tree.nodes[id] && foreignPrimary(tree.nodes[id], current)),
    omittedJewelsOrClusters: Boolean(Object.keys(spec.socketedJewels ?? {}).length || spec.clusterNodeIds?.length ||
      ids.some(id => id >= 65536) || Object.values(spec.nodeOverrides ?? {}).some(ov => ov.conqueredBy)),
  };
}

export function graftReferenceTreeSpec(
  current: Build, effectiveReference: Build, { activate, locale }: { activate: boolean; locale: Locale },
): Build {
  if (!canGraftReferenceTreeSpec(current, effectiveReference, locale).ok) return current;
  const tree = getTreeForGame(current.game, current.tree.treeVersion);
  const spec = structuredClone(effectiveReference.tree);
  const title = clean(spec.title || effectiveReference.name).replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim();
  spec.title = sliceUtf16Safe((title || uiText(locale, '天赋', 'Tree', '天賦')) + ' (' + uiText(locale, '对比', 'Compared', '對比') + ')', 40);
  const secondary = spec.secondaryAscendancyId;
  const bloodlineStart = current.game === 'poe1' && isBloodlineAscendancyId(secondary)
    ? getAscendancyStartNodeId(tree, secondary) : undefined;
  if (bloodlineStart === undefined) spec.secondaryAscendancyId = undefined;
  const classStart = tree.classStartNodeIds[current.classId];
  const classStarts = new Set(Object.values(tree.classStartNodeIds));
  const keep = (id: number) => {
    const node = tree.nodes[id];
    if (!node || id >= 65536 || foreignPrimary(node, current)) return false;
    if (classStarts.has(id) || (node.kind === 'start' && !node.ascendancyId)) return id === classStart;
    return !isBloodlineAscendancyId(node.ascendancyId) || (bloodlineStart !== undefined &&
      normalizeAscendancyTreeKey(node.ascendancyId) === normalizeAscendancyTreeKey(secondary));
  };
  const canonical = (ids: number[]) =>
    new Set(ids.filter(keep).map(id => tree.nodes[id]?.shadowOfNodeId ?? id).filter(keep));
  const shared = canonical(spec.allocatedNodeIds);
  const rootIds = [classStart, getAscendancyStartNodeId(tree, current.ascendancyId), bloodlineStart]
    .filter((id): id is number => id !== undefined && keep(id));
  for (const start of rootIds) shared.add(start);
  spec.allocatedNodeIds = [...shared];
  const exclusive = (ids: number[] = []) => [...canonical(ids)].filter(id => !shared.has(id));
  spec.weaponSet1NodeIds = exclusive(spec.weaponSet1NodeIds);
  spec.weaponSet2NodeIds = exclusive(spec.weaponSet2NodeIds);
  // A PoE 2 spec may itself unlock the third set even when the active tree does not.
  spec.weaponSet3NodeIds = current.game === 'poe2' ? exclusive(spec.weaponSet3NodeIds) : [];
  spec.socketedJewels = undefined;
  spec.clusterNodeIds = undefined;
  spec.allocationOrder = undefined;
  spec.ascendancyAllocationOrder = undefined;

  // Imported specs can omit implicit starts. Use identical roots when checking support loss.
  const prevForJump = {
    ...current, items: effectiveReference.items, secondaryAscendancyId: spec.secondaryAscendancyId,
    tree: { ...effectiveReference.tree, allocatedNodeIds: [...effectiveReference.tree.allocatedNodeIds, ...rootIds] },
  };
  const candidateForJump = { ...current, tree: spec, secondaryAscendancyId: spec.secondaryAscendancyId };
  Object.assign(spec, pruneInvalidJumpNodes(prevForJump, candidateForJump, tree, rootIds));

  // PoE 1 masteries have no graph edges. They lose support with their last group notable.
  if (current.game === 'poe1' && shared.size !== spec.allocatedNodeIds.length) {
    const notableGroups = (ids: Iterable<number>) => {
      const groups = new Set<number>();
      for (const id of ids) {
        const node = tree.nodes[id];
        if (node?.kind === 'notable' && node.group !== undefined) groups.add(node.group);
      }
      return groups;
    };
    const lostGroups = notableGroups(shared);
    for (const group of notableGroups(spec.allocatedNodeIds)) lostGroups.delete(group);
    spec.allocatedNodeIds = spec.allocatedNodeIds.filter(id => {
      const node = tree.nodes[id];
      return node?.kind !== 'mastery' || node.group === undefined || !lostGroups.has(node.group);
    });
  }
  const allocated = collectCanonicalSpecNodeSet(spec);
  const prune = <T>(record: Record<number, T>) =>
    Object.fromEntries(Object.entries(canonicalRecord(record, tree)).filter(([id]) => allocated.has(+id)));
  spec.masteryEffects = prune(spec.masteryEffects);
  if (spec.attributeOverrides) spec.attributeOverrides = prune(spec.attributeOverrides);
  if (spec.nodeOverrides) spec.nodeOverrides = Object.fromEntries(
    Object.entries(prune(spec.nodeOverrides)).filter(([, ov]) => !ov.conqueredBy),
  );

  const specs = [...(current.treeSpecs ?? [])];
  const index = current.activeTreeSpecIndex ?? 0;
  const curIdx = Number.isInteger(index) && index >= 0 && index < specs.length ? index : 0;
  specs[curIdx] = current.tree;
  specs.push(spec);
  return {
    ...current, treeSpecs: specs, tree: activate ? spec : current.tree,
    activeTreeSpecIndex: activate ? specs.length - 1 : curIdx,
    ...(activate && current.game === 'poe1' ? { secondaryAscendancyId: spec.secondaryAscendancyId } : {}),
  };
}
