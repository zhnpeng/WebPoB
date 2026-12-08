import type { Build, CalcOutput, Locale } from "@webpob/core";
import { importBuildInWorker } from "../workers/importPobWorkerClient";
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
  ) => Promise<Build | string>;
  batch: typeof calculateBatchInWorker;
  available: () => boolean;
  /** Integration seam: only worker-owned resolution metadata can certify this. */
  verifiedContext?: (output: CalcOutput, build: Build) => boolean;
}
const services: ReferenceServices = {
  import: importBuildInWorker,
  batch: calculateBatchInWorker,
  available: () => typeof Worker !== "undefined",
  verifiedContext: verifiedOutputContext,
  remote: async (input, proxy, valid) => {
    const codec = await import("@webpob/codec");
    if (!valid()) throw new Error("REFERENCE_CANCELLED");
    if (codec.isWeGamePoe2ShareUrl(input))
      return codec.fetchWeGamePoe2Build(input, proxy);
    return codec.fetchRemoteBuildCode(input, proxy);
  },
};
export interface ReferencePair {
  current: CalcOutput;
  reference: CalcOutput;
}
export type ReferenceResult = {
  reference: Build;
  compatibility: Compatibility;
  pair: ReferencePair | null;
};

interface ReferenceEditorContext {
  build: Build;
  locale: Locale;
  calcReady: boolean;
  dataLoading: boolean;
  treeRevision: number;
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
  constructor(private readonly api: ReferenceServices = services) {}
  invalidate(): void {
    this.generation++;
  }
  async resolve(
    input: string | Build,
    current: Build,
    locale: Locale,
    proxy: string,
  ): Promise<ReferenceResult | null> {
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
        document = await this.api.remote(document, proxy, valid);
        if (!valid()) return null;
      }
      if (typeof document === "string") {
        const imported = await this.api.import(document);
        if (!valid()) return null;
        reference = frozenBuild(imported.build);
      } else reference = frozenBuild(document);
    }
    if (!valid()) return null;
    const compatibility = comparisonCompatibility(captured, reference);
    if (compatibility !== "compatible" || !this.api.available())
      return { reference, compatibility, pair: null };
    let outputs: Record<string, CalcOutput>;
    try {
      outputs = await this.api.batch(
        [
          { key: "current", build: captured },
          { key: "reference", build: reference },
        ],
        locale,
      );
    } catch {
      return valid() ? { reference, compatibility, pair: null } : null;
    }
    if (!valid()) return null;
    const a = outputs.current,
      b = outputs.reference;
    // Empty/unavailable output is not a valid zero baseline. Unknown data failures stay structural.
    const usable = (out: CalcOutput | undefined, build: Build) =>
      out?.game === captured.game &&
      out.breakdowns.length > 0 &&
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
    return {
      reference,
      compatibility,
      pair:
        matchedRevision && usable(a, captured) && usable(b, reference)
          ? { current: a!, reference: b! }
          : null,
    };
  }
}
