import { getWeaponSetForSlot, type Build, type CalcOutput, type GameId, type GemDefinition, type LocalizedText, type SkillGroup, type WeaponSetId } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { hasPoe2AdditionalWeaponSet } from './poe2/weaponSets.js';

export interface BestDpsSkillSelection {
  mainSkillGroupId: string;
  activeWeaponSet: WeaponSetId;
  totalDps: number;
  skillName: LocalizedText;
  changed: boolean;
  output: CalcOutput;
}

const UTILITY_SKILL_TAG_RE =
  /^(?:aura|curse|hex|mark|guard|warcry|meta|herald|banner|blasphemy|persistent|stance|offering|link)$/i;

const UTILITY_SKILL_NAME_RE =
  /^(?:sigil of power|frost shield|arcane cloak|molten shell|steelskin|immortal call|bone armour|blink|dash|withering step|phase run|blood rage|berserk|convocation|desecrate|unearth|bastion of virtue|wind dancer|ghost dance|combat frenzy|charge infusion|grim feast|alchemist's boon|barrage|blasphemy|cast on .+|cast when .+|herald of .+|.+ mark|.+ banner|.+ warcry)$/i;

const MOVEMENT_FALLBACK_NAME_RE =
  /^(?:flame dash|frostblink|leap slam|shield charge|whirling blades|lightning warp|smoke mine|bodyswap|blink arrow)$/i;

function isMetaTriggerGemDef(def: GemDefinition): boolean {
  return (
    def.tags.some((t) => /^meta$/i.test(t.trim())) ||
    /^(?:cast on .+|cast when .+|barrier invocation|elemental invocation|reaper's invocation|spellslinger)$/i.test(
      def.name.en.trim(),
    )
  );
}

function resolvePrimaryActiveGemDef(
  game: Build['game'],
  group: SkillGroup,
): GemDefinition | undefined {
  const activeDefs: GemDefinition[] = [];
  for (const gm of group.gems) {
    if (!gm.enabled) continue;
    const def = getGemById(game, gm.gemId);
    if (def && def.category === 'active') {
      activeDefs.push(def);
    }
  }
  if (activeDefs.length === 0) return undefined;
  const idx = group.mainActiveSkillIndex ?? 1;
  const primary = activeDefs[Math.max(0, Math.min(activeDefs.length - 1, idx - 1))] ?? activeDefs[0]!;
  // For Meta trigger groups (e.g. PoE 2 `Cast on Critical` + `Comet`), inspect the socketed
  // non-utility payload active gem so the group stays eligible as a damage candidate.
  if (isMetaTriggerGemDef(primary) && activeDefs.length > 1) {
    const payload = activeDefs.find((d) => d !== primary && classifySkillCandidate(d) === 'damage');
    if (payload) return payload;
  }
  return primary;
}

function classifySkillCandidate(
  def: GemDefinition,
): 'damage' | 'movement_fallback' | 'utility' {
  if (def.isAuraOrBuff) return 'utility';
  const nameEn = def.name.en.trim();
  if (UTILITY_SKILL_NAME_RE.test(nameEn)) return 'utility';
  if (def.tags.some((t) => UTILITY_SKILL_TAG_RE.test(t.trim()))) return 'utility';
  if (MOVEMENT_FALLBACK_NAME_RE.test(nameEn)) return 'movement_fallback';
  return 'damage';
}

function hasSecondWeaponSet(build: Build): boolean {
  return Boolean(
    build.equipped['Weapon 1 Swap'] ||
      build.equipped['Weapon 2 Swap'] ||
      (build.game === 'poe2' && (build.tree.weaponSet2NodeIds?.length ?? 0) > 0),
  );
}

function allowedWeaponSetsForGroup(
  group: SkillGroup,
  availableSets: WeaponSetId[],
  unlockedSets: readonly WeaponSetId[],
  game: GameId,
): WeaponSetId[] {
  if (game === 'poe2') {
    const slotSet = getWeaponSetForSlot(group.slot);
    if (slotSet !== null) {
      return unlockedSets.includes(slotSet) ? [slotSet] : [];
    }
    if (group.weaponSets && group.weaponSets.length > 0) {
      const fromAvailable = availableSets.filter((ws) => group.weaponSets!.includes(ws));
      if (fromAvailable.length > 0) return fromAvailable;
      return unlockedSets.filter((ws) => group.weaponSets!.includes(ws));
    }
    return availableSets;
  }
  if (group.weaponSets && group.weaponSets.length > 0) {
    const filtered = availableSets.filter((ws) => group.weaponSets!.includes(ws));
    if (filtered.length > 0) return filtered;
  }
  return availableSets;
}

/**
 * Evaluates real damage-dealing active skill groups across available Weapon Sets (WS1 / WS2 / unlocked WS3)
 * using the live calculation engine, filtering out utility/aura/curse/mark/buff skills,
 * and returns the highest-DPS `(mainSkillGroupId, activeWeaponSet)` combination.
 */
export function pickBestDpsSkillAndWeaponSet(build: Build): BestDpsSkillSelection {
  const baseline = calculateBuild(build);
  const availableSets: WeaponSetId[] = hasSecondWeaponSet(build) ? [1, 2] : [1];
  const thirdSetUnlocked =
    build.game === 'poe2' && (build.activeWeaponSet === 3 || hasPoe2AdditionalWeaponSet(build));
  const unlockedSets: WeaponSetId[] = build.game === 'poe2'
    ? (thirdSetUnlocked ? [1, 2, 3] : [1, 2])
    : availableSets;
  if (
    thirdSetUnlocked &&
    (build.activeWeaponSet === 3 ||
      build.equipped['Weapon 1 Set 3'] ||
      build.equipped['Weapon 2 Set 3'] ||
      (build.tree.weaponSet3NodeIds?.length ?? 0) > 0)
  ) {
    availableSets.push(3);
  }

  const primaryCandidates: Array<{ group: SkillGroup; def: GemDefinition }> = [];
  const fallbackCandidates: Array<{ group: SkillGroup; def: GemDefinition }> = [];

  for (const group of build.skills) {
    if (!group.enabled) continue;
    const def = resolvePrimaryActiveGemDef(build.game, group);
    if (!def) continue;
    const tier = classifySkillCandidate(def);
    if (tier === 'damage') {
      primaryCandidates.push({ group, def });
    } else if (tier === 'movement_fallback') {
      fallbackCandidates.push({ group, def });
    }
  }

  const evaluateCandidates = (
    candidates: Array<{ group: SkillGroup; def: GemDefinition }>,
  ): BestDpsSkillSelection | null => {
    let best: {
      group: SkillGroup;
      ws: WeaponSetId;
      dps: number;
      compatible: boolean;
      enabledGems: number;
      output: CalcOutput;
    } | null = null;

    for (const { group } of candidates) {
      const setsToTest = allowedWeaponSetsForGroup(group, availableSets, unlockedSets, build.game);
      const enabledGems = group.gems.filter((g) => g.enabled).length;
      for (const ws of setsToTest) {
        const isBaseline =
          group.id === build.mainSkillGroupId && ws === build.activeWeaponSet;
        const out = isBaseline
          ? baseline
          : calculateBuild({
              ...build,
              mainSkillGroupId: group.id,
              activeWeaponSet: ws,
            });
        const dps = Number.isFinite(out.offence.totalDps) ? out.offence.totalDps : 0;
        const compatible = !out.warnings.some((w) => /WEAPON/i.test(w.code));

        if (!best) {
          best = { group, ws, dps, compatible, enabledGems, output: out };
          continue;
        }
        // Prefer weapon-compatible skills with positive DPS over incompatible ones
        if (compatible && !best.compatible && dps > 0) {
          best = { group, ws, dps, compatible, enabledGems, output: out };
          continue;
        }
        if (!compatible && best.compatible && best.dps > 0) {
          continue;
        }
        // Strict DPS win (> 0.5% margin) or tie-breaker on current weapon set / linked gems
        if (dps > best.dps * 1.005) {
          best = { group, ws, dps, compatible, enabledGems, output: out };
        } else if (Math.abs(dps - best.dps) <= Math.max(1, best.dps * 0.005)) {
          const bestIsCurWs = best.ws === build.activeWeaponSet;
          const curIsCurWs = ws === build.activeWeaponSet;
          if ((curIsCurWs && !bestIsCurWs) || (curIsCurWs === bestIsCurWs && enabledGems > best.enabledGems)) {
            best = { group, ws, dps, compatible, enabledGems, output: out };
          }
        }
      }
    }

    if (!best || best.dps <= 0) return null;
    return {
      mainSkillGroupId: best.group.id,
      activeWeaponSet: best.ws,
      totalDps: best.dps,
      skillName: best.output.offence.mainSkillName,
      changed:
        best.group.id !== build.mainSkillGroupId ||
        best.ws !== build.activeWeaponSet,
      output: best.output,
    };
  };

  const primaryWinner = evaluateCandidates(primaryCandidates);
  if (primaryWinner) return primaryWinner;

  const fallbackWinner = evaluateCandidates(fallbackCandidates);
  if (fallbackWinner) return fallbackWinner;

  return {
    mainSkillGroupId: build.mainSkillGroupId,
    activeWeaponSet: build.activeWeaponSet,
    totalDps: baseline.offence.totalDps,
    skillName: baseline.offence.mainSkillName,
    changed: false,
    output: baseline,
  };
}
