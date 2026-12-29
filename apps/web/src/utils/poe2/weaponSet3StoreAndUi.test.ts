import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GemDefinition, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, getRuleset, registerTreeData, setRegisteredGems } from '@webpob/data';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { validatePoe2OffHandSlot, canWieldTwoHandedMartialInOneHand } from '../itemSlotRules';
import { buildSpiritSkillRows, spiritSkillStatus } from '../combatControls';

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.0.0');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});
vi.mock('@webpob/calc/diagnostics', () => import('../../../../../packages/calc/src/diagnostics'));
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));
// SSR uses the live snapshot while all store actions remain real.
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  const store = actual.useWebPobStore;
  return { ...actual, useWebPobStore: Object.assign(
    (selector?: (state: ReturnType<typeof store.getState>) => unknown) => selector ? selector(store.getState()) : store.getState(), store,
  ) };
});
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { TopBar } from '../../components/TopBar';
import { EquipmentPaperdoll } from '../../components/EquipmentPaperdoll';
import { SidebarStats } from '../../components/SidebarStats';
import { SkillsTab } from '../../components/SkillsTab';

const node = (id: number, adjacent: number[], extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, adjacent, name: { en: `Node ${id}`, zh: `节点 ${id}` }, kind: 'small', x: id * 10, y: 0, stats: [], ...extra,
});
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0_set3_web', isOfficialFull: true,
  classStartNodeIds: { Warrior: 1 }, bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
  nodes: {
    1: node(1, [2], { kind: 'start', classStartId: 'Warrior' }),
    2: node(2, [1, 3, 4]), 3: node(3, [2, 5]), 4: node(4, [2]), 5: node(5, [3]),
    103: node(103, [2, 5], { shadowOfNodeId: 3 }),
    50042: node(50042, [], { kind: 'notable', ascendancyId: 'Master at Arms' }),
  },
};
function fixture(third = true): Build {
  const build = createEmptyBuild('poe2');
  return { ...build, id: 'set3-web', classId: 'Warrior', ascendancyId: '', activeWeaponSet: 1,
    skills: [{ id: 'skill', enabled: true, label: 'Synthetic skill', weaponSets: [1, 2, 3], gems: [] }],
    tree: { ...build.tree, treeVersion: tree.version, allocatedNodeIds: third ? [1, 2, 50042] : [1, 2],
      weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects: {} },
  };
}
const weapon = (id: string, type: NonNullable<Item['weaponStats']>['weaponType'], twoHanded = false): Item => ({
  id, name: id, baseName: type, slotType: 'Weapon 1', rarity: 'RARE', quality: 0, implicits: [], explicits: [],
  weaponStats: { weaponType: type, twoHanded, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
});
beforeAll(() => registerTreeData(tree));
beforeEach(() => {
  const build = fixture();
  store.setState({ build, calc: createEmptyCalcOutput(build), calcReady: false, dataLoading: false,
    past: [], future: [], treePaintMode: 'set3' });
});

describe('native Set III store transitions', () => {
  it('canonicalizes and moves path nodes out of both other sets, then reconciles allocation order', () => {
    const build = fixture();
    build.tree.weaponSet1NodeIds = [3];
    build.tree.weaponSet2NodeIds = [103];
    build.tree.allocationOrder = [2, 3];
    store.setState({ build });
    store.getState().togglePassiveNode(5);
    const next = store.getState().build;
    expect(next.tree.weaponSet1NodeIds).toEqual([]);
    expect(next.tree.weaponSet2NodeIds).toEqual([]);
    expect(next.tree.weaponSet3NodeIds).toEqual([3, 5]);
    expect(next.tree.allocationOrder).toEqual(expect.arrayContaining([2, 3, 5]));
    expect(next.tree.allocationOrder!.indexOf(3)).toBeLessThan(next.tree.allocationOrder!.indexOf(5));
    store.getState().unallocatePassiveNode(103);
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([]);
    expect(store.getState().build.tree.allocationOrder).not.toContain(3);
    expect(store.getState().build.tree.allocationOrder).not.toContain(5);
  });

  it('moves a Set III node into shared allocation and prunes Set III on shared trunk removal', () => {
    store.getState().togglePassiveNode(5);
    store.getState().setTreePaintMode('shared');
    store.getState().togglePassiveNode(3);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(3);
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([5]);
    store.getState().unallocatePassiveNode(2);
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([]);
  });

  it('falls back to shared painting on unlock removal, undo/redo, and guarded setTreePaintMode', () => {
    store.getState().unallocatePassiveNode(50042);
    expect(store.getState().treePaintMode).toBe('shared');
    // Setting set3 while no third-set state exists must be rejected back to shared.
    store.getState().setTreePaintMode('set3');
    expect(store.getState().treePaintMode).toBe('shared');

    // Undo/Redo history transition: add custom-mod unlock, select set3, then undo back to 2-set state.
    const twoSet = fixture(false);
    store.setState({ build: twoSet, past: [], future: [], treePaintMode: 'shared' });
    store.getState().updateConfig({ customMods: 'Gain an additional Weapon Set' });
    store.getState().setTreePaintMode('set3');
    expect(store.getState().treePaintMode).toBe('set3');
    store.getState().undo();
    expect(store.getState().treePaintMode).toBe('shared');
    // Clicking node 3 after undo must allocate shared, NOT create Set III allocations.
    store.getState().togglePassiveNode(3);
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([]);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(3);

    // Redo back to an unlock-free build must also drop set3 paint mode.
    const withUnlock = fixture(true);
    const withoutUnlock = fixture(false);
    store.setState({ build: withUnlock, past: [], future: [withoutUnlock], treePaintMode: 'set3' });
    store.getState().redo();
    expect(store.getState().treePaintMode).toBe('shared');

    // Shortcut sequence (Ctrl+Shift+Click on sole unlock node 50042): switching temporarily to set1,
    // toggling 50042 off, then attempting to restore previousMode='set3' must fall back to 'shared'.
    const soleUnlock = fixture(true);
    store.setState({ build: soleUnlock, past: [], future: [], treePaintMode: 'set3' });
    const previousMode = store.getState().treePaintMode;
    store.getState().setTreePaintMode('set1');
    store.getState().togglePassiveNode(50042);
    store.getState().setTreePaintMode(previousMode);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(50042);
    expect(store.getState().treePaintMode).toBe('shared');
  });

  it('preserves Set III through item-set switching, cloning, and explicit selection', () => {
    const build = fixture();
    build.itemSets = [{ id: '1', title: 'First', equipped: {}, weaponSet: 1 },
      { id: '3', title: 'Third', equipped: {}, weaponSet: 3 }];
    build.activeItemSetIndex = 0;
    store.setState({ build });
    store.getState().switchItemSet(1);
    expect(store.getState().build.activeWeaponSet).toBe(3);
    store.getState().addItemSet('Third clone');
    expect(store.getState().build.itemSets?.[2]).toMatchObject({ weaponSet: 3 });
    expect(store.getState().build.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
    store.getState().setBuildMeta({ activeWeaponSet: 2 });
    store.getState().switchItemSet(1);
    expect(store.getState().build.activeWeaponSet).toBe(3);
  });

  it('clones and resets Set III tree allocations and grants weapon-bound skills to Set III', () => {
    store.getState().togglePassiveNode(3);
    store.getState().addTreeSpec('Third clone');
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([3]);
    store.getState().resetPassiveTree();
    expect(store.getState().build.tree.weaponSet3NodeIds).toEqual([]);
    const gem = getGemsForGame('poe2').find(gem => gem.category === 'active')!;
    const granting = { ...weapon('granting', 'Sword'), explicits: [`Grants Level 1 ${gem.name.en} Skill`] };
    store.getState().addItem(granting, 'Weapon 1 Set 3');
    // Without AdditionalWeaponSet while Set I is active, Set III item grants stay gated off (PoB2 parity).
    store.getState().addGrantedSkillGroup({ label: 'Granted', gemId: gem.id, level: 1, source: 'Item:Weapon 1 Set 3:granting', slot: 'Weapon 1 Set 3' });
    expect(store.getState().build.skills.some(group => group.source === 'Item:Weapon 1 Set 3:granting')).toBe(false);
    // Switching to Set III (or enabling Gain an additional Weapon Set) admits the grant bound strictly to [3].
    store.getState().setBuildMeta({ activeWeaponSet: 3 });
    store.getState().addGrantedSkillGroup({ label: 'Granted', gemId: gem.id, level: 1, source: 'Item:Weapon 1 Set 3:granting', slot: 'Weapon 1 Set 3' });
    expect(store.getState().build.skills.at(-1)?.weaponSets).toEqual([3]);
  });
});

describe('Set III equipment and Spirit isolation', () => {
  it('validates the matching Set III main hand and never borrows Set I equipment', () => {
    const build = fixture();
    build.activeWeaponSet = 3;
    build.items.bow = weapon('bow', 'Bow', true);
    build.items.sword = { ...weapon('sword', 'Sword'), explicits: ['You can wield Two-Handed Axes, Maces and Swords in one hand'] };
    build.equipped = { 'Weapon 1': 'sword', 'Weapon 1 Set 3': 'bow' };
    expect(validatePoe2OffHandSlot(build, weapon('wand', 'Wand'), 'Weapon 2 Set 3').valid).toBe(false);
    expect(validatePoe2OffHandSlot(build, { ...weapon('quiver', 'Bow'), baseName: 'Quiver', weaponStats: undefined }, 'Weapon 2 Set 3').valid).toBe(true);
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.equipped = { 'Weapon 1': 'sword' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    build.activeWeaponSet = 1;
    expect(validatePoe2OffHandSlot(build, weapon('two-handed', 'Sword', true), 'Weapon 2 Set 3').valid).toBe(false);
  });

  it('reserves Spirit only for the matching weapon set and labels inactive Set III in every locale', () => {
    const original = getGemsForGame('poe2');
    const def: GemDefinition = { id: 'synthetic_spirit', game: 'poe2', name: { en: 'Spirit Skill', zh: '精魂技能' },
      category: 'active', color: 'blue', tags: ['Persistent'], modFlags: 0, keywordFlags: 0, stats: [], spiritReservation: 30 };
    setRegisteredGems('poe2', [def]);
    try {
      const build = fixture();
      build.skills = [{ id: 'spirit', label: '', enabled: true, slot: 'Weapon 1 Set 3', weaponSets: [3],
        gems: [{ instanceId: 'spirit', gemId: def.id, enabled: true, level: 1, quality: 0 }] }];
      let row = buildSpiritSkillRows(build)[0]!;
      expect(row).toMatchObject({ activeInWeaponSet: false, reserved: 0, weaponSet: 3 });
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) expect(spiritSkillStatus(row, locale)).toContain('III');
      build.activeWeaponSet = 3;
      row = buildSpiritSkillRows(build)[0]!;
      expect(row).toMatchObject({ activeInWeaponSet: true, reserved: 30, weaponSet: 3 });
    } finally { setRegisteredGems('poe2', original); }
  });
});

describe('Set III SSR controls and labels', () => {
  for (const third of [false, true]) for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    it(`${third ? 'three' : 'two'} sets in ${locale}`, () => {
      const build = fixture(third);
      if (third) { build.activeWeaponSet = 3; build.tree.weaponSet3NodeIds = [3]; }
      store.setState({ build, locale, calc: createEmptyCalcOutput(build), calcReady: true });
      const top = renderToStaticMarkup(createElement(TopBar));
      const skills = renderToStaticMarkup(createElement(SkillsTab));
      const stats = renderToStaticMarkup(createElement(SidebarStats));
      const doll = renderToStaticMarkup(createElement(EquipmentPaperdoll, {
        build, locale, equipmentSlots: getRuleset('poe2').equipmentSlots, selectedSlot: 'Weapon 1', selectedJewelSocketId: null,
        jewelEntries: [], onSelectSlot: () => {}, onSelectJewelSocket: () => {}, onSwitchWeaponSet: () => {},
      }));
      expect(top.includes('data-testid="topbar-weapon-set-3"')).toBe(third);
      expect(skills.includes('data-testid="skill-weapon-set-3-skill"')).toBe(third);
      expect(doll.includes('data-testid="paperdoll-weapon-set-3"')).toBe(third);
      expect(stats.includes('III:1/')).toBe(third);
      // Desktop topbar buttons use locale-neutral Roman numerals (never hardcoded English 'Set ' in zh-CN/zh-TW).
      expect(top).toContain('data-testid="topbar-weapon-set-1"');
      expect(top).toContain('data-testid="topbar-weapon-set-2"');
      if (locale !== 'en') {
        expect(top).not.toContain('>Set I<');
        expect(top).not.toContain('>Set II<');
        expect(top).not.toContain('>Set III<');
      }
      if (third) {
        expect(top).toContain('>III<');
        expect(doll).toContain('data-testid="paperdoll-slot-Weapon 1 Set 3"');
        expect(doll).toContain('data-testid="paperdoll-slot-Weapon 2 Set 3"');
        expect(doll).toContain(locale === 'en' ? 'Weapon Set 3 (Main)' : locale === 'zh-CN' ? '武器组 3 主手' : '武器組 3 主手');
      }
    });
  }
});
