import type { Build, CharacterClassDef, Locale, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId, getDataManifest, normalizeTreeVersion } from '@webpob/data';
import { uiText } from '@webpob/i18n';
import { computeBuildFingerprint } from '../../storage/draftAutosave';

export const POE2_TREE_EPOCH_KEY = 'webpob_poe2_tree_epoch';
export const POE2_CURRENT_TREE_EPOCH = '1_0';

const UNTOUCHED_STARTER_NAMES = new Set([
  '',
  'PoE 2 Spark Stormweaver',
  '电球风暴编织者',
  'PoE 1 Arc Elementalist',
  '电弧元素使',
]);

/** An unloaded latest tree must not let the last historical import become the new-build default. */
export function withPoe2DefaultTree(build: Build): Build {
  const latest = getDataManifest()?.games?.poe2?.latestTreeVersion ?? POE2_CURRENT_TREE_EPOCH;
  if (build.game !== 'poe2') return build;
  const activeIdx = Math.max(0, Math.min((build.treeSpecs?.length ?? 1) - 1, build.activeTreeSpecIndex ?? 0));
  const nextTree = { ...build.tree, treeVersion: latest };
  return {
    ...build,
    tree: nextTree,
    ...(build.treeSpecs?.length
      ? {
          treeSpecs: build.treeSpecs.map((spec, idx) =>
            idx === activeIdx ? { ...spec, treeVersion: latest } : spec,
          ),
        }
      : {}),
  };
}

/**
 * Full canonical untouched-starter detector comparing every persistable Build field
 * via `computeBuildFingerprint` after normalizing only `treeVersion` (and single
 * matching starter `treeSpecs` entry) and known untouched localized starter names.
 * Any user edit to passives, config, gems, items, equipped slots, or notes returns false.
 */
export function isUntouchedStarterBuild(build: Build, defaultSample: Build): boolean {
  if (build.id !== defaultSample.id || build.game !== defaultSample.game) return false;
  if (!build.tree || !defaultSample.tree) return false;

  const trimmedName = (build.name ?? '').trim();
  const isDefaultStarterName =
    trimmedName === '' ||
    build.name === defaultSample.name ||
    UNTOUCHED_STARTER_NAMES.has(build.name);

  const normalizedTree = {
    ...build.tree,
    treeVersion: defaultSample.tree.treeVersion,
  };

  let normalizedTreeSpecs = build.treeSpecs;
  let normalizedActiveTreeSpecIndex = build.activeTreeSpecIndex;
  if (build.treeSpecs?.length === 1) {
    const normalizedSingleSpec = {
      ...build.treeSpecs[0]!,
      treeVersion: defaultSample.tree.treeVersion,
    };
    if (defaultSample.treeSpecs?.length === 1) {
      normalizedTreeSpecs = [normalizedSingleSpec];
    } else if (
      !defaultSample.treeSpecs &&
      (build.activeTreeSpecIndex === undefined || build.activeTreeSpecIndex === 0) &&
      computeBuildFingerprint({ ...defaultSample, tree: normalizedSingleSpec }) ===
        computeBuildFingerprint(defaultSample)
    ) {
      normalizedTreeSpecs = undefined;
      normalizedActiveTreeSpecIndex = defaultSample.activeTreeSpecIndex;
    }
  }

  const normalizedBuild: Build = {
    ...build,
    name: isDefaultStarterName ? defaultSample.name : build.name,
    tree: normalizedTree,
    treeSpecs: normalizedTreeSpecs,
    activeTreeSpecIndex: normalizedActiveTreeSpecIndex,
  };

  return computeBuildFingerprint(normalizedBuild) === computeBuildFingerprint(defaultSample);
}

/**
 * Returns true ONLY when a persisted PoE 2 build is still an untouched built-in
 * `sample-poe2-spark` starter sample. Any user-edited draft that retained
 * `sample-poe2-spark` as its ID returns false so migration never overwrites user edits.
 */
export function isUntouchedPoe2StarterSample(build: Build, defaultSample: Build): boolean {
  if (build.game !== 'poe2' || build.id !== 'sample-poe2-spark') return false;
  return isUntouchedStarterBuild(build, defaultSample);
}

/**
 * Automatically upgrades stale pre-1.0 PoE 2 built-in starter samples onto the latest `1_0`
 * passive tree on startup, while preserving all custom historical builds (including `0_5`
 * custom builds without an epoch key and edited drafts that retained `sample-poe2-spark`)
 * and URL share imports.
 */
export function migratePersistedPoe2Build(
  build: Build,
  opts: {
    persistedEpoch: string | null;
    hasUrlImport: boolean;
    createDefaultSample: () => Build;
  },
): { build: Build; upgraded: boolean; writeEpoch: boolean } {
  if (build.game !== 'poe2') {
    return { build, upgraded: false, writeEpoch: false };
  }
  const latest = normalizeTreeVersion(getDataManifest()?.games?.poe2?.latestTreeVersion ?? POE2_CURRENT_TREE_EPOCH) || POE2_CURRENT_TREE_EPOCH;
  const current = normalizeTreeVersion(build.tree?.treeVersion);
  const alreadyAtEpoch = normalizeTreeVersion(opts.persistedEpoch ?? undefined) === latest;

  // Built-in PoE 2 starter sample from an older season upgrades straight to 1.0 ONLY when untouched.
  if (build.id === 'sample-poe2-spark' && current !== latest && !opts.hasUrlImport) {
    const defaultSample = opts.createDefaultSample();
    if (isUntouchedPoe2StarterSample(build, defaultSample)) {
      return {
        build: withPoe2DefaultTree(defaultSample),
        upgraded: true,
        writeEpoch: true,
      };
    }
    return {
      build,
      upgraded: false,
      writeEpoch: false,
    };
  }

  return {
    build,
    upgraded: false,
    writeEpoch: !alreadyAtEpoch && current === latest,
  };
}

export function isPoe2CharacterCompatible(tree: PassiveTreeData, classId: string, ascendancyId?: string): boolean {
  return tree.classStartNodeIds[classId] !== undefined &&
    (!ascendancyId || getAscendancyStartNodeId(tree, ascendancyId) !== undefined);
}

/** Both responsive selectors and class-change defaults use the selected tree's real starts. */
export function getPoe2ClassesForTree(classes: CharacterClassDef[], tree: PassiveTreeData): CharacterClassDef[] {
  return classes.filter(c => tree.classStartNodeIds[c.id] !== undefined).map(c => ({
    ...c,
    ascendancies: c.ascendancies.filter(a => getAscendancyStartNodeId(tree, a.id) !== undefined),
  }));
}

export function poe2TreeCompatibilityError(locale: Locale): string {
  return uiText(locale,
    '此天赋树版本不支持当前职业或升华。请先选择兼容的职业和升华；当前构筑未更改。',
    'This passive tree version does not support the current class or ascendancy. Choose a compatible class and ascendancy first; your build has not changed.',
    '此天賦樹版本不支援目前職業或昇華。請先選擇相容的職業和昇華；目前構築未變更。');
}
