/// <reference lib="webworker" />
import type { Build, GameId } from '@webpob/core';
import {
  decodePobCodeToXml,
  importBuildFromCode,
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
  loadDataManifest,
  loadOfficialBaseItems,
  loadOfficialClasses,
  loadOfficialClusterNotables,
  loadOfficialGems,
  loadOfficialPoe2Runes,
  loadOfficialTree,
  loadOfficialUniques,
} from '@webpob/data';

if (import.meta.env.VITE_DATA_CDN_BASE) {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
}

interface ImportBuildRequest {
  id: number;
  input: string;
}

interface ImportBuildSuccess {
  id: number;
  ok: true;
  build: Build;
  game: GameId;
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

async function hydrateWorkerCodecData(game: GameId, xml: string): Promise<void> {
  await loadDataManifest('/data');
  const treeVersions = new Set<string>();
  const tvRe = /\btreeVersion="([A-Za-z0-9_.-]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = tvRe.exec(xml)) !== null) {
    if (m[1]) treeVersions.add(m[1]);
    if (treeVersions.size >= 16) break;
  }

  await Promise.all([
    loadOfficialClasses(game, '/data').catch(() => undefined),
    loadOfficialTree(game, undefined, '/data').catch(() => undefined),
    ...[...treeVersions].map((tv) => loadOfficialTree(game, tv, '/data').catch(() => undefined)),
    loadOfficialGems(game, '/data').catch(() => undefined),
    loadOfficialBaseItems(game, '/data').catch(() => undefined),
    loadOfficialUniques(game, '/data').catch(() => undefined),
    game === 'poe1'
      ? loadOfficialClusterNotables('/data').catch(() => undefined)
      : loadOfficialPoe2Runes('/data').catch(() => undefined),
  ]);
}

self.onmessage = async (event: MessageEvent<ImportBuildRequest>) => {
  const { id, input } = event.data;
  try {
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
    await hydrateWorkerCodecData(game, xml);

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
