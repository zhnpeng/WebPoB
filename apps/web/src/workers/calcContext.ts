import type {
  Build,
  CalcContextAsset,
  CalcContextReason,
  CalcOutput,
  CalcResolvedContext,
  PassiveTreeData,
  Item,
} from "@webpob/core";
import { normalizeTreeVersion, type DataManifest } from "@webpob/data";

export interface WorkerCoreEvidence {
  manifest: DataManifest | null;
  classes: boolean;
  bases: boolean;
  matcher: boolean;
  passives: boolean;
  clusters: boolean;
  runes: boolean;
  templates: boolean;
}
export interface WorkerDataEvidence {
  core: WorkerCoreEvidence;
  gems: boolean;
  tree: PassiveTreeData;
}

/** Dependency observation only: mirrors raw Rune headers and augment provenance
 * consumed by poe2RuneRuntime/localItem without parsing or applying any modifiers. */
export function itemNeedsRuneData(item: Item): boolean {
  if (
    (item.filledSocketCount ?? 0) > 0 ||
    item.runes?.some((name) => name.trim() && !/^none$/i.test(name.trim()))
  )
    return true;
  if (/^\s*Rune\s*[:：]\s*(?!none\s*$)\S.*$/im.test(item.rawText ?? ""))
    return true;
  const provenance = [
    ...item.implicits,
    ...item.explicits,
    item.rawText ?? "",
  ].join("\n");
  return /\{rune\}|\(rune\)|（符文）|^\s*(?:Bonded|羁绊|羈絆)\s*[:：]|(?:effect of Socketed (?:Augment Items|Runes|Soul Cores)|Idols socketed in this item|per Idol socketed)/im.test(
    provenance,
  );
}

/** Interpret actual worker loader observations, never editor/main-thread registration. */
export function resolveWorkerContext(
  build: Build,
  loaded: WorkerDataEvidence,
  extraAssets: CalcContextAsset[] = [],
): CalcResolvedContext {
  const { core, gems, tree } = loaded;
  const manifest = core.manifest,
    game = manifest?.games?.[build.game];
  const requested = normalizeTreeVersion(build.tree.treeVersion);
  const declared =
    game &&
    Object.entries(game.trees).find(
      ([key]) => normalizeTreeVersion(key) === requested,
    );
  const assets: CalcContextAsset[] = [];
  const asset = (file: string | undefined, ready: boolean, required = true) => {
    assets.push({
      file: file ?? "",
      required,
      status: required
        ? ready && Boolean(file)
          ? "ready"
          : "unavailable"
        : ready
          ? "ready"
          : "not-applicable",
    });
  };
  const exactTree = Boolean(
    requested &&
      declared &&
      tree.isOfficialFull &&
      tree.game === build.game &&
      normalizeTreeVersion(tree.version) === requested,
  );
  asset(declared?.[1], exactTree);
  asset(game?.classes, core.classes);
  asset(game?.gems, gems);
  asset(game?.bases, core.bases);
  asset(game?.statMatcher, core.matcher);
  asset(game?.passiveMods, core.passives);
  // Clusters, runes and Chinese input templates are request-dependent.
  const activeItems = Object.values(build.equipped).flatMap((id) =>
    id && build.items[id] ? [build.items[id]!] : [],
  );
  const clusterNeeded =
    build.game === "poe1" &&
    (Boolean(build.tree.clusterNodeIds?.length) ||
      Object.values(build.tree.socketedJewels ?? {}).some((id) =>
        /Cluster Jewel/i.test(build.items[id]?.baseName ?? ""),
      ));
  const runesNeeded =
    build.game === "poe2" && activeItems.some(itemNeedsRuneData);
  asset(game?.clusters, core.clusters, clusterNeeded);
  asset(game?.runes, core.runes, runesNeeded);
  const chineseInput = /[\u3400-\u9fff]/.test(
    [
      build.config.customMods ?? "",
      ...Object.values(build.items).flatMap((item) => [
        ...item.implicits,
        ...item.explicits,
      ]),
      ...Object.values(build.tree.nodeOverrides ?? {}).flatMap(
        (override) => override.stats,
      ),
    ].join("\n"),
  );
  asset("i18n-item-templates.json", core.templates, chineseInput);
  assets.push(...extraAssets);
  const required = assets.filter((entry) => entry.required);
  const reasons: CalcContextReason[] = [];
  if (!manifest) reasons.push("MANIFEST_UNAVAILABLE");
  if (!exactTree) reasons.push("TREE_UNRESOLVED");
  if (required.some((entry) => entry.status !== "ready"))
    reasons.push("REQUIRED_DATA_UNAVAILABLE");
  // Retain complete hash tuples: no collision-prone homemade revision digest.
  const revisionEntries = [
    ...new Map(
      assets
        .filter(
          (entry) => entry.required || (entry.file && entry.status === "ready"),
        )
        .map((entry) => [entry.file, manifest?.hashes?.[entry.file] ?? ""]),
    ).entries(),
  ].sort(([a], [b]) => a.localeCompare(b));
  const revisionKnown = revisionEntries.every(([, hash]) => Boolean(hash));
  if (!revisionKnown) reasons.push("DATA_REVISION_UNKNOWN");
  return {
    requestedGame: build.game,
    resolvedGame: tree.game,
    requestedTreeVersion: build.tree.treeVersion,
    resolvedTreeVersion: tree.version,
    dataRevision:
      revisionKnown && manifest
        ? JSON.stringify([manifest.schemaVersion, revisionEntries])
        : null,
    status:
      !manifest || !tree.isOfficialFull
        ? "unavailable"
        : reasons.length
          ? "partial"
          : "ready",
    reasons,
    assets,
  };
}

export function verifiedOutputContext(
  output: CalcOutput,
  build: Build,
): boolean {
  const context = output.context;
  return Boolean(
    context &&
      context.status === "ready" &&
      context.reasons.length === 0 &&
      context.dataRevision &&
      context.assets.length > 0 &&
      context.assets
        .filter((a) => a.required)
        .every((a) => a.status === "ready") &&
      context.requestedGame === build.game &&
      context.resolvedGame === build.game &&
      normalizeTreeVersion(context.requestedTreeVersion) ===
        normalizeTreeVersion(build.tree.treeVersion) &&
      normalizeTreeVersion(context.resolvedTreeVersion) ===
        normalizeTreeVersion(build.tree.treeVersion),
  );
}
