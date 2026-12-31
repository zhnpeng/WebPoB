import {
  getAllWeaponSetNodeIds, getCleanItemModLines, getWeaponSetForSlot, getWeaponSetNodeIds,
  getWeaponSlotsForSet, hasPoe2ExtraRingSlotUnlock, hasPoe2SquireUiState, hasProsperosBladeUnlock,
  hasThirdWeaponSetState, isMainHandWeaponSlot, isOffHandWeaponSlot, isPoe2SquireSlot, isProsperoCoinSlot, isShieldItemType,
  POE2_EXTRA_RING_SLOT, POE2_PROSPERO_COIN_SLOTS, POE2_SQUIRE_SLOTS, POE2_WEAPON_SET_3_SLOTS,
  stripPoe2ClientKeyMarkup,
  type Build, type CalcOutput, type EquipmentSlotId, type GameId, type GemInstance,
  type Item, type Locale, type SkillGroup,
} from '@webpob/core';
import { resolveGroupActiveCandidates } from '@webpob/calc';
import {
  baseMatchesEquipmentSlot, findGemByName, getBaseItemStats, getGemById, getRuleset,
  getTreeForGame, hasOfficialGemsLoaded, normalizeTreeVersion,
} from '@webpob/data';
import { getSlotLabel, localizeStatLine, toTraditionalZh, uiText } from '@webpob/i18n';
import { isPoe1WickermanActive, POE1_WICKERMAN_SLOTS } from '../components/EquipmentPaperdoll';
import { verifiedOutputContext } from '../workers/calcContext';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { localizeCleanText, stripPoEMarkup } from './alliesWorkspace';
import { deltaPercent, semanticJson } from './buildExperience';
import { addItemToBuild, socketJewelInBuild } from './itemBuildTransition';
import {
  isKnownActiveGrantingSupportId, isKnownPoe2MetaWrapperId, lookupKnownGemCategoryById, type ColdGemCategory,
} from './knownGemCategories';
import {
  canWieldTwoHandedMartialInOneHand, canWieldWeaponInOneHand, hasCantUseBodyArmour, hasCantUseHelmet,
  resolveItemWeaponHandedness, validatePoe2OffHandSlot,
} from './itemSlotRules';
import { canSocketPoe2JewelInNode, isJewelItem } from './jewelSockets';
import { resolvePoe2CompareCharmEligibility } from './poe2/poe2CompareCharms';
import { hasPoe2LifeManaFlaskAnySlot, naturalPoe2FlaskSlot } from './poe2/poe2FlaskSlots';

type Rejection = { ok: false; reason: string };
type Check = { ok: true } | Rejection;
type Change = { ok: true; nextBuild: Build } | Rejection;
const reject = (reason: string): Rejection => ({ ok: false, reason });
const wrongGame = (locale: Locale) => reject(uiText(locale,
  '只能在同一游戏中复制或装备。', 'Copy and equip require the same game.', '只能在同一遊戲中複製或裝備。'));

let sequence = 0;
function freshId(kind: string, taken: (id: string) => boolean) {
  let id: string;
  do { id = 'cmp_' + kind + '_' + Date.now() + '_' + ++sequence; } while (taken(id));
  return id;
}

export type ItemTarget = { kind: 'slot'; slot: EquipmentSlotId } | { kind: 'jewel'; nodeId: number; refTreeVersion?: string };
export interface ComparedItemSlot {
  key: string;
  label: string;
  target: ItemTarget;
  currentItem?: Item;
  referenceItem?: Item;
  currentFlaskActive?: boolean;
  referenceFlaskActive?: boolean;
  different: boolean;
  equip: Check;
  mods: ReturnType<typeof diffItemModLines>;
}

export interface ComparedMod {
  template: string;
  magnitude: number;
  text: string;
  status: 'exclusive' | 'higher' | 'lower' | 'equal';
}

function cleanMods(item: Item | undefined, game: GameId, locale: Locale): ComparedMod[] {
  return getCleanItemModLines(item).map(raw => {
    const line = stripPoe2ClientKeyMarkup(raw).trim().replace(/\s+/g, ' ');
    const values: number[] = [];
    const template = line.toLowerCase().replace(/[-+]?\d+(?:\.\d+)?/g, token => {
      values.push(Number(token));
      return token.startsWith('+') ? '+#' : '#';
    });
    let text = stripPoe2ClientKeyMarkup(localizeStatLine(line, locale, game));
    if (locale === 'zh-TW') text = toTraditionalZh(text);
    // Custom modifiers can lack a translation. Keep their rolls visible without leaking raw templates.
    if (locale !== 'en' && /[a-z]{3,}/i.test(text) && !/[\u3400-\u9fff]/.test(text)) {
      text = [uiText(locale, '未翻译词缀', '', '未翻譯詞綴'), ...values].join(' ');
    }
    return { template, magnitude: values.reduce((a, b) => a + b, 0) / (values.length || 1), text, status: 'exclusive' };
  });
}

export function diffItemModLines(
  currentItem: Item | undefined, referenceItem: Item | undefined, game: GameId, refGame: GameId, locale: Locale,
) {
  const current = cleanMods(currentItem, game, locale);
  const reference = cleanMods(referenceItem, refGame, locale);
  // Pair successive occurrences once, preserving each item's original order.
  for (const a of current) {
    const b = reference.find(line => line.status === 'exclusive' && line.template === a.template);
    if (!b) continue;
    const delta = a.magnitude - b.magnitude;
    a.status = delta > 0 ? 'higher' : delta < 0 ? 'lower' : 'equal';
    b.status = delta > 0 ? 'lower' : delta < 0 ? 'higher' : 'equal';
  }
  return { current, reference };
}

function allocated(build: Build) {
  return new Set([...build.tree.allocatedNodeIds, ...getAllWeaponSetNodeIds(build.tree), ...(build.tree.clusterNodeIds ?? [])]);
}

function jewelEntries(build: Build) {
  const ids = allocated(build);
  return new Map(Object.entries(build.tree.socketedJewels ?? {}).flatMap(([id, itemId]) => {
    const item = build.items[itemId];
    return item && ids.has(Number(id)) ? [[Number(id), item] as const] : [];
  }));
}

function slotOrder(a: Build, b: Build): EquipmentSlotId[] {
  const builds = [a, b];
  const occupied = (slot: EquipmentSlotId) => builds.some(build => Boolean(build.equipped[slot]));
  const inRules = (slot: EquipmentSlotId) => builds.some(build => getRuleset(build.game).equipmentSlots.includes(slot));
  const slots: EquipmentSlotId[] = ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap'];
  if (builds.some(build => hasThirdWeaponSetState(build))) slots.push(...POE2_WEAPON_SET_3_SLOTS);
  slots.push('Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2');
  if (builds.some(build => hasPoe2ExtraRingSlotUnlock(build)) || occupied(POE2_EXTRA_RING_SLOT)) slots.push(POE2_EXTRA_RING_SLOT);
  slots.push('Belt');
  if (builds.some(build => hasProsperosBladeUnlock(build)) || POE2_PROSPERO_COIN_SLOTS.some(occupied)) {
    slots.push(...POE2_PROSPERO_COIN_SLOTS);
  }
  for (const slot of ['Graft 1', 'Graft 2'] as const) if (inRules(slot) || occupied(slot)) slots.push(slot);
  if (builds.some(build => build.game === 'poe2')) {
    for (const slot of ['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2', 'Arm', 'Leg'] as const) {
      if (occupied(slot)) slots.push(slot);
    }
  }
  if (builds.some(isPoe1WickermanActive)) slots.push(...POE1_WICKERMAN_SLOTS);
  if (builds.some(build => hasPoe2SquireUiState(build))) slots.push(...POE2_SQUIRE_SLOTS);
  for (const slot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) if (inRules(slot)) slots.push(slot);
  const capacity = Math.max(resolvePoe2CompareCharmEligibility(a).totalSlots, resolvePoe2CompareCharmEligibility(b).totalSlots);
  for (const slot of ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const) {
    if (inRules(slot) && (Number(slot.slice(-1)) <= capacity || occupied(slot))) slots.push(slot);
  }
  return slots;
}

function itemSignature(item?: Item) {
  if (!item) return '';
  const { name, baseName, baseTypeId, rarity, quality, sockets, socketCount, jewelSocketCount, filledSocketCount,
    runes, catalyst, catalystQuality, spiritBase, charmSlots, weaponStats, armourStats, influences, corrupted,
    doubleCorrupted, sanctified, mirrored, fractured, synthesised, searingExarch, eaterOfWorlds } = item;
  return semanticJson({ name, baseName, baseTypeId, rarity, quality, sockets, socketCount, jewelSocketCount,
    filledSocketCount, runes, catalyst, catalystQuality, spiritBase, charmSlots, weaponStats, armourStats,
    influences, corrupted, doubleCorrupted, sanctified, mirrored, fractured, synthesised, searingExarch, eaterOfWorlds,
    mods: getCleanItemModLines(item).map(stripPoe2ClientKeyMarkup).sort() });
}

function sameTreeVersion(current: Build, refTreeVersion?: string) {
  const version = normalizeTreeVersion(current.tree.treeVersion);
  return Boolean(version) && version === normalizeTreeVersion(refTreeVersion);
}

export function buildComparedItemSlots(current: Build, effectiveReference: Build, locale: Locale): ComparedItemSlot[] {
  const ref = effectiveReference;
  const rows: ComparedItemSlot[] = [];
  function append(key: string, label: string, target: ItemTarget, currentItem?: Item, referenceItem?: Item) {
    const toggle = target.kind === 'slot' && /^(Flask|Charm) /.test(target.slot) ? target.slot : undefined;
    const currentFlaskActive = toggle ? Boolean(current.activeFlaskSlots?.[toggle]) : undefined;
    const referenceFlaskActive = toggle ? Boolean(ref.activeFlaskSlots?.[toggle]) : undefined;
    rows.push({
      key, label, target, currentItem, referenceItem, currentFlaskActive, referenceFlaskActive,
      different: currentFlaskActive !== referenceFlaskActive || itemSignature(currentItem) !== itemSignature(referenceItem),
      mods: diffItemModLines(currentItem, referenceItem, current.game, ref.game, locale),
      equip: referenceItem ? canEquipReferenceItemInTarget(current, ref.game, target, referenceItem, locale) : { ok: true },
    });
  }
  for (const slot of slotOrder(current, ref)) {
    append(slot, getSlotLabel(locale, slot), { kind: 'slot', slot },
      current.items[current.equipped[slot] ?? ''], ref.items[ref.equipped[slot] ?? '']);
  }
  const left = jewelEntries(current);
  const right = jewelEntries(ref);
  const shared = current.game === ref.game && sameTreeVersion(current, ref.tree.treeVersion);
  function jewel(build: Build, nodeId: number, side?: 'current' | 'reference') {
    const node = getTreeForGame(build.game, build.tree.treeVersion).nodes[nodeId];
    const name = localizeCleanText(node?.name, locale);
    const label = name && (locale === 'en' || /[\u3400-\u9fff]/.test(name)) ? name : getSlotLabel(locale, 'Jewel');
    append('jewel:' + (side ? side + ':' : '') + nodeId, label + ' #' + nodeId,
      { kind: 'jewel', nodeId, refTreeVersion: ref.tree.treeVersion },
      side !== 'reference' ? left.get(nodeId) : undefined, side !== 'current' ? right.get(nodeId) : undefined);
  }
  if (shared) {
    for (const id of new Set([...left.keys(), ...right.keys()])) jewel(current, id);
  } else {
    for (const id of left.keys()) jewel(current, id, 'current');
    for (const id of right.keys()) jewel(ref, id, 'reference');
  }
  return rows;
}

function cloneItem(current: Build, item: Item) {
  const clone = structuredClone(item);
  clone.id = freshId('item', id => id === item.id || Object.hasOwn(current.items, id));
  return clone;
}

export function copyReferenceItemToBuild(current: Build, refGame: GameId, refItem: Item, locale: Locale = 'en'): Change {
  if (current.game !== refGame) return wrongGame(locale);
  return { ok: true, nextBuild: addItemToBuild(current, cloneItem(current, refItem)) };
}

function slotUnlocked(build: Build, slot: EquipmentSlotId) {
  if (POE1_WICKERMAN_SLOTS.includes(slot)) return isPoe1WickermanActive(build);
  if (slot === POE2_EXTRA_RING_SLOT) return build.game === 'poe1' || hasPoe2ExtraRingSlotUnlock(build);
  if (isProsperoCoinSlot(slot)) return hasProsperosBladeUnlock(build);
  if (POE2_WEAPON_SET_3_SLOTS.includes(slot)) return hasThirdWeaponSetState(build);
  if (isPoe2SquireSlot(slot)) return hasPoe2SquireUiState(build);
  if (slot === 'Weapon 1 Swap' || slot === 'Weapon 2 Swap') return true;
  if (slot.startsWith('Graft ') && build.game === 'poe1' && build.equipped[slot]) return true;
  if (!getRuleset(build.game).equipmentSlots.includes(slot)) return false;
  return !slot.startsWith('Charm ') || Number(slot.slice(-1)) <= resolvePoe2CompareCharmEligibility(build).usableSlots;
}

// Use the same pair rule for incoming off-hands and for displacement on a main-hand change.
function validPoe1WeaponPair(main: Item | undefined, off: Item, base = getBaseItemStats(off.baseName, 0, 'poe1', off)) {
  const offHand = resolveItemWeaponHandedness(off, 'poe1') ?? base?.weapon;
  if (offHand?.twoHanded) return false;
  const mainBase = main && getBaseItemStats(main.baseName, 0, 'poe1', main);
  const mainHand = resolveItemWeaponHandedness(main, 'poe1') ?? mainBase?.weapon;
  const bow = mainHand?.weaponType === 'Bow' || /\bbow\b/i.test(main?.baseName ?? '');
  const quiver = base?.itemType === 'Quiver' || /\bquiver\b/i.test(off.baseName);
  if (quiver) return !main || bow;
  if (bow || mainHand?.twoHanded) return false;
  if (isShieldItemType(base?.itemType) || /\b(?:shield|buckler)\b/i.test(off.baseName)) return true;
  // Older catalogues may lack attack stats on one-handed bases.
  if (!offHand && !/\b(?:sword|axe|mace|dagger|claw|sceptre|wand)\b/i.test(off.baseName)) return false;
  return !main || (mainHand?.weaponType === 'Wand') === (offHand?.weaponType === 'Wand');
}

export function canEquipReferenceItemInTarget(
  current: Build, refGame: GameId, target: ItemTarget, refItem: Item, locale: Locale,
): Check {
  const { game } = current;
  if (game !== refGame) return wrongGame(locale);
  const incompatible = () => reject(uiText(locale,
    '物品类型与槽位不兼容。', 'This item does not fit this slot.', '物品類型與欄位不相容。'));
  if (target.kind === 'jewel') {
    if (!sameTreeVersion(current, target.refTreeVersion)) {
      return reject(uiText(locale, '天赋树版本不同，无法按插槽编号直接装备珠宝；可先复制进装备库后手动镶嵌。',
        'Passive tree versions differ. Copy to Stash is available, then socket manually.',
        '天賦樹版本不同，無法依插槽編號直接裝備珠寶；可先複製進裝備庫後手動鑲嵌。'));
    }
    const { nodeId } = target;
    const tree = getTreeForGame(game, current.tree.treeVersion);
    const node = tree.nodes[nodeId];
    if (!node || !(node.kind === 'jewel' || ('isJewelSocket' in node && node.isJewelSocket))) {
      return reject(uiText(locale, '当前天赋树没有此珠宝插槽。', 'This jewel socket is missing from the current tree.',
        '目前天賦樹沒有此珠寶插槽。'));
    }
    if (!allocated(current).has(nodeId)) {
      return reject(uiText(locale, '可先复制进装备库，分配此珠宝插槽后才能装备。',
        'Copy to Stash is available. Allocate this jewel socket first to equip.',
        '可先複製進裝備庫，配置此珠寶插槽後才能裝備。'));
    }
    if (!isJewelItem(refItem, game) || (game === 'poe2' && !canSocketPoe2JewelInNode(nodeId, refItem, tree))) {
      return incompatible();
    }
    return { ok: true };
  }
  const { slot } = target;
  if (game === 'poe2' && slot.startsWith('Charm ')) {
    const charm = resolvePoe2CompareCharmEligibility(current);
    if (charm.cannotUseCharms && !charm.hasEquippedCharmConsumer && Number(slot.slice(-1)) <= charm.totalSlots) {
      return reject(uiText(locale, '当前构筑无法使用护符（可先复制进装备库）。',
        'Charms cannot be used in the current build (Copy to Stash remains available).',
        '目前構築無法使用護符（可先複製進裝備庫）。'));
    }
  }
  if (!slotUnlocked(current, slot)) {
    return reject(uiText(locale, '当前构筑未解锁此槽位。', 'This slot is locked in the current build.', '目前構築尚未解鎖此欄位。'));
  }
  if (POE1_WICKERMAN_SLOTS.includes(slot)) return refItem.slotType === slot ? { ok: true } : incompatible();
  if (game === 'poe2' && (slot === 'Flask 1' || slot === 'Flask 2')) {
    const natural = naturalPoe2FlaskSlot(refItem);
    if (natural && natural !== slot && !hasPoe2LifeManaFlaskAnySlot(current)) {
      return reject(uiText(locale, '需装备「腰际之门」才可跨槽装备生命/魔力药剂',
        'Requires Waistgate to equip Life/Mana Flasks in either slot', '需裝備「腰際之門」才可跨欄位裝備生命/魔力藥劑'));
    }
  }
  if (slot === 'Helmet') {
    const tree = getTreeForGame(game, current.tree.treeVersion);
    const active = [...current.tree.allocatedNodeIds, ...getWeaponSetNodeIds(current.tree, current.activeWeaponSet),
      ...(current.tree.clusterNodeIds ?? [])].flatMap(id => tree.nodes[id] ?? []);
    if (hasCantUseHelmet(current, active)) {
      return reject(uiText(locale, '当前构筑无法使用头盔。', 'This build cannot use helmets.', '目前構築無法使用頭盔。'));
    }
  }
  if (slot === 'Body Armour' && hasCantUseBodyArmour(current)) {
    return reject(uiText(locale, '当前构筑无法使用胸甲。', 'This build cannot use body armour.', '目前構築無法使用胸甲。'));
  }
  const validation = validatePoe2OffHandSlot(current, refItem, slot, locale);
  if (!validation.valid) return validation.reason ? reject(validation.reason) : incompatible();
  // Squire validation already applies the companion's own base/handedness rules.
  if (isPoe2SquireSlot(slot)) return { ok: true };
  const base = getBaseItemStats(refItem.baseName, 0, game, refItem);
  let fits = baseMatchesEquipmentSlot(slot, base ?? {}, game, refItem.baseName);
  if (!base?.itemType && !base?.craftTags?.length && !base?.weapon && !isJewelItem(refItem, game) &&
      (!base?.armour || (base.armour.blockChance && isOffHandWeaponSlot(slot)))) {
    fits ||= refItem.slotType === slot;
  }
  if (game === 'poe1' && isOffHandWeaponSlot(slot)) {
    const { main } = getWeaponSlotsForSet(getWeaponSetForSlot(slot) ?? 1);
    if (!validPoe1WeaponPair(current.items[current.equipped[main] ?? ''], refItem, base)) return incompatible();
  } else if (isOffHandWeaponSlot(slot)) {
    const activeWeaponSet = getWeaponSetForSlot(slot) ?? 1;
    const hand = resolveItemWeaponHandedness(refItem, game);
    if (hand?.twoHanded) {
      if (!canWieldWeaponInOneHand(hand, canWieldTwoHandedMartialInOneHand({ ...current, activeWeaponSet }))) {
        return incompatible();
      }
      // A permitted two-hander is normally classified only as a main-hand base.
      fits ||= baseMatchesEquipmentSlot('Weapon 1', base ?? {}, game, refItem.baseName) || !base;
    }
  }
  return fits ? { ok: true } : incompatible();
}

export function equipReferenceItemInBuild(
  current: Build, refGame: GameId, target: ItemTarget, refItem: Item, locale: Locale,
): Change {
  const check = canEquipReferenceItemInTarget(current, refGame, target, refItem, locale);
  if (!check.ok) return check;
  const clone = cloneItem(current, refItem);
  let nextBuild = target.kind === 'slot' ? addItemToBuild(current, clone, target.slot)
    : socketJewelInBuild(current, target.nodeId, clone, getTreeForGame(current.game, current.tree.treeVersion));
  if (current.game === 'poe2' && target.kind === 'slot' && target.slot.startsWith('Charm ') &&
      !resolvePoe2CompareCharmEligibility(current).cannotUseCharms) {
    nextBuild = { ...nextBuild, activeFlaskSlots: { ...(nextBuild.activeFlaskSlots ?? {}), [target.slot]: true } };
  }
  if (current.game === 'poe1' && target.kind === 'slot' && isMainHandWeaponSlot(target.slot)) {
    const { off } = getWeaponSlotsForSet(getWeaponSetForSlot(target.slot) ?? 1);
    const offItem = current.items[current.equipped[off] ?? ''];
    if (offItem && !validPoe1WeaponPair(clone, offItem)) delete nextBuild.equipped[off];
  }
  if (target.kind === 'jewel' && nextBuild.tree.socketedJewels?.[target.nodeId] !== clone.id) {
    return reject(uiText(locale, '此珠宝插槽已失效。', 'This jewel socket is no longer available.', '此珠寶插槽已失效。'));
  }
  return { ok: true, nextBuild };
}

export interface EquipDelta {
  dpsDelta: number;
  dpsPct: number | null;
  ehpDelta: number;
  ehpPct: number | null;
  lifeDelta: number;
  esDelta: number;
}

type PreviewTarget = Pick<ComparedItemSlot, 'key' | 'target' | 'referenceItem'>;
interface PreviewOptions {
  batch?: typeof calculateBatchInWorker;
  verify?: typeof verifiedOutputContext;
  signal?: AbortSignal;
}

/** Each candidate changes one slot relative to the same baseline. Never publish partial cancelled batches. */
export async function previewEquipReferenceItems(
  current: Build, baselineCalc: CalcOutput, refGame: GameId, targets: readonly PreviewTarget[], locale: Locale,
  { batch = calculateBatchInWorker, verify = verifiedOutputContext, signal }: PreviewOptions = {},
): Promise<Record<string, EquipDelta>> {
  const revision = baselineCalc.context?.dataRevision;
  const usable = (out: CalcOutput, build: Build) =>
    out.game === build.game && out.breakdowns.length > 0 && out.context?.dataRevision === revision &&
    verify(out, build) === true &&
    [out.offence.fullDps ?? out.offence.totalDps, out.offence.totalDps, out.defence.life, out.defence.energyShield,
      out.defence.mana, out.defence.effectiveHitPool].every(Number.isFinite) &&
    !out.warnings.some(w => /(?:MISSING|UNAVAILABLE|FAILED|FALLBACK|INCOMPLETE)/i.test(w.code));
  if (!revision || current.game !== refGame || !usable(baselineCalc, current)) return {};
  const deltas: Record<string, EquipDelta> = {};
  const baseDps = baselineCalc.offence.fullDps ?? baselineCalc.offence.totalDps;
  const base = baselineCalc.defence;
  for (let i = 0; i < targets.length; i += 10) {
    if (signal?.aborted) return {};
    const candidates = targets.slice(i, i + 10).flatMap(({ key, target, referenceItem }) => {
      if (!referenceItem) return [];
      const result = equipReferenceItemInBuild(current, refGame, target, referenceItem, locale);
      return result.ok ? [{ key, build: result.nextBuild }] : [];
    });
    if (!candidates.length) continue;
    const outputs = await batch(candidates, locale);
    if (signal?.aborted) return {};
    for (const { key, build } of candidates) {
      const out = outputs[key];
      if (!out || !usable(out, build)) continue;
      const dps = out.offence.fullDps ?? out.offence.totalDps;
      const defence = out.defence;
      deltas[key] = {
        dpsDelta: dps - baseDps, dpsPct: deltaPercent(dps, baseDps),
        ehpDelta: defence.effectiveHitPool - base.effectiveHitPool,
        ehpPct: deltaPercent(defence.effectiveHitPool, base.effectiveHitPool),
        lifeDelta: defence.life - base.life, esDelta: defence.energyShield - base.energyShield,
      };
    }
  }
  return deltas;
}

function resolveCalculatorGemDefinition(build: Build, gem: GemInstance) {
  return getGemById(build.game, gem.gemId, build.tree.treeVersion);
}

function classifyGemCategory(
  build: Build,
  gem: GemInstance,
  groupCandidates?: ReturnType<typeof resolveGroupActiveCandidates>,
): ColdGemCategory {
  const byId = resolveCalculatorGemDefinition(build, gem);
  if (byId) return byId.category;
  if (groupCandidates?.effectiveActiveCandidates.some(
    c => c.inst.instanceId === gem.instanceId && !c.supportInstanceId,
  )) {
    return 'active';
  }
  if (!hasOfficialGemsLoaded(build.game)) {
    return lookupKnownGemCategoryById(build.game, gem.gemId);
  }
  return 'unknown';
}

function resolveGem(
  build: Build,
  gem: GemInstance,
  locale: Locale,
  groupCandidates?: ReturnType<typeof resolveGroupActiveCandidates>,
) {
  const byId = resolveCalculatorGemDefinition(build, gem);
  const category = classifyGemCategory(build, gem, groupCandidates);
  const bySecondary = !byId
    ? (gem.skillIdAttr ? getGemById(build.game, gem.skillIdAttr, build.tree.treeVersion) : undefined) ??
      findGemByName(build.game, gem.nameSpec ?? gem.gemId)
    : undefined;
  const def = byId ?? (bySecondary && !(gem.fromItem && bySecondary.category === 'support') ? bySecondary : undefined);
  const fallback = stripPoEMarkup(gem.nameSpec ?? gem.gemId);
  return {
    gem,
    key: (def?.id ?? gem.gemId).trim().toLowerCase(),
    displayCategory: def?.category ?? category,
    name: localizeCleanText(def?.name, locale) || (locale === 'en' || /[\u3400-\u9fff]/.test(fallback)
      ? (locale === 'zh-TW' ? toTraditionalZh(fallback) : fallback) : uiText(locale, '未知宝石', 'Unknown gem', '未知寶石')),
    color: def?.color ?? 'white',
    category,
    active: category === 'active',
  };
}
export type ComparedGem = ReturnType<typeof resolveGem>;

function indexedGroups(build: Build, locale: Locale) {
  return build.skills.map((group, index) => {
    const gems = group.gems.map(gem => resolveGem(build, gem, locale));
    const weights = new Map<string, number>();
    const active = new Set<string>();
    for (const gem of gems) {
      if (!gem.key) continue;
      const nonSupport = gem.displayCategory !== 'support';
      if (nonSupport) active.add(gem.key);
      weights.set(gem.key, (weights.get(gem.key) ?? 0) + (nonSupport ? 3 : 1));
    }
    return { build, group, gems, weights, active, index, main: group.id === build.mainSkillGroupId };
  });
}
type IndexedGroup = ReturnType<typeof indexedGroups>[number];

function similarity(a: IndexedGroup, b: IndexedGroup) {
  // Supports alone cannot identify two unrelated active setups. Support-only groups still participate.
  if (a.active.size && b.active.size && ![...a.active].some(key => b.active.has(key))) return 0;
  let intersection = 0, union = 0;
  for (const key of new Set([...a.weights.keys(), ...b.weights.keys()])) {
    const left = a.weights.get(key) ?? 0, right = b.weights.get(key) ?? 0;
    intersection += Math.min(left, right);
    union += Math.max(left, right);
  }
  return union ? intersection / union : 0;
}

function diffLabels(a: Record<string, string>, b: Record<string, string>) {
  return Object.keys(a).filter(key => a[key] !== b[key]).map(key => a[key] + ' → ' + b[key]);
}

function enabledText(value: boolean, locale: Locale) {
  return value ? uiText(locale, '启用', 'Enabled', '啟用') : uiText(locale, '禁用', 'Disabled', '停用');
}

function partLabels(value: SkillGroup | GemInstance, locale: Locale) {
  return {
    part: uiText(locale, '部分 ', 'Part ', '部分 ') + (value.skillPart ?? 1),
    statSet: uiText(locale, '属性组 ', 'Stat set ', '屬性組 ') + (value.statSetIndex ?? 1),
    stage: uiText(locale, '阶段 ', 'Stage ', '階段 ') + (value.stageCount ?? 1),
  };
}

function grantSwitch(gem: GemInstance, slot: number) {
  const legacy = slot === 1 ? gem.enableGlobal1 : slot === 2 ? gem.enableGlobal2 : undefined;
  if (slot === 2 && !gem.enableGlobalSlots && legacy === undefined && gem.gemId.startsWith('poe2_')) {
    const def = getGemById('poe2', gem.gemId);
    if (def?.category === 'support' && def.grants?.some(g => g.slot === 2 && !g.support && g.global)) return true;
  }
  return gem.enableGlobalSlots?.[slot] ?? legacy ?? slot === 1;
}

function grantSlots(...gems: GemInstance[]) {
  return [...new Set([1, 2, ...gems.flatMap(g => Object.keys(g.enableGlobalSlots ?? {}).map(Number))])]
    .filter(n => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b);
}

export function gemDiffs(a: GemInstance, b: GemInstance, locale: Locale) {
  const diffs: string[] = [];
  if (a.level !== b.level) diffs.push('Lv.' + a.level + ' → Lv.' + b.level);
  if (a.quality !== b.quality) diffs.push('Q' + a.quality + '% → Q' + b.quality + '%');
  if (a.enabled !== b.enabled) diffs.push(enabledText(a.enabled, locale) + ' → ' + enabledText(b.enabled, locale));
  for (const slot of grantSlots(a, b)) {
    const before = grantSwitch(a, slot);
    const after = grantSwitch(b, slot);
    if (before === after) continue;
    const label = slot === 1 ? uiText(locale, '主技能效果 ', 'Primary effect ', '主技能效果 ') :
      slot === 2 ? uiText(locale, '次技能效果 ', 'Secondary effect ', '次技能效果 ') :
        uiText(locale, '技能效果 ', 'Effect ', '技能效果 ') + slot + ' ';
    diffs.push(label + enabledText(before, locale) + ' → ' + enabledText(after, locale));
  }
  if ((a.count ?? 1) !== (b.count ?? 1)) {
    diffs.push(uiText(locale, '数量 ', 'Count ', '數量 ') + (a.count ?? 1) + ' → ' + (b.count ?? 1));
  }
  return [...diffs, ...diffLabels(partLabels(a, locale), partLabels(b, locale))];
}

function isColdSelectionRelevantGem(build: Build, entry: ComparedGem): boolean {
  if (!entry.gem.enabled) return false;
  if (entry.category === 'support') {
    return isKnownActiveGrantingSupportId(build.game, entry.gem.gemId);
  }
  return true;
}

function hasUnresolvedColdSelectionGem(
  groupEntry: IndexedGroup,
  resolved: ReturnType<typeof resolveGroupActiveCandidates>,
): boolean {
  if (hasOfficialGemsLoaded(groupEntry.build.game)) return false;
  return groupEntry.gems.some(g => {
    if (!isColdSelectionRelevantGem(groupEntry.build, g)) return false;
    if (resolveCalculatorGemDefinition(groupEntry.build, g.gem)) return false;
    return !resolved.effectiveActiveCandidates.some(
      c => c.inst.instanceId === g.gem.instanceId || c.supportInstanceId === g.gem.instanceId,
    );
  });
}

function coldSelectionSignature(groupEntry: IndexedGroup, locale: Locale): string {
  const idx = groupEntry.group.mainActiveSkillIndex ?? 1;
  const relevant = groupEntry.gems.filter(g => isColdSelectionRelevantGem(groupEntry.build, g));
  const includeAttrs = relevant.length > 1;
  const parts = relevant.map(g => [
    g.gem.gemId.trim().toLowerCase(),
    g.gem.statSetIndex ?? 1,
    grantSlots(g.gem).filter(slot => grantSwitch(g.gem, slot)).join('/'),
    g.gem.skillIdAttr ?? '',
    ...(includeAttrs ? [g.gem.level, g.gem.quality, g.gem.count ?? 1, g.gem.skillPart ?? 1, g.gem.stageCount ?? 1, locale] : []),
  ].join(':'));
  return `${idx}|${parts.join(',')}`;
}

function formatPrimarySkillLabel(
  entry: NonNullable<ReturnType<typeof resolveGroupActiveCandidates>['primary']> | undefined,
  locale: Locale,
): string {
  if (!entry) return uiText(locale, '无', 'None', '無');
  const localized = localizeCleanText(entry.def.name, locale);
  if (localized) return localized;
  const fallback = stripPoEMarkup(entry.inst.nameSpec ?? '');
  if (fallback && (locale === 'en' || /[\u3400-\u9fff]/.test(fallback))) {
    return locale === 'zh-TW' ? toTraditionalZh(fallback) : fallback;
  }
  return uiText(locale, '未知技能', 'Unknown skill', '未知技能');
}

function disambiguateSameNamePrimaries(
  left: NonNullable<ReturnType<typeof resolveGroupActiveCandidates>['primary']>,
  right: NonNullable<ReturnType<typeof resolveGroupActiveCandidates>['primary']>,
  baseName: string,
  locale: Locale,
): [string, string] {
  const wrap = (label: string, tag: string) =>
    locale === 'en' ? `${label} (${tag})` : `${label}（${tag}）`;
  const isTriggeredVariant = (e: typeof left) =>
    Boolean(e.def.internalOnly || e.def.uniqueTriggered || e.def.skillData?.fromItem || e.inst.fromItem || e.supportInstanceId);
  const leftSpecial = isTriggeredVariant(left);
  const rightSpecial = isTriggeredVariant(right);
  if (leftSpecial !== rightSpecial) {
    const stdTag = uiText(locale, '常规技能', 'Standard skill', '常規技能');
    const trigTag = uiText(locale, '特殊触发', 'Triggered variant', '特殊觸發');
    return [wrap(baseName, leftSpecial ? trigTag : stdTag), wrap(baseName, rightSpecial ? trigTag : stdTag)];
  }
  const transfiguredSuffix = (id: string) =>
    id.endsWith('altx') ? 'X' : id.endsWith('alty') ? 'Y' : id.endsWith('altz') ? 'Z' : '';
  const leftAlt = transfiguredSuffix(left.def.id.trim().toLowerCase());
  const rightAlt = transfiguredSuffix(right.def.id.trim().toLowerCase());
  if (leftAlt !== rightAlt) {
    const altLabel = (tag: string) =>
      tag
        ? uiText(locale, '改造变体 ', 'Transfigured ', '改造變體 ') + tag
        : uiText(locale, '基础版', 'Base', '基礎版');
    return [wrap(baseName, altLabel(leftAlt)), wrap(baseName, altLabel(rightAlt))];
  }
  const leftFirst = left.def.id.trim().toLowerCase() < right.def.id.trim().toLowerCase();
  const v1 = uiText(locale, '变体 1', 'Variant 1', '變體 1');
  const v2 = uiText(locale, '变体 2', 'Variant 2', '變體 2');
  return [wrap(baseName, leftFirst ? v1 : v2), wrap(baseName, leftFirst ? v2 : v1)];
}

function selectedInstanceDiffs(a: GemInstance, b: GemInstance, locale: Locale) {
  const diffs: string[] = [];
  if (a.level !== b.level) diffs.push('Lv.' + a.level + ' → Lv.' + b.level);
  if (a.quality !== b.quality) diffs.push('Q' + a.quality + '% → Q' + b.quality + '%');
  if (a.enabled !== b.enabled) diffs.push(enabledText(a.enabled, locale) + ' → ' + enabledText(b.enabled, locale));
  if ((a.count ?? 1) !== (b.count ?? 1)) {
    diffs.push(uiText(locale, '数量 ', 'Count ', '數量 ') + (a.count ?? 1) + ' → ' + (b.count ?? 1));
  }
  return [...diffs, ...diffLabels(partLabels(a, locale), partLabels(b, locale))];
}

function selectedSkillDiff(
  a: IndexedGroup,
  b: IndexedGroup,
  locale: Locale,
  allGemsMatchedSame: boolean,
): { text: string; pendingCatalog?: boolean } | undefined {
  const leftResolved = resolveGroupActiveCandidates(a.build, a.group);
  const rightResolved = resolveGroupActiveCandidates(b.build, b.group);
  if (hasUnresolvedColdSelectionGem(a, leftResolved) || hasUnresolvedColdSelectionGem(b, rightResolved)) {
    if (coldSelectionSignature(a, locale) === coldSelectionSignature(b, locale)) {
      return undefined;
    }
    return {
      text: uiText(
        locale,
        '所选技能待加载完整宝石目录确认',
        'Selected skill pending full gem catalog verification',
        '所選技能待載入完整寶石目錄確認',
      ),
      pendingCatalog: true,
    };
  }
  const left = leftResolved.primary;
  const right = rightResolved.primary;
  if (!left && !right) return undefined;
  const prefix = uiText(locale, '所选技能 ', 'Selected skill ', '所選技能 ');
  const leftId = left?.def.id.trim().toLowerCase() ?? '';
  const rightId = right?.def.id.trim().toLowerCase() ?? '';
  if (leftId === rightId) {
    if (left && right) {
      const countCandidates = (res: ReturnType<typeof resolveGroupActiveCandidates>) =>
        res.effectiveActiveCandidates.filter(c => c.def.id.trim().toLowerCase() === leftId).length;
      const duplicateCandidateCount = Math.max(countCandidates(leftResolved), countCandidates(rightResolved));
      if (duplicateCandidateCount > 1 || allGemsMatchedSame) {
        const instDiffs = selectedInstanceDiffs(left.inst, right.inst, locale);
        if (instDiffs.length > 0) {
          const baseName = formatPrimarySkillLabel(left, locale);
          return { text: `${prefix}${baseName} (${instDiffs.join(', ')})` };
        }
      }
    }
    return undefined;
  }
  const leftName = formatPrimarySkillLabel(left, locale);
  const rightName = formatPrimarySkillLabel(right, locale);
  if (left && right && leftName === rightName) {
    const [leftDisambiguated, rightDisambiguated] = disambiguateSameNamePrimaries(left, right, leftName, locale);
    return { text: `${prefix}${leftDisambiguated} → ${rightDisambiguated}` };
  }
  return { text: `${prefix}${leftName} → ${rightName}` };
}

function groupLabels({ group, main }: IndexedGroup, locale: Locale) {
  return {
    enabled: enabledText(group.enabled, locale),
    fullDps: uiText(locale, '计入总 DPS', 'Full DPS', '計入總 DPS') + ' ' + enabledText(Boolean(group.includeInFullDps), locale),
    main: main ? uiText(locale, '主技能', 'Main') : uiText(locale, '非主技能', 'Non-main'),
    slot: group.slot ? getSlotLabel(locale, group.slot) : uiText(locale, '未指定槽位', 'No slot', '未指定欄位'),
    sets: uiText(locale, '武器组 ', 'Weapon sets ', '武器組 ') +
      ([...(group.weaponSets ?? [])].sort().join('/') || uiText(locale, '全部', 'All')),
    active: uiText(locale, '主动技能 ', 'Active skill ', '主動技能 ') + (group.mainActiveSkillIndex ?? 1),
    ...partLabels(group, locale),
  };
}

export interface GemComparison {
  current?: ComparedGem;
  reference?: ComparedGem;
  status: 'same' | 'changed' | 'current_only' | 'reference_only';
  diffs: string[];
}

function alignGems(a: ComparedGem[], b: ComparedGem[], locale: Locale) {
  const matchedB = new Set<number>();
  const slots: Array<GemComparison | undefined> = Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const current = a[i]!;
    for (let j = 0; j < b.length; j++) {
      if (matchedB.has(j)) continue;
      const other = b[j]!;
      if (other.key !== current.key) continue;
      if (gemDiffs(current.gem, other.gem, locale).length === 0) {
        matchedB.add(j);
        slots[i] = { current, reference: other, status: 'same', diffs: [] };
        break;
      }
    }
  }
  for (let i = 0; i < a.length; i++) {
    if (slots[i]) continue;
    const current = a[i]!;
    let bestJ = -1;
    let bestDiffs: string[] = [];
    for (let j = 0; j < b.length; j++) {
      if (matchedB.has(j)) continue;
      const other = b[j]!;
      if (other.key !== current.key) continue;
      const candDiffs = gemDiffs(current.gem, other.gem, locale);
      if (bestJ < 0 || candDiffs.length < bestDiffs.length) {
        bestJ = j;
        bestDiffs = candDiffs;
      }
    }
    if (bestJ >= 0) {
      matchedB.add(bestJ);
      slots[i] = {
        current,
        reference: b[bestJ]!,
        status: bestDiffs.length ? 'changed' : 'same',
        diffs: bestDiffs,
      };
    } else {
      slots[i] = { current, status: 'current_only', diffs: [] };
    }
  }
  const gems: GemComparison[] = slots.map(entry => entry!);
  for (let j = 0; j < b.length; j++) {
    if (!matchedB.has(j)) {
      gems.push({ reference: b[j]!, status: 'reference_only', diffs: [] });
    }
  }
  return gems;
}

export interface SkillComparison {
  status: 'paired' | 'reference_only' | 'current_only';
  curGroup?: SkillGroup;
  refGroup?: SkillGroup;
  similarity: number;
  different: boolean;
  pendingCatalogVerification?: boolean;
  diffs: string[];
  gems: GemComparison[];
}

export function pairSkillGroupsForCompare(current: Build, effectiveReference: Build, locale: Locale): SkillComparison[] {
  const left = indexedGroups(current, locale), right = indexedGroups(effectiveReference, locale);
  const scores = left.flatMap(a => right.map(b => ({
    a, b, score: similarity(a, b), priority: Number(a.main) + Number(b.main),
  }))).filter(pair => pair.score > 0);
  scores.sort((x, y) => y.score - x.score || y.priority - x.priority || x.a.index - y.a.index || x.b.index - y.b.index);

  const matches = new Map<IndexedGroup, typeof scores[number]>();
  const used = new Set<IndexedGroup>();
  for (const pair of scores) {
    if (matches.has(pair.a) || used.has(pair.b)) continue;
    matches.set(pair.a, pair);
    used.add(pair.b);
  }
  function compare(a?: IndexedGroup, b?: IndexedGroup, score = 0): SkillComparison {
    const gems = alignGems(a?.gems ?? [], b?.gems ?? [], locale);
    const allGemsMatchedSame = gems.every(gem => gem.status === 'same');
    const diffs = a && b ? diffLabels(groupLabels(a, locale), groupLabels(b, locale)) : [];
    const primaryDiff = a && b ? selectedSkillDiff(a, b, locale, allGemsMatchedSame) : undefined;
    if (primaryDiff) diffs.push(primaryDiff.text);
    return {
      status: !a ? 'reference_only' : !b ? 'current_only' : 'paired',
      curGroup: a?.group, refGroup: b?.group, similarity: score, diffs, gems,
      ...(primaryDiff?.pendingCatalog ? { pendingCatalogVerification: true } : {}),
      different: !a || !b || !!diffs.length || !allGemsMatchedSame,
    };
  }
  return [
    ...left.map(a => compare(a, matches.get(a)?.b, matches.get(a)?.score)),
    ...right.filter(b => !used.has(b)).map(b => compare(undefined, b)),
  ];
}

type ActiveSelectionEntry = { instanceId: string; defId: string; supportInstanceId?: string };

function enumerateSelectionEntries(build: Build, group: SkillGroup): {
  entries: ActiveSelectionEntry[];
  primary?: ActiveSelectionEntry;
} {
  const res = resolveGroupActiveCandidates(build, group);
  const entries: ActiveSelectionEntry[] = res.effectiveActiveCandidates.map(c => ({
    instanceId: c.inst.instanceId,
    defId: c.def.id,
    supportInstanceId: c.supportInstanceId,
  }));
  const primary = res.primary
    ? { instanceId: res.primary.inst.instanceId, defId: res.primary.def.id, supportInstanceId: res.primary.supportInstanceId }
    : undefined;
  return { entries, primary };
}

export function isSkillCopyEligibilityAmbiguous(effectiveReference: Build, group: SkillGroup): boolean {
  if (group.source || group.sourceItemId || hasOfficialGemsLoaded(effectiveReference.game)) return false;
  const removed = group.gems.filter(gem => gem.fromItem);
  const kept = group.gems.filter(gem => !gem.fromItem);
  if (!kept.length || !removed.length) return false;
  const candidates = resolveGroupActiveCandidates(effectiveReference, group);
  const removedCategories = removed.map(gem => classifyGemCategory(effectiveReference, gem, candidates));
  const keptCategories = kept.map(gem => classifyGemCategory(effectiveReference, gem, candidates));
  if (keptCategories.includes('active')) return false;
  if (removedCategories.every(cat => cat === 'support')) return false;
  if (removedCategories.includes('active') && keptCategories.every(cat => cat === 'support')) return false;
  return true;
}

function mightInvolvePoe2MetaWrapper(
  effectiveReference: Build,
  group: SkillGroup,
  resolved: ReturnType<typeof resolveGroupActiveCandidates>,
): boolean {
  if (effectiveReference.game !== 'poe2') return false;
  if (resolved.poe2MetaResolution?.isMetaGroup) return true;
  if (hasOfficialGemsLoaded('poe2')) return false;
  return group.gems.some(inst =>
    inst.enabled &&
    !resolveCalculatorGemDefinition(effectiveReference, inst) &&
    isKnownPoe2MetaWrapperId(inst.gemId),
  );
}

export function isSkillCopyRemapAmbiguous(effectiveReference: Build, group: SkillGroup): boolean {
  const removedEnabledGrant = group.gems.some(gem => gem.fromItem && gem.enabled);
  if (!removedEnabledGrant || hasOfficialGemsLoaded(effectiveReference.game)) return false;
  const resolved = resolveGroupActiveCandidates(effectiveReference, group);
  if ((group.mainActiveSkillIndex ?? 1) <= 1 && !mightInvolvePoe2MetaWrapper(effectiveReference, group, resolved)) {
    return false;
  }
  return group.gems.some(inst => {
    if (!inst.enabled) return false;
    if (resolveCalculatorGemDefinition(effectiveReference, inst)) {
      return false;
    }
    return !resolved.effectiveActiveCandidates.some(
      c => c.inst.instanceId === inst.instanceId || c.supportInstanceId === inst.instanceId,
    );
  });
}

export function needsSkillCopyCatalogLoad(current: Build, effectiveReference: Build, group: SkillGroup): boolean {
  if (current.game !== effectiveReference.game || hasOfficialGemsLoaded(effectiveReference.game)) return false;
  if (group.source || group.sourceItemId) return false;
  const kept = group.gems.filter(gem => !gem.fromItem);
  if (!kept.length) return false;
  const weaponSets = group.weaponSets?.filter(set => set === 1 || set === 2 || (set === 3 && hasThirdWeaponSetState(current)));
  if (effectiveReference.game === 'poe2' && group.weaponSets?.length && !weaponSets?.length) return false;
  const candidates = resolveGroupActiveCandidates(effectiveReference, group);
  const removedCategories = group.gems.filter(g => g.fromItem).map(g => classifyGemCategory(effectiveReference, g, candidates));
  const keptCategories = kept.map(g => classifyGemCategory(effectiveReference, g, candidates));
  if (removedCategories.includes('active') && keptCategories.every(cat => cat === 'support')) return false;
  return isSkillCopyEligibilityAmbiguous(effectiveReference, group) || isSkillCopyRemapAmbiguous(effectiveReference, group);
}

function prepareSkillCopy(current: Build, effectiveReference: Build, group: SkillGroup, locale: Locale) {
  if (current.game !== effectiveReference.game) return wrongGame(locale);
  const groupCandidates = resolveGroupActiveCandidates(effectiveReference, group);
  const resolved = group.gems.map(gem => resolveGem(effectiveReference, gem, locale, groupCandidates));
  const removed = resolved.filter(g => g.gem.fromItem);
  const kept = resolved.filter(g => !g.gem.fromItem);
  const confirmedOrphanSupports =
    removed.some(g => g.category === 'active') &&
    kept.every(g => g.category === 'support');
  if (group.source || group.sourceItemId || !kept.length || confirmedOrphanSupports) {
    return reject(uiText(locale, '装备自带技能（可在装备对比页试穿对应装备）',
      'Granted by item (equip the item in Items tab)', '裝備自帶技能（可在裝備對比頁試穿對應裝備）'));
  }
  const weaponSets = group.weaponSets?.filter(set => set === 1 || set === 2 || (set === 3 && hasThirdWeaponSetState(current)));
  if (effectiveReference.game === 'poe2' && group.weaponSets?.length && !weaponSets?.length) {
    return reject(uiText(locale, '此技能组仅限武器组 III，当前构筑尚未解锁武器组 III。',
      'This skill group is exclusive to Weapon Set III, which is locked in the current build.',
      '此技能組僅限武器組 III，目前流派尚未解鎖武器組 III。'));
  }
  if (isSkillCopyEligibilityAmbiguous(effectiveReference, group)) {
    return reject(uiText(locale, '需先加载完整宝石目录以确认保留主动技能',
      'Full gem catalog is required to verify surviving active skills',
      '需先載入完整寶石目錄以確認保留主動技能'));
  }
  const unverifiedRemovalOrphan =
    removed.length > 0 &&
    !kept.some(g => g.category === 'active') &&
    !removed.every(g => g.category === 'support');
  if (unverifiedRemovalOrphan) {
    return reject(uiText(locale, '移除装备自带技能后未保留已验证的主动技能，无法复制此技能组。',
      'Removing item-granted skills leaves no verified active skill in this group.',
      '移除裝備自帶技能後未保留已驗證的主動技能，無法複製此技能組。'));
  }
  let plannedGems = kept.map(g => ({ ...g.gem }));
  const origActiveSkillIndex = group.mainActiveSkillIndex;
  let mainActiveSkillIndex = origActiveSkillIndex;
  // Removing only disabled item-granted gems cannot alter the eligible active candidate list.
  const removedEnabledGrant = resolved.some(g => g.gem.fromItem && g.gem.enabled);
  if (removedEnabledGrant && isSkillCopyRemapAmbiguous(effectiveReference, group)) {
    return reject(uiText(locale, '需先加载完整宝石目录以保留主技能选择',
      'Full gem catalog is required to preserve active skill selection',
      '需先載入完整寶石目錄以保留主技能選擇'));
  }
  const requestedIndex = origActiveSkillIndex ?? 1;
  const needsActiveSelectionRemap =
    removedEnabledGrant &&
    (requestedIndex > 1 || Boolean(groupCandidates.poe2MetaResolution?.isMetaGroup));
  if (needsActiveSelectionRemap) {
    const toStoredIndex = (idx: number) => (origActiveSkillIndex === undefined && idx === 1 ? undefined : idx);
    const before = enumerateSelectionEntries(effectiveReference, group);
    let after = enumerateSelectionEntries(current, {
      ...group, gems: plannedGems, weaponSets, mainActiveSkillIndex: 1,
    }).entries;
    if (!after.length) {
      const enabledActive = resolved.filter(g => g.active && g.gem.enabled);
      const preceding = enabledActive.slice(0, Math.max(0, requestedIndex)).filter(g => !g.gem.fromItem).length;
      const fallbackIdx = enabledActive.some(g => !g.gem.fromItem) ? Math.max(1, preceding) : 1;
      mainActiveSkillIndex = toStoredIndex(fallbackIdx);
    } else if (before.entries.length) {
      const sameEntry = (a: ActiveSelectionEntry, b: ActiveSelectionEntry) =>
        a.instanceId === b.instanceId && a.defId === b.defId && a.supportInstanceId === b.supportInstanceId;
      const clampedIdx = Math.max(0, Math.min(before.entries.length - 1, requestedIndex - 1));
      const target = before.primary ?? before.entries[clampedIdx]!;
      const exact = after.findIndex(c => sameEntry(c, target));
      if (exact >= 0) {
        let nextIndex = exact + 1;
        mainActiveSkillIndex = toStoredIndex(nextIndex);
        let destCheck = enumerateSelectionEntries(current, {
          ...group, gems: plannedGems, weaponSets, mainActiveSkillIndex,
        });
        if (
          (!destCheck.primary || !sameEntry(destCheck.primary, target)) &&
          current.game === 'poe2' &&
          nextIndex === 1 &&
          !target.supportInstanceId
        ) {
          const instIdx = plannedGems.findIndex(g => g.instanceId === target.instanceId);
          const canonDef = instIdx >= 0 &&
            /AmmoPlayer$/i.test(plannedGems[instIdx]!.gemId) &&
            !/AmmoPlayer$/i.test(target.defId)
            ? getGemById('poe2', target.defId, current.tree.treeVersion)
            : undefined;
          if (canonDef && canonDef.id === target.defId && canonDef.category === 'active') {
            plannedGems = plannedGems.map((g, idx) => idx === instIdx ? { ...g, gemId: canonDef.id } : g);
            after = enumerateSelectionEntries(current, {
              ...group, gems: plannedGems, weaponSets, mainActiveSkillIndex: 1,
            }).entries;
            const canonExact = after.findIndex(c => sameEntry(c, target));
            if (canonExact >= 0) {
              nextIndex = canonExact + 1;
              mainActiveSkillIndex = toStoredIndex(nextIndex);
            }
            destCheck = enumerateSelectionEntries(current, {
              ...group, gems: plannedGems, weaponSets, mainActiveSkillIndex,
            });
          }
        }
        if (!destCheck.primary || !sameEntry(destCheck.primary, target)) {
          return reject(uiText(locale, '移除装备自带技能后无法保留所选主动技能效果',
            'Cannot preserve the selected active skill effect after removing item-granted skills',
            '移除裝備自帶技能後無法保留所選主動技能效果'));
        }
      } else {
        const beforeIdx = before.entries.findIndex(c => sameEntry(c, target));
        let survivor = -1;
        for (let idx = (beforeIdx >= 0 ? beforeIdx : clampedIdx) - 1; idx >= 0; idx--) {
          const found = after.findIndex(c => sameEntry(c, before.entries[idx]!));
          if (found >= 0) { survivor = found; break; }
        }
        mainActiveSkillIndex = toStoredIndex(survivor >= 0 ? survivor + 1 : 1);
      }
    }
  }
  return { ok: true as const, weaponSets, mainActiveSkillIndex, gems: plannedGems };
}

export function canCopyReferenceSkillGroup(current: Build, effectiveReference: Build, group: SkillGroup, locale: Locale): Check {
  const plan = prepareSkillCopy(current, effectiveReference, group, locale);
  return plan.ok ? { ok: true } : plan;
}

export function copyReferenceSkillGroupToBuild(
  current: Build, effectiveReference: Build, group: SkillGroup, locale: Locale = 'en',
): Change {
  const plan = prepareSkillCopy(current, effectiveReference, group, locale);
  if (!plan.ok) return plan;
  const { gems, weaponSets, mainActiveSkillIndex } = plan;
  const clone = structuredClone({ ...group, gems, weaponSets, mainActiveSkillIndex });
  const groups = [...current.skills, ...(current.skillSets?.flatMap(set => set.skills) ?? []), group];
  const instances = new Set(groups.flatMap(g => g.gems.map(gem => gem.instanceId)));
  clone.id = freshId('group', id => groups.some(g => g.id === id));
  clone.source = undefined;
  clone.sourceItemId = undefined;
  for (const gem of clone.gems) {
    gem.instanceId = freshId('gem', id => instances.has(id));
    gem.skillMinionItemSet = undefined;
  }
  if (clone.slot && !getRuleset(current.game).equipmentSlots.includes(clone.slot)) clone.slot = undefined;
  return { ok: true, nextBuild: { ...current, skills: [...current.skills, clone] } };
}
