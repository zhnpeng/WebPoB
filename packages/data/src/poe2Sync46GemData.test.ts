import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KeywordFlag } from '@webpob/core';
import { registerGemsData, type CompactGemEntry, type CompactGemsPayload } from './treeLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

function readJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, relPath), 'utf8')) as T;
}

const VIPERS_BITE_MANA_BY_LEVEL: readonly number[] = [
  9, 10, 12, 14, 15, 17, 19, 22, 24, 27,
  29, 32, 35, 38, 42, 46, 50, 54, 58, 63,
  68, 73, 79, 85, 91, 98, 105, 113, 121, 129,
  138, 148, 158, 169, 180, 192, 205, 218, 232, 247,
];

function mergedSkillDataAt(gem: CompactGemEntry, level: number): Record<string, number | boolean | string> {
  const levelSdata = level === 20 ? undefined : gem.ls?.[String(level)]?.sdata;
  return { ...(gem.sdata ?? {}), ...(levelSdata ?? {}) };
}

describe('PoE 2 1.0 Sync 46 gem data contract (#2853, #2838, #2827, #2849)', () => {
  const payload = readJson<CompactGemsPayload>('poe2-gems.json');
  const iconCatalog = readJson<{ icons: Record<string, string> }>('gem-icons/poe2.json');
  const twOverlay = readJson<{ gems: Record<string, string> }>('poe2-i18n-zh-TW.json');
  const byId = new Map(payload.gems.map((g) => [g.id, g]));
  const hydrated = registerGemsData('poe2', payload);
  const hydratedById = new Map(hydrated.map((g) => [g.id, g]));

  it('preserves exact 1,366 catalog count, pre1Gems, trilingual labels, and icon coverage', () => {
    expect(payload.count).toBe(1366);
    expect(payload.gems).toHaveLength(1366);
    expect(hydrated).toHaveLength(1366);
    expect(payload.pre1Gems).toHaveLength(1);
    expect(payload.pre1Gems?.[0]?.id).toBe('poe2_ascendancypoisonousconcoction');

    const syncedSpecs: Array<[string, string, string, string]> = [
      ['poe2_enfeeble', 'Enfeeble', '衰弱', '衰弱'],
      ['poe2_vipersbite', "Viper's Bite", '毒蛇之咬', '毒蛇噬咬'],
      ['poe2_shockandawe', 'Shock and Awe', '雷霆震慑', '雷霆震懾'],
      ['poe2_scrapcollector', 'Scrap Collector', '废料回收', '碎屑回收'],
      ['poe2_wyvernflamebreath', 'Flame Breath', '龙炎吐息', '火焰吐息'],
      ['poe2_corruptingcrysupport', 'Corrupting Cry I', '腐化战吼 I', '汙染戰吼 I'],
      ['poe2_corruptingcrysupporttwo', 'Corrupting Cry II', '腐化战吼 II', '汙染戰吼 II'],
      ['poe2_corruptingcrysupportthree', "Paquate's Pact", '帕夸特的契约', '帕科特的協議'],
      ['poe2_skewer', 'Skewer', '穿膛', '無情刺穿'],
    ];

    for (const [id, en, zh, zhTw] of syncedSpecs) {
      const compact = byId.get(id);
      expect(compact, id).toBeDefined();
      expect(compact!.en, `${id}:en`).toBe(en);
      expect(compact!.zh, `${id}:zh`).toBe(zh);
      expect(compact!.zhTw, `${id}:zhTw`).toBe(zhTw);
      expect(twOverlay.gems[id], `${id}:twOverlay`).toMatch(/[\u3400-\u9fff]/);
      expect(iconCatalog.icons[id], `${id}:icon`).toMatch(/^\/data\/gem-icons\/art\/[0-9a-f]+\.(?:webp|png)$/);
    }
  });

  it('Enfeeble (#2853): applies enemy Damage MORE uniformly without Unique negation across all levels', () => {
    const gem = byId.get('poe2_enfeeble')!;
    const lv20Dmg = gem.cmods?.find((m) => m.n === 'Damage' && m.t === 'MORE' && m.tg === 'enemy');
    expect(lv20Dmg).toEqual({ n: 'Damage', t: 'MORE', tg: 'enemy', v: -29 });
    expect(lv20Dmg?.tags).toBeUndefined();

    const expectedByLevel: Array<[number, number]> = [
      [1, -20],
      [2, -20],
      [3, -21],
      [10, -24],
      [11, -25],
      [13, -26],
      [19, -29],
      [20, -29],
      [21, -30],
      [30, -34],
      [40, -37],
    ];
    for (const [lv, expectedVal] of expectedByLevel) {
      const cmods = (lv === 20 ? gem.cmods : gem.ls?.[String(lv)]?.cmods) ?? gem.cmods ?? [];
      const dmgMods = cmods.filter((m) => m.n === 'Damage' && m.t === 'MORE' && m.tg === 'enemy');
      expect(dmgMods, `Enfeeble Lv.${lv}`).toHaveLength(1);
      expect(dmgMods[0]!.v, `Enfeeble Lv.${lv} value`).toBe(expectedVal);
      expect(dmgMods[0]!.tags, `Enfeeble Lv.${lv} must not exclude Unique`).toBeUndefined();
    }

    // Verify zero Unique condition tags remain at any level 1..40
    for (let lv = 1; lv <= 40; lv++) {
      const cmods = (lv === 20 ? gem.cmods : gem.ls?.[String(lv)]?.cmods) ?? [];
      for (const mod of cmods) {
        expect(mod.tags?.some((t) => t.type === 'Condition' && t.var === 'Unique'), `Lv.${lv}`).not.toBe(true);
      }
    }

    const hyd = hydratedById.get('poe2_enfeeble')!;
    const hydDmg = hyd.compiledMods?.find((m) => m.name === 'Damage' && m.type === 'MORE' && m.target === 'enemy');
    expect(hydDmg?.value).toBe(-29);
    expect(hydDmg?.tags).toBeUndefined();
  });

  it("Viper's Bite (#2853): syncs exact per-level mana costs Lv.1=9..Lv.20=63..Lv.40=247", () => {
    const gem = byId.get('poe2_vipersbite')!;
    expect(gem.mc).toBe(63);

    for (let lv = 1; lv <= 40; lv++) {
      const expectedMc = VIPERS_BITE_MANA_BY_LEVEL[lv - 1]!;
      const actualMc = lv === 20 ? gem.mc : gem.ls?.[String(lv)]?.mc;
      expect(actualMc, `Viper's Bite Lv.${lv} mc`).toBe(expectedMc);
      if (lv !== 20) {
        expect(gem.parts?.[1]?.ls?.[String(lv)]?.mc, `Viper's Bite Serpent Lv.${lv} mc`).toBe(expectedMc);
      }
    }

    const hyd = hydratedById.get('poe2_vipersbite')!;
    expect(hyd.manaCost).toBe(63);
    expect(hyd.levelScaling?.[1]?.manaCost).toBe(9);
    expect(hyd.levelScaling?.[10]?.manaCost).toBe(27);
    expect(hyd.levelScaling?.[30]?.manaCost).toBe(129);
    expect(hyd.levelScaling?.[40]?.manaCost).toBe(247);
  });

  it('Shock and Awe (#2838): aligns Lv.1-2 attack added lightning and Lv.3-40 buff scaling cleanly', () => {
    const gem = byId.get('poe2_shockandawe')!;

    // Lv.20 top-level must NOT carry the pre-#2838 misaligned LightningMax=2 or "Adds 0 to 2" line
    expect(gem.cmods).toEqual([
      { n: 'CanPerformSkillWhileMoving', t: 'FLAG', v: true },
      { n: 'SkillMovementSpeed', t: 'MORE', v: -50 },
    ]);
    expect(gem.st).toEqual([
      'Requires 50 Glory to use',
      'This Skill generates 5 Glory when you Shock a target',
    ]);
    expect(gem.stZh).toHaveLength(2);
    expect(gem.stZhTw).toHaveLength(2);
    expect(mergedSkillDataAt(gem, 20)).toMatchObject({
      duration: 10,
      buffAddedAttackLightningMin: 2,
      buffAddedAttackLightningMax: 47,
    });

    // Lv.1 & Lv.2: direct added attack lightning (1-7, 1-8) and 0-0 buff
    for (const [lv, min, max] of [
      [1, 1, 7],
      [2, 1, 8],
    ] as const) {
      const snap = gem.ls?.[String(lv)];
      expect(snap?.st, `Shock and Awe Lv.${lv} st`).toEqual([`Adds ${min} to ${max} Lightning Damage to Attacks`]);
      expect(snap?.cmods, `Shock and Awe Lv.${lv} cmods`).toContainEqual({
        k: KeywordFlag.Attack,
        n: 'LightningMin',
        t: 'BASE',
        v: min,
      });
      expect(snap?.cmods, `Shock and Awe Lv.${lv} cmods`).toContainEqual({
        k: KeywordFlag.Attack,
        n: 'LightningMax',
        t: 'BASE',
        v: max,
      });
      expect(mergedSkillDataAt(gem, lv)).toMatchObject({
        buffAddedAttackLightningMin: 0,
        buffAddedAttackLightningMax: 0,
      });
    }

    // Lv.3..40: zero direct LightningMin/LightningMax cmods, zero corrupted st lines, exact buff range
    for (let lv = 3; lv <= 40; lv++) {
      if (lv !== 20) {
        const snap = gem.ls?.[String(lv)];
        expect(snap?.cmods, `Shock and Awe Lv.${lv} should inherit clean cmods`).toBeUndefined();
        expect(snap?.st, `Shock and Awe Lv.${lv} should not carry corrupted Adds 0 to X st`).toBeUndefined();
      }
    }
    for (const [lv, bMin, bMax] of [
      [3, 1, 10],
      [4, 1, 11],
      [10, 1, 22],
      [13, 1, 28],
      [14, 2, 31],
      [20, 2, 47],
      [30, 4, 81],
      [40, 7, 124],
    ] as const) {
      expect(mergedSkillDataAt(gem, lv), `Shock and Awe Lv.${lv} buff`).toMatchObject({
        buffAddedAttackLightningMin: bMin,
        buffAddedAttackLightningMax: bMax,
      });
    }

    // Hydrated zh-TW stats must stay 100% CJK with zero leaked English lines
    const hyd = hydratedById.get('poe2_shockandawe')!;
    expect(hyd.statsZhTw).toHaveLength(2);
    for (const line of hyd.statsZhTw ?? []) {
      expect(line).toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('Scrap Collector (#2838): grants 0 max Ordnance at Lv.1-10 and +1 max Ordnance from Lv.11-40', () => {
    const gem = byId.get('poe2_scrapcollector')!;
    for (let lv = 1; lv <= 40; lv++) {
      const sdata = mergedSkillDataAt(gem, lv);
      const expectedOrdnance = lv <= 10 ? 0 : 1;
      expect(sdata.maxOrdnanceBonus, `Scrap Collector Lv.${lv} maxOrdnanceBonus`).toBe(expectedOrdnance);
    }
    expect(mergedSkillDataAt(gem, 1).scrapRemnantChancePct).toBe(47);
    expect(mergedSkillDataAt(gem, 10).scrapRemnantChancePct).toBe(65);
    expect(mergedSkillDataAt(gem, 11).scrapRemnantChancePct).toBe(67);
    expect(mergedSkillDataAt(gem, 20).scrapRemnantChancePct).toBe(85);
    expect(mergedSkillDataAt(gem, 40).scrapRemnantChancePct).toBe(105);

    const hyd = hydratedById.get('poe2_scrapcollector')!;
    expect(hyd.levelScaling?.[10]?.skillData?.maxOrdnanceBonus).toBe(0);
    expect(hyd.levelScaling?.[11]?.skillData?.maxOrdnanceBonus).toBe(1);
    expect(hyd.skillData?.maxOrdnanceBonus).toBe(1);
  });

  it('Wyvern Flame Breath (#2827): includes CooldownDoesNotLimitSkillSpeed flag in compiledMods', () => {
    const gem = byId.get('poe2_wyvernflamebreath')!;
    expect(gem.cmods).toContainEqual({
      n: 'CooldownDoesNotLimitSkillSpeed',
      t: 'FLAG',
      v: true,
    });
    expect(gem.cmods).toContainEqual({
      n: 'SkillPhysicalDamageConvertToFire',
      t: 'BASE',
      v: 100,
    });

    const hyd = hydratedById.get('poe2_wyvernflamebreath')!;
    expect(hyd.compiledMods).toContainEqual(
      expect.objectContaining({
        name: 'CooldownDoesNotLimitSkillSpeed',
        type: 'FLAG',
        value: true,
      }),
    );
  });

  it("Corrupting Cry I / II & Paquate's Pact (#2849): sync CorruptedBloodAmount and drop legacy stack mods", () => {
    const specs: Array<{
      id: string;
      trigId: string;
      expectedByLevel: Array<[number, number]>;
    }> = [
      {
        id: 'poe2_corruptingcrysupport',
        trigId: 'TriggeredCorruptingCryPlayer',
        expectedByLevel: [[1, 13], [10, 259], [20, 1458], [30, 7691], [40, 46183]],
      },
      {
        id: 'poe2_corruptingcrysupporttwo',
        trigId: 'TriggeredCorruptingCryTwoPlayer',
        expectedByLevel: [[1, 13], [10, 259], [20, 1458], [30, 7691], [40, 46183]],
      },
      {
        id: 'poe2_corruptingcrysupportthree',
        trigId: 'TriggeredCorruptingCryThreePlayer',
        expectedByLevel: [[1, 25], [10, 476], [20, 2372], [30, 10599], [40, 51546]],
      },
    ];

    const removedModNames = new Set([
      'dotIsCorruptingBlood',
      'Multiplier:CorruptingCryMaxStages',
      'CorruptingCryStagesFromWarcry',
    ]);

    for (const { id, trigId, expectedByLevel } of specs) {
      const gem = byId.get(id)!;
      expect(gem.additionalGrantedEffectIds, `${id}:additionalGrantedEffectIds`).toEqual([trigId]);
      expect(gem.sdata?.debuff, `${id}:debuff`).toBe(true);
      for (const [lv, expectedAmount] of expectedByLevel) {
        expect(mergedSkillDataAt(gem, lv).CorruptedBloodAmount, `${id} Lv.${lv}`).toBe(expectedAmount);
      }
      for (const mod of gem.cmods ?? []) {
        expect(removedModNames.has(mod.n), `${id} legacy mod ${mod.n}`).toBe(false);
        expect(
          mod.tags?.some((t) => t.type === 'Multiplier' && t.var === 'CorruptingCryStageAfterFirst'),
          `${id} legacy stage multiplier`,
        ).not.toBe(true);
      }
    }

    // Corrupting Cry I retains its 30% less Warcry Area of Effect modifier
    expect(byId.get('poe2_corruptingcrysupport')!.cmods).toEqual([
      { k: KeywordFlag.Warcry, n: 'AreaOfEffect', t: 'MORE', v: -30 },
    ]);
  });

  it('Skewer (#2853): retains intact attack multiplier, mana cost, and DualWielding mods', () => {
    const gem = byId.get('poe2_skewer')!;
    expect(gem.am).toBe(281);
    expect(gem.mc).toBe(121);
    expect(gem.cmods).toContainEqual({
      n: 'Damage',
      t: 'MORE',
      tags: [{ type: 'Condition', var: 'DualWielding' }],
      v: 30,
    });
  });
});
