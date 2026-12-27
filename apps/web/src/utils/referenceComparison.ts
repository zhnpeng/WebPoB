import type { Build, CalcOutput, Locale, WeaponSetId } from "@webpob/core";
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
export const defaultReferenceServices: ReferenceServices = {
  import: importBuildInWorker,
  batch: calculateBatchInWorker,
  available: () => typeof Worker !== "undefined",
  verifiedContext: verifiedOutputContext,
  remote: async (input, proxy, valid, signal) => {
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
  mainGemSkillPart?: number;
  normalizeConfigToCurrent?: boolean;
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
  derived.activeWeaponSet = activeWeaponSet ?? items?.weaponSet ?? derived.activeWeaponSet;
  if (mainSkillGroupId && derived.skills.some(group => group.id === mainSkillGroupId))
    derived.mainSkillGroupId = mainSkillGroupId;
  const main = derived.skills.find(group => group.id === derived.mainSkillGroupId);
  if (main && mainGemSkillPart !== undefined) {
    main.skillPart = mainGemSkillPart;
    if (main.statSetIndex !== undefined) main.statSetIndex = mainGemSkillPart;
    for (const gem of main.gems) {
      if (getGemById(derived.game, gem.gemId, derived.tree.treeVersion)?.category === "active") {
        gem.skillPart = mainGemSkillPart;
        if (derived.game === "poe2") gem.statSetIndex = mainGemSkillPart;
      }
    }
  }
  if (overrides.normalizeConfigToCurrent) derived.config = structuredClone(current.config);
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
      let document: string | Build = input.trim();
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
    if (compatibility === "game" || compatibility === "unresolved" ||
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
