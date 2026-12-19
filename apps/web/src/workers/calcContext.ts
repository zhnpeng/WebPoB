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
import { isClusterJewelItem } from '../utils/poe1/clusterSubgraphLayout';

export interface WorkerCoreEvidence {
  manifest: DataManifest | null;
  classes: boolean;
  bases: boolean;
  matcher: boolean;
  passives: boolean;
  clusters: boolean;
  runes: boolean;
  spectresReady?: boolean;
  templates: boolean;
}
export interface WorkerDataEvidence {
  core: WorkerCoreEvidence;
  gems: boolean;
  tree: PassiveTreeData;
}

const manifestRevisions = new WeakMap<DataManifest, { schema: number; entries: [string, string][]; revision: string }>();
function manifestRevision(manifest: DataManifest): string | null {
  const hashes = manifest.hashes ?? {};
  const cached = manifestRevisions.get(manifest);
  // Loaders normally reuse an immutable object; check values as well as identity
  // so a replacement or an in-place hash/schema change cannot reuse old evidence.
  if (cached && cached.schema === manifest.schemaVersion && Object.keys(hashes).length === cached.entries.length
    && cached.entries.every(([file, hash]) => hashes[file] === hash)) return cached.revision;
  const entries = Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length || entries.some(([, hash]) => !hash)) return null;
  const revision = JSON.stringify(['manifest-v1', manifest.schemaVersion, entries]);
  manifestRevisions.set(manifest, { schema: manifest.schemaVersion, entries, revision });
  return revision;
}
const verifiedRevisions = new Map<string, Map<string, string>>();
function revisionHashes(revision: string): Map<string, string> | null {
  const cached = verifiedRevisions.get(revision);
  if (cached) return cached;
  try {
    const tuple = JSON.parse(revision);
    if (!Array.isArray(tuple) || tuple.length !== 3) return null;
    const [kind, schema, entries] = tuple;
    if (kind !== 'manifest-v1' || !Number.isInteger(schema) || schema < 1 || !Array.isArray(entries) || !entries.length) return null;
    const hashes = new Map<string, string>();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0]
        || typeof entry[1] !== 'string' || !entry[1] || hashes.has(entry[0])) return null;
      hashes.set(entry[0], entry[1]);
    }
    if (verifiedRevisions.size >= 8) verifiedRevisions.delete(verifiedRevisions.keys().next().value!);
    verifiedRevisions.set(revision, hashes);
    return hashes;
  } catch { return null; }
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

const POE2_SPECTRE_COMPANION_GEM_IDS = new Set([
  "poe2_summonspectre",
  "poe2_bindspectre",
  "poe2_summonbeast",
  "poe2_tamebeast",
]);

/** Dependency observation only: checks whether a PoE 2 build uses any Spectre/Companion gem or monster ID. */
export function buildNeedsPoe2SpectreData(build: Build): boolean {
  if (build.game !== "poe2") return false;
  return build.skills.some((group) =>
    group.gems.some((gem) => {
      const gemId = gem.gemId.trim().toLowerCase();
      if (POE2_SPECTRE_COMPANION_GEM_IDS.has(gemId)) return true;
      return Boolean(gem.skillMinion?.trim().startsWith("Metadata/Monsters/"));
    }),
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
      Object.values(build.tree.socketedJewels ?? {}).some((id) => {
        const item = build.items[id];
        return isClusterJewelItem(item) || /^Megalomaniac$/i.test(item?.name ?? '');
      }));
  const runesNeeded =
    build.game === "poe2" && activeItems.some(itemNeedsRuneData);
  const spectresNeeded = buildNeedsPoe2SpectreData(build);
  asset(game?.clusters, core.clusters, clusterNeeded);
  asset(game?.runes, core.runes, runesNeeded);
  if (build.game === "poe2" && (game?.spectres || spectresNeeded)) {
    asset(
      game?.spectres ?? "poe2-spectres.json",
      Boolean(game?.spectres && core.spectresReady),
      spectresNeeded,
    );
  }
  const chineseInput = /[\u3400-\u9fff]/.test(
    [
      build.config.customMods ?? "",
      ...Object.values(build.items).flatMap((item) => [
        ...item.implicits,
        ...item.explicits,
        item.rawText ?? '',
      ]),
      ...Object.values(build.tree.masteryEffects ?? {}),
      ...Object.values(build.tree.nodeOverrides ?? {}).flatMap(
        (override) => override.stats,
      ),
    ].join("\n"),
  );
  asset("i18n-item-templates.json", core.templates, chineseInput);
  assets.push(...extraAssets);
  for (const entry of assets) entry.hash = manifest?.hashes?.[entry.file];
  const required = assets.filter((entry) => entry.required);
  const reasons: CalcContextReason[] = [];
  if (!manifest) reasons.push("MANIFEST_UNAVAILABLE");
  if (!exactTree) reasons.push("TREE_UNRESOLVED");
  if (required.some((entry) => entry.status !== "ready"))
    reasons.push("REQUIRED_DATA_UNAVAILABLE");
  // The generation identifies the complete observed manifest, independently of
  // which optional dependencies this request needs. Every applicable asset must
  // still have an observed hash in that same generation (R2 remains unknown).
  const revision = manifest ? manifestRevision(manifest) : null;
  const revisionKnown = Boolean(revision)
    && assets.filter(entry => entry.required || (entry.file && entry.status === 'ready')).every(entry => Boolean(entry.hash));
  if (!revisionKnown) reasons.push("DATA_REVISION_UNKNOWN");
  return {
    requestedGame: build.game,
    resolvedGame: tree.game,
    requestedTreeVersion: build.tree.treeVersion,
    resolvedTreeVersion: tree.version,
    dataRevision:
      revisionKnown && manifest
        ? revision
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
  if (!context || typeof context.dataRevision !== 'string' || !context.dataRevision
    || !Array.isArray(context.reasons) || !Array.isArray(context.assets)
    || context.assets.some(asset => !asset || typeof asset.file !== 'string' || typeof asset.required !== 'boolean'
      || !['ready', 'unavailable', 'not-applicable'].includes(asset.status))) return false;
  // Older request-subset tuples cannot prove generation compatibility. Keep the
  // optional transport type backward compatible, while withholding their numbers.
  const hashes = revisionHashes(context.dataRevision);
  if (!hashes || context.assets.some(asset => (asset.required || (asset.file && asset.status === 'ready'))
    && (!asset.hash || hashes.get(asset.file) !== asset.hash))) return false;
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
