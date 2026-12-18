import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { localizeText } from '@webpob/i18n';
import { POE1_ANIMATE_GUARDIAN_PRESETS } from './animateGuardianCatalog.js';
import { POE1_BLOODLINE_ASCENDANCIES } from './bloodlineAscendancies.js';
import { POE1_CLASSES, POE2_CLASSES } from './classes.js';
import { matchItemModLineToCraftFamily, registerCraftMods } from './craftMods.js';
import { getLocalizedBaseName, getLocalizedUniqueName } from './localeOverlay.js';
import { substituteCraftModTemplate } from './poe2/maxrollMetadata.js';
import { POE1_RULESET, POE2_RULESET } from './rulesets.js';
import { POE1_SPECTRE_CATALOG, POE2_SPECTRE_COMPANION_CATALOG } from './spectreCatalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');

describe('Track A data localization parity', () => {
  it('has zero missing or English-only sz lines in poe1-tree-3_30.json', () => {
    const tree = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8'),
    ) as { nodes: Array<{ id: number; en: string; st?: string[]; sz?: string[] }> };

    const missing: number[] = [];
    const englishOnly: string[] = [];
    for (const node of tree.nodes) {
      if (!node.st || node.st.length === 0) continue;
      if (!node.sz || node.sz.length !== node.st.length) {
        missing.push(node.id);
        continue;
      }
      for (const line of node.sz) {
        if (/[A-Za-z]{2,}/.test(line) && !/[\u3400-\u9fff]/.test(line)) {
          englishOnly.push(`${node.id} (${node.en}): ${line}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(englishOnly).toEqual([]);
  });

  it('provides official zhTw names for rulesets, classes, ascendancies, and bloodlines', () => {
    expect(localizeText(POE1_RULESET.displayName, 'zh-TW')).toBe('流亡黯道 1');
    expect(localizeText(POE2_RULESET.displayName, 'zh-TW')).toBe('流亡黯道 2');

    const poe2ById = new Map(POE2_CLASSES.map((c) => [c.id, c]));
    expect(localizeText(poe2ById.get('Monk')!.name, 'zh-TW')).toBe('僧侶');
    expect(localizeText(poe2ById.get('Huntress')!.name, 'zh-TW')).toBe('女獵人');
    expect(localizeText(poe2ById.get('Sorceress')!.name, 'zh-TW')).toBe('女術者');
    expect(localizeText(poe2ById.get('Mercenary')!.name, 'zh-TW')).toBe('傭兵');
    expect(localizeText(poe2ById.get('Witch')!.name, 'zh-TW')).toBe('女巫');

    for (const cls of [...POE1_CLASSES, ...POE2_CLASSES]) {
      expect(cls.name.zhTw, cls.id).toBeTruthy();
      for (const asc of cls.ascendancies) {
        expect(asc.name.zhTw, asc.id).toBeTruthy();
      }
    }

    for (const bl of POE1_BLOODLINE_ASCENDANCIES) {
      expect(bl.name.zhTw, bl.id).toBe(bl.nameZhTw);
      expect(localizeText(bl.name, 'zh-TW'), bl.id).toBe(bl.nameZhTw);
    }
  });

  it('falls back to toTraditionalZh for zh-TW base and unique names when TW overlay misses', () => {
    expect(getLocalizedBaseName('Unlisted Synthetic Base', 'zh-TW', 'poe2', '合成护甲')).toBe('合成護甲');
    expect(getLocalizedUniqueName('Unlisted Synthetic Unique', 'zh-TW', 'poe2', '生命恢复项链')).toBe('生命恢復項鍊');
  });

  it('uses idiomatic TW terms in Animate Guardian and Spectre catalogs', () => {
    for (const preset of POE1_ANIMATE_GUARDIAN_PRESETS) {
      expect(preset.summary.zhTw, preset.id).not.toMatch(/暴擊傷害加成|提高/);
    }
    for (const entry of [...POE1_SPECTRE_CATALOG, ...POE2_SPECTRE_COMPANION_CATALOG]) {
      expect(entry.summary.zhTw, entry.id).not.toMatch(/傷害提高|冰霜迫擊|冰霜弓箭|額外冰霜|高頻冰霜|冰霜法術/);
    }
  });

  it('strips <tag>{text} and bare [Word] brackets in craftMods and maxrollMetadata', () => {
    expect(substituteCraftModTemplate('<white>{+(1-10) to [Life]}', [7])).toBe('+7 to Life');
    registerCraftMods({
      game: 'poe2',
      version: 'test',
      families: [
        {
          id: 'base:prefix:test_markup',
          pool: 'base',
          kind: 'prefix',
          group: 'TestMarkup',
          weightKeys: ['body_armour'],
          modTags: ['life'],
          tiers: [{ id: 'TestMarkup1', tier: 1, ilvl: 1, template: '<white>{+(10-20) to [Life]}' }],
        },
      ],
    });
    const matched = matchItemModLineToCraftFamily('+15 to Life', {
      game: 'poe2',
      slot: 'Body Armour',
    });
    expect(matched?.tier.id).toBe('TestMarkup1');
  });
});
