import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  POE2_SQUIRE_SLOTS, getWeaponSetForSlot, isMainHandWeaponSlot, type Build, type Item, type Locale,
} from '@webpob/core';
import { createEmptyBuild, registerBaseItems } from '@webpob/data';
import { getSlotLabel } from '@webpob/i18n';
import { ItemsTab, getBuildStashItems, removeBuildItem } from '../components/ItemsTab';
import { SkillsTab } from '../components/SkillsTab';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { addItemToBuild } from './itemBuildTransition';
import { groupEquipmentSlots, isCraftableEquipmentSlot } from './itemSlotGroups';
import { fitsSquireSlot, inferCompatibleSquireSlot, isSquireOffhandDisabled, validatePoe2OffHandSlot } from './itemSlotRules';

const state = vi.hoisted(() => ({ build: undefined as unknown as Build, locale: 'en' as Locale }));
vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ ...state, calc: createEmptyCalcOutput(state.build), treeRevision: 0 }),
}));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));

beforeAll(() => {
  registerBaseItems(JSON.parse(readFileSync(new URL('../../public/data/poe2-bases.json', import.meta.url), 'utf8')));
});

const pillar: Item = {
  id: '18', name: 'Pillar of the Caged God', nameZh: '囚神杵', baseName: 'Long Quarterstaff',
  slotType: 'Weapon 1', rarity: 'UNIQUE', quality: 20, implicits: [], explicits: [],
  weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
};
const shield: Item = { ...pillar, name: 'Shield', id: '19', slotType: 'Weapon 2', baseName: 'Test Buckler', weaponStats: undefined };
const sword: Item = { ...pillar, id: '20', name: 'Sword', baseName: 'Test Sword',
  weaponStats: { ...pillar.weaponStats!, weaponType: 'Sword', twoHanded: false } };

function knight() {
  const build = createEmptyBuild('poe2');
  build.tree.allocatedNodeIds = [52006];
  build.items = { '18': pillar };
  return build;
}

function withGem(build: Build) {
  build.skills = [{ id: 'squire', label: 'Summon Squire', enabled: true,
    gems: [{ instanceId: 'g', gemId: 'poe2_summonsquire', level: 1, quality: 0, enabled: true }] }];
  return build;
}

describe('Squire equipment', () => {
  it('isolates six slots from player weapon sets, gated by game and Squire state', () => {
    const group = (build: Build) => groupEquipmentSlots(['Weapon 1', ...POE2_SQUIRE_SLOTS], build)
      .find(entry => entry.id === 'squire');
    expect(group(createEmptyBuild('poe2'))).toBeUndefined();
    expect(group(withGem(createEmptyBuild('poe1')))).toBeUndefined();
    const occupied = addItemToBuild(createEmptyBuild('poe2'), pillar, 'Squire Weapon 1');
    for (const build of [knight(), withGem(createEmptyBuild('poe2')), occupied]) {
      expect(group(build)?.slots).toEqual(POE2_SQUIRE_SLOTS);
    }
    for (const slot of POE2_SQUIRE_SLOTS) {
      expect(isCraftableEquipmentSlot(slot)).toBe(true);
      expect(isMainHandWeaponSlot(slot)).toBe(false);
      expect(getWeaponSetForSlot(slot)).toBeNull();
    }
  });

  it('uses Quarterstaff metadata even when the item has Staff attack stats and the library has none', () => {
    expect(fitsSquireSlot({ baseName: pillar.baseName }, 'Squire Weapon 1')).toBe(true);
    expect(fitsSquireSlot(pillar, 'Squire Weapon 2')).toBe(false);
    const build = addItemToBuild(knight(), shield, 'Squire Weapon 2');
    build.equipped['Weapon 2'] = 'player';
    const next = addItemToBuild(build, pillar, 'Squire Weapon 1');
    expect(next.equipped['Weapon 2']).toBe('player');
    expect(next.equipped['Squire Weapon 2']).toBeUndefined();
    expect(isSquireOffhandDisabled(next.equipped, next.items)).toBe(true);
    expect(validatePoe2OffHandSlot(next, shield, 'Squire Weapon 2').valid).toBe(false);
    expect(inferCompatibleSquireSlot(shield, next.equipped, next.items)).toBeUndefined();
    state.build = next;
    const html = renderToStaticMarkup(createElement(ItemsTab));
    expect(html).toMatch(/data-testid="paperdoll-slot-Squire Weapon 2"[^>]*disabled/);
    expect(html).toContain('opacity-30 grayscale');
    expect(html).not.toContain('poe2-squire-empty-hint');
    expect(html).not.toContain('stash-equip-squire-19');
  });

  it('prefers a free hand for a one-handed sword and keeps shields in the off hand', () => {
    for (const slot of ['Squire Weapon 1', 'Squire Weapon 2'] as const) {
      expect(fitsSquireSlot(sword, slot)).toBe(true);
      expect(fitsSquireSlot(shield, slot)).toBe(slot === 'Squire Weapon 2');
      expect(fitsSquireSlot({ baseName: 'Test Shield' }, slot)).toBe(slot === 'Squire Weapon 2');
    }
    expect(inferCompatibleSquireSlot(sword, { 'Squire Weapon 1': '20' }, { '20': sword })).toBe('Squire Weapon 2');
  });

  it.each(['Talisman', 'Bow', 'Crossbow', 'Wand', 'Staff', 'Sceptre', 'Focus', 'Quiver', 'Ring'])(
    'rejects %s in both hands', type => {
      expect(inferCompatibleSquireSlot({ ...shield, baseName: 'Test ' + type }, {}, {})).toBeUndefined();
    });

  it.each(['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const)('matches only the corresponding %s slot', slot => {
    expect(POE2_SQUIRE_SLOTS.filter(target => fitsSquireSlot({ baseName: 'Synthetic', slotType: slot }, target)))
      .toEqual(['Squire ' + slot]);
  });

  it.each(['poe1', 'poe2'] as const)('shows the general stash without Squire controls on ordinary %s builds', game => {
    state.build = createEmptyBuild(game);
    state.locale = 'en';
    state.build.items = { '18': pillar, '19': { ...shield, name: 'Test Sceptre', baseName: 'Shrine Sceptre' } };
    const html = renderToStaticMarkup(createElement(ItemsTab));
    expect(html).toContain('build-stash-items');
    expect(html).not.toContain('stash-equip-squire-');
    expect(html).not.toContain('poe2-squire-paperdoll');
    if (game === 'poe2') {
      const stash = html.split('data-testid="build-stash-items"')[1]?.split('</section>')[0];
      expect(stash).toContain('>Main</button>');
      expect(stash).toContain('>Off</button>');
    }
  });

  it('excludes bound items and tree jewels, and protects items shared by other sets', () => {
    const build = knight();
    build.items = { '18': pillar, '19': shield, '20': sword };
    build.equipped = { 'Weapon 1 Swap': '20' };
    build.tree.socketedJewels = { 42: '19' };
    expect(getBuildStashItems(build)).toEqual([{ item: pillar, target: 'Squire Weapon 1' }]);
    expect(removeBuildItem(build, '19')).toBe(build);
    expect(removeBuildItem(build, '18').items['18']).toBeUndefined();
    build.itemSets = [{ id: '1', title: 'A', equipped: build.equipped }, { id: '2', title: 'B', equipped: { 'Weapon 1': '18' } }];
    expect(removeBuildItem(build, '18')).toBe(build);
  });

  it.each([
    ['en', 'Squire Equipment', 'Build Stash (Unequipped Items)', 'Equip to Squire', 'share codes'],
    ['zh-CN', '侍从装备', '构筑暂存箱（未装备物品）', '装备给侍从', '分享码'],
    ['zh-TW', '侍從裝備', '流派暫存箱（未裝備物品）', '裝備給侍從', '分享碼'],
  ] as const)('renders empty gear guidance, stash and Skills shortcut in %s', (locale, title, stash, action, sharing) => {
    state.build = withGem(knight());
    state.locale = locale;
    const html = renderToStaticMarkup(createElement(ItemsTab));
    for (const value of ['poe2-squire-paperdoll', 'poe2-squire-empty-hint', 'GGG', sharing, title, stash, action,
      'build-stash-items', 'stash-equip-squire-18', locale === 'en' ? pillar.name : '囚神杵']) expect(html).toContain(value);
    for (const slot of POE2_SQUIRE_SLOTS) {
      expect(html.split('data-testid="paperdoll-slot-' + slot + '"')).toHaveLength(2);
      expect(html).toContain(getSlotLabel(locale, slot));
    }
    state.build = addItemToBuild(state.build, pillar, 'Squire Weapon 1');
    const skills = renderToStaticMarkup(createElement(SkillsTab));
    expect(skills).toContain('skills-squire-gear-summary');
    expect(skills).toContain(locale === 'en' ? pillar.name : '囚神杵');
  });
});
