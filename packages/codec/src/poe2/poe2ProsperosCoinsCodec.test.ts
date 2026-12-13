import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerBaseItems, registerLocaleOverlay } from '@webpob/data';
import { parseItemText, formatItemToPobText } from '../itemParser.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

beforeAll(() => {
  const read = (file: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
  registerBaseItems(read('poe2-bases.json'));
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW.json'));
});

describe("PoE 2 Prospero's Coin codec", () => {
  it('preserves legacy raw Guard inputs and honors typed zero when clearing Guard', () => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = { guardAmount: 500 };
    expect(xmlToBuild(buildToPobXml(build)).config.guardAmount).toBe(500);
    build.config.guardAmount = 0;
    expect(buildToPobXml(build)).not.toContain('name="guardAmount"');
  });
  it.each(["Prospero's Coin", '普洛斯彼罗的硬币', '普洛斯彼羅的硬幣'])('round-trips magic clipboard %s without using the affixed name as its base', label => {
    const item = parseItemText(`Item Class: ${label}\nRarity: Magic\nHealthy ${label} of Precision\n--------\n5% increased maximum Life`, 'coin', 'poe2')!;
    expect(item).toMatchObject({ baseName: "Prospero's Coin", slotType: "Prospero's Coin 1", explicits: ['5% increased maximum Life'] });
    const again = parseItemText(formatItemToPobText(item, 'poe2'), 'again', 'poe2')!;
    expect(again.baseName).toBe(item.baseName);
    expect(again.slotType).toBe(item.slotType);
    expect(again.explicits).toEqual(item.explicits);
  });

  it.each([false, true])('preserves Ring and both AssassinCoin inventory slots (OAuth=%s)', oauth => {
    const items = [
      { id: 'ring', inventoryId: 'Ring', baseType: 'Gold Ring' },
      { id: 'coin1', inventoryId: 'AssassinCoin1', baseType: "Prospero's Coin", explicitMods: ['5% increased maximum Life'] },
      { id: 'coin2', inventoryId: 'AssassinCoin2', baseType: "Prospero's Coin", explicitMods: ['20% increased Attack Damage'] },
    ];
    const data = oauth ? { character: { name: 'ExampleHero', class: 'Assassin', level: 90, equipment: items, passives: { hashes: [] } } } : { items };
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: JSON.stringify(data) });
    expect(build.equipped).toMatchObject({ 'Ring 1': 'ggg_ring', "Prospero's Coin 1": 'ggg_coin1', "Prospero's Coin 2": 'ggg_coin2' });
  });

  it.each([0, 1])('preserves both Coin slots across item sets with active set %s and typed Guard', active => {
    const build = createEmptyBuild('poe2');
    for (let i = 1; i <= 4; i++) build.items[`coin${i}`] = parseItemText(`Rarity: Rare\nSynthetic Coin ${i}\nProspero's Coin\nImplicits: 0\n${i}% increased maximum Life`, `coin${i}`, 'poe2')!;
    build.itemSets = [
      { id: '1', title: 'First', equipped: { "Prospero's Coin 1": 'coin1', "Prospero's Coin 2": 'coin2' } },
      { id: '2', title: 'Second', equipped: { "Prospero's Coin 1": 'coin3', "Prospero's Coin 2": 'coin4' } },
    ];
    build.activeItemSetIndex = active;
    build.equipped = { ...build.itemSets[active]!.equipped };
    build.config.guardAmount = 500;
    build.config.rawInputs = { guardAmount: 250 };
    const xml = buildToPobXml(build);
    expect(xml.match(/name="guardAmount"/g)).toHaveLength(1);
    expect(xml).toContain('<Input name="guardAmount" number="500"');
    const imported = xmlToBuild(xml);
    expect(imported.config.guardAmount).toBe(500);
    expect(imported.config.rawInputs?.guardAmount).toBe(500);
    expect(imported.activeItemSetIndex).toBe(active);
    for (let set = 0; set < 2; set++) {
      for (let coin = 1; coin <= 2; coin++) {
        const slot = coin === 1 ? "Prospero's Coin 1" : "Prospero's Coin 2";
        const id = imported.itemSets![set]!.equipped[slot]!;
        expect(imported.items[id]!.explicits).toEqual([`${set * 2 + coin}% increased maximum Life`]);
      }
    }
    const again = xmlToBuild(buildToPobXml(imported));
    expect(again.config.guardAmount).toBe(500);
    expect(again.itemSets?.map(set => Object.keys(set.equipped))).toEqual(imported.itemSets?.map(set => Object.keys(set.equipped)));
  });
});
