import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  exportCraftingItemToCore, getAffixCapacities, importCoreItemToCrafting, instantiateRolledMod,
  type CraftDataContext, type CraftingItemState,
} from './index.js';

let ctx: CraftDataContext;

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

function eligible(item: CraftingItemState, pool: 'jewel' | 'desecrated' = 'jewel') {
  const report = computePoolProbabilities(item, ctx, { pool });
  return [...report.prefixGroups, ...report.suffixGroups].flatMap(group => group.tiers);
}

describe('PoE 2 Time-Lost jewels (#45)', () => {
  it('preserves the four spawnable size and effect modifiers independently of passive grants', () => {
    const shared = ctx.mods.filter(mod => mod.w.radius_jewel);
    expect(shared.map(({ id, t, s, w }) => [id, t, s, w.radius_jewel])).toEqual([
      ['JewelRadiusMediumSize', 'P', ['Upgrades Radius to Medium'], 1],
      ['JewelRadiusLargeSize', 'P', ['Upgrades Radius to Large', '25% reduced Effect of Small Passive Skills in Radius'], 1],
      ['JewelRadiusSmallNodeEffect', 'S', ['(16-24)% increased Effect of Small Passive Skills in Radius'], 1],
      ['JewelRadiusNotableEffectNew', 'S', ['(16-24)% increased Effect of Notable Passive Skills in Radius'], 1],
    ]);
    for (const mod of shared) {
      for (const lines of [mod.sz, mod.stw]) {
        expect(lines).toHaveLength(mod.s.length);
        for (const line of lines!) {
          expect(line).toMatch(/范围|範圍/);
          expect(line).not.toMatch(/同时提供|同時賦予|[a-z]/i);
        }
      }
    }
  });

  it('labels all 190 jewel and 12 desecrated grant templates exactly once in each language', () => {
    // The other nine radius rows have no nodeType, including disabled legacy mods.
    const grants = ctx.mods.filter(m => /^(?:JewelRadius|CraftedJewelRadius|AbyssModRadiusJewel)/.test(m.id)
      && !/(?:Size|NodeEffect|NotableEffect(?:New)?|ToFire|ToCold|ToLightning)$/.test(m.id));
    expect(grants.filter(m => m.p === 'jewel')).toHaveLength(190);
    expect(grants.filter(m => m.p === 'desecrated')).toHaveLength(12);
    expect(grants.filter(m => m.s[0]?.startsWith('Small '))).toHaveLength(91);
    for (const mod of grants) {
      const small = mod.s[0]!.startsWith('Small ');
      const prefixes = {
        s: `${small ? 'Small' : 'Notable'} Passive Skills in Radius also grant `,
        sz: `范围内的${small ? '小型' : '核心'}天赋同时提供 `,
        stw: `範圍內的${small ? '小型' : '核心'}天賦同時賦予 `,
      };
      for (const key of ['s', 'sz', 'stw'] as const) {
        expect(mod[key], mod.id).toHaveLength(mod.s.length);
        for (const line of mod[key]!) {
          expect(line.startsWith(prefixes[key]), mod.id).toBe(true);
          const body = line.slice(prefixes[key].length);
          expect(body).not.toMatch(/Radius also grant|范围内的|範圍內的/);
          expect(body).toMatch(key === 's' ? /[a-z]/i : /[\u3400-\u9fff]/);
        }
      }
    }
  });

  it.each([
    ['Sapphire', 'int', 'JewelRadiusEnergyShieldDelay', 'JewelRadiusStunThresholdfromEnergyShield'],
    ['Ruby', 'str', 'JewelRadiusArmour', 'JewelRadiusStunThreshold'],
    ['Emerald', 'dex', 'JewelRadiusAccuracy', 'JewelRadiusAttackSpeed'],
  ] as const)('limits %s grants to its Time-Lost base and native attribute', (name, attr, prefix, suffix) => {
    const jewel = createBlankCraftingItem(`Time-Lost ${name}`, ctx, { rarity: 'RARE' });
    const tiers = eligible(jewel);
    const ids = (side: 'P' | 'S') => tiers.filter(t => t.side === side).map(t => t.mod.id);
    expect(ids('P')).toEqual(expect.arrayContaining(['JewelRadiusMediumSize', 'JewelRadiusLargeSize', prefix]));
    expect(ids('S')).toEqual(expect.arrayContaining(['JewelRadiusSmallNodeEffect', 'JewelRadiusNotableEffectNew', suffix]));
    for (const { mod } of tiers.filter(t => t.mod.s[0]?.includes('Radius also grant'))) {
      expect(mod.w[`${attr}_radius_jewel`], mod.id).toBe(1);
    }
    const abyss = (item: CraftingItemState) => eligible(item, 'desecrated')
      .filter(t => t.mod.id.startsWith('AbyssModRadiusJewel'));
    expect(abyss(jewel)).toHaveLength(12);
    const regular = createBlankCraftingItem(name, ctx, { rarity: 'RARE' });
    expect(abyss(regular)).toHaveLength(0);
    expect(eligible(regular).some(t => t.mod.id.includes('JewelRadius'))).toBe(false);
    expect(getAffixCapacities(regular)).toMatchObject({ maxPrefixes: 2, maxSuffixes: 2 });
    expect(getAffixCapacities({ ...jewel, rarity: 'MAGIC' })).toMatchObject({ maxPrefixes: 1, maxSuffixes: 1 });
  });

  it('crafts the four legal Sapphire affixes and preserves the radius and grants through PoB text', () => {
    const jewel = createBlankCraftingItem('Time-Lost Sapphire', ctx, { rarity: 'RARE' });
    expect(getAffixCapacities(jewel)).toMatchObject({ maxPrefixes: 2, maxSuffixes: 2 });
    expect(getAffixCapacities(createBlankCraftingItem('Sapphire Ring', ctx, { rarity: 'RARE' })))
      .toMatchObject({ maxPrefixes: 3, maxSuffixes: 3 });
    for (const [id, roll] of [
      ['JewelRadiusMediumSize', undefined], ['JewelRadiusEnergyShieldDelay', 6],
      ['JewelRadiusSmallNodeEffect', 24], ['JewelRadiusStunThresholdfromEnergyShield', 2],
    ] as const) {
      const tier = eligible(jewel).find(t => t.mod.id === id);
      expect(tier, id).toBeDefined();
      const { mod, side } = tier!;
      const affix = instantiateRolledMod(mod, side, () => 0, { explicitRolls: roll ? [roll] : [] });
      (side === 'P' ? jewel.prefixes : jewel.suffixes).push(affix);
    }
    expect(eligible(jewel)).toHaveLength(0);
    const item = exportCraftingItemToCore(jewel);
    expect(item.explicits).toEqual([
      'Upgrades Radius to Medium',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 2% of maximum Energy Shield to your Stun Threshold',
    ]);
    expect(item.rawText?.match(/^Radius: .*$/gm)).toEqual(['Radius: Medium']);
    expect(item.rawText).toBe(formatItemToPobText(item, 'poe2'));
    expect(parseItemText(item.rawText!, item.id, 'poe2')?.explicits).toEqual(item.explicits);
  });

  it('defaults to Small and retains both Large lines even for a fractured upgrade', () => {
    const jewel = createBlankCraftingItem('Time-Lost Emerald', ctx, { rarity: 'RARE' });
    expect(exportCraftingItemToCore(jewel).rawText).toContain('Radius: Small');
    jewel.prefixes.push(instantiateRolledMod(ctx.modById.get('JewelRadiusLargeSize')!, 'P', () => 0, { isFractured: true }));
    const item = exportCraftingItemToCore(jewel);
    expect(item.rawText).toContain('Radius: Large');
    expect(item.explicits).toHaveLength(2);
    expect(item.rawText).toContain(item.explicits.join('\n'));
    expect(exportCraftingItemToCore(createBlankCraftingItem('Emerald', ctx)).rawText).toBeUndefined();
  });

  it('imports a 4-affix Large Time-Lost Sapphire without saved craftState as 2P/2S with JewelRadiusLargeSize as one prefix', () => {
    const imported = importCoreItemToCrafting({
      id: 'workshop-large-sapphire',
      name: 'Time-Lost',
      baseName: 'Time-Lost Sapphire',
      slotType: 'Any',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: [
        'Upgrades Radius to Large',
        '25% reduced Effect of Small Passive Skills in Radius',
        'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
        '24% increased Effect of Small Passive Skills in Radius',
        'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
      ],
    }, ctx);
    expect(imported.prefixes.map(p => p.modId)).toEqual(['JewelRadiusLargeSize', 'JewelRadiusEnergyShieldDelay']);
    expect(imported.suffixes.map(s => s.modId)).toEqual(['JewelRadiusSmallNodeEffect', 'JewelRadiusStunThresholdfromEnergyShield']);
    expect(imported.prefixes[0]!.enLines).toEqual([
      'Upgrades Radius to Large',
      '25% reduced Effect of Small Passive Skills in Radius',
    ]);
  });

  it('requires in-bounds rolls for compound matching so shields keep separate affixes and armour matches the exact hybrid tier', () => {
    const shield = importCoreItemToCrafting({
      id: 'aged-tower-shield',
      name: 'Test Shield',
      baseName: 'Aged Tower Shield',
      slotType: 'Weapon 2',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['101% increased Armour', '+254 to Stun Threshold'],
    }, ctx);
    expect(shield.prefixes.map(p => p.modId)).toEqual(['LocalIncreasedPhysicalDamageReductionRatingPercent8_']);
    expect(shield.suffixes.map(s => s.modId)).toEqual(['StunThreshold10']);

    const mail = importCoreItemToCrafting({
      id: 'ancestral-mail',
      name: 'Test Mail',
      baseName: 'Ancestral Mail',
      slotType: 'Body Armour',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['+150 to Armour', '+142 to Evasion Rating'],
    }, ctx);
    expect(mail.prefixes.map(p => p.modId)).toEqual(['LocalBaseArmourAndEvasionRating8']);
    expect(mail.suffixes).toEqual([]);
  });
});
