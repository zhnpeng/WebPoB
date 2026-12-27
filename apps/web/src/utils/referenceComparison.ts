import { hasThirdWeaponSetState, type Build, type CalcOutput, type Locale, type SkillGroup, type WeaponSetId } from "@webpob/core";
import { enumerateGroupActiveSkills } from "@webpob/calc";
import { isValidConfigForCopy } from "./compareConfigDiff";
import { normalizeBuildImportInput } from "./importInputHelpers";
import { getGemById, normalizeTreeVersion } from "@webpob/data";
import {
  importBuildInWorker,
  importMaxrollPoe2PlannerInWorker,
  importWeGameBuildInWorker,
} from "../workers/importPobWorkerClient";
import { calculateBatchInWorker } from "../workers/calcWorkerClient";
import {
  comparisonCompatibility,
  frozenBuild,
  type Compatibility,
} from "./buildExperience";
import { verifiedOutputContext } from "../workers/calcContext";

export interface ReferenceServices {
  import: typeof importBuildInWorker;
  remote: (
    input: string,
    proxy: string,
    valid: () => boolean,
    signal?: AbortSignal,
  ) => Promise<Build | string>;
  batch: typeof calculateBatchInWorker;
  available: () => boolean;
  /** Integration seam: only worker-owned resolution metadata can certify this. */
  verifiedContext?: (output: CalcOutput, build: Build) => boolean;
}

// A WebPoB fragment is local, even when malformed or attached to a supported remote host.
export function normalizeReferenceInput(input: string): string {
  const trimmed = input.trim();
  const raw = /^pob=/i.test(trimmed) ? "#" + trimmed : trimmed;
  const normalized = normalizeBuildImportInput(raw);
  if ((/^#pob/i.test(raw) || (/^https?:\/\//i.test(raw) && /#pob/i.test(raw))) &&
      !/^[A-Za-z0-9+/_-]{8,}={0,2}$/.test(normalized)) return "";
  return normalized;
}

export const defaultReferenceServices: ReferenceServices = {
  import: importBuildInWorker,
  batch: calculateBatchInWorker,
  available: () => typeof Worker !== "undefined",
  verifiedContext: verifiedOutputContext,
  remote: async (input, proxy, valid, signal) => {
    const document = normalizeReferenceInput(input);
    if (!document) throw new Error("INVALID_WEBPOB_FRAGMENT");
    if (document !== input.trim()) return document;
    const codec = await import("@webpob/codec");
    if (!valid()) throw new Error("REFERENCE_CANCELLED");
    if (codec.isWeGamePoe2ShareUrl(input))
      return (await importWeGameBuildInWorker(input, proxy, signal)).build;
    if (codec.isMaxrollPoe2PlannerUrl(input))
      return (await importMaxrollPoe2PlannerInWorker(input, proxy, signal)).build;
    return codec.fetchRemoteBuildCode(input, proxy);
  },
};
export interface ReferencePair {
  current: CalcOutput;
  reference: CalcOutput;
}
export interface ReferenceEvalOverrides {
  treeSpecIndex?: number;
  skillSetIndex?: number;
  itemSetIndex?: number;
  activeWeaponSet?: WeaponSetId;
  mainSkillGroupId?: string;
  mainGemInstanceId?: string;
  mainGemSkillPart?: number;
  normalizeConfigToCurrent?: boolean;
}

export function referenceActiveSkill(build: Build, group: SkillGroup, instanceId?: string) {
  const candidates = enumerateGroupActiveSkills(build.game, group,
    id => getGemById(build.game, id, build.tree.treeVersion));
  const index = Math.max(0, Math.min(candidates.length - 1, (group.mainActiveSkillIndex ?? 1) - 1));
  const primary = candidates[index];
  if (instanceId === undefined || primary?.inst.instanceId === instanceId) return primary;
  return candidates.find(candidate => candidate.inst.instanceId === instanceId);
}

export function deriveEffectiveReferenceBuild(
  reference: Build,
  current: Build,
  overrides: ReferenceEvalOverrides = {},
): Build {
  const derived = structuredClone(reference);
  const { treeSpecIndex, skillSetIndex, itemSetIndex, activeWeaponSet, mainSkillGroupId, mainGemSkillPart } = overrides;
  const tree = treeSpecIndex === undefined ? undefined : derived.treeSpecs?.[treeSpecIndex];
  if (tree) {
    derived.tree = tree;
    if (derived.game === "poe1") derived.secondaryAscendancyId = tree.secondaryAscendancyId;
    derived.activeTreeSpecIndex = treeSpecIndex;
  }
  const skills = skillSetIndex === undefined ? undefined : derived.skillSets?.[skillSetIndex];
  if (skills) {
    derived.skills = skills.skills;
    derived.mainSkillGroupId = skills.mainSkillGroupId;
    derived.activeSkillSetIndex = skillSetIndex;
  }
  const items = itemSetIndex === undefined ? undefined : derived.itemSets?.[itemSetIndex];
  if (items) {
    derived.equipped = items.equipped;
    derived.activeFlaskSlots = items.activeFlaskSlots;
    derived.activeItemSetIndex = itemSetIndex;
  }
  if (overrides.normalizeConfigToCurrent && reference.game === current.game &&
      isValidConfigForCopy(reference.config) && isValidConfigForCopy(current.config))
    derived.config = structuredClone(current.config);

  // Check eligibility after all set changes, before the override itself can enable set III.
  const requested = activeWeaponSet ?? items?.weaponSet ?? derived.activeWeaponSet;
  derived.activeWeaponSet = requested === 3 && (derived.game !== "poe2" || !hasThirdWeaponSetState(derived))
    ? 1 : requested;

  const main = derived.skills.find(group => group.id === (mainSkillGroupId ?? derived.mainSkillGroupId));
  if (main) {
    derived.mainSkillGroupId = main.id;
    if (mainGemSkillPart !== undefined && Number.isInteger(mainGemSkillPart) && mainGemSkillPart > 0) {
      const target = referenceActiveSkill(derived, main, overrides.mainGemInstanceId);
      const parts = target?.def.parts;
      if (target && !target.supportInstanceId && (!parts || parts.some(part => part.index === mainGemSkillPart))) {
        const gem = main.gems.find(item => item.enabled && item.instanceId === target.inst.instanceId);
        if (gem) {
          gem.skillPart = mainGemSkillPart;
          if (derived.game === "poe2") gem.statSetIndex = mainGemSkillPart;
        }
      }
    }
  }
  return frozenBuild(derived);
}

export type ReferenceResult = {
  reference: Build;
  effectiveReference: Build;
  compatibility: Compatibility;
  pair: ReferencePair | null;
};

interface ReferenceEditorContext {
  build: Build;
  locale: Locale;
  calcReady: boolean;
  dataLoading: boolean;
  treeRevision: number;
  activeTab?: string;
}
/** Observe store publication synchronously, before React's effect cleanup runs. */
export function bindReferenceInvalidation(
  subscribe: (
    listener: (
      next: ReferenceEditorContext,
      previous: ReferenceEditorContext,
    ) => void,
  ) => () => void,
  invalidate: () => void,
): () => void {
  return subscribe((next, previous) => {
    if (
      next.build !== previous.build ||
      next.locale !== previous.locale ||
      next.calcReady !== previous.calcReady ||
      next.dataLoading !== previous.dataLoading ||
      next.treeRevision !== previous.treeRevision
    )
      invalidate();
  });
}

/** Each asynchronous boundary belongs to one captured editor revision. No store hydration. */
export class ReferenceComparisonController {
  private generation = 0;
  private abort: AbortController | null = null;
  constructor(
    private readonly api: ReferenceServices = defaultReferenceServices,
  ) {}
  invalidate(): void {
    this.generation++;
    this.abort?.abort();
  }
  async resolve(
    input: string | Build,
    current: Build,
    locale: Locale,
    proxy: string,
    overrides?: ReferenceEvalOverrides,
  ): Promise<ReferenceResult | null> {
    this.abort?.abort();
    this.abort = new AbortController();
    const generation = ++this.generation;
    const valid = () => generation === this.generation;
    const captured = frozenBuild(current);
    let reference: Build;
    if (typeof input !== "string") reference = frozenBuild(input);
    else {
      if (!this.api.available())
        throw new Error("REFERENCE_WORKER_UNAVAILABLE");
      let document: string | Build = normalizeReferenceInput(input);
      if (!document) throw new Error("INVALID_WEBPOB_FRAGMENT");
      if (/^https?:\/\//i.test(document)) {
        try {
          document = await this.api.remote(
            document,
            proxy,
            valid,
            this.abort.signal,
          );
        } catch (error) {
          if (!valid()) return null;
          throw error;
        }
        if (!valid()) return null;
      }
      if (typeof document === "string") {
        const imported = await this.api.import(document);
        if (!valid()) return null;
        reference = frozenBuild(imported.build);
      } else reference = frozenBuild(document);
    }
    if (!valid()) return null;
    const effectiveReference = deriveEffectiveReferenceBuild(reference, captured, overrides);
    const compatibility = comparisonCompatibility(captured, effectiveReference);
    const structural = { reference, effectiveReference, compatibility, pair: null };
    // Historical versions can be resolved independently in the same worker batch.
    if (!isValidConfigForCopy(reference.config) || compatibility === "game" || compatibility === "unresolved" ||
        !normalizeTreeVersion(captured.tree.treeVersion) ||
        !normalizeTreeVersion(effectiveReference.tree.treeVersion) || !this.api.available())
      return structural;
    let outputs: Record<string, CalcOutput>;
    try {
      outputs = await this.api.batch(
        [
          { key: "current", build: captured },
          { key: "reference", build: effectiveReference },
        ],
        locale,
      );
    } catch {
      return valid() ? structural : null;
    }
    if (!valid()) return null;
    const a = outputs.current,
      b = outputs.reference;
    // Empty/unavailable output is not a valid zero baseline. Unknown data failures stay structural.
    const usable = (out: CalcOutput | undefined, build: Build) =>
      out?.game === captured.game &&
      out.breakdowns.length > 0 &&
      verifiedOutputContext(out, build) &&
      this.api.verifiedContext?.(out, build) === true &&
      [
        out.offence.totalDps,
        out.defence.life,
        out.defence.energyShield,
        out.defence.mana,
        out.defence.effectiveHitPool,
      ].every(Number.isFinite) &&
      !out.warnings.some((w) =>
        /(?:MISSING|UNAVAILABLE|FAILED|FALLBACK|INCOMPLETE)/i.test(w.code),
      );
    const matchedRevision = Boolean(
      a?.context?.dataRevision &&
        a.context.dataRevision === b?.context?.dataRevision,
    );
    if (!matchedRevision || !usable(a, captured) || !usable(b, effectiveReference))
      return structural;
    return { reference, effectiveReference, compatibility: "compatible", pair: { current: a!, reference: b! } };
  }
}
