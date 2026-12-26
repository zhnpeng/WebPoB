import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerBaseItems, type CompactBaseItemsPayload } from '@webpob/data';
import { calculateBuild } from '../index.js';

beforeAll(() => {
  const bases = JSON.parse(
    readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
  ) as CompactBaseItemsPayload;
  registerBaseItems(bases);
});

describe('PoE 2 effective equipped attribute requirements', () => {
  it('applies item-local reduced Attribute Requirements only to that item without double-counting or leaking to other slots', () => {
    const build = createEmptyBuild('poe2');
    build.level = 82;
    build.items = {
      bow: {
        id: 'bow',
        name: 'Test Warmonger Bow',
        baseName: 'Warmonger Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['20% reduced Attribute Requirements'],
      },
      gloves: {
        id: 'gloves',
        name: 'Test Burnished Gauntlets',
        baseName: 'Burnished Gauntlets',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: [],
      },
    };
    build.equipped = { 'Weapon 1': 'bow', Gloves: 'gloves' };

    const out = calculateBuild(build);
    expect(out.defence.attrReqDex).toBe(130);
    expect(out.defence.attrReqStr).toBe(37);
    expect(out.defence.attrReqInt).toBe(0);

    // IgnoreGlovesAttributeRequirements clears Gloves STR requirement while keeping Bow DEX requirement.
    build.config.customMods = 'Ignore Attribute Requirements to equip Gloves';
    const ignoredGloves = calculateBuild(build);
    expect(ignoredGloves.defence.attrReqStr).toBe(0);
    expect(ignoredGloves.defence.attrReqDex).toBe(130);

    // Localized CN and TW lines for ReducedLocalAttributeRequirements2 produce the same 130 DEX / 37 STR.
    build.config.customMods = '';
    for (const line of ['属性需求降低 20%', '減少20%能力值需求']) {
      build.items.bow!.explicits = [line];
      const locOut = calculateBuild(build);
      expect(locOut.defence.attrReqDex, line).toBe(130);
      expect(locOut.defence.attrReqStr, line).toBe(37);
    }
  });
});
