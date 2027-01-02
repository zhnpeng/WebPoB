import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  POE2_SQUIRE_SLOTS, getWeaponSetForSlot, isMainHandWeaponSlot, type Build, type CalcOutput, type Item, type Locale,
} from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { getSlotLabel } from '@webpob/i18n';
import { AlliesTab } from '../components/AlliesTab';
import { ItemsTab, getBuildStashItems, removeBuildItem } from '../components/ItemsTab';
import { SkillsTab } from '../components/SkillsTab';
import { resolveWorkspaceAllies } from './alliesWorkspace';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { addItemToBuild } from './itemBuildTransition';
import { groupEquipmentSlots, isCraftableEquipmentSlot } from './itemSlotGroups';
import { fitsSquireSlot, inferCompatibleSquireSlot, isSquireOffhandDisabled, validatePoe2OffHandSlot } from './itemSlotRules';

const state = vi.hoisted(() => ({ build: undefined as unknown as Build, locale: 'en' as Locale, calc: undefined as CalcOutput | undefined }));
vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ ...state, calc: state.calc ?? createEmptyCalcOutput(state.build), treeRevision: 0 }),
}));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));

beforeAll(() => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../../public/data/${file}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('poe2-bases'));
  registerGemsData('poe2', read('poe2-gems'));
  registerTreeData(hydrateCompactTree(read('poe2-tree-1_0')));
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

describe('Squire actor and mounted skill in Allies', () => {
  it.each([
    {
      locale: 'en', actor: 'Squire Lv.92', skill: 'Mounted Skill: <strong class="text-amber-200">Falling Thunder',
      parts: ['Melee', 'Projectile'], attributes: ['Attributes', 'Str', 'Dex', 'Int'],
      charges: ['Max Charges', 'Power', 'Frenzy', 'Endurance'], ward: 'Runic Ward', damage: '77% less', more: '15% more',
    },
    {
      locale: 'zh-CN', actor: '侍从 Lv.92', skill: '挂载技能：<strong class="text-amber-200">霹雳闪',
      parts: ['近战', '投射物'], attributes: ['属性', '力量', '敏捷', '智慧'],
      charges: ['充能球上限', '暴击球', '狂怒球', '耐力球'], ward: '符文结界', damage: '总降 77%', more: '总增 15%',
    },
    {
      locale: 'zh-TW', actor: '侍從 Lv.92', skill: '掛載技能：<strong class="text-amber-200">崩雷鳴',
      parts: ['近戰', '投射物'], attributes: ['屬性', '力量', '敏捷', '智慧'],
      charges: ['充能球上限', '暴擊球', '狂怒球', '耐力球'], ward: '符文結界', damage: '總降 77%', more: '總增 15%',
    },
  ] as const)('localizes the actor, mounted skill, and defence in $locale', ({ locale, actor, skill, parts, attributes, charges, ward, damage, more }) => {
    const build = addItemToBuild(withGem(knight()), pillar, 'Squire Weapon 1');
    build.classId = 'Duelist';
    build.ascendancyId = 'Knight';
    build.tree.treeVersion = '1_0';
    build.skills[0]!.gems.push({ instanceId: 'thunder', gemId: 'poe2_fallingthunder', level: 20, quality: 0, enabled: true });
    const [squire] = resolveWorkspaceAllies(build);
    expect(squire).toBeDefined();
    const ally = {
      ...squire!,
      actorLevel: 92, str: 817, dex: 260, int: 220,
      lifeRegen: 309.4,
      runicWard: 47,
      maxPowerCharges: 4, maxFrenzyCharges: 3, maxEnduranceCharges: 3,
      damageTakenModPct: -77,
      mountedSkillName: { en: 'Falling Thunder', zh: '[FallingThunder|霹雳闪]', zhTw: '[FallingThunder|崩雷鳴]' },
      mountedSkillEffectiveLevel: 23,
      mountedSkillParts: [
        { index: 1, label: { en: 'Melee', zh: '[Melee|近战]', zhTw: '[Melee|近戰]' } },
        { index: 2, label: { en: 'Projectile', zh: '[Projectile|投射物]', zhTw: '[Projectile|投射物]' } },
      ],
      mountedSkillPartIndex: 2,
    };
    const calc = createEmptyCalcOutput(build);
    calc.offence.mainSkillGemInstanceId = 'thunder';
    calc.offence.mainSkillLevel = 23;
    state.build = build;
    state.locale = locale;
    state.calc = { ...calc, allies: [ally] };
    try {
      const html = renderToStaticMarkup(createElement(AlliesTab));
      for (const value of [
        'ally-actor-level-badge', actor, 'ally-squire-gear-bar', skill, 'Lv.23',
        'ally-squire-skill-part-switcher', 'ally-attributes-row', ...attributes, '817', '260', '220',
        'ally-max-charges-row', ...charges, '>4<', '>3<', 'ally-runic-ward-row', ward, '>47<',
        '309.4/s', 'ally-damage-taken-mod-row', damage,
      ]) expect(html).toContain(value);
      expect(html.split('309.4/s')).toHaveLength(3);
      expect(html).toMatch(new RegExp(`data-testid="ally-squire-part-btn-1" aria-pressed="false"[^>]*>${parts[0]}</button>`));
      expect(html).toMatch(new RegExp(`data-testid="ally-squire-part-btn-2" aria-pressed="true"[^>]*>${parts[1]}</button>`));
      expect(html).not.toMatch(/\[(?:FallingThunder|Melee|Projectile)\|/);
      if (locale !== 'en') {
        expect(html).not.toMatch(/Squire Lv\.|Falling Thunder|Mounted Skill|Melee|Projectile|Attributes|Max Charges|Endurance|Runic Ward|Damage Taken|77% less/);
      }

      // When a different player skill is selected as main, Allies still uses ally.mountedSkillEffectiveLevel (Lv.23).
      calc.offence.mainSkillGemInstanceId = 'another-gem';
      state.calc = { ...calc, allies: [{ ...ally, damageTakenModPct: 15, lifeRegen: 309, runicWard: undefined }] };
      const secondaryWithEffectiveLevel = renderToStaticMarkup(createElement(AlliesTab));
      expect(secondaryWithEffectiveLevel).toContain(more);
      expect(secondaryWithEffectiveLevel).toContain('Lv.23');
      expect(secondaryWithEffectiveLevel).toContain('309/s');
      expect(secondaryWithEffectiveLevel).not.toContain('309.4/s');
      expect(secondaryWithEffectiveLevel).not.toContain('ally-runic-ward-row');

      // Without mountedSkillEffectiveLevel, falls back cleanly to the gem's base level.
      state.calc = { ...calc, allies: [{ ...ally, mountedSkillEffectiveLevel: undefined, damageTakenModPct: 15 }] };
      const fallback = renderToStaticMarkup(createElement(AlliesTab));
      expect(fallback).toContain('Lv.20');
      expect(fallback).not.toContain('Lv.23');
    } finally {
      state.calc = undefined;
    }
  });
});
