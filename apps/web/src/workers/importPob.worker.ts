import type { GameId } from '@webpob/core';
import {
  decodePobCodeToXml,
  MAX_POB_XML_CHARS,
  MAX_XML_CONFIG_INPUTS,
  MAX_XML_ITEMS,
  MAX_XML_SKILL_GROUPS,
} from '@webpob/codec';

interface ImportDecodeRequest {
  id: number;
  input: string;
}

interface ImportDecodeResponse {
  id: number;
  ok: true;
  xml: string;
  game: GameId;
}

interface ImportDecodeError {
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

self.onmessage = (event: MessageEvent<ImportDecodeRequest>) => {
  const { id, input } = event.data;
  try {
    const trimmed = input.trim();
    const xml = trimmed.startsWith('<') ? trimmed : decodePobCodeToXml(trimmed);
    if (xml.length > MAX_POB_XML_CHARS) {
      throw new Error(`PoB XML exceeds maximum allowed length (${MAX_POB_XML_CHARS} chars).`);
    }
    // Pre-screen structural element budgets inside the terminable Worker before touching main thread
    countTagMatches(xml, /<Item\b/gi, MAX_XML_ITEMS, '<Item>');
    countTagMatches(xml, /<Skill(?=\s|>|\/)/gi, MAX_XML_SKILL_GROUPS * 8, '<Skill>');
    countTagMatches(xml, /<(?:Input|Placeholder)\b/gi, MAX_XML_CONFIG_INPUTS * 8, '<Input>');
    const game: GameId = /<PathOfBuilding2\b/i.test(xml) ? 'poe2' : 'poe1';
    const response: ImportDecodeResponse = { id, ok: true, xml, game };
    self.postMessage(response);
  } catch (err) {
    const response: ImportDecodeError = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
