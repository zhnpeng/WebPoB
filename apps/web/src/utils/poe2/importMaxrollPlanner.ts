import type { Build } from '@webpob/core';
import {
  fetchMaxrollPoe2PlannerBuild,
  MaxrollPlannerImportError,
} from '@webpob/codec';
import {
  getGemsForGame,
  getPoe2MetadataIndex,
  hasOfficialTreeLoaded,
  hasRegisteredClasses,
  loadOfficialBaseItems,
  loadOfficialCraftMods,
  loadOfficialPoe2MetadataIndex,
  loadOfficialUniques,
  POE2_GEMS,
} from '@webpob/data';

export interface MaxrollPlannerLoaders {
  ensureOfficialDataLoaded: (game: 'poe2', treeVersion?: string) => Promise<void>;
  ensureBuildCodecDataLoaded: (game: 'poe2') => Promise<void>;
  ensureSecondaryDataLoaded: (game: 'poe2') => Promise<void>;
}

/**
 * Hydrates all required PoE 2 official catalogs + compact metadata index
 * fail-closed before fetching/parsing a Maxroll PoE 2 Planner build, so a
 * partial catalog outage never overwrites the user's current build.
 */
export async function loadAndFetchMaxrollPoe2Planner(
  rawUrl: string,
  proxyUrl: string,
  loaders: MaxrollPlannerLoaders,
  basePath = '/data',
): Promise<Build> {
  const [, , , metadataIndex, bases, uniques, craftMods] = await Promise.all([
    loaders.ensureOfficialDataLoaded('poe2', 'latest'),
    loaders.ensureBuildCodecDataLoaded('poe2'),
    loaders.ensureSecondaryDataLoaded('poe2'),
    loadOfficialPoe2MetadataIndex(basePath),
    loadOfficialBaseItems('poe2', basePath),
    loadOfficialUniques('poe2', basePath),
    loadOfficialCraftMods('poe2', basePath),
  ]);

  const gems = getGemsForGame('poe2');
  if (
    !metadataIndex ||
    !getPoe2MetadataIndex() ||
    !hasOfficialTreeLoaded('poe2') ||
    !hasRegisteredClasses('poe2') ||
    gems === POE2_GEMS ||
    gems.length === 0 ||
    !(bases > 0) ||
    !(uniques > 0) ||
    !(craftMods > 0)
  ) {
    throw new MaxrollPlannerImportError(
      'MAXROLL_PLANNER_CATALOG_UNAVAILABLE',
      'Required PoE 2 planner catalogs unavailable.',
    );
  }

  return fetchMaxrollPoe2PlannerBuild(rawUrl, proxyUrl, {
    ensureTreeVersion: (treeVersion) => loaders.ensureOfficialDataLoaded('poe2', treeVersion),
  });
}
