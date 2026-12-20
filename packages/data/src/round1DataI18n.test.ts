import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { registerGemsData } from './treeLoader.js';
import { registerLocaleOverlay } from './localeOverlay.js';

const read = (file: string) => JSON.parse(fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../apps/web/public/data', file + '.json'), 'utf8',
));

it('retains the eight official client names across curated gem merges and TW overlay registration', () => {
  const expected = {
    'Considered Casting': '細思施法',
    'Grim Feast': '冷酷之宴',
    'Hammer of the Gods': '眾神之錘',
    'Herald of Ice': '冰霜之捷',
    'Herald of Thunder': '閃電之捷',
    'Ice Strike': '霜星連擊',
    'Lightning Arrow': '閃電箭矢',
    Supercritical: '超暴擊',
  };
  const gems = registerGemsData('poe2', read('poe2-gems'));
  const check = () => {
    for (const [en, tw] of Object.entries(expected)) {
      const name = gems.find(g => g.name.en === en)?.name.zhTw;
      expect(name, en).toBe(tw);
      expect(name).not.toMatch(/[细飨众锤闪电击连]/u);
    }
  };
  check();
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW'));
  check();
});

it('supplies all TW lines for the older totem node and the wrapped cluster notables', () => {
  const stats = read('poe1-i18n-zh-TW').clusterStats;
  const lines = read('poe2-i18n-zh-TW').nodeStats['45202'];
  expect(lines).toHaveLength(3);
  for (const line of lines) expect(line).toMatch(/圖騰/);
  expect(stats['Seeker Runes'].join('')).toContain('20% 烙印附著範圍，最多增加 100%');
  for (const line of [...lines, ...stats['Misery Everlasting'], ...stats['Replenishing Presence'], ...stats['Seeker Runes']]) {
    expect(line).toMatch(/[\u3400-\u9fff]/);
    expect(line).not.toMatch(/[a-z]/i);
  }
});
