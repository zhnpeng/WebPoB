import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerBaseItems, type CompactBaseItemsPayload } from '@webpob/data';
import { calculateBuild, runCalcSetup } from '../index.js';

beforeAll(() => {
  const bases = JSON.parse(
    readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
  ) as CompactBaseItemsPayload;
  registerBaseItems(bases);
});

describe('PoE 2 effective equipped attribute requirements', () => {
  function equipment() {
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
    return build;
  }

  it('applies item-local reduced Attribute Requirements only to that item without double-counting or leaking to other slots', () => {
    const build = equipment();
    const out = calculateBuild(build);
    expect(out.defence.attrReqDex).toBe(130);
    expect(out.defence.attrReqStr).toBe(37);
    expect(out.defence.attrReqInt).toBe(0);

    // IgnoreGlovesAttributeRequirements clears Gloves STR requirement while keeping Bow DEX requirement.
    build.config.customMods = 'Ignore Attribute Requirements to equip Gloves';
    const ignoredGloves = calculateBuild(build);
    expect(ignoredGloves.defence.attrReqStr).toBe(0);
    expect(ignoredGloves.defence.attrReqDex).toBe(130);
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      StrRequirementsOnGloves: 0, DexRequirementsOnGloves: 0, 'DexRequirementsOnWeapon 1': 130,
    });

    // Localized CN and TW lines for ReducedLocalAttributeRequirements2 produce the same 130 DEX / 37 STR.
    build.config.customMods = '';
    for (const line of ['属性需求降低 20%', '減少20%能力值需求']) {
      build.items.bow!.explicits = [line];
      const locOut = calculateBuild(build);
      expect(locOut.defence.attrReqDex, line).toBe(130);
      expect(locOut.defence.attrReqStr, line).toBe(37);
      expect(runCalcSetup(build).db.getEvalContext().stats['DexRequirementsOnWeapon 1'], line).toBe(130);
    }
  });

  it.each([
    ['20% reduced Attribute Requirements', 29],
    ['20% increased Attribute Requirements', 44],
    ['Has no Attribute Requirements', 0],
  ] as const)('applies %s locally to both glove attributes', (line, expected) => {
    const build = equipment();
    build.items.gloves!.implicits = [`{crafted}${line}`];
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      StrRequirementsOnGloves: expected, DexRequirementsOnGloves: expected,
      EquippedAttrReqStr: expected, EquippedAttrReqDex: 130, 'DexRequirementsOnWeapon 1': 130,
    });
  });

  it('floors local requirements before global increases and uses the result for Heavy Armour', () => {
    const build = equipment();
    build.items.gloves!.explicits = ['20% reduced Attribute Requirements'];
    build.config.customMods = [
      'Equipment and Skill Gems have 20% increased Attribute Requirements',
      'Gain Armour equal to 110% of total Strength Requirements of Equipped Boots, Gloves and Helmet',
    ].join('\n');
    // PoB2 cce19dde floors 37 * 0.8 to 29, then 29 * 1.2 to 34. Armour gains ceil(34 * 1.1).
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      StrRequirementsOnGloves: 34, DexRequirementsOnGloves: 34, 'DexRequirementsOnWeapon 1': 156,
    });
    expect(calculateBuild(build).defence).toMatchObject({ attrReqStr: 34, attrReqDex: 156, armour: 113 });
  });

  it('waives main-hand Strength without dropping the glove requirements', () => {
    const build = equipment();
    build.items.bow!.baseName = 'Plated Mace';
    build.items.gloves!.explicits = ['20% reduced Attribute Requirements'];
    expect(runCalcSetup(build).db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(38);
    build.config.customMods = 'Ignore Strength Requirements of main hand Weapon';
    expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
      'StrRequirementsOnWeapon 1': 0, StrRequirementsOnGloves: 29, EquippedAttrReqStr: 29, EquippedAttrReqDex: 29,
    });
  });
});
