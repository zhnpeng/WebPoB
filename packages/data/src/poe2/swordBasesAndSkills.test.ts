import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getBaseItemStats, hydrateCompactTree, lookupBaseNameZh, lookupBaseNameZhTw, registerBaseItems,
  registerLocaleOverlay, resolveBaseItemName, type CompactGemsPayload,
} from '../index.js';

const read = (name: string) => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
));

beforeAll(() => {
  registerBaseItems(read('bases'));
  registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
});

describe('PoE 2 sword base identities', () => {
  const twoHand = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword';
  const oneHand = 'Metadata/Items/Weapons/OneHandWeapons/OneHandSwords/FourOneHandSword';

  it.each([
    ['Twilight Longsword', 11], ['Montante (Bejewelled)', 17], ['Ornate Longsword', 19],
    ['Primordial Blade', 'Unique3'],
  ] as const)('separates jewel and augment sockets on %s', (base, id) => {
    expect(getBaseItemStats(base, 0, 'poe2')).toMatchObject({
      baseTypeId: twoHand + id, socketLimit: 1, jewelSocketLimit: 1, implicit: 'Bejewelled',
    });
  });

  it.each(['Montante (Bejewelled)', 'Runeforged Shortsword (#2)', 'Runeforged Arced Blade (#2)'])(
    'offers %s for the English display name without changing the default', variant => {
      const display = variant.slice(0, variant.lastIndexOf(' ('));
      expect(resolveBaseItemName(display, 'poe2')).toBe(display);
      expect(resolveBaseItemName(display, 'poe2', undefined, names => names.find(n => n === variant))).toBe(variant);
    },
  );

  it('resolves Montante by ID before implicit and defaults to the area base', () => {
    const plain = getBaseItemStats('Montante', 0, 'poe2');
    expect(plain).toMatchObject({ baseTypeId: twoHand + 13, socketLimit: 4, implicit: '(15-20)% increased Area of Effect for Attacks' });
    expect(plain?.jewelSocketLimit).toBeUndefined();
    for (const implicit of ['Bejewelled', '珠光宝气', '珠光寶氣']) {
      const implicits = [implicit];
      expect(getBaseItemStats('Montante', 0, 'poe2', { implicits })?.baseTypeId).toBe(twoHand + 17);
      expect(getBaseItemStats('Montante', 0, 'poe2', { implicits, baseTypeId: twoHand + 13 })).toEqual(plain);
    }
  });

  it.each([
    ['Shortsword', '1a', 74, 110, 1.55, 5, '符文短剑', '符鍛短劍'],
    ['Shortsword (#2)', '1b', 47, 71, 1.55, 8, '符文短剑', '符鍛短劍'],
    ['Sanctuary Sword', '3', 57, 95, 1.45, 5, '符文庇护之剑', '符鍛聖域之劍'],
    ['Arced Blade', '6', 46, 86, 1.4, 5, '符文弧刃长剑', '符鍛弧形彎刀'],
    ['Arced Blade (#2)', '6b', 46, 85, 1.4, 10, '符文弧刃长剑', '符鍛弧形彎刀'],
  ] as const)('looks up Runeforged %s by ID and localized display name', (suffix, id, physicalMin, physicalMax, attacksPerSecond, critChance, cn, tw) => {
    const name = 'Runeforged ' + suffix;
    const display = name.replace(' (#2)', '');
    const twoHanded = id.startsWith('6');
    const baseTypeId = (twoHanded ? twoHand : oneHand) + 'Verisium' + id;
    const stats = getBaseItemStats(display, 0, 'poe2', { baseTypeId });
    expect(stats).toEqual(getBaseItemStats(name, 0, 'poe2'));
    expect(stats).toMatchObject({
      baseTypeId, socketLimit: twoHanded ? 4 : 3,
      weapon: { physicalMin, physicalMax, attacksPerSecond, critChance, twoHanded },
    });
    if (!twoHanded) expect(stats?.implicit).toBe('Grants Skill: Parry');
    expect(lookupBaseNameZh(name, 'poe2')).toBe(cn);
    expect(lookupBaseNameZhTw(name, 'poe2')).toBe(tw);
    expect(resolveBaseItemName(tw, 'poe2')).toBe(display);
    expect(resolveBaseItemName(cn, 'poe2')).toBe(cn === '符文短剑' ? 'Runic Shortsword' : display);
  });
});

it('uses DPS for Infernal Step and 60 Spirit per Enduring Legacy banner', () => {
  const { gems } = read('gems') as CompactGemsPayload;
  const step = gems.find(g => g.id === 'poe2_infernalstep')!;
  expect(step.sdata).toMatchObject({ BaseMultiplier: 2.45, attackSpeedMultiplier: -51, baseFlickers: 2, fireDamagePerFlame: 400, flickerMoreSpeed: 113 });
  expect(step.sdata).not.toHaveProperty('showAverage');
  expect(gems.find(g => g.id === 'poe2_enduringlegacy')?.sdata).toEqual({ enduringLegacyReservationFlatSpirit: 60 });
});

it('distinguishes the five quest flags from rewards and free nodes on the 1.0.1 orbits', () => {
  const tree = hydrateCompactTree(read('tree-1_0'));
  const flags = Object.values(tree.nodes).filter(n => n.isQuestFlagNode);
  expect(flags.map(n => n.id)).toEqual([13254, 30100, 34567, 38813, 60251]);
  for (const node of flags) {
    expect(node.isQuestReward).toBeFalsy();
    expect(node.isFreeAllocate).toBeFalsy();
  }
  expect(tree.nodes[9323]).toMatchObject({ x: -10698, y: -2831, orbit: 2, orbitRadius: 164 });
  expect(tree.nodes[11705]).toMatchObject({ x: tree.nodes[2516]!.x, y: tree.nodes[2516]!.y });
});
