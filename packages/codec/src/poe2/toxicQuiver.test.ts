import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerBaseItems, registerLocaleOverlay } from '@webpob/data';
import { localizeStatLine, registerOfficialItemTemplates } from '@webpob/i18n';
import { parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
beforeAll(() => {
  registerBaseItems(read('poe2-bases'));
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW'));
  registerOfficialItemTemplates(read('i18n-item-templates'));
});

describe('PoE 2 Toxic Quiver imports', () => {
  it.each([
    ['en', 'Toxic Quiver', '23% increased Magnitude of Poison you inflict', '27% chance to Poison on Hit with Attacks'],
    ['zh-CN', '淬毒箭袋', '你造成的中毒强度提高 23%', '攻击击中时有 27% 的几率使目标中毒'],
    ['zh-TW', '劇毒箭袋', '增加23%你所施加之中毒的幅度', '攻擊擊中時有 27% 機率使目標中毒'],
  ] as const)('keeps current and legacy rolls through %s import and XML export', (locale, base, current, legacy) => {
    for (const [line, en] of [
      [current, '23% increased Magnitude of Poison you inflict'],
      [legacy, '27% chance to Poison on Hit with Attacks'],
    ] as const) {
      expect(localizeStatLine(en, locale)).toBe(line);
      const item = parseItemText(`Rarity: Rare\nTest\n${base}\nImplicits: 1\n${line}\n+37 to maximum Life`, 'quiver', 'poe2')!;
      const expected = { baseName: 'Toxic Quiver', implicits: [en], explicits: ['+37 to maximum Life'] };
      expect(item).toMatchObject(expected);
      const build = createSamplePoe2Build();
      build.items = { quiver: item };
      build.equipped = { 'Weapon 2': 'quiver' };
      expect(Object.values(xmlToBuild(buildToPobXml(build)).items)).toMatchObject([expected]);
    }
  });
});
