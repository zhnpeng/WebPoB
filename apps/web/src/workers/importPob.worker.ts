/// <reference lib="webworker" />
import type { Build, GameId } from '@webpob/core';
import {
  decodePobCodeToXml,
  fetchMaxrollPoe2PlannerBuild,
  importBuildFromCode,
  fetchWeGamePoe2BuildWithDiagnostics,
  isMaxrollPoe2PlannerUrl,
  isWeGamePoe2ShareUrl,
  MAX_POB_XML_CHARS,
  MAX_XML_CONFIG_INPUTS,
  MAX_XML_ITEM_SETS,
  MAX_XML_ITEMS,
  MAX_XML_MINION_IDS,
  MAX_XML_SKILL_GROUPS,
  MAX_XML_SKILL_SETS,
  MAX_XML_SPECS,
} from '@webpob/codec';
import {
  configureDataCdnBase,
  hasOfficialTreeLoaded,
  hasRegisteredClasses,
  getGemsForGame,
  POE2_GEMS,
  loadDataManifest,
  loadOfficialBaseItems,
  loadOfficialClasses,
  loadOfficialClusterNotables,
  loadOfficialCraftMods,
  loadOfficialGems,
  loadOfficialPoe2MetadataIndex,
  loadOfficialPoe2Runes,
  loadOfficialPoe2Spectres,
  loadOfficialTree,
  loadOfficialUniques,
} from '@webpob/data';

if (import.meta.env.VITE_DATA_CDN_BASE) {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
}

interface ImportBuildRequest {
  id: number;
  input: string;
  kind?: 'wegame' | 'maxroll-planner';
  proxy?: string;
}

interface ImportBuildSuccess {
  id: number;
  ok: true;
  build: Build;
  game: GameId;
  skippedGemsCount?: number;
}

interface ImportBuildError {
  id: number;
  ok: false;
  error: string;
}

function countTagMatches(xml: string, re: RegExp, limit: number, label: string): void {
  let count = 0;
  re.lastIndex = 0;
  while (re.exec(xml) !== null) {
    count++;
    if (count > limit) {
      throw new Error(`PoB XML exceeds maximum allowed ${label} count (${limit}).`);
    }
  }
}

function normalizeTreeVersionKey(raw: string): string {
  return raw.trim().replace(/\./g, '_');
}

export async function hydrateWorkerCodecData(
  game: GameId,
  xml: string,
  basePath = '/data',
): Promise<void> {
  const manifest = await loadDataManifest(basePath);
  const manifestTrees = manifest?.games?.[game]?.trees ?? {};
  const treeVersions = new Set<string>();
  const tvRe = /\btreeVersion="([A-Za-z0-9_.-]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = tvRe.exec(xml)) !== null) {
    if (m[1]) treeVersions.add(m[1]);
    if (treeVersions.size >= 16) break;
  }

  // Load default latest tree first with exact `(game, basePath, treeVersion)` signature
  await loadOfficialTree(game, basePath);

  // Load every requested historical treeVersion with exact `(game, basePath, tv)` order
  // and fail explicitly if a manifest-declared historical tree fails to load (never silently drop historical nodes)
  for (const tv of treeVersions) {
    const normTv = normalizeTreeVersionKey(tv);
    const isManifestHistorical = Boolean(manifestTrees[tv] || manifestTrees[normTv]);
    await loadOfficialTree(game, basePath, tv);
    if (isManifestHistorical && !hasOfficialTreeLoaded(game, normTv)) {
      throw new Error(`Failed to load required ${game} passive tree version "${tv}".`);
    }
  }

  await Promise.all([
    loadOfficialClasses(game, basePath),
    loadOfficialGems(game, basePath),
    loadOfficialBaseItems(game, basePath).catch(() => undefined),
    loadOfficialUniques(game, basePath).catch(() => undefined),
    game === 'poe1'
      ? loadOfficialClusterNotables(basePath).catch(() => undefined)
      : loadOfficialPoe2Runes(basePath).catch(() => undefined),
    game === 'poe2'
      ? loadOfficialPoe2Spectres(basePath).catch(() => 0)
      : Promise.resolve(0),
  ]);
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = async (event: MessageEvent<ImportBuildRequest>) => {
    const { id, input, kind, proxy } = event.data;
    try {
      if (kind === 'wegame') {
        if (!isWeGamePoe2ShareUrl(input)) throw new Error('Invalid WeGame reference URL');
        await hydrateWorkerCodecData('poe2', '', '/data');
        const [bases, uniques] = await Promise.all([
          loadOfficialBaseItems('poe2', '/data'),
          loadOfficialUniques('poe2', '/data'),
        ]);
        // WeGame CN unique identity depends on the full catalog. Never freeze
        // a fallback name that later calculation/recomparison cannot repair.
        if (!(uniques > 0)) throw new Error('Required WeGame unique catalog unavailable');
        if (!hasOfficialTreeLoaded('poe2') || !hasRegisteredClasses('poe2') ||
          getGemsForGame('poe2') === POE2_GEMS || !getGemsForGame('poe2').length || !bases) {
          throw new Error('Required WeGame import catalogs unavailable');
        }
        const { build, skippedGems } = await fetchWeGamePoe2BuildWithDiagnostics(input, proxy);
        self.postMessage({ id, ok: true, build, game: 'poe2', skippedGemsCount: skippedGems.length } satisfies ImportBuildSuccess);
        return;
      }
      if (kind === 'maxroll-planner') {
        if (!isMaxrollPoe2PlannerUrl(input)) throw new Error('Invalid Maxroll PoE 2 planner URL');
        await hydrateWorkerCodecData('poe2', '', '/data');
        const [bases, metadataIndex, uniques, craftMods] = await Promise.all([
          loadOfficialBaseItems('poe2', '/data'),
          loadOfficialPoe2MetadataIndex('/data'),
          loadOfficialUniques('poe2', '/data'),
          loadOfficialCraftMods('poe2', '/data'),
        ]);
        if (!metadataIndex) throw new Error('Required PoE 2 metadata index unavailable');
        if (!(uniques > 0) || !(craftMods > 0)) {
          throw new Error('Required Maxroll PoE 2 planner catalogs unavailable');
        }
        if (!hasOfficialTreeLoaded('poe2') || !hasRegisteredClasses('poe2') ||
          getGemsForGame('poe2') === POE2_GEMS || !getGemsForGame('poe2').length || !bases) {
          throw new Error('Required Maxroll PoE 2 planner catalogs unavailable');
        }
        const build = await fetchMaxrollPoe2PlannerBuild(input, proxy, {
          ensureTreeVersion: async (treeVersion) => {
            await loadOfficialTree('poe2', '/data', treeVersion);
          },
        });
        self.postMessage({ id, ok: true, build, game: 'poe2' } satisfies ImportBuildSuccess);
        return;
      }
      const trimmed = input.trim();
      const xml = trimmed.startsWith('<') ? trimmed : decodePobCodeToXml(trimmed);
      if (xml.length > MAX_POB_XML_CHARS) {
        throw new Error(`PoB XML exceeds maximum allowed length (${MAX_POB_XML_CHARS} chars).`);
      }
      // Pre-screen ALL structural XML budgets inside the terminable Worker
      countTagMatches(xml, /<Item\b/gi, MAX_XML_ITEMS, '<Item>');
      countTagMatches(xml, /<ItemSet\b/gi, MAX_XML_ITEM_SETS, '<ItemSet>');
      countTagMatches(xml, /<Spec\b/gi, MAX_XML_SPECS, '<Spec>');
      countTagMatches(xml, /<SkillSet\b/gi, MAX_XML_SKILL_SETS, '<SkillSet>');
      countTagMatches(xml, /<Skill(?=\s|>|\/)/gi, MAX_XML_SKILL_GROUPS * 8, '<Skill>');
      countTagMatches(xml, /<(?:Input|Placeholder)\b/gi, MAX_XML_CONFIG_INPUTS * 8, '<Input>');
      countTagMatches(xml, /<(?:Spectre|BeastCompanion)\b/gi, MAX_XML_MINION_IDS * 2, '<Spectre/BeastCompanion>');

      const game: GameId = /<PathOfBuilding2\b/i.test(xml) ? 'poe2' : 'poe1';
      await hydrateWorkerCodecData(game, xml, '/data');

      // Run FULL XML -> Build parsing inside the terminable Worker (never blocks main thread)
      const { build } = importBuildFromCode(xml);
      const response: ImportBuildSuccess = { id, ok: true, build, game };
      self.postMessage(response);
    } catch (err) {
      const response: ImportBuildError = {
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(response);
    }
  };
}
