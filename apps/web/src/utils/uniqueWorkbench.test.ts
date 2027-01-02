import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { registerUniques, type CompactUniquesPayload } from '@webpob/data';
import { getUniqueVariantOptions, saveUnique, uniqueRolls } from './poe2/uniqueWorkbench';

it('preserves historical Grip of Kulemak affixes through the unique workbench', () => {
  const catalog = new URL('../../public/data/poe2-uniques.json', import.meta.url);
  registerUniques(JSON.parse(readFileSync(catalog, 'utf8')) as CompactUniquesPayload);
  const legacy = [
    '25% of Mana Leeched from targets affected by Abyssal Wasting is Instant',
    '23% of Life Leeched from targets affected by Abyssal Wasting is Instant',
  ];
  const text = [
    'Rarity: UNIQUE', 'Grip of Kulemak', 'Abyssal Signet', 'Implicits: 1',
    'Inflict Abyssal Wasting on Hit', '25% reduced Presence Area of Effect', '25% reduced Light Radius', ...legacy,
  ].join('\n');
  const imported = parseItemText(text, undefined, 'poe2')!;
  const shipped = getUniqueVariantOptions('poe2', imported)!;
  expect(shipped.entry.s).toBe('Ring 1');
  for (const line of legacy) expect(shipped.variants.flatMap(variant => variant.e)).not.toContain(line);
  const saved = saveUnique(imported, uniqueRolls(imported));
  expect(saved.explicits).toEqual(imported.explicits);
  for (const line of legacy) {
    expect(saved.explicits).toContain(line);
    expect(saved.rawText).toContain(line);
  }
});
