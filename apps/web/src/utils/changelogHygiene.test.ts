import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface ChangelogEntry {
  version: string;
  date: string;
  notes: Record<string, string[]>;
}

const CHANGELOG_PATH = path.resolve(__dirname, '../../changelog.json');

describe('apps/web/changelog.json player-facing hygiene', () => {
  const entries = JSON.parse(fs.readFileSync(CHANGELOG_PATH, 'utf8')) as ChangelogEntry[];

  it('contains no upstream PoB, desktop PoB, LuaJIT, golden snapshot, or internal PR/commit jargon', () => {
    const forbidden =
      /上游|upstream|LuaJIT|黄金快照|黃金快照|黄金对拍|黃金對拍|黄金测试|黃金測試|PoB ?[12]\b|PoB2\b|桌面[端版]? ?PoB|Desktop PoB|desktop-PoB|\bskillId\b|#[0-9]{4}\b/i;

    const violations: string[] = [];
    for (const entry of entries) {
      for (const [locale, notes] of Object.entries(entry.notes)) {
        for (const [idx, line] of notes.entries()) {
          if (forbidden.test(line)) {
            violations.push(`v${entry.version} [${locale}#${idx}]: ${line}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('has valid trilingual notes (zh-CN, zh-TW, en) for every release entry', () => {
    for (const entry of entries) {
      for (const locale of ['zh-CN', 'zh-TW', 'en']) {
        expect(Array.isArray(entry.notes[locale]), `v${entry.version} missing ${locale}`).toBe(true);
        expect(entry.notes[locale]!.length, `v${entry.version} empty ${locale}`).toBeGreaterThan(0);
      }
    }
  });
});
