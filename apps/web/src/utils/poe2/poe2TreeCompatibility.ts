import type { Build, CharacterClassDef, Locale, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId, getDataManifest, normalizeTreeVersion } from '@webpob/data';
import { uiText } from '@webpob/i18n';

export const POE2_TREE_EPOCH_KEY = 'webpob_poe2_tree_epoch';
export const POE2_CURRENT_TREE_EPOCH = '1_0';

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
 * Automatically upgrades stale pre-1.0 cached PoE 2 sessions (such as an older `0_5` starter sample
 * or a browser cache saved before 1.0 launched) onto the latest `1_0` passive tree on startup,
 * while preserving explicit post-1.0 historical `0_5` restores and URL share imports.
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

  // Built-in PoE 2 starter sample from an older season always upgrades straight to 1.0.
  if (build.id === 'sample-poe2-spark' && current !== latest && !opts.hasUrlImport) {
    return {
      build: withPoe2DefaultTree(opts.createDefaultSample()),
      upgraded: true,
      writeEpoch: true,
    };
  }

  // Returning visitors carrying a pre-1.0 browser cache (written before 1.0 epoch existed)
  // land directly on 1.0 instead of staying trapped on 0.5. Once migrated, explicit user
  // downgrades back to 0.5 are respected on subsequent reloads.
  if (!alreadyAtEpoch && current && current !== latest && !opts.hasUrlImport) {
    return {
      build: withPoe2DefaultTree(opts.createDefaultSample()),
      upgraded: true,
      writeEpoch: true,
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
