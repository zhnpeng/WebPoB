import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
/**
 * Discovers active/triggered skills granted by equipped items, ascendancies,
 * and passive tree nodes (`Grants Skill: Level X <Skill>` / `Triggers Level X <Skill>`),
 * enabling players to create support-linkable skill groups in 1 click (PoE 1 & PoE 2 1.0).
 */

import { hasPoe2AdditionalWeaponSet } from './poe2/weaponSets.js';
import { POE2_GEM_LEVEL_REQS } from './poe2/bannerSupports.js';
import { isShieldItemType, isVariantActiveForItem, isProsperoCoinSlot, POE2_EXTRA_RING_SLOT, hasPoe2ExtraRingSlotUnlock, getAllWeaponSetNodeIds, getWeaponSetNodeIds, isSlotActiveForWeaponSet, getWeaponSetForSlot, ALL_WEAPON_SETS } from '@webpob/core';
import type { Build, EquipmentSlotId, GemDefinition, Item, LocalizedText, SkillGroup, WeaponSetId } from '@webpob/core';
import { normalizeAscendancyTreeKey, getAscendancyStartNodeId, areNodeUnlockConstraintsMet, findPoe2ItemTriggeredSkill, getSelectedPassiveVariantEffect, resolvePassiveUnlockSet, getBaseItemStats, getGemById, getGemsForGame, getTreeForGame, resolveGemFromPobRef, resolveCanonicalPassiveNodeId, resolvePassiveNodeForClass } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { isPoe2Pre1Tree } from '@webpob/data';
import { resolveActiveTreeReachability, resolveClassStartNodeIdByAlias } from './alternateClassStart.js';

export type GrantedSkillSourceKind = 'item' | 'ascendancy' | 'passive';

export interface GrantedSkillCandidate {
  /** Stable deduplication key (`sourceTag|skillNameLower`). */
  key: string;
  sourceKind: GrantedSkillSourceKind;
  /** Human-readable source name (e.g. `Weapon 1: Keelhaul` or `Ascendancy: Esteemed Mentor`). */
  sourceLabel: string;
  /** PoB-compatible `<Skill source="...">` tag (e.g. `Item:Weapon 1:Keelhaul` or `Tree:Esteemed Mentor`). */
  sourceTag: string;
  /** Item slot when granted by an equipped item. */
  slot?: EquipmentSlotId;
  /** Stable internal `Item.id` when granted by an equipped item. */
  sourceItemId?: string;
  /** Passive node supplying the skill, for localized source display. */
  sourceNodeId?: number;
  /** Weapon sets where this grant is available (PoE 2 only). */
  weaponSets?: WeaponSetId[];
  /** Canonical extracted skill name (EN). */
  skillNameRaw: string;
  /** Display name from a selected effect representing this exact granted skill. */
  skillNameLocalized?: LocalizedText;
  /** Granted skill level (defaults to 20 when omitted on the mod line). */
  level: number;
  /** Base quality inherited from the PoE 2 item that grants this skill. */
  quality: number;
  /** Resolved gem definition from the game's gem catalog, if already present. */
  gem?: GemDefinition;
  /** Exact upstream granted effect, including same-name weapon variants. */
  skillIdAttr?: string;
  /** Existing SkillGroup ID if this granted skill is already mounted in `build.skills`. */
  alreadyLinkedGroupId?: string;
}

export function itemGrantedSkillQuality(item: Item | undefined): number {
  return Math.max(0, Math.round(item?.quality || 0));
}

export function resolvePoe2GrantSourceItem(build: Build, group: SkillGroup): Item | undefined {
  const source = group.source?.match(/^Item:([^:]+)/i)?.[1];
  if (!source) return undefined;
  const slot = group.slot ?? (source in build.equipped ? source as EquipmentSlotId : undefined);
  const sourceId = group.sourceItemId ?? (build.items[source] ? source :
    build.items[`imp_item_${source}`] ? `imp_item_${source}` : undefined);
  if (slot) {
    const equippedId = build.equipped[slot];
    return equippedId && (!sourceId || sourceId === equippedId) ? build.items[equippedId] : undefined;
  }
  return sourceId && Object.values(build.equipped).includes(sourceId) ? build.items[sourceId] : undefined;
}

const brewNodeId = 57141;
const acidicGemId = 'poe2_ascendancypoisonousconcoction';

function isBrewSource(source?: string): boolean {
  const tag = source?.trim().toLowerCase();
  return tag === `tree:${brewNodeId}` || tag === 'ascendancy:brew concoction';
}

// Keep user-disabled groups and gems disabled when the grant returns.
interface SuspendedGrantGroup extends SkillGroup {
  suspendedGrant?: { groupEnabled: boolean; gemEnabled: boolean };
}

function importedAcidicGem(group: SkillGroup) {
  if (group.id.startsWith('sg_grant_') || !isBrewSource(group.source)) return;
  return group.gems.find(gem => gem.gemId === acidicGemId);
}

const GRANTS_LEVEL_SKILL_RE = /^Grants\s+Skill:\s*Level\s+(\d+)\s+(.+)$/i;
const GRANTS_LEVEL_SKILL_SUFFIX_RE = /^Grants\s+Level\s+(\d+)\s+(.+?)(?:\s+Skill)?$/i;
const GRANTS_SKILL_NO_LEVEL_RE = /^Grants\s+Skill:\s*(.+)$/i;
const TRIGGERS_LEVEL_SKILL_RE =
  /^(?:\d+%\s+chance\s+to\s+)?Triggers?\s+Level\s+(\d+)\s+([A-Za-z][A-Za-z0-9' -]{1,48}?)(?:\s+(?:on|when|while|if|every|at)\b|$)/i;

function cleanLine(raw: string): string {
  return normalizeStatLineToEn(
    raw
      .replace(/^\{[^}]+\}\s*/g, '')
      .replace(/\{[^}]+\}/g, '')
      .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
      .trim()
      // The stat normalizer interpolates ranges to their midpoint; skill templates use the maximum.
      .replace(/^(Grants\s+Skill:\s*Level\s+)\(\d+-(\d+)\)/i, '$1$2'),
  );
}

function parseGrantedSkillLine(rawLine: string): { skillName: string; level: number } | null {
  const line = cleanLine(rawLine);
  if (!line) return null;

  let m = line.match(GRANTS_LEVEL_SKILL_RE) ?? line.match(GRANTS_LEVEL_SKILL_SUFFIX_RE);
  if (m) {
    return { level: Math.min(40, Math.max(1, Number(m[1]) || 20)), skillName: m[2]!.trim() };
  }
  m = line.match(GRANTS_SKILL_NO_LEVEL_RE);
  if (m) {
    const rest = m[1]!.trim();
    const lvPrefix = rest.match(/^Level\s+(\d+)\s+(.+)$/i);
    if (lvPrefix) {
      return { level: Math.min(40, Math.max(1, Number(lvPrefix[1]) || 20)), skillName: lvPrefix[2]!.trim() };
    }
    return { level: 20, skillName: rest };
  }
  m = line.match(TRIGGERS_LEVEL_SKILL_RE);
  if (m) {
    const name = m[2]!.trim().replace(/[.,;:]+$/, '');
    if (name && !/^(?:socketed|a|an|the|supported|linked)\b/i.test(name)) {
      return { level: Math.min(40, Math.max(1, Number(m[1]) || 20)), skillName: name };
    }
  }
  return null;
}

function resolveGrantedGem(game: Build['game'], skillName: string, explicitSkillId?: string): GemDefinition | undefined {
  if (explicitSkillId) {
    const byExplicit = resolveGemFromPobRef(game, { skillId: explicitSkillId }) ?? getGemById(game, explicitSkillId);
    if (byExplicit && byExplicit.category !== 'support') return byExplicit;
    return undefined;
  }
  if (game === 'poe2' && /^Load /i.test(skillName)) {
    const ammo = getGemById(game, skillName.slice(5));
    if (ammo?.altIds?.some(id => id.endsWith('AmmoPlayer'))) return ammo;
  }
  const direct = resolveGemFromPobRef(game, { nameSpec: skillName }) ?? getGemById(game, skillName);
  if (direct && direct.category !== 'support') return direct;
  if (game === 'poe2') {
    const triggered = findPoe2ItemTriggeredSkill(skillName);
    if (triggered && triggered.category !== 'support') return triggered;
  }
  const lower = skillName.trim().toLowerCase();
  return getGemsForGame(game).find(
    (g) =>
      g.category !== 'support' && (g.name.en.trim().toLowerCase() === lower ||
      g.id.toLowerCase() === `${game}_${lower.replace(/[^a-z0-9]+/g, '')}`),
  );
}

const GRANTED_SKILL_LOCALIZED_RE =
  /^(?:获得技能|赋予技能|獲得技能|賦予技能)\s*[：:]\s*(?:(?:等级|等級)\s*\d+\s*)?(.+?)$/;

function extractLocalizedGrantedSkillName(rawLine: string | undefined): string | undefined {
  if (!rawLine) return undefined;
  const cleaned = rawLine
    .trim()
    .replace(/<underline>\{([^}]+)\}/g, '$1')
    .replace(/\[[^|\]]+\|([^\]]+)\]/g, '$1');
  const m = cleaned.match(GRANTED_SKILL_LOCALIZED_RE);
  const name = m?.[1]?.trim();
  return name && name.length > 0 ? name : undefined;
}

/**
 * Scans equipped items and allocated passive/ascendancy nodes for built-in granted skills.
 */
export function matchesEquippedItemSourceRef(
  items: Build['items'],
  equippedId: string | undefined,
  sourceId: string,
): boolean {
  if (!equippedId) return false;
  if (sourceId === equippedId || equippedId === `imp_item_${sourceId}` || equippedId.endsWith(`_${sourceId}`)) {
    return true;
  }
  if (/^\d+$/.test(sourceId) && !items[sourceId] && !items[`imp_item_${sourceId}`]) {
    const keys = Object.keys(items);
    if (!keys.some((k) => k.startsWith('imp_item_'))) {
      return keys[Number(sourceId) - 1] === equippedId;
    }
  }
  return false;
}

// Compact catalogs may omit fromTree but retain the upstream ascendancy gem ID.
// Ordinary cuttable gems must never alias a same-name grant.
export function isTreeOnlyGem(gem: GemDefinition | undefined): boolean {
  return Boolean(gem && gem.game === 'poe2' && !gem.uncutTier && !gem.skillData?.fromItem &&
    (gem.skillData?.fromTree || gem.gameId?.includes('/SkillGemAscendancy')));
}

export function hasAllocatedTreeSource(build: Build, gem: GemDefinition): boolean {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  return [...build.tree.allocatedNodeIds, ...getAllWeaponSetNodeIds(build.tree)].some(rawId => {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[id];
    const stats = build.tree.nodeOverrides?.[id]?.stats ?? node?.stats ?? [];
    return [...stats, ...(node?.variantEffects?.flatMap(effect => effect.stats) ?? [])].some(line =>
      parseGrantedSkillLine(line)?.skillName.toLowerCase() === gem.name.en.toLowerCase());
  });
}

// A detached copy may stand in for one unambiguous grant during calculation.
// It has no physical link, so discovery must still offer the grant to the editor.
export function manualTreeAlias(build: Build, grant: GrantedSkillCandidate, grants: readonly GrantedSkillCandidate[]) {
  const id = grant.gem?.id;
  if (grant.sourceNodeId === undefined || grant.alreadyLinkedGroupId || !isTreeOnlyGem(grant.gem)) return;
  if (grants.filter(other => other.gem?.id === id).length !== 1) return;
  const aliases = build.skills.filter(group => !group.source?.trim() && !group.sourceItemId && !group.slot &&
    group.gems.some(gem => !gem.fromItem && gem.gemId === id));
  return aliases.length === 1 ? aliases[0] : undefined;
}

export function discoverGrantedSkills(
  build: Build,
  opts?: { includeInactive?: boolean },
): GrantedSkillCandidate[] {
  const includeInactive = Boolean(opts?.includeInactive);
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const canonicalNodeId = (id: number) => build.game === 'poe2' ? resolveCanonicalPassiveNodeId(tree, id) : id;
  if (build.game === 'poe2') {
    const canonicalIds = (ids: number[]) => [...new Set(ids.map(canonicalNodeId))];
    build = { ...build, tree: { ...build.tree,
      allocatedNodeIds: canonicalIds(build.tree.allocatedNodeIds),
      masteryEffects: Object.fromEntries(Object.entries(build.tree.masteryEffects ?? {}).map(([id, choice]) => {
        const canonical = canonicalNodeId(Number(id));
        return [canonical, build.tree.masteryEffects[canonical] ?? choice];
      })),
      weaponSet1NodeIds: canonicalIds(build.tree.weaponSet1NodeIds),
      weaponSet2NodeIds: canonicalIds(build.tree.weaponSet2NodeIds),
      ...(build.tree.weaponSet3NodeIds ? { weaponSet3NodeIds: canonicalIds(build.tree.weaponSet3NodeIds) } : {}),
    } };
  }
  const candidates: GrantedSkillCandidate[] = [];
  const seenKeys = new Set<string>();
  const thirdSetUnlocked = build.activeWeaponSet === 3 || hasPoe2AdditionalWeaponSet(build);
  const selections = (item: Build['items'][string]) =>
    [item.selectedVariant ?? item.variant, ...(item.variantAlts ?? [])].filter((v): v is number => v !== undefined);
  const activeItemLines = (item: Build['items'][string]) => [...item.implicits, ...item.explicits]
    .flatMap(line => line.replace(/\\n/g, '\n').split(/\r?\n/))
    .filter(line => isVariantActiveForItem(line, selections(item)));
  const shieldSkillsDisabledSets = new Set<WeaponSetId>();
  if (build.game === 'poe2') {
    for (const [slot, itemId] of Object.entries(build.equipped)) {
      const item = itemId ? build.items[itemId] : undefined;
      if (!item || (getWeaponSetForSlot(slot) === 3 && !thirdSetUnlocked)) continue;
      if (isProsperoCoinSlot(slot) && !hasPoe2ProsperosCoins(build)) continue;
      if (slot === POE2_EXTRA_RING_SLOT && !hasPoe2ExtraRingSlotUnlock(build)) continue;
      if ((slot.startsWith('Flask ') || slot.startsWith('Charm ')) && !build.activeFlaskSlots?.[slot as EquipmentSlotId]) continue;
      if (!activeItemLines(item).some(line => /^Cannot use Shield Skills$/i.test(cleanLine(line)))) continue;
      const slotSet = getWeaponSetForSlot(slot);
      for (const set of slotSet === null ? ALL_WEAPON_SETS : [slotSet]) shieldSkillsDisabledSets.add(set);
    }
  }

  // A partial tree without a start graph can list a shared node again in
  // a set. On full trees the weapon-set annotation takes precedence.
  const classRoot = resolveClassStartNodeIdByAlias(tree, build.classId);
  const shared = new Set(build.tree.allocatedNodeIds);
  if (build.game === 'poe2' && classRoot !== undefined) {
    for (const id of getAllWeaponSetNodeIds(build.tree)) shared.delete(id);
  }

  const findExistingGroupId = (
    sourceTag: string,
    skillName: string,
    gem: GemDefinition | undefined,
    slot?: EquipmentSlotId,
    sourceNodeId?: number,
    explicitSkillId?: string,
  ): string | undefined => {
    for (const grp of build.skills) {
      const source = grp.source?.trim();
      let sameSource = source?.toLowerCase() === sourceTag.toLowerCase();
      // PoB also identifies ascendancy grants by node ID, including legacy class-option IDs.
      if (!sameSource && sourceNodeId !== undefined) {
        const node = source?.match(/^(?:Tree|Node):(\d+)$/i);
        sameSource = Boolean(node && canonicalNodeId(Number(node[1])) === canonicalNodeId(sourceNodeId));
      }
      if (sourceNodeId !== undefined && !sameSource) {
        // Imported groups may use Tree:<name> for an ascendancy grant.
        const name = sourceTag.slice(sourceTag.indexOf(':') + 1);
        sameSource = source?.toLowerCase() === 'tree:' + name.toLowerCase();
      }
      let itemSlotMatch = false;
      if (slot !== undefined) {
        if (grp.slot && grp.slot !== slot) continue;
        if (source && !/^(?:Item:|Default Attack$)/i.test(source)) continue;
        const itemRef = source?.match(/^Item:([^:]+)/i)?.[1]?.trim();
        const equippedId = build.equipped[slot];
        if (grp.sourceItemId && grp.sourceItemId !== equippedId) continue;
        if (itemRef && itemRef !== slot) {
          if (!matchesEquippedItemSourceRef(build.items, equippedId, itemRef)) continue;
          sameSource = true;
        }
        itemSlotMatch = grp.slot === slot && (!source || /^(?:Item:|Default Attack$)/i.test(source));
      } else if (grp.slot || /^Item:/i.test(source ?? '')) {
        continue;
      }
      // One source can grant multiple skills; linking one must not hide the others.
      if (grp.gems.some((gi) => {
        const sameSkill = gem
          ? gi.gemId === gem.id || gi.skillIdAttr === gem.id || (gem.grantedEffectId !== undefined && gi.skillIdAttr === gem.grantedEffectId)
          : explicitSkillId
            ? gi.skillIdAttr === explicitSkillId || gi.gemId === explicitSkillId
            : gi.nameSpec?.toLowerCase() === skillName.toLowerCase();
        return sameSkill && (sameSource || (itemSlotMatch && (gi.fromItem || grp.source === 'Default Attack')));
      })) return grp.id;
    }
    return undefined;
  };

  const pushCandidate = (
    sourceKind: GrantedSkillSourceKind,
    sourceLabel: string,
    sourceTag: string,
    skillNameRaw: string,
    level: number,
    slot?: EquipmentSlotId,
    sourceNodeId?: number,
    skillNameLocalized?: LocalizedText,
    explicitSkillId?: string,
  ) => {
    const gem = resolveGrantedGem(build.game, skillNameRaw, explicitSkillId);
    const canonicalName = gem?.name.en ?? skillNameRaw;
    const key = `${sourceTag.toLowerCase()}|${canonicalName.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const sourceItem = slot ? build.items[build.equipped[slot] ?? ''] : undefined;
    const itemType = sourceItem && getBaseItemStats(sourceItem.baseName, 0, build.game)?.itemType;
    const skillIdAttr = build.game === 'poe2' ? (skillNameRaw === 'Parry'
      ? itemType === 'Dagger' ? 'ParryDaggerPlayer' : itemType === 'One Hand Sword' ? 'ParrySwordPlayer'
        : itemType === 'Two Hand Sword' ? 'ParrySwordTwoHandPlayer' : 'ParryPlayer'
      : explicitSkillId ?? ({ 'Raise Shield': 'ShieldBlockPlayer', 'Spear Throw': 'SpearThrowPlayer',
        'Shrapnel Trap': 'ShrapnelTrapPlayer' } as Record<string, string>)[skillNameRaw] ?? gem?.grantedEffectId ?? gem?.altIds?.find(id =>
          /^Load /i.test(skillNameRaw) ? id.endsWith('AmmoPlayer') : /Player$/.test(id))) : undefined;
    const alreadyLinkedGroupId = findExistingGroupId(sourceTag, skillNameRaw, gem, slot, sourceNodeId, explicitSkillId);
    let weaponSets: WeaponSetId[] | undefined;
    if (build.game === 'poe2') {
      const slotSet = getWeaponSetForSlot(slot);
      if (slotSet !== null) weaponSets = [slotSet];
      else if (sourceNodeId === undefined || shared.has(sourceNodeId)) weaponSets = [...ALL_WEAPON_SETS];
      else {
        weaponSets = ALL_WEAPON_SETS.filter(set => getWeaponSetNodeIds(build.tree, set).includes(sourceNodeId));
        if (!weaponSets.length) weaponSets = [...ALL_WEAPON_SETS];
      }
      // The shared Parry definition also represents dagger/sword skills; its shield tags
      // describe only the shield variant. Classify Parry by its granting equipment.
      const isShieldSkill = /^Parry$/i.test(skillNameRaw) ? isShieldItemType(itemType) :
        /^(?:Raise Shield|Shield Charge|Resonating Shield|Magma Barrier|Shield Wall)$/i.test(skillNameRaw) ||
        gem?.skillTypes?.some(type => /^(?:Shield|RequiresShield|RequiresBuckler)$/i.test(type)) ||
        gem?.tags.some(tag => /^shield$/i.test(tag));
      if (isShieldSkill) {
        weaponSets = weaponSets.filter(set => !shieldSkillsDisabledSets.has(set));
        if (!weaponSets.length || (!includeInactive && !weaponSets.includes(build.activeWeaponSet))) return;
      }
    }
    candidates.push({
      key,
      sourceKind,
      sourceLabel,
      sourceTag,
      ...(slot ? { slot } : {}),
      ...(sourceItem ? { sourceItemId: sourceItem.id } : {}),
      ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
      ...(weaponSets ? { weaponSets } : {}),
      skillNameRaw,
      ...(skillNameLocalized ? { skillNameLocalized } : {}),
      level: sourceNodeId !== undefined && gem?.id === 'poe2_ezomytestandard'
        ? Math.max(1, POE2_GEM_LEVEL_REQS.filter(required => required <= build.level).length) : level,
      quality: build.game === 'poe2' && sourceKind === 'item' ? itemGrantedSkillQuality(sourceItem) : 0,
      ...(gem ? { gem } : {}),
      ...(skillIdAttr ? { skillIdAttr } : {}),
      ...(alreadyLinkedGroupId ? { alreadyLinkedGroupId } : {}),
    });
  };

  // 1. Equipped items (respecting active Weapon Set & active Flask/Charm toggles unless includeInactive)
  for (const [rawSlot, itemId] of Object.entries(build.equipped)) {
    if (!itemId) continue;
    const slot = rawSlot as EquipmentSlotId;
    if (build.game === 'poe2' && isProsperoCoinSlot(slot) && !hasPoe2ProsperosCoins(build)) continue;
    if (build.game === 'poe2' && slot === POE2_EXTRA_RING_SLOT && !hasPoe2ExtraRingSlotUnlock(build)) continue;
    if (build.game === 'poe2' && getWeaponSetForSlot(slot) === 3 && !thirdSetUnlocked) continue;
    if (!includeInactive && !isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) continue;
    if (!includeInactive && (slot.startsWith('Flask ') || slot.startsWith('Charm ')) && !build.activeFlaskSlots?.[slot]) {
      continue;
    }
    const item = build.items[itemId];
    if (!item) continue;

    const itemName = item.name || item.baseName;
    const lines = activeItemLines(item);
    if (build.game === 'poe2') {
      // Innate base skills survive replaced/corrupted implicits and may be absent in legacy imports.
      // Process the item's own lines first so their explicit skill levels win deduplication.
      const base = getBaseItemStats(item.baseName, 0, 'poe2');
      // A unique wand's own granted skills replace the base wand spell.
      const replacesWandSkill = base?.itemType === 'Wand' && item.rarity === 'UNIQUE' &&
        lines.some(line => /^Grants\s+/i.test(cleanLine(line)) && parseGrantedSkillLine(line));
      const baseImplicit = replacesWandSkill ? undefined : base?.implicit;
      const equipmentSkills = isShieldItemType(base?.itemType) ? ['Parry', 'Raise Shield']
        : base?.itemType === 'Trap' ? ['Shrapnel Trap']
        : base?.itemType === 'Spear' ? ['Spear Throw']
        : ['Dagger', 'One Hand Sword', 'Two Hand Sword'].includes(base?.itemType ?? '') ? ['Parry'] : [];
      const hasEquipmentReplacement = lines.some(line => equipmentSkills.includes(parseGrantedSkillLine(line)?.skillName ?? ''));
      const selectedVariants = selections(item);
      for (const line of baseImplicit?.replace(/\\n/g, '\n').split(/\r?\n/) ?? []) {
        const variants = line.match(/\{variant:([^}]+)\}/i)?.[1];
        if (variants && !variants.split(',').some(value => selectedVariants.includes(Number(value.trim())))) continue;
        if (hasEquipmentReplacement && equipmentSkills.includes(parseGrantedSkillLine(line)?.skillName ?? '')) continue;
        if (/^Grants\s+Skill:/i.test(cleanLine(line))) lines.push(line);
      }
    }
    if (build.game === 'poe2' &&
        lines.some(line => /^Trigger Elemental Discharge when you Consume Ignite/i.test(cleanLine(line))) &&
        !lines.some(line => parseGrantedSkillLine(line)?.skillName === 'Elemental Discharge') &&
        !item.grantedSkills?.some(g => g.name === 'Elemental Discharge')) {
      lines.push('Grants Skill: Level 20 Elemental Discharge');
    }
    for (const rawLine of lines) {
      const parsed = parseGrantedSkillLine(rawLine);
      if (!parsed) continue;
      if (build.game === 'poe2' && parsed.skillName === 'Parry' && slot.startsWith('Weapon 1')) {
        const baseType = getBaseItemStats(item.baseName, 0, 'poe2')?.itemType;
        const offSlot = slot.replace('Weapon 1', 'Weapon 2') as EquipmentSlotId;
        const offItem = build.items[build.equipped[offSlot] ?? ''];
        // Legacy single-weapon grants remain discoverable. A pair's offhand-only
        // Parry is offered once, on the hand that actually grants the skill.
        if (offItem && (baseType === 'One Hand Sword' || baseType === 'Dagger')) {
          const offLines = [...activeItemLines(offItem), getBaseItemStats(offItem.baseName, 0, 'poe2')?.implicit ?? ''];
          if (offLines.some(line => parseGrantedSkillLine(line)?.skillName === 'Parry')) continue;
        }
      }
      const matchingGrant = item.grantedSkills?.find(
        g => g.skillId && g.name?.trim().toLowerCase() === parsed.skillName.toLowerCase(),
      );
      pushCandidate(
        'item',
        `${slot}: ${itemName}`,
        `Item:${slot}:${itemName}`,
        parsed.skillName,
        parsed.level,
        slot,
        undefined,
        undefined,
        matchingGrant?.skillId,
      );
    }
    for (const grant of item.grantedSkills ?? []) {
      const grantName = grant.name?.trim();
      if (!grantName && !grant.skillId) continue;
      pushCandidate(
        'item',
        `${slot}: ${itemName}`,
        `Item:${slot}:${itemName}`,
        grantName || grant.skillId!,
        Math.min(40, Math.max(1, Number(grant.level) || 20)),
        slot,
        undefined,
        undefined,
        grant.skillId,
      );
    }
  }

  // 2. Allocated passive & ascendancy nodes
  const wsNodes = includeInactive
    ? getAllWeaponSetNodeIds(build.tree)
    : getWeaponSetNodeIds(build.tree, build.activeWeaponSet);
  const activeNodeIds = new Set([...shared, ...wsNodes]);
  const unlockSet = resolvePassiveUnlockSet(tree, activeNodeIds, build.tree.masteryEffects, build.ascendancyId);
  // Legacy partial imports can contain only the granting node. Once a root
  // is present enforce connectivity, including set-specific path segments.
  let reachable: Set<number> | undefined;
  const canReach = (nodeId: number) => {
    reachable ??= resolveActiveTreeReachability(build, tree, { mode: includeInactive ? 'all' : build.activeWeaponSet }).reachable;
    return reachable.has(nodeId);
  };
  for (const nodeId of activeNodeIds) {
    const baseNode = tree.nodes[nodeId];
    if (!baseNode) continue;
    const node = resolvePassiveNodeForClass(baseNode, build.game, build.classId, build.ascendancyId);
    const selectedVariant = build.game === 'poe2'
      ? getSelectedPassiveVariantEffect(node, build.tree.masteryEffects?.[nodeId]) : undefined;
    if (build.game === 'poe2') {
      if (!includeInactive && node.ascendancyId && (build.ascendancyId || classRoot !== undefined) &&
          normalizeAscendancyTreeKey(node.ascendancyId) !== normalizeAscendancyTreeKey(build.ascendancyId)) continue;
      if (!areNodeUnlockConstraintsMet(node, unlockSet, build.ascendancyId)) continue;
    }
    const override = build.game === 'poe2' ? build.tree.nodeOverrides?.[nodeId] : undefined;
    if (build.game === 'poe2' && node.variantEffects?.length && !selectedVariant && !override?.stats) continue;
    const grantStats = selectedVariant?.stats ?? override?.stats ?? node.stats;
    if (!grantStats?.length) continue;
    const grantStatsZh = selectedVariant ? selectedVariant.statsZh : node.statsZh;
    const grantStatsZhTw = selectedVariant ? selectedVariant.statsZhTw : node.statsZhTw;
    const isAsc = Boolean(node.ascendancyId);
    const nodeName = node.name.en;
    for (let statIdx = 0; statIdx < grantStats.length; statIdx++) {
      const enLines = grantStats[statIdx]!.split(/\r?\n/);
      const zhLines = grantStatsZh?.[statIdx]?.split(/\r?\n/);
      const zhTwLines = grantStatsZhTw?.[statIdx]?.split(/\r?\n/);
      for (let lineIdx = 0; lineIdx < enLines.length; lineIdx++) {
        const rawLine = enLines[lineIdx]!;
        const parsed = parseGrantedSkillLine(rawLine.replace(/<underline>\{([^}]+)\}/g, '$1'));
        if (!parsed) continue;
        if (build.game === 'poe2') {
          const root = node.ascendancyId ? getAscendancyStartNodeId(tree, node.ascendancyId) : classRoot;
          const rooted = root !== undefined && activeNodeIds.has(root);
          const rootedVariant = node.variantEffects?.length && classRoot !== undefined && activeNodeIds.has(classRoot);
          if ((rooted || rootedVariant) && !canReach(nodeId)) continue;
        }
        let skillNameLocalized: LocalizedText | undefined;
        if (selectedVariant?.name.en.trim().toLowerCase() === parsed.skillName.toLowerCase()) {
          skillNameLocalized = selectedVariant.name;
        } else {
          const zhName = extractLocalizedGrantedSkillName(zhLines?.[lineIdx]);
          const zhTwName = extractLocalizedGrantedSkillName(zhTwLines?.[lineIdx]);
          if (zhName || zhTwName) {
            skillNameLocalized = {
              en: parsed.skillName,
              zh: zhName ?? zhTwName ?? parsed.skillName,
              ...(zhTwName ? { zhTw: zhTwName } : {}),
            };
          }
        }
        pushCandidate(
          isAsc ? 'ascendancy' : 'passive',
          isAsc ? `${node.ascendancyId}: ${nodeName}` : nodeName,
          `${isAsc ? 'Ascendancy' : 'Tree'}:${nodeName}`,
          parsed.skillName,
          parsed.level,
          undefined,
          nodeId,
          skillNameLocalized,
        );
      }
    }
  }

  return candidates;
}

/**
 * Stamps `sourceItemId` onto legacy slot-only item-granted `SkillGroup`s (`!group.sourceItemId`)
 * across `build.skills` and `build.skillSets` before switching `<ItemSet>`s:
 * - Compares each legacy group against grants across ALL `<ItemSet>`s first so a unique level,
 *   effect ID, or item title match to another `<ItemSet>`'s item is preserved rather than
 *   collapsing onto the outgoing item.
 * - For identical/tied grants across `<ItemSet>`s, binds the active `<SkillSet>`'s outgoing group
 *   to the outgoing equipped item without hijacking tied groups in inactive `<SkillSet>`s.
 */
export function pinLegacyEquippedSkillGroupItemIds(
  build: Build,
  opts?: { allowTiedActivePin?: boolean },
): Build {
  const allowTiedActivePin = opts?.allowTiedActivePin ?? true;
  const needsPin = (groups: readonly SkillGroup[]) =>
    groups.some((g) => !g.sourceItemId && /^Item:/i.test(g.source ?? ''));
  if (
    !needsPin(build.skills) &&
    !build.skillSets?.some((setSpec) => needsPin(setSpec.skills))
  ) {
    return build;
  }

  interface LoadoutGrantEntry {
    itemId: string;
    itemNameLower: string;
    itemBaseLower: string;
    grant: GrantedSkillCandidate;
    skillToken: string;
  }
  const grantSkillToken = (grant: GrantedSkillCandidate): string =>
    grant.gem?.id ?? grant.skillIdAttr ?? grant.skillNameRaw.trim().toLowerCase();

  const grantsBySlot = new Map<EquipmentSlotId, LoadoutGrantEntry[]>();
  const allGrantEntries: LoadoutGrantEntry[] = [];
  const seenItemGrantKeys = new Set<string>();
  const collectLoadout = (
    equippedMap: Build['equipped'],
    flaskMap: Build['activeFlaskSlots'],
    weaponSet?: WeaponSetId,
  ) => {
    const probe: Build = {
      ...build,
      equipped: equippedMap,
      activeFlaskSlots: flaskMap,
      ...(build.game === 'poe2' && weaponSet !== undefined ? { activeWeaponSet: weaponSet } : {}),
    };
    for (const grant of discoverGrantedSkills(probe, { includeInactive: true })) {
      if (grant.sourceKind !== 'item' || !grant.slot || !grant.sourceItemId) continue;
      const dedupKey = `${grant.slot}::${grant.sourceItemId}::${grant.gem?.id ?? ''}::${grant.skillIdAttr ?? ''}::${grant.level}`;
      if (seenItemGrantKeys.has(dedupKey)) continue;
      seenItemGrantKeys.add(dedupKey);
      const item = build.items[grant.sourceItemId];
      if (!item) continue;
      const entry: LoadoutGrantEntry = {
        itemId: grant.sourceItemId,
        itemNameLower: (item.name ?? '').trim().toLowerCase(),
        itemBaseLower: (item.baseName ?? '').trim().toLowerCase(),
        grant,
        skillToken: grantSkillToken(grant),
      };
      allGrantEntries.push(entry);
      const list = grantsBySlot.get(grant.slot) ?? [];
      list.push(entry);
      grantsBySlot.set(grant.slot, list);
    }
  };

  collectLoadout(build.equipped, build.activeFlaskSlots, build.activeWeaponSet);
  for (const setSpec of build.itemSets ?? []) {
    collectLoadout(setSpec.equipped, setSpec.activeFlaskSlots, setSpec.weaponSet);
  }

  const itemKeys = Object.keys(build.items);
  const hasImpItemKeys = itemKeys.some((k) => k.startsWith('imp_item_'));
  const resolveExplicitGroupItemId = (group: SkillGroup): string | undefined => {
    if (group.sourceItemId && build.items[group.sourceItemId]) return group.sourceItemId;
    if (!group.source) return undefined;
    const token = group.source.match(/^Item:([^:]+)/i)?.[1]?.trim();
    if (!token || grantsBySlot.has(token as EquipmentSlotId) || build.equipped[token as EquipmentSlotId]) {
      return undefined;
    }
    if (build.items[token]) return token;
    const imp = `imp_item_${token}`;
    if (build.items[imp]) return imp;
    if (/^\d+$/.test(token) && !hasImpItemKeys) {
      return itemKeys[Number(token) - 1];
    }
    return undefined;
  };

  const doesPrimaryMatchGrant = (
    primary: NonNullable<SkillGroup['gems'][number]>,
    primaryNameLower: string,
    grant: GrantedSkillCandidate,
  ): boolean =>
    (grant.gem !== undefined &&
      (grant.gem.id === primary.gemId ||
        grant.gem.id === primary.skillIdAttr ||
        (grant.gem.grantedEffectId !== undefined && grant.gem.grantedEffectId === primary.skillIdAttr))) ||
    Boolean(primary.skillIdAttr && grant.skillIdAttr && grant.skillIdAttr === primary.skillIdAttr) ||
    (!grant.gem && !grant.skillIdAttr && Boolean(primaryNameLower) && grant.skillNameRaw.trim().toLowerCase() === primaryNameLower);

  let changed = false;
  const pinSkillSetGroups = (groups: readonly SkillGroup[], isActiveSkillSet: boolean): SkillGroup[] => {
    const claimedInSkillSet = new Set<string>();
    // Pre-reserve all existing item bindings within this <SkillSet> (regardless of group order)
    // so an unresolved slot-only legacy group never collides with a known numeric/pinned item grant.
    for (const existingGroup of groups) {
      const explicitItemId = resolveExplicitGroupItemId(existingGroup);
      if (!explicitItemId) continue;
      const primary = existingGroup.gems.find((g) => g.fromItem) ?? existingGroup.gems[0];
      if (!primary) continue;
      const primaryNameLower = (
        getGemById(build.game, primary.gemId)?.name.en ??
        primary.nameSpec ??
        ''
      ).trim().toLowerCase();
      for (const entry of allGrantEntries) {
        if (entry.itemId !== explicitItemId) continue;
        if (existingGroup.slot && entry.grant.slot !== existingGroup.slot) continue;
        if (doesPrimaryMatchGrant(primary, primaryNameLower, entry.grant)) {
          claimedInSkillSet.add(`${entry.itemId}::${entry.skillToken}`);
        }
      }
    }

    return groups.map((group) => {
      if (group.sourceItemId || !group.source) return group;
      const m = group.source.match(/^Item:([^:]+)(?::(.*))?$/i);
      if (!m) return group;
      const token = m[1]!.trim();
      const hintLower = m[2]?.trim().toLowerCase();
      if (/^\d+$/.test(token) || build.items[token]) return group;
      const slot = (grantsBySlot.has(token as EquipmentSlotId) || build.equipped[token as EquipmentSlotId]
        ? token
        : group.slot) as EquipmentSlotId | undefined;
      if (!slot) return group;
      const primary = group.gems.find((g) => g.fromItem) ?? group.gems[0];
      if (!primary) return group;
      const slotEntries = grantsBySlot.get(slot) ?? [];
      if (slotEntries.length === 0) return group;

      const primaryNameLower = (
        getGemById(build.game, primary.gemId)?.name.en ??
        primary.nameSpec ??
        ''
      ).trim().toLowerCase();

      const bestByItem = new Map<string, { score: number; skillToken: string }>();
      for (const entry of slotEntries) {
        const { grant } = entry;
        if (!doesPrimaryMatchGrant(primary, primaryNameLower, grant)) continue;
        let score = 0;
        if (grant.level === primary.level) score += 8;
        if (primary.skillIdAttr && grant.skillIdAttr === primary.skillIdAttr) score += 4;
        if (
          hintLower &&
          (entry.itemNameLower === hintLower ||
            entry.itemBaseLower === hintLower ||
            `${entry.itemNameLower}, ${entry.itemBaseLower}` === hintLower)
        ) {
          score += 2;
        }
        const prev = bestByItem.get(entry.itemId);
        if (!prev || score > prev.score) {
          bestByItem.set(entry.itemId, { score, skillToken: entry.skillToken });
        }
      }
      if (bestByItem.size === 0) return group;

      const maxScore = Math.max(...[...bestByItem.values()].map((v) => v.score));
      const topCandidates = [...bestByItem.entries()]
        .filter(([, v]) => v.score === maxScore)
        .map(([itemId, v]) => ({ itemId, skillToken: v.skillToken }));

      let chosen: { itemId: string; skillToken: string } | undefined;
      if (topCandidates.length === 1) {
        chosen = topCandidates[0];
      } else {
        const unclaimed = topCandidates.filter(
          (cand) => !claimedInSkillSet.has(`${cand.itemId}::${cand.skillToken}`),
        );
        if (unclaimed.length === 1) {
          // Every other tied candidate is already owned by an explicit/pinned grant in this <SkillSet>.
          chosen = unclaimed[0];
        } else if (isActiveSkillSet && allowTiedActivePin) {
          const outgoingId = build.equipped[slot];
          const outgoingCand = outgoingId
            ? unclaimed.find((cand) => cand.itemId === outgoingId)
            : undefined;
          if (outgoingCand) {
            chosen = outgoingCand;
          }
        }
      }

      if (!chosen) return group;
      claimedInSkillSet.add(`${chosen.itemId}::${chosen.skillToken}`);
      changed = true;
      return { ...group, sourceItemId: chosen.itemId };
    });
  };

  const nextSkills = pinSkillSetGroups(build.skills, true);
  const activeSkillIdx = build.skillSets?.length
    ? Math.max(0, Math.min(build.skillSets.length - 1, build.activeSkillSetIndex ?? 0))
    : 0;
  const nextSkillSets = build.skillSets?.map((setSpec, idx) =>
    idx === activeSkillIdx
      ? { ...setSpec, skills: nextSkills }
      : { ...setSpec, skills: pinSkillSetGroups(setSpec.skills, false) },
  );
  if (!changed) return build;
  return {
    ...build,
    skills: nextSkills,
    ...(nextSkillSets ? { skillSets: nextSkillSets } : {}),
  };
}

/**
 * Reconciles linker-created granted skill groups (`sg_grant_*`) against currently
 * active item/passive grants:
 * - Removes a linked granted group if its granting item/node is no longer equipped/allocated.
 * - Preserves an item-bound linked group (and its support gems) while its `<ItemSet>` loadout is inactive.
 * - Refreshes the granted primary gem's level when the granting source's level changes.
 * Imported Acidic Concoction links are suspended while their variant is unavailable.
 */
export function reconcileGrantedSkillGroups(build: Build): Build {
  const manageImportedVariants = build.game === 'poe2' && !isPoe2Pre1Tree(build.tree.treeVersion);
  if (!build.skills.some(group => (group.id.startsWith('sg_grant_') && group.source) ||
      (manageImportedVariants && importedAcidicGem(group)))) {
    return build;
  }
  const activeByKey = new Map<string, GrantedSkillCandidate>();
  const activeByItemKey = new Map<string, GrantedSkillCandidate>();
  const tree = build.game === 'poe2' ? getTreeForGame(build.game, build.tree.treeVersion) : undefined;
  let acidicAvailable = false;
  for (const grant of discoverGrantedSkills(build, { includeInactive: true })) {
    if (!grant.gem) continue;
    // Keep links on inactive sets, but retire them on ascendancy change.
    const asc = grant.sourceNodeId !== undefined && tree?.nodes[grant.sourceNodeId]?.ascendancyId;
    if (asc && normalizeAscendancyTreeKey(asc) !== normalizeAscendancyTreeKey(build.ascendancyId)) continue;
    if (grant.sourceNodeId === brewNodeId && grant.gem.id === acidicGemId) acidicAvailable = true;
    activeByKey.set(`${grant.sourceTag}::${grant.gem.id}`, grant);
    if (grant.sourceItemId) {
      activeByItemKey.set(`${grant.sourceTag}::${grant.sourceItemId}::${grant.gem.id}`, grant);
    }
  }
  let inactiveLoadoutByItemKey: Map<string, GrantedSkillCandidate> | undefined;
  const getInactiveLoadoutGrant = (itemKey: string): GrantedSkillCandidate | undefined => {
    if (!build.itemSets || build.itemSets.length <= 1) return undefined;
    if (!inactiveLoadoutByItemKey) {
      inactiveLoadoutByItemKey = new Map<string, GrantedSkillCandidate>();
      const activeItemSetIdx = Math.max(0, Math.min(build.itemSets.length - 1, build.activeItemSetIndex ?? 0));
      for (const [idx, setSpec] of build.itemSets.entries()) {
        if (idx === activeItemSetIdx) continue;
        const probeBuild: Build = {
          ...build,
          equipped: setSpec.equipped,
          activeFlaskSlots: setSpec.activeFlaskSlots,
          ...(build.game === 'poe2' && setSpec.weaponSet !== undefined ? { activeWeaponSet: setSpec.weaponSet } : {}),
        };
        for (const grant of discoverGrantedSkills(probeBuild, { includeInactive: true })) {
          if (!grant.gem || !grant.sourceItemId) continue;
          const k = `${grant.sourceTag}::${grant.sourceItemId}::${grant.gem.id}`;
          if (!inactiveLoadoutByItemKey.has(k)) {
            inactiveLoadoutByItemKey.set(k, grant);
          }
        }
      }
    }
    return inactiveLoadoutByItemKey.get(itemKey);
  };
  let changed = false;
  const nextSkills = build.skills.flatMap((group: SuspendedGrantGroup) => {
    const acidic = manageImportedVariants && importedAcidicGem(group);
    if (acidic) {
      const { suspendedGrant, ...original } = group;
      if (acidicAvailable && !suspendedGrant) return [group];
      if (!acidicAvailable && !group.enabled && !acidic.enabled) return [group];
      changed = true;
      // The selected main group is evaluated even when its group toggle is off.
      // Disable the granted gem too, leaving all supports and stat sets intact.
      const saved = suspendedGrant ?? { groupEnabled: group.enabled, gemEnabled: acidic.enabled };
      return [{
        ...original,
        ...(!acidicAvailable ? { suspendedGrant: saved } : {}),
        enabled: acidicAvailable && saved.groupEnabled,
        gems: group.gems.map(gem => gem === acidic ? { ...gem, enabled: acidicAvailable && saved.gemEnabled } : gem),
      }];
    }
    if (!group.id.startsWith('sg_grant_') || !group.source) return [group];
    const primary = group.gems.find((gem) => gem.fromItem) ?? group.gems[0];
    if (!primary) {
      changed = true;
      return [];
    }
    let active: GrantedSkillCandidate | undefined;
    if (/^Item:/i.test(group.source) && group.sourceItemId) {
      const itemKey = `${group.source}::${group.sourceItemId}::${primary.gemId}`;
      active = activeByItemKey.get(itemKey) ?? getInactiveLoadoutGrant(itemKey);
    } else {
      active = activeByKey.get(`${group.source}::${primary.gemId}`);
    }
    if (!active) {
      changed = true;
      return [];
    }
    const clampedLevel = Math.min(40, Math.max(1, Number.isFinite(active.level) ? active.level : 20));
    const quality = build.game === 'poe2' ? active.quality : primary.quality;
    if (primary.level === clampedLevel && primary.quality === quality && primary.skillIdAttr === active.skillIdAttr) return [group];
    changed = true;
    return [
      {
        ...group,
        gems: group.gems.map((gem) =>
          gem.instanceId === primary.instanceId ? { ...gem, level: clampedLevel, quality, ...(active.skillIdAttr ? { skillIdAttr: active.skillIdAttr } : {}) } : gem,
        ),
      },
    ];
  });
  if (!changed) return build;
  const nextMain = nextSkills.some((g) => g.id === build.mainSkillGroupId)
    ? build.mainSkillGroupId
    : (nextSkills[0]?.id ?? '');
  const nextSkillSets =
    build.skillSets && build.skillSets.length > 0
      ? build.skillSets.map((setSpec, idx) =>
          idx === Math.max(0, Math.min(build.skillSets!.length - 1, build.activeSkillSetIndex ?? 0))
            ? { ...setSpec, skills: nextSkills, mainSkillGroupId: nextMain }
            : setSpec,
        )
      : build.skillSets;
  return {
    ...build,
    skills: nextSkills,
    mainSkillGroupId: nextMain,
    ...(nextSkillSets ? { skillSets: nextSkillSets } : {}),
  };
}

const virtualTreeGroup = Symbol('virtualTreeGroup');
type VirtualTreeGroup = SkillGroup & { [virtualTreeGroup]: true };

export function isVirtualTreeGroup(group: SkillGroup): boolean {
  return virtualTreeGroup in group;
}

/**
 * Synthesizes virtual default-enabled `SkillGroup[]` for active passive-tree
 * `ExtraSkill` grants (e.g. `#50098 Waking Dream -> Into the Breach`, respecting
 * follow-up selections like `#52395 Lucid Dreaming`) when not yet mounted in `build.skills`.
 */
export function synthesizeUnmountedTreeSkillGroups(build: Build): SkillGroup[] {
  if (build.game !== 'poe2' || isPoe2Pre1Tree(build.tree.treeVersion)) return [];
  const groups = new Map<string, VirtualTreeGroup>();
  const grants = discoverGrantedSkills(build);
  for (const grant of grants) {
    const { sourceNodeId, gem } = grant;
    if (sourceNodeId === undefined || !gem || grant.alreadyLinkedGroupId !== undefined) continue;
    if (manualTreeAlias(build, grant, grants)) continue;
    // Physical ownership survives translated names, slot aliases and repeated setup passes.
    const id = `tree_${sourceNodeId}_${gem.id}`;
    if (groups.has(id)) continue;
    groups.set(id, {
      [virtualTreeGroup]: true,
      id, label: grant.skillNameRaw, enabled: true, source: grant.sourceTag, weaponSets: grant.weaponSets,
      gems: [{
        instanceId: id + '_primary', gemId: gem.id, level: grant.level, quality: 0, enabled: true,
        fromItem: true, skillIdAttr: grant.skillIdAttr,
      }],
    });
  }
  return [...groups.values()];
}
