import { isSlotActiveForWeaponSet } from '@webpob/core';
import type { Build, CalcOffenceOutput, GameId, GemDefinition, GemInstance, Locale, SkillGroup } from '@webpob/core';
import {
  animateGuardianPresetsConflict,
  canonicalizePoe1SpectreIdPreservingVariant,
  findPoe1AnimateGuardianPreset,
  findSpectreCompanionEntry,
  getGemById,
  getPoe1AnimateGuardianPresets,
  getPoe1SupportBuffSpectres,
  getSpectreCompanionCatalog,
  POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS,
  resolveEffectivePoe1AnimateGuardianPresets,
  resolvePoe1SpectreTailKey,
  type Poe1AnimateGuardianPreset,
  type Poe1AnimateGuardianSlot,
  type SpectreCompanionEntry,
  type SpectreCompanionRole,
} from '@webpob/data';
import { enumerateGroupActiveSkills, type RankedSupportRecommendation } from '@webpob/calc';
import { localizeStatLine, localizeText, toSimplifiedZh, uiText } from '@webpob/i18n';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';

function activeSkillRole(def: GemDefinition, gem?: GemInstance): 'utility' | 'damage' | null {
  if (def.category !== 'active') return null;
  const spectreKind = getSpectreSelectorKind(def);
  if (spectreKind) {
    return gem?.skillMinion ? 'damage' : 'utility';
  }
  if (def.isAuraOrBuff) return 'utility';
  const types = [...def.tags, ...(def.skillTypes ?? [])];
  // A curse can be a Spell, and a damaging minion can reserve Spirit.
  if (types.some(t => /^(damage|damageovertime|createsminion)$/i.test(t))) return 'damage';
  if (types.some(t => /^(curse|appliescurse|hex|mark|guard|banner|meta|activeblock|active_blocking)$/i.test(t))) return 'utility';
  if (types.some(t => /^(attack|minion|hit)$/i.test(t))) return 'damage';
  if (types.some(t => /^(buff|persistent|ongoingskill|hasreservation|aura|warcry)$/i.test(t))) return 'utility';
  return types.some(t => /^spell$/i.test(t)) ? 'damage' : null;
}

function onCurrentWeaponSet(build: Build, group: SkillGroup): boolean {
  return isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet));
}

function enumerateAlternativeDamageCandidates(
  build: Build,
  currentSelectedInstanceId?: string,
): Array<{ group: SkillGroup; activeIndex: number }> {
  const candidates: Array<{ group: SkillGroup; activeIndex: number }> = [];
  for (const group of build.skills) {
    if (!group.enabled || !onCurrentWeaponSet(build, group)) continue;
    const isCurrentGroup = group.id === build.mainSkillGroupId;
    const currentIndex = group.mainActiveSkillIndex ?? 1;
    const actives = enumerateGroupActiveSkills(build.game, group, id =>
      getGemById(build.game, id, build.tree.treeVersion));
    for (const [index, entry] of actives.entries()) {
      const activeIndex = index + 1;
      if (isCurrentGroup && (activeIndex === currentIndex || (currentSelectedInstanceId && entry.inst.instanceId === currentSelectedInstanceId))) {
        continue;
      }
      if (activeSkillRole(entry.def, entry.inst) !== 'damage') continue;
      candidates.push({ group, activeIndex });
    }
  }
  return candidates;
}

function effectiveSidebarCandidateDps(offence?: CalcOffenceOutput & { dotDps?: number }): number {
  if (!offence) return 0;
  const total = Number.isFinite(offence.totalDps) ? offence.totalDps : 0;
  const hitAndDot =
    (Number.isFinite(offence.hitDps) ? offence.hitDps : 0) +
    (Number.isFinite(offence.impaleDps ?? 0) ? (offence.impaleDps ?? 0) : 0) +
    (Number.isFinite(offence.igniteDps) ? offence.igniteDps : 0) +
    (Number.isFinite(offence.bleedDps) ? offence.bleedDps : 0) +
    (Number.isFinite(offence.poisonDps) ? offence.poisonDps : 0) +
    (Number.isFinite(offence.dotDps ?? 0) ? (offence.dotDps ?? 0) : 0);
  return Math.max(total, hitAndDot);
}

/** Sidebar render path. Only inspect gem metadata, even for builds with many groups. */
export function findZeroDpsMainSkillSwitchCandidate(
  build: Build,
  offence: CalcOffenceOutput & { dotDps?: number },
): 'utility' | 'inactive-weapon-set' | null {
  if (offence.totalDps !== 0 || offence.hitDps > 0 || (offence.impaleDps ?? 0) > 0 ||
      offence.igniteDps > 0 || offence.bleedDps > 0 || offence.poisonDps > 0 || (offence.dotDps ?? 0) > 0) {
    return null;
  }
  const current = build.skills.find(group => group.id === build.mainSkillGroupId);
  if (!current?.enabled) return null;
  const active = onCurrentWeaponSet(build, current);
  if (active) {
    // Pure auras can be omitted from the calculator's list of selectable effects.
    const gems = current.gems.flatMap(gem => {
      const def = gem.enabled && getGemById(build.game, gem.gemId, build.tree.treeVersion);
      return def && def.category === 'active' ? [{ gem, def }] : [];
    });
    const primary = gems.find(({ gem }) => gem.instanceId === offence.mainSkillGemInstanceId) ??
      gems[Math.max(0, Math.min(gems.length - 1, (current.mainActiveSkillIndex ?? 1) - 1))];
    if (!primary || activeSkillRole(primary.def, primary.gem) !== 'utility') return null;
  }
  if (enumerateAlternativeDamageCandidates(build, offence.mainSkillGemInstanceId).length === 0) return null;
  return active ? 'utility' : 'inactive-weapon-set';
}

/** Unlike the Skills tab's cross-set picker, keep the current weapon set and rank its active effects. */
export async function pickBestDpsSkillForActiveWeaponSet(build: Build, locale: Locale): Promise<Build | null> {
  const candidates = enumerateAlternativeDamageCandidates(build);
  if (candidates.length === 0) return null;
  const batch: Array<{ key: string; build: Build; resultBuild: Build }> = [];
  for (const { group, activeIndex } of candidates) {
    const resultSkills = (group.mainActiveSkillIndex ?? 1) === activeIndex
      ? build.skills
      : build.skills.map(g => g === group ? { ...g, mainActiveSkillIndex: activeIndex } : g);
    const resultBuild: Build = { ...build, mainSkillGroupId: group.id, skills: resultSkills };
    // Pin the candidate group to the active weapon set during scoring only so PoE 2
    // automatic off-set weapon selection cannot inflate DPS using another set's weapon.
    const scoringSkills = build.game === 'poe2'
      ? resultSkills.map(g => g.id === group.id ? { ...g, weaponSets: [build.activeWeaponSet] } : g)
      : resultSkills;
    const scoringBuild: Build = { ...resultBuild, skills: scoringSkills };
    batch.push({ key: String(batch.length), build: scoringBuild, resultBuild });
  }
  const outputs = await calculateBatchInWorker(batch.map(({ key, build: scoringBuild }) => ({ key, build: scoringBuild })), locale);
  let best: Build | null = null;
  let bestDps = 0;
  for (const candidate of batch) {
    const dps = effectiveSidebarCandidateDps(outputs[candidate.key]?.offence as (CalcOffenceOutput & { dotDps?: number }) | undefined);
    if (Number.isFinite(dps) && dps > bestDps) {
      best = candidate.resultBuild;
      bestDps = dps;
    }
  }
  return best;
}

export type SpectreSelectorKind = 'poe1-spectre' | 'poe2-spectre' | 'poe2-companion';

const SPECTRE_COMPANION_NAMESPEC_PREFIX_RE =
  /^(?:companion|spectre|伴侣|伴侶|伙伴|夥伴|盟友|幽魂|灵体|靈體)\s*[：:]/i;

export function getSpectreSelectorKind(def: GemDefinition): SpectreSelectorKind | null {
  if (def.category !== 'active') return null;
  if (def.game === 'poe1' && /^poe1_raisespectre/i.test(def.id)) {
    return 'poe1-spectre';
  }
  if (def.game === 'poe2') {
    if (def.id === 'poe2_summonspectre' || def.id === 'poe2_bindspectre') return 'poe2-spectre';
    if (def.id === 'poe2_tamebeast' || def.id === 'poe2_summonbeast') return 'poe2-companion';
  }
  return null;
}

export function defaultGemLevelForAdd(def: GemDefinition): number {
  if (def.category !== 'support') return 20;
  if (def.game === 'poe2') return 1;
  const tagsLower = def.tags.map((t) => t.toLowerCase());
  if (tagsLower.includes('awakened') || /^Awakened\s+/i.test(def.name.en)) return 5;
  if (tagsLower.includes('exceptional')) return 3;
  return 20;
}

export function applySupportGemAddOrReplace(
  build: Build,
  groupId: string,
  gem: GemDefinition,
  replaceInstanceId?: string,
): Build {
  const level = defaultGemLevelForAdd(gem);
  return {
    ...build,
    skills: build.skills.map((group) => {
      if (group.id !== groupId) return group;
      if (replaceInstanceId && group.gems.some((g) => g.instanceId === replaceInstanceId)) {
        return {
          ...group,
          gems: group.gems.map((g) =>
            g.instanceId === replaceInstanceId
              ? {
                  instanceId: g.instanceId,
                  gemId: gem.id,
                  level,
                  quality: g.quality,
                  enabled: true,
                }
              : g,
          ),
        };
      }
      return {
        ...group,
        gems: [
          ...group.gems,
          {
            instanceId: `g_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            gemId: gem.id,
            level,
            quality: 0,
            enabled: true,
          },
        ],
      };
    }),
  };
}

export interface MergedGemSearchItem {
  gem: GemDefinition;
  recommendation?: RankedSupportRecommendation;
}

/**
 * Merges live worker DPS rankings into a filtered gem catalog slice.
 * When `sortByDps` is enabled, compatible support gems are ordered strictly by descending `dpsDelta`
 * (with unranked/incompatible items ordered after positive/ranked items).
 */
export function mergeAndSortGemsByDps(
  items: readonly GemDefinition[],
  ranked: readonly RankedSupportRecommendation[],
  sortByDps: boolean,
): MergedGemSearchItem[] {
  const recById = new Map<string, RankedSupportRecommendation>();
  for (const r of ranked) {
    recById.set(r.gem.id, r);
  }
  if (!sortByDps) {
    return items.map((gem) => ({ gem, recommendation: recById.get(gem.id) }));
  }

  // Ensure top ranked supports are included even if alphabetical limit=80 truncated them before sorting
  const itemSet = new Set(items.map((g) => g.id));
  const combined: MergedGemSearchItem[] = items.map((gem) => ({
    gem,
    recommendation: recById.get(gem.id),
  }));

  // Only inject missing ranked supports when `items` already contains support candidates
  // (respects active-only category filter or search queries).
  return combined.sort((a, b) => {
    const aHas = a.recommendation !== undefined;
    const bHas = b.recommendation !== undefined;
    if (aHas && bHas) {
      if (b.recommendation!.dpsDelta !== a.recommendation!.dpsDelta) {
        return b.recommendation!.dpsDelta - a.recommendation!.dpsDelta;
      }
    }
    if (aHas !== bHas) return aHas ? -1 : 1;
    // Keep original search score order for non-ranked items
    const aIdx = itemSet.has(a.gem.id) ? items.indexOf(a.gem) : 9999;
    const bIdx = itemSet.has(b.gem.id) ? items.indexOf(b.gem) : 9999;
    return aIdx - bIdx;
  });
}

/** Resolves the active Spectre or Companion for a `GemInstance` (including PoE 1 `<Spectre>` bank fallback). */
export function resolveSelectedSpectreOrCompanion(
  build: Build,
  gemInst: GemInstance,
): { rawId: string | undefined; entry: SpectreCompanionEntry | undefined } {
  const directRaw =
    gemInst.skillMinion && !/^(?:none|nil)$/i.test(gemInst.skillMinion.trim())
      ? gemInst.skillMinion.trim()
      : undefined;
  if (directRaw) {
    return {
      rawId: directRaw,
      entry: findSpectreCompanionEntry(build.game, directRaw, gemInst.nameSpec),
    };
  }
  if (gemInst.nameSpec && SPECTRE_COMPANION_NAMESPEC_PREFIX_RE.test(gemInst.nameSpec)) {
    const byName = findSpectreCompanionEntry(build.game, undefined, gemInst.nameSpec);
    if (byName) return { rawId: byName.id, entry: byName };
  }
  if (build.game === 'poe1' && /^poe1_raisespectre/i.test(gemInst.gemId)) {
    const rawSpectreIds = build.config.rawInputs?.spectreIds;
    if (typeof rawSpectreIds === 'string' && rawSpectreIds.trim()) {
      const bank = rawSpectreIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const rsGems = build.skills
        .filter((g) => g.enabled)
        .flatMap((g) => g.gems.filter((gm) => gm.enabled && /^poe1_raisespectre/i.test(gm.gemId)));
      const idx = rsGems.findIndex((gm) => gm.instanceId === gemInst.instanceId);
      const fallbackId = bank[idx >= 0 ? idx : 0];
      if (fallbackId) {
        return {
          rawId: fallbackId,
          entry: findSpectreCompanionEntry('poe1', fallbackId),
        };
      }
    }
  }
  return { rawId: undefined, entry: undefined };
}

/**
 * Pure `Build -> Build` updater setting or clearing a Spectre / Beast Companion on a gem instance.
 * Preserves PoB1 `<Spectre id="..."/>` (`rawInputs.spectreIds`) and PoB2 `nameSpec` + `skillMinion` XML parity.
 */
export function applySpectreOrCompanionSelection(
  build: Build,
  groupId: string,
  instanceId: string,
  monsterId: string | null,
): Build {
  const cleanId = monsterId?.trim() || undefined;
  const entry = cleanId ? findSpectreCompanionEntry(build.game, cleanId) : undefined;
  const canonicalId = entry?.id ?? cleanId;
  const baseEnName = entry?.name.en.replace(/\s*\([^)]*\)\s*$/, '').trim();

  const nextSkills = build.skills.map((group) => {
    if (group.id !== groupId) return group;
    const beforeActives =
      build.game === 'poe2'
        ? enumerateGroupActiveSkills('poe2', group, (id) => getGemById('poe2', id))
        : [];
    const prevSelected =
      beforeActives.length > 0
        ? beforeActives[
            Math.max(0, Math.min(beforeActives.length - 1, (group.mainActiveSkillIndex ?? 1) - 1))
          ]
        : undefined;
    const nextGems = group.gems.map((gm) => {
      if (gm.instanceId !== instanceId) return gm;
      const nextGem: GemInstance = { ...gm };
      if (!canonicalId) {
        delete nextGem.skillMinion;
        if (build.game === 'poe2') {
          delete nextGem.skillMinionSkill;
          delete nextGem.skillMinionSkillCalcs;
          delete nextGem.skillIdAttr;
          delete nextGem.nameSpec;
          if (nextGem.gemId === 'poe2_summonbeast') {
            nextGem.gemId = 'poe2_tamebeast';
          } else if (nextGem.gemId === 'poe2_summonspectre') {
            nextGem.gemId = 'poe2_bindspectre';
          }
        } else if (nextGem.nameSpec && SPECTRE_COMPANION_NAMESPEC_PREFIX_RE.test(nextGem.nameSpec)) {
          delete nextGem.nameSpec;
        }
        return nextGem;
      }
      const prevRaw = gm.skillMinion?.trim();
      const prevResolvedId =
        prevRaw || gm.nameSpec?.trim()
          ? (findSpectreCompanionEntry(build.game, prevRaw, gm.nameSpec)?.id ?? prevRaw)
          : undefined;
      const monsterChanged =
        !prevResolvedId || prevResolvedId.toLowerCase() !== canonicalId.toLowerCase();
      nextGem.skillMinion = canonicalId;
      if (build.game === 'poe2' && monsterChanged) {
        delete nextGem.skillMinionSkill;
        delete nextGem.skillMinionSkillCalcs;
      }
      if ((gm.gemId === 'poe2_summonspectre' || gm.gemId === 'poe2_bindspectre') && baseEnName) {
        nextGem.nameSpec = `Spectre: ${baseEnName}`;
      } else if ((gm.gemId === 'poe2_summonbeast' || gm.gemId === 'poe2_tamebeast') && baseEnName) {
        nextGem.nameSpec = `Companion: ${baseEnName}`;
      }
      return nextGem;
    });
    const nextGroup = { ...group, gems: nextGems };
    if (build.game === 'poe2') {
      const afterActives = enumerateGroupActiveSkills('poe2', nextGroup, (id) =>
        getGemById('poe2', id),
      );
      if (afterActives.length === 0) {
        delete nextGroup.mainActiveSkillIndex;
      } else if (prevSelected) {
        const remappedIdx = afterActives.findIndex(
          (a) =>
            a.inst.instanceId === prevSelected.inst.instanceId &&
            (a.def.id === prevSelected.def.id || a.inst.instanceId === instanceId),
        );
        if (remappedIdx > 0) {
          nextGroup.mainActiveSkillIndex = remappedIdx + 1;
        } else if (remappedIdx === 0 || prevSelected.inst.instanceId === instanceId) {
          delete nextGroup.mainActiveSkillIndex;
        } else if (
          nextGroup.mainActiveSkillIndex !== undefined &&
          nextGroup.mainActiveSkillIndex > afterActives.length
        ) {
          if (afterActives.length === 1) {
            delete nextGroup.mainActiveSkillIndex;
          } else {
            nextGroup.mainActiveSkillIndex = afterActives.length;
          }
        }
      }
    }
    return nextGroup;
  });

  if (build.game !== 'poe1') {
    return { ...build, skills: nextSkills };
  }

  // Keep PoE 1 `rawInputs.spectreIds` synced with active Raise Spectre gems for `<Build><Spectre id="..."/></Build>`
  const existingBank =
    typeof build.config.rawInputs?.spectreIds === 'string'
      ? build.config.rawInputs.spectreIds
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const activeSelectedIds: string[] = [];
  for (const grp of nextSkills) {
    for (const gm of grp.gems) {
      if (!/^poe1_raisespectre/i.test(gm.gemId)) continue;
      if (gm.skillMinion && !activeSelectedIds.includes(gm.skillMinion)) {
        activeSelectedIds.push(gm.skillMinion);
      }
    }
  }
  for (const oldId of existingBank) {
    // Retain extra bank spectres unless we explicitly cleared the sole Raise Spectre gem
    if (canonicalId && !activeSelectedIds.includes(oldId)) {
      activeSelectedIds.push(oldId);
    }
  }
  const nextRawInputs = { ...(build.config.rawInputs ?? {}) };
  if (activeSelectedIds.length > 0) {
    nextRawInputs.spectreIds = activeSelectedIds.join(',');
  } else {
    delete nextRawInputs.spectreIds;
  }
  if (canonicalId && typeof nextRawInputs.disabledSpectreBuffs === 'string') {
    const canonTail = resolvePoe1SpectreTailKey(canonicalId);
    const remainingDisabled = nextRawInputs.disabledSpectreBuffs
      .split(',')
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        return resolvePoe1SpectreTailKey(s) !== canonTail;
      });
    if (remainingDisabled.length > 0) {
      nextRawInputs.disabledSpectreBuffs = remainingDisabled.join(',');
    } else {
      delete nextRawInputs.disabledSpectreBuffs;
    }
  }

  return {
    ...build,
    skills: nextSkills,
    config: {
      ...build.config,
      rawInputs: nextRawInputs,
    },
  };
}

/**
 * Pure `Build -> Build` updater setting the 1-based `skillMinionSkill` index on a Spectre / Companion gem.
 */
export function applySpectreOrCompanionSkillSelection(
  build: Build,
  groupId: string,
  instanceId: string,
  skillIndex: number,
): Build {
  const normalized = Number.isFinite(skillIndex) ? Math.floor(skillIndex) : 0;
  return {
    ...build,
    skills: build.skills.map((group) => {
      if (group.id !== groupId) return group;
      return {
        ...group,
        gems: group.gems.map((gm) => {
          if (gm.instanceId !== instanceId) return gm;
          const nextGem: GemInstance = { ...gm };
          if (normalized >= 1) {
            nextGem.skillMinionSkill = normalized;
          } else {
            delete nextGem.skillMinionSkill;
          }
          return nextGem;
        }),
      };
    }),
  };
}

function parseCsvSpectreIds(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function canonicalizePoe1SpectreId(sid: string): string {
  return canonicalizePoe1SpectreIdPreservingVariant(sid);
}

function poe1SpectreTailKey(sid: string): string {
  return resolvePoe1SpectreTailKey(sid);
}

export function hasRaiseSpectreGem(build: Build): { hasAny: boolean; hasEnabled: boolean } {
  if (build.game !== 'poe1') return { hasAny: false, hasEnabled: false };
  let hasAny = false;
  let hasEnabled = false;
  for (const grp of build.skills) {
    const slotActive =
      isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game);
    for (const gm of grp.gems) {
      if (!/^poe1_raisespectre/i.test(gm.gemId)) continue;
      hasAny = true;
      if (grp.enabled && gm.enabled && slotActive) {
        hasEnabled = true;
      }
    }
  }
  return { hasAny, hasEnabled };
}

export interface Poe1SpectreBuffStateSummary {
  masterEnabled: boolean;
  /** Canonical Spectre IDs currently active (toggled ON and not muted). */
  enabledIds: string[];
  /** Canonical Spectre IDs implicitly attached to a Raise Spectre gem / bank but explicitly switched OFF. */
  mutedIds: string[];
  /** Canonical Spectre IDs implied by `gem.skillMinion` or `<Build><Spectre>` bank. */
  implicitIds: string[];
}

/**
 * Computes the effective independent per-Spectre buff toggle states for a PoE 1 build,
 * mirroring `reservationRuntime.ts` resolution order (`gem.skillMinion`, `spectreIds` bank,
 * `activeSpectreBuffs`, and `disabledSpectreBuffs`).
 */
export function getEffectivePoe1SpectreBuffStates(build: Build): Poe1SpectreBuffStateSummary {
  if (build.game !== 'poe1') {
    return { masterEnabled: true, enabledIds: [], mutedIds: [], implicitIds: [] };
  }
  const masterEnabled = build.config.rawInputs?.raiseSpectreEnableBuffs !== false;
  const bankIds = parseCsvSpectreIds(build.config.rawInputs?.spectreIds);
  const explicitActiveIds = parseCsvSpectreIds(build.config.rawInputs?.activeSpectreBuffs).map(
    canonicalizePoe1SpectreId,
  );
  const disabledKeys = new Set(
    parseCsvSpectreIds(build.config.rawInputs?.disabledSpectreBuffs).map(poe1SpectreTailKey),
  );

  const implicitIds: string[] = [];
  const seenImplicit = new Set<string>();
  let bankCursor = 0;
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    if (
      !isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)
    ) {
      continue;
    }
    for (const gm of grp.gems) {
      if (!gm.enabled || !/^poe1_raisespectre/i.test(gm.gemId)) continue;
      const direct =
        gm.skillMinion && !/^(?:none|nil)$/i.test(gm.skillMinion.trim())
          ? gm.skillMinion.trim()
          : undefined;
      const picked = direct ?? (bankCursor < bankIds.length ? bankIds[bankCursor++] : undefined);
      if (!picked) continue;
      const canon = canonicalizePoe1SpectreId(picked);
      const key = poe1SpectreTailKey(canon);
      if (key && !seenImplicit.has(key)) {
        seenImplicit.add(key);
        implicitIds.push(canon);
      }
    }
  }

  const enabledIds: string[] = [];
  const mutedIds: string[] = [];
  const seenEnabled = new Set<string>();
  const seenMuted = new Set<string>();

  for (const cid of implicitIds) {
    const key = poe1SpectreTailKey(cid);
    if (!key) continue;
    if (disabledKeys.has(key)) {
      if (!seenMuted.has(key)) {
        seenMuted.add(key);
        mutedIds.push(cid);
      }
    } else if (!seenEnabled.has(key)) {
      seenEnabled.add(key);
      enabledIds.push(cid);
    }
  }
  for (const cid of explicitActiveIds) {
    const key = poe1SpectreTailKey(cid);
    if (!key || disabledKeys.has(key) || seenEnabled.has(key)) continue;
    seenEnabled.add(key);
    enabledIds.push(cid);
  }

  return { masterEnabled, enabledIds, mutedIds, implicitIds };
}

/**
 * Pure `Build -> Build` updater that independently switches a single PoE 1 Support Spectre's buff ON or OFF.
 * Allows activating multiple distinct support Spectres simultaneously even with a single `Raise Spectre` gem,
 * and allows muting an imported gem/bank Spectre without deleting the skill gem.
 */
export function togglePoe1SupportSpectreBuff(
  build: Build,
  monsterId: string,
  enabled: boolean,
): Build {
  if (build.game !== 'poe1') return build;
  const canonicalId = canonicalizePoe1SpectreId(monsterId);
  const targetKey = poe1SpectreTailKey(canonicalId);
  if (!targetKey) return build;

  const nextRawInputs = { ...(build.config.rawInputs ?? {}) };
  const currentActive = parseCsvSpectreIds(nextRawInputs.activeSpectreBuffs).map(canonicalizePoe1SpectreId);
  const currentDisabled = parseCsvSpectreIds(nextRawInputs.disabledSpectreBuffs).map(canonicalizePoe1SpectreId);
  const implicitKeys = new Set(
    getEffectivePoe1SpectreBuffStates(build).implicitIds.map(poe1SpectreTailKey),
  );
  const boundGemKeys = new Set<string>();
  for (const grp of build.skills) {
    for (const gm of grp.gems) {
      if (!/^poe1_raisespectre/i.test(gm.gemId)) continue;
      if (gm.skillMinion && !/^(?:none|nil)$/i.test(gm.skillMinion.trim())) {
        boundGemKeys.add(poe1SpectreTailKey(gm.skillMinion));
      }
    }
  }

  if (enabled) {
    const nextDisabled = currentDisabled.filter((s) => poe1SpectreTailKey(s) !== targetKey);
    const nextActive = currentActive.some((s) => poe1SpectreTailKey(s) === targetKey)
      ? currentActive
      : [...currentActive, canonicalId];
    nextRawInputs.activeSpectreBuffs = nextActive.join(',');
    if (nextDisabled.length > 0) {
      nextRawInputs.disabledSpectreBuffs = nextDisabled.join(',');
    } else {
      delete nextRawInputs.disabledSpectreBuffs;
    }
    if (nextRawInputs.raiseSpectreEnableBuffs === false) {
      delete nextRawInputs.raiseSpectreEnableBuffs;
    }
  } else {
    const nextActive = currentActive.filter((s) => poe1SpectreTailKey(s) !== targetKey);
    if (nextActive.length > 0) {
      nextRawInputs.activeSpectreBuffs = nextActive.join(',');
    } else {
      delete nextRawInputs.activeSpectreBuffs;
    }

    // Preserve `spectreIds` bank order untouched so muting one bank entry never shifts `bankCursor`
    // and implicitly activates the next bank Spectre. Record any gem- or bank-implicit Spectre in
    // `disabledSpectreBuffs` so its buff switches OFF cleanly and independently.
    if (boundGemKeys.has(targetKey) || implicitKeys.has(targetKey)) {
      const nextDisabled = currentDisabled.some((s) => poe1SpectreTailKey(s) === targetKey)
        ? currentDisabled
        : [...currentDisabled, canonicalId];
      nextRawInputs.disabledSpectreBuffs = nextDisabled.join(',');
    }
  }

  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: nextRawInputs,
    },
  };
}

export function setPoe1SpectreBuffsMasterEnabled(build: Build, enabled: boolean): Build {
  if (build.game !== 'poe1') return build;
  const nextRawInputs = { ...(build.config.rawInputs ?? {}) };
  if (enabled) {
    delete nextRawInputs.raiseSpectreEnableBuffs;
  } else {
    nextRawInputs.raiseSpectreEnableBuffs = false;
  }
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: nextRawInputs,
    },
  };
}

export function hasAnimateGuardianGem(build: Build): { hasAny: boolean; hasEnabled: boolean } {
  if (build.game !== 'poe1') return { hasAny: false, hasEnabled: false };
  let hasAny = false;
  let hasEnabled = false;
  for (const grp of build.skills) {
    const slotActive =
      isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game);
    for (const gm of grp.gems) {
      if (!/^poe1_animateguardian/i.test(gm.gemId)) continue;
      hasAny = true;
      if (grp.enabled && gm.enabled && slotActive) {
        hasEnabled = true;
      }
    }
  }
  return { hasAny, hasEnabled };
}

export interface Poe1AnimateGuardianStateSummary {
  masterEnabled: boolean;
  /** All selected quick-toggle AG preset IDs from `rawInputs.activeAnimateGuardianItems`. */
  activePresetIds: string[];
  /** Selected preset IDs that actually apply in calculation (not overridden by a bound ItemSet slot or conflict). */
  effectivePresetIds: string[];
  /** Selected preset IDs currently ignored by calculation because their physical slot is occupied in the bound ItemSet. */
  overriddenPresetIds: string[];
  /** Physical AG slots occupied by the bound `<ItemSet>`. */
  occupiedBoundSlots: Poe1AnimateGuardianSlot[];
  /** Distinct bound PoB `<ItemSet>` ID (only when different from the player's active ItemSet). */
  boundItemSetId?: string;
  boundItemSetTitle?: string;
  /** Item names found in the 6 AG slots of the bound ItemSet. */
  boundItemNames: string[];
  /** Candidate alternative ItemSets that can be bound to Animate Guardian (excluding player's active set). */
  availableAltItemSets: Array<{ id: string; title: string; itemCount: number }>;
}

export function getEffectivePoe1AnimateGuardianState(build: Build): Poe1AnimateGuardianStateSummary {
  if (build.game !== 'poe1') {
    return {
      masterEnabled: true,
      activePresetIds: [],
      effectivePresetIds: [],
      overriddenPresetIds: [],
      occupiedBoundSlots: [],
      boundItemNames: [],
      availableAltItemSets: [],
    };
  }
  const masterEnabled = build.config.rawInputs?.animateGuardianEnableBuffs !== false;
  const resolved = resolveEffectivePoe1AnimateGuardianPresets(build);
  const activePlayerSetId = build.itemSets?.[build.activeItemSetIndex ?? 0]?.id;
  const availableAltItemSets = (build.itemSets ?? [])
    .filter((s) => s.id !== activePlayerSetId)
    .map((s) => ({
      id: s.id,
      title: s.title || `Item Set ${s.id}`,
      itemCount: POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS.filter((slot) =>
        Boolean(s.equipped[slot] && build.items[s.equipped[slot]!]),
      ).length,
    }));

  return {
    masterEnabled,
    activePresetIds: resolved.selectedPresetIds,
    effectivePresetIds: resolved.effectivePresetIds,
    overriddenPresetIds: resolved.overriddenPresetIds,
    occupiedBoundSlots: [...resolved.occupiedSlots],
    boundItemSetId: resolved.boundItemSet?.id,
    boundItemSetTitle: resolved.boundItemSet
      ? resolved.boundItemSet.title || `Item Set ${resolved.boundItemSet.id}`
      : undefined,
    boundItemNames: resolved.boundItemNames,
    availableAltItemSets,
  };
}

/**
 * Pure `Build -> Build` updater toggling a single PoE 1 Animate Guardian equipment preset ON or OFF.
 * Automatically replaces any physically conflicting preset (same slot/exclusive group, or Unique gloves
 * such as Asenath's Gentle Touch vs Eldritch Exposure implicits) while allowing compatible Eldritch glove
 * debuff + exposure presets to coexist cleanly.
 */
export function togglePoe1AnimateGuardianPreset(
  build: Build,
  presetId: string,
  enabled: boolean,
): Build {
  if (build.game !== 'poe1') return build;
  const target = findPoe1AnimateGuardianPreset(presetId);
  if (!target) return build;

  const nextRawInputs = { ...(build.config.rawInputs ?? {}) };
  const currentIds = parseCsvSpectreIds(nextRawInputs.activeAnimateGuardianItems).filter((id) =>
    Boolean(findPoe1AnimateGuardianPreset(id)),
  );

  let nextIds: string[];
  if (enabled) {
    nextIds = currentIds.filter((id) => {
      const p = findPoe1AnimateGuardianPreset(id);
      return p && !animateGuardianPresetsConflict(p, target);
    });
    nextIds.push(target.id);
    if (nextRawInputs.animateGuardianEnableBuffs === false) {
      delete nextRawInputs.animateGuardianEnableBuffs;
    }
  } else {
    nextIds = currentIds.filter((id) => id.toLowerCase() !== target.id.toLowerCase());
  }

  if (nextIds.length > 0) {
    nextRawInputs.activeAnimateGuardianItems = nextIds.join(',');
  } else {
    delete nextRawInputs.activeAnimateGuardianItems;
  }

  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: nextRawInputs,
    },
  };
}

export function setPoe1AnimateGuardianMasterEnabled(build: Build, enabled: boolean): Build {
  if (build.game !== 'poe1') return build;
  const nextRawInputs = { ...(build.config.rawInputs ?? {}) };
  if (enabled) {
    delete nextRawInputs.animateGuardianEnableBuffs;
  } else {
    nextRawInputs.animateGuardianEnableBuffs = false;
  }
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: nextRawInputs,
    },
  };
}

export function setPoe1AnimateGuardianItemSet(build: Build, itemSetId: string | null): Build {
  if (build.game !== 'poe1') return build;
  const cleanId = itemSetId?.trim() || undefined;
  return {
    ...build,
    skills: build.skills.map((grp) => ({
      ...grp,
      gems: grp.gems.map((gm) => {
        if (!/^poe1_animateguardian/i.test(gm.gemId)) return gm;
        const nextGem: GemInstance = { ...gm };
        if (cleanId) {
          nextGem.skillMinionItemSet = cleanId;
        } else {
          delete nextGem.skillMinionItemSet;
        }
        return nextGem;
      }),
    })),
  };
}

export function searchPoe1AnimateGuardianPresets(
  query: string,
  slotFilter: 'all' | Poe1AnimateGuardianSlot = 'all',
  locale: Locale = 'zh-CN',
): Poe1AnimateGuardianPreset[] {
  const catalog = getPoe1AnimateGuardianPresets();
  const raw = query.trim().toLowerCase();
  const simplifiedQuery = raw ? toSimplifiedZh(raw) : '';
  const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
  return catalog
    .filter((entry) => {
      if (slotFilter !== 'all' && entry.slot !== slotFilter) return false;
      if (tokens.length === 0) return true;
      const haystack = [
        entry.id,
        entry.canonicalItemName ?? '',
        entry.name.en,
        entry.name.zh,
        entry.name.zhTw ?? '',
        entry.summary.en,
        entry.summary.zh,
        entry.summary.zhTw ?? '',
        ...entry.searchKeywords,
      ]
        .join(' ')
        .toLowerCase();
      const simplifiedHaystack = toSimplifiedZh(haystack);
      return tokens.every((tok) => {
        const sTok = toSimplifiedZh(tok);
        return (
          haystack.includes(tok) ||
          simplifiedHaystack.includes(sTok) ||
          (simplifiedQuery && simplifiedHaystack.includes(simplifiedQuery))
        );
      });
    })
    .sort((a, b) => {
      if (!raw) return 0;
      const aName = localizeText(a.name, locale).toLowerCase();
      const bName = localizeText(b.name, locale).toLowerCase();
      const aPrefix = aName.startsWith(raw) || a.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
      const bPrefix = bName.startsWith(raw) || b.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
      return aPrefix - bPrefix;
    });
}

/** Searches PoE 1 buff-granting Support Spectres for the independent toggle picker. */
export function searchPoe1SupportBuffSpectres(
  query: string,
  locale: Locale = 'zh-CN',
): SpectreCompanionEntry[] {
  const catalog = getPoe1SupportBuffSpectres();
  const raw = query.trim().toLowerCase();
  if (!raw) return [...catalog];
  const simplifiedQuery = toSimplifiedZh(raw);
  const tokens = raw.split(/\s+/).filter(Boolean);
  return catalog
    .filter((entry) => {
      const haystack = [
        entry.id,
        entry.name.en,
        entry.name.zh,
        entry.name.zhTw ?? '',
        entry.summary.en,
        entry.summary.zh,
        entry.summary.zhTw ?? '',
        ...(entry.aliases ?? []),
        ...entry.searchKeywords,
      ]
        .join(' ')
        .toLowerCase();
      const simplifiedHaystack = toSimplifiedZh(haystack);
      return tokens.every((tok) => {
        const sTok = toSimplifiedZh(tok);
        return (
          haystack.includes(tok) ||
          simplifiedHaystack.includes(sTok) ||
          (simplifiedQuery && simplifiedHaystack.includes(simplifiedQuery))
        );
      });
    })
    .sort((a, b) => {
      const aName = localizeText(a.name, locale).toLowerCase();
      const bName = localizeText(b.name, locale).toLowerCase();
      const aPrefix = aName.startsWith(raw) || a.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
      const bPrefix = bName.startsWith(raw) || b.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
      return aPrefix - bPrefix;
    });
}

export function searchSpectreCompanionCatalog(
  game: GameId,
  query: string,
  roleFilter: 'all' | SpectreCompanionRole = 'all',
  locale: Locale = 'zh-CN',
): SpectreCompanionEntry[] {
  const catalog = getSpectreCompanionCatalog(game);
  const raw = query.trim().toLowerCase();
  const simplifiedQuery = raw ? toSimplifiedZh(raw) : '';
  const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];

  const filtered = catalog.filter((entry) => {
    if (roleFilter !== 'all' && entry.role !== roleFilter) return false;
    if (tokens.length === 0) return true;
    const haystack = [
      entry.id,
      entry.name.en,
      entry.name.zh,
      entry.name.zhTw ?? '',
      entry.summary.en,
      entry.summary.zh,
      entry.summary.zhTw ?? '',
      ...(entry.aliases ?? []),
      ...entry.searchKeywords,
    ]
      .join(' ')
      .toLowerCase();
    const simplifiedHaystack = toSimplifiedZh(haystack);
    return tokens.every((tok) => {
      const sTok = toSimplifiedZh(tok);
      return haystack.includes(tok) || simplifiedHaystack.includes(sTok) || (simplifiedQuery && simplifiedHaystack.includes(simplifiedQuery));
    });
  });

  // Preserve curated meta priority order when query is empty; otherwise sort exact/prefix name matches first
  if (!raw) return [...filtered];
  return [...filtered].sort((a, b) => {
    const aName = localizeText(a.name, locale).toLowerCase();
    const bName = localizeText(b.name, locale).toLowerCase();
    const aPrefix = aName.startsWith(raw) || a.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
    const bPrefix = bName.startsWith(raw) || b.name.en.toLowerCase().startsWith(raw) ? 0 : 1;
    return aPrefix - bPrefix;
  });
}

const GEM_TAG_ZH_LABELS: Readonly<Record<string, [zhCn: string, zhTw: string]>> = {
  active_blocking: ['主动格挡', '主動格擋'],
  ammunition: ['弹药', '彈藥'],
  bone: ['骸骨', '骨'],
  command: ['号令', '號令'],
  conditional: ['条件', '條件'],
  detonator: ['引爆', '引爆器'],
  dexterity: ['敏捷', '敏捷'],
  fragment: ['碎片', '碎片'],
  grants_active_skill: ['赋予技能', '賦予技能'],
  hazard: ['危害', '危險'],
  intelligence: ['智慧', '智慧'],
  lineage: ['血脉', '族裔'],
  merging: ['融合', '融合'],
  pack: ['兽群', '巢群'],
  payoff: ['终结', '遣散'],
  plant: ['植物', '植物'],
  remnant: ['痕迹', '痕跡'],
  repeatable: ['可重复', '可重複'],
  stages: ['叠层', '獲得疊層'],
  storm: ['风暴', '風暴'],
  strength: ['力量', '力量'],
  support: ['辅助', '輔助'],
  sustained: ['持续性', '持續性'],
  sword: ['剑', '劍'],
  undead: ['亡灵', '不死族'],
  wind: ['疾风', '疾風'],
  wolf: ['狼人', '狼人'],
  bear: ['熊', '熊'],
  wyvern: ['飞龙', '飛龍'],
  shapeshift: ['变形', '變形'],
  invocation: ['祈愿', '祈願'],
  spell: ['法术', '法術'],
  attack: ['攻击', '攻擊'],
  projectile: ['投射物', '投射物'],
  fire: ['火焰', '火焰'],
  cold: ['冰霜', '冰冷'],
  low_max_level: ['等级上限较低', '等級上限較低'],
  golem: ['魔像', '魔像'],
  blink: ['闪现', '閃現'],
  blessing: ['祝福', '祝福'],
  pact: ['契约', '契約'],
  random_element: ['随机元素', '隨機元素'],
  lightning: ['闪电', '閃電'],
  chaos: ['混沌', '混沌'],
  physical: ['物理', '物理'],
  minion: ['召唤', '召喚'],
  totem: ['图腾', '圖騰'],
  aura: ['光环', '光環'],
  curse: ['诅咒', '詛咒'],
  hex: ['魔蛊', '咒術'],
  mark: ['印记', '印記'],
  melee: ['近战', '近戰'],
  bow: ['弓', '弓'],
  wand: ['法杖', '法杖'],
  area: ['范围', '範圍'],
  aoe: ['范围', '範圍'],
  duration: ['持续时间', '持續時間'],
  channelling: ['吟唱', '持續吟唱'],
  trigger: ['触发', '觸發'],
  meta: ['元技能', '元技能'],
  movement: ['位移', '位移'],
  travel: ['行进', '行進'],
  warcry: ['战吼', '戰吼'],
  critical: ['暴击', '暴擊'],
  trap: ['陷阱', '陷阱'],
  mine: ['地雷', '地雷'],
  brand: ['烙印', '烙印'],
  herald: ['捷', '捷'],
  guard: ['守卫', '護體'],
  slam: ['猛击', '重擊'],
  strike: ['打击', '打擊'],
  chaining: ['连锁', '連鎖'],
  awakened: ['强辅', '覺醒'],
  exceptional: ['卓越', '卓越'],
  vaal: ['瓦尔', '瓦爾'],
  companion: ['伙伴', '盟友'],
  persistent: ['常驻', '持續'],
  spirit: ['精魂', '精魂'],
  grenade: ['榴弹', '擲彈'],
  buff: ['增益', '增益'],
  arcane: ['奥术', '秘能'],
  orb: ['法球', '法球'],
  nova: ['新星', '新星'],
  link: ['链接', '連結'],
  stance: ['姿态', '姿態'],
  banner: ['战旗', '戰旗'],
  retaliation: ['反击', '反擊'],
};

export function localizeGemTag(tag: string, locale: Locale): string {
  if (locale === 'en') {
    switch (tag.toLowerCase()) {
      case 'active_blocking': return 'Active Blocking';
      case 'grants_active_skill': return 'Grants Active Skill';
      case 'low_max_level': return 'Low maximum level';
      case 'random_element': return 'Random element';
      case 'golem': case 'blink': case 'blessing': case 'pact':
        return tag.charAt(0).toUpperCase() + tag.slice(1);
      default: return tag.includes('_') ? tag.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') : tag;
    }
  }
  const pair = GEM_TAG_ZH_LABELS[tag.trim().toLowerCase()];
  if (pair) return locale === 'zh-TW' ? pair[1] : pair[0];
  return uiText(locale, '技能', tag, '技能');
}

export const importedSpectreName = { en: 'Imported Spectre', zh: '已导入的灵体', zhTw: '已匯入的幽魂' };

// Some PoE 1 gems supply only the short, unprefixed mechanic in the catalog.
export function localizeGemStatLine(line: string, locale: Locale, game: GameId): string {
  const text = localizeStatLine(line, locale, game);
  if (game !== 'poe1' || locale === 'en' || /[\u3400-\u9fff]/.test(text)) return text;
  const tw = locale === 'zh-TW';
  const chains = /^Chains \+(\d+) times?$/i.exec(text);
  if (chains) return tw ? `連鎖 +${chains[1]} 次` : `连锁 +${chains[1]} 次`;
  const repeats = /^Repeats (\d+) additional times?$/i.exec(text);
  if (repeats) return tw ? `額外重複 ${repeats[1]} 次` : `额外重复 ${repeats[1]} 次`;
  const repeatDamage = /^(\d+)% more Damage on (First|Second|Third) Repeat$/i.exec(text);
  if (repeatDamage) {
    const index = ['first', 'second', 'third'].indexOf(repeatDamage[2]!.toLowerCase()) + 1;
    return tw ? `第 ${index} 次重複造成 ${repeatDamage[1]}% 更多傷害` : `第 ${index} 次重复时伤害总增 ${repeatDamage[1]}%`;
  }
  const curse = /^Cursed enemies take (\d+)% increased Physical Damage$/i.exec(text);
  if (curse) return tw ? `被詛咒的敵人承受的物理傷害增加 ${curse[1]}%` : `被诅咒的敌人受到的物理伤害提高 ${curse[1]}%`;
  const damage = /^(\d+)% (more|less) (Maximum|Minimum|Minion) Damage$/.exec(text);
  if (damage) {
    const kind = damage[3] === 'Maximum' ? '最大' : damage[3] === 'Minimum' ? '最小' : tw ? '召喚物' : '召唤生物';
    return tw ? `${damage[1]}% ${damage[2] === 'more' ? '更多' : '更少'}${kind}傷害` : `${kind}伤害${damage[2] === 'more' ? '总增' : '总降'} ${damage[1]}%`;
  }
  const disabled = /^Deal no (Fire|Cold|Lightning|Chaos) Damage$/.exec(text);
  if (disabled) {
    const kind = { Fire: '火焰', Cold: tw ? '冰冷' : '冰霜', Lightning: tw ? '閃電' : '闪电', Chaos: '混沌' }[disabled[1]!];
    return tw ? `無法造成${kind}傷害` : `无法造成${kind}伤害`;
  }
  const projectiles = /^Fires (\d+) additional Projectiles?$/i.exec(text);
  if (projectiles) return tw ? `額外發射 ${projectiles[1]} 個投射物` : `额外发射 ${projectiles[1]} 个投射物`;
  if (text === 'Projectiles Fork') return '投射物分裂';
  return text;
}

export function getLocalizedGemStatLines(gem: GemDefinition, locale: Locale, game: GameId = gem.game): string[] {
  if (locale === 'en') return gem.stats.map(line => localizeStatLine(line, locale, game));
  // Keep indices intact when a pack has holes or repeats the English source.
  const lines = gem.stats.map((line, index) => {
    const tw = locale === 'zh-TW' && gem.statsZhTw?.[index];
    const cn = gem.statsZh?.[index];
    if (tw && /[\u3400-\u9fff]/.test(tw)) return localizeStatLine(tw, locale, game);
    if (cn && /[\u3400-\u9fff]/.test(cn)) return localizeStatLine(cn, locale, game);
    return localizeGemStatLine(line, locale, game);
  });
  return [...new Set(lines.filter(Boolean))];
}
