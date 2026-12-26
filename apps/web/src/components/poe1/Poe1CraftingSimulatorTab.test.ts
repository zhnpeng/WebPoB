import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, EquipmentSlotId, Locale } from '@webpob/core';
import { createEmptyBuild, registerBaseItems, type CompactItemModEntry } from '@webpob/data';
import {
  computePoe1PoolProbabilities, listPoe1BenchCrafts, validatePoe1CraftAction,
  type Poe1CraftAffix, type Poe1CraftDataContext, type Poe1CraftingItemState,
} from '@webpob/craft';
import {
  clonePoe1Checkpoint, formatPoe1AffixLines, formatPoe1FossilTags, hasPoe2CrossGameMarker, poe1BuildPreviewItem, poe1HistoryStep,
  poe1SlotMatchesItemClass, Poe1CraftingSimulatorTab, Poe1CraftTools, Poe1Workbench, startPoe1Workbench, readPoe1CraftSession, writePoe1CraftSession, type Poe1Snapshot,
} from './Poe1CraftingSimulatorTab';

const store = vi.hoisted(() => ({ locale: 'en' as Locale, build: undefined as Build | undefined }));
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: (select: (s: typeof store) => unknown) => select(store),
}));
vi.mock('@webpob/craft', async importActual => ({
  ...await importActual<typeof import('@webpob/craft')>(),
  validatePoe1CraftAction: vi.fn(),
  computePoe1PoolProbabilities: vi.fn(),
  listPoe1BenchCrafts: vi.fn(),
}));

const mod: CompactItemModEntry = {
  id: 'Life1', p: 'item', t: 'P', lv: 80, g: 'MaximumLife', w: { ring: 200 },
  s: ['+90 to maximum [Life|Life]'], sz: ['+90 最大[Life|生命]'], stw: ['+90 最大[Life|生命]'],
};
const affix: Poe1CraftAffix = {
  uid: 'p1', modId: mod.id, pool: mod.p, side: 'P', group: mod.g, level: 80, tierRank: 1,
  enLines: mod.s, zhLines: mod.sz!, zhTwLines: mod.stw!, rolls: [90], isFractured: true,
};
const essence = { id: 'life', en: 'Essence of Greed', zh: '贪婪精华', zhTw: '貪婪精髓', type: 'life', lv: 7, mods: { Ring: mod.id } };
const ctx: Poe1CraftDataContext = {
  bases: { 'Test Ring': { itemType: 'Ring', itemClass: 'Ring', craftTags: ['ring'] } },
  mods: [mod], modById: new Map([[mod.id, mod]]), essences: [essence], essenceById: new Map([[essence.id, essence]]),
  meta: {
    game: 'poe1', schemaVersion: 1, patchTarget: '', source: 'fixture', generatedAt: '', defaultNormalWeight: 100,
    familyWeights: {}, currencies: [], omens: [], bones: [], catalysts: [], fluxes: [],
  },
};
function snapshot(): Poe1Snapshot {
  const craftState: Poe1CraftingItemState = {
    id: 'sample', name: 'Crafted Test Ring', baseName: 'Test Ring', itemClass: 'Ring', slotType: 'Ring 1',
    itemLevel: 86, rarity: 'RARE', quality: 20, influences: [], implicits: ['[Life|+5 to maximum Life]'],
    prefixes: [structuredClone(affix)], suffixes: [], pendingVeiled: {
      side: 'P', choices: [0, 1, 2].map(id => ({ ...structuredClone(affix), uid: 'choice' + id, isFractured: false, isVeiled: true })),
    },
  };
  return { craftState, targetSlot: 'Ring 1', consumption: { chaos: 3 }, log: [['重铸', 'Reforge', '重鑄']] };
}

beforeAll(() => {
  store.build = createEmptyBuild('poe1');
  registerBaseItems({ game: 'poe1', count: 1, bases: { 'Test Ring': { t: 'Ring', zh: '测试戒指', zhTw: '測試戒指' } } });
  vi.mocked(validatePoe1CraftAction).mockReturnValue({
    valid: false, reasonCode: 'invalid_rarity', reasonEn: 'Wrong rarity', reasonZh: '稀有度错误', reasonZhTw: '稀有度錯誤',
  });
  vi.mocked(listPoe1BenchCrafts).mockReturnValue([{ ...mod, s: ['Prefixes Cannot Be Changed'] }]);
  vi.mocked(computePoe1PoolProbabilities).mockReturnValue({
    pool: 'item', totalWeight: 800, prefixWeight: 800, suffixWeight: 0, prefixProbability: 1, suffixProbability: 0,
    prefixGroups: [{
      group: mod.g, side: 'P', totalWeight: 200, motherProbability: 0.25, confidence: 'ggg_exact',
      tiers: [{ mod, side: 'P', tierRank: 1, baseWeight: 200, effectiveWeight: 200, probability: 0.25, subProbability: 1, confidence: 'ggg_exact' }],
    }], suffixGroups: [],
  });
});

describe('PoE 1 workbench item and session boundaries', () => {
  it.each([
    ['Weapon 1', 'Two Handed Axe', true], ['Weapon 2', 'Two Handed Axe', false],
    ['Weapon 2', 'One Handed Mace', true], ['Weapon 1', 'Wand', true],
    ['Weapon 2', 'Shield', true], ['Weapon 1', 'Shield', false],
    ['Weapon 2', 'Quiver', true], ['Weapon 2', 'Bow', false],
    ['Helmet', 'Helmet', true], ['Body Armour', 'Boots', false],
    ['Ring 1', 'Ring', true], ['Ring 2', 'Ring', true], ['Ring 3', 'Ring', false],
    ['Flask 1', 'Flask', true], ['Flask 5', 'Utility Flask', true], ['Gloves', 'Flask', false],
  ] satisfies [EquipmentSlotId, string, boolean][])('matches %s against %s', (slot, itemClass, expected) => {
    expect(poe1SlotMatchesItemClass(slot, itemClass)).toBe(expected);
  });

  it('opens a PoE 1 crafting handoff without losing its item or remaining in tree focus mode', async () => {
    const { useWebPobStore } = await vi.importActual<typeof import('../../store/useWebPobStore')>('../../store/useWebPobStore');
    const previous = useWebPobStore.getState();
    const build = createEmptyBuild('poe1');
    const item = poe1BuildPreviewItem(build, snapshot().craftState, 'Ring 2').items.sample!;
    try {
      useWebPobStore.setState({ build, activeTab: 'tree', treeFocusMode: true });
      useWebPobStore.getState().openCraftingBench('Ring 2', item);
      expect(useWebPobStore.getState()).toMatchObject({
        activeTab: 'craft', treeFocusMode: false, craftHandoff: { slot: 'Ring 2', item },
      });
      useWebPobStore.getState().clearCraftHandoff();
      expect(useWebPobStore.getState().craftHandoff).toBeNull();
    } finally {
      useWebPobStore.setState(previous, true);
    }
  });

  it('rejects unavailable, empty and unsupported contexts without creating an invalid item', () => {
    expect(startPoe1Workbench(null)).toBeNull();
    expect(startPoe1Workbench({ ...ctx, mods: [] })).toBeNull();
    expect(startPoe1Workbench({ ...ctx, bases: {} })).toBeNull();
    expect(startPoe1Workbench({ ...ctx, bases: { Jewel: { itemType: 'Jewel' } } })).toBeNull();
    expect(startPoe1Workbench(ctx, 'Helmet')).toMatchObject({ targetSlot: 'Ring 1', craftState: { itemLevel: 86 } });
  });

  it('previews a clone without replacing its source or changing inactive item sets', () => {
    const build = createEmptyBuild('poe1');
    const { craftState } = snapshot();
    build.items.sample = { id: 'sample', name: 'Original', baseName: 'Test Ring', rarity: 'NORMAL', quality: 0, slotType: 'Ring 1', implicits: [], explicits: [] };
    build.equipped = { 'Ring 1': 'sample' };
    build.itemSets = ['active', 'other'].map(id => ({ id, title: id, equipped: { ...build.equipped } }));
    build.activeItemSetIndex = 0;
    const before = structuredClone(build);
    const preview = poe1BuildPreviewItem(build, craftState, 'Ring 2');
    const id = preview.equipped['Ring 2']!;
    expect(id).not.toEqual('sample');
    expect(preview.items[id]?.slotType).toBe('Ring 2');
    expect(preview.items.sample?.name).toBe('Original');
    expect(preview.itemSets?.[0]?.equipped).toEqual({ 'Ring 1': 'sample', 'Ring 2': id });
    expect(preview.itemSets?.[1]?.equipped).toEqual({ 'Ring 1': 'sample' });
    expect(build).toEqual(before);
  });

  it('activates flasks in the preview only, just as addItem does on equip', () => {
    const build = createEmptyBuild('poe1');
    build.activeFlaskSlots = { 'Flask 1': true };
    const item = { ...snapshot().craftState, itemClass: 'Flask', baseName: 'Granite Flask' };
    const preview = poe1BuildPreviewItem(build, item, 'Flask 5');
    expect(preview.activeFlaskSlots).toEqual({ 'Flask 1': true, 'Flask 5': true });
    expect(build.activeFlaskSlots).toEqual({ 'Flask 1': true });
  });

  it('deep-clones affix rolls, unveiling candidates, material costs and trilingual history', () => {
    const initial = snapshot();
    const saved = clonePoe1Checkpoint(initial);
    initial.craftState.prefixes[0]!.rolls[0] = 42;
    initial.craftState.pendingVeiled!.choices[0]!.zhTwLines[0] = '已變更';
    initial.consumption.chaos = 7;
    initial.log[0]![0] = '变更';
    initial.targetSlot = 'Ring 2';
    expect(saved).toEqual(snapshot());
  });

  it.each(['storage', 'quota exceeded'])('restores the Magic item, Undo, Redo and checkpoint on Craft → Items → Craft with %s', mode => {
    const data = new Map<string, string>();
    const initial = startPoe1Workbench(ctx)!;
    const magic = clonePoe1Checkpoint(initial);
    magic.craftState.rarity = 'MAGIC';
    magic.craftState.itemLevel = 91;
    magic.targetSlot = 'Ring 2';
    magic.craftState.slotType = 'Ring 2';
    const mount = () => renderToStaticMarkup(createElement(Poe1Workbench, { locale: 'en', ctx, initial }));
    const setItem = (key: string, value: string) => data.set(key, value);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: mode === 'storage' ? setItem : () => { throw new DOMException('', 'QuotaExceededError'); },
    });
    try {
      expect(mount()).toContain('0/5');
      const history = poe1HistoryStep({ past: [], current: initial, future: [] }, magic);
      const rare = poe1HistoryStep(history, snapshot());
      const checkpoints = [{ label: 'Magic checkpoint', snapshot: clonePoe1Checkpoint(magic) }];
      writePoe1CraftSession(poe1HistoryStep(rare, 'undo'), checkpoints);
      checkpoints[0]!.snapshot.craftState.itemLevel = 1;
      if (mode === 'storage') expect(data.has('webpob.craftSession.poe1.v1')).toBe(true);
      const html = mount();
      expect(html).toContain('1/5');
      expect(html).toContain('Magic checkpoint');
      for (const label of ['Undo', 'Redo']) {
        const button = html.split('</button>').find(text => text.endsWith(label));
        expect(button).toBeDefined();
        expect(button!.split('<button').at(-1)).not.toContain('disabled=""');
      }
      const session = readPoe1CraftSession(ctx, initial);
      expect(session.current).toEqual(magic);
      expect(session.checkpoints[0]!.snapshot).toEqual(magic);
      expect(poe1HistoryStep(session, 'undo').current).toEqual(initial);
      expect(poe1HistoryStep(session, 'redo').current).toEqual(snapshot());
      writePoe1CraftSession(poe1HistoryStep(session, 'redo'), session.checkpoints);
      expect(readPoe1CraftSession(ctx, initial).current).toEqual(snapshot());
      expect(mount()).toContain('Magic checkpoint');
    } finally {
      vi.stubGlobal('localStorage', { setItem });
      writePoe1CraftSession({ current: initial, past: [], future: [] }, []);
      vi.unstubAllGlobals();
    }
  });

  it('undoes and redoes slot, item and costs together and drops stale futures on branching', () => {
    const initial = snapshot();
    const next = snapshot();
    next.consumption.chaos = 5;
    next.craftState.itemLevel = 94;
    next.targetSlot = 'Ring 2';
    const changed = poe1HistoryStep({ current: initial, past: [], future: [] }, next);
    const undone = poe1HistoryStep(changed, 'undo');
    expect(undone.current).toEqual(initial);
    expect(poe1HistoryStep(undone, 'redo').current).toEqual(next);
    const fork = poe1HistoryStep(undone, snapshot());
    expect(poe1HistoryStep(fork, 'redo')).toBe(fork);
  });
});

describe('PoE 1 localized workbench', () => {
  it('combines tag multipliers and lets a blocked tag win in either order', () => {
    expect(formatPoe1FossilTags(['Pristine'], 'en')).toEqual(['10× Life', '0× Defences']);
    expect(formatPoe1FossilTags(['Scorched'], 'zh-CN')).toEqual(['10× 火焰', '0× 冰霜']);
    expect(formatPoe1FossilTags(['Scorched'], 'zh-TW')).toEqual(['10× 火焰', '0× 冰冷']);
    expect(formatPoe1FossilTags(['Dense', 'Pristine'], 'en')).toEqual(['0× Life', '0× Defences']);
    expect(formatPoe1FossilTags(['Pristine', 'Dense'], 'en')).toEqual(['0× Life', '0× Defences']);
  });

  it('honors both localized stat variants and strips display markup', () => {
    const lines = { enLines: ['[Armour|Armour]'], zhLines: ['[Armour|护甲]'], zhTwLines: ['[Armour|護甲]'] };
    expect(formatPoe1AffixLines(lines, 'en')).toEqual(['Armour']);
    expect(formatPoe1AffixLines(lines, 'zh-CN')).toEqual(['护甲']);
    expect(formatPoe1AffixLines(lines, 'zh-TW')).toEqual(['護甲']);
    expect(formatPoe1AffixLines({ ...lines, zhTwLines: [] }, 'zh-TW')).toEqual(['護甲']);
    expect(formatPoe1AffixLines({ enLines: ['[Unknown|Unrecognized_Stat]'], zhLines: [], zhTwLines: [] }, 'zh-CN')).toEqual(['未翻译词缀']);
  });

  it.each([
    ['en', 'PoE 1 Crafting Simulator', 'Test Ring', 'Wrong rarity', 'Unveil one modifier', 'Essence of Greed', 'Exarch dominant'],
    ['zh-CN', '流放之路 1 模拟做装台', '测试戒指', '稀有度错误', '揭露一条隐匿词缀', '贪婪精华', '炙阳主导'],
    ['zh-TW', '流亡黯道 1 模擬做裝台', '測試戒指', '稀有度錯誤', '揭露一條隱匿詞綴', '貪婪精髓', '熾陽主導'],
  ] as const)('renders the loading state, all tools, pool, item and build panels in %s', (locale, title, name, reason, unveil, essenceName, dominance) => {
    store.locale = locale;
    expect(renderToStaticMarkup(createElement(Poe1CraftingSimulatorTab))).toContain(title);
    const initial = snapshot();
    const html = renderToStaticMarkup(createElement(Poe1Workbench, { ctx, initial, locale }));
    for (const id of ['header', 'tools', 'pool', 'item-card', 'build-delta']) expect(html).toContain('data-testid="poe1-craft-' + id + '"');
    for (const expected of [title, name, reason, unveil, '25%', 'GGG']) expect(html).toContain(expected);
    expect(html).toContain('lg:grid-cols-');
    expect(html).toContain('lg:hidden');
    expect(computePoe1PoolProbabilities).toHaveBeenCalledWith(initial.craftState, ctx, { allowedSides: ['P', 'S'], fossilIds: [] });
    expect(validatePoe1CraftAction).toHaveBeenCalledWith(initial.craftState, { kind: 'currency', id: 'veiled_orb' }, ctx);
    const state = initial.craftState;
    const tools = (['essences', 'harvest', 'fossils', 'bench'] as const).map(tool => {
      const item = tool === 'bench' ? {
        ...state, itemClass: 'Helmet', exarchImplicit: { ...affix, tier: 2 as const, kind: 'exarch' as const },
      } : state;
      return renderToStaticMarkup(createElement(Poe1CraftTools, {
        session: { ctx, state: item, locale, run: vi.fn() }, tool, select: vi.fn(), fossils: ['Pristine'], setFossils: vi.fn(),
      }));
    }).join('');
    expect(validatePoe1CraftAction).toHaveBeenCalledWith(state, { kind: 'fossil', fossilIds: ['Pristine'] }, ctx);
    expect(validatePoe1CraftAction).toHaveBeenCalledWith(state, { kind: 'essence', id: essence.id }, ctx);
    expect(validatePoe1CraftAction).toHaveBeenCalledWith(expect.objectContaining({ itemClass: 'Helmet' }),
      { kind: 'eldritch_implicit', kindType: 'eater', tier: 4 }, ctx);
    expect(tools).toContain(essenceName);
    expect(tools).toContain(dominance);
    expect(tools).toContain('10×');
    const visible = (html + tools).replace(/<[^>]+>/g, ' ');
    expect(visible).not.toMatch(/\[[^\]]+\||invalid_rarity|MaximumLife|Life1/);
    if (locale !== 'en') expect(visible).not.toMatch(/[A-Za-z]{4,}/);
  });

  it('rejects clear PoE 2 cross-game paste markers while accepting legitimate PoE 1 Eldritch Presence items and Tinctures in Flask slots', () => {
    expect(hasPoe2CrossGameMarker({
      id: 'poe2-ring', name: 'Spirit Band', baseName: 'Gold Ring', rarity: 'RARE', slotType: 'Ring 1',
      quality: 0, implicits: [], explicits: ['+45 to Spirit'],
    })).toBe(true);
    expect(hasPoe2CrossGameMarker({
      id: 'poe1-gloves', name: 'Eldritch Grasp', baseName: 'Titan Gauntlets', rarity: 'RARE', slotType: 'Gloves',
      quality: 20, implicits: ['While a Unique Enemy is in your Presence, 12% increased Attack Speed'],
      explicits: ['+80 to maximum Life'],
    })).toBe(false);
    expect(poe1SlotMatchesItemClass('Flask 1', 'Tincture')).toBe(true);
    expect(poe1SlotMatchesItemClass('Flask 5', 'Tincture')).toBe(true);
    expect(poe1SlotMatchesItemClass('Ring 1', 'Tincture')).toBe(false);
  });

  it('localizes Accumulator Wand and all shipped PoE 1 base implicits cleanly without untranslated fallbacks', async () => {
    const fs = await import('node:fs');
    const bases = JSON.parse(fs.readFileSync(
      new URL('../../../public/data/poe1-bases.json', import.meta.url), 'utf8',
    )).bases as Record<string, { i?: string }>;
    const wandLines = formatPoe1AffixLines({ enLines: [bases['Accumulator Wand']!.i!], zhLines: [], zhTwLines: [] }, 'zh-CN');
    expect(wandLines[0]).toContain('耐力');
    expect(wandLines[0]).not.toContain('未翻译词缀');
    for (const [name, base] of Object.entries(bases)) {
      if (!base.i) continue;
      const lines = base.i.split('\n').map(l => l.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, a) => a));
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = formatPoe1AffixLines({ enLines: lines, zhLines: [], zhTwLines: [] }, locale);
        expect(localized.join(' '), `${name} (${locale})`).not.toMatch(/未翻译词缀|未翻譯詞綴/);
      }
    }
  });
});
