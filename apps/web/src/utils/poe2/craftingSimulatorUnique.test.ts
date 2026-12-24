import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@webpob/codec';
import {
  applyCraftAction, buildCraftDataContext, createUniqueCraftingItem, exportCraftingItemToCore,
  getApplicableCraftRunes, type CraftDataContext,
} from '@webpob/craft';
import {
  getUniquesForGame, registerBaseItems, registerCraftMeta, registerItemMods, registerPoe2RunesData, registerUniques,
} from '@webpob/data';
import { bootstrapWorkbench, searchCraftUniques } from '../../components/poe2/CraftingSimulatorTab';
import { RuneTools } from '../../components/poe2/CraftingEndgameToolsPanel';
import { readCraftWorkbenchDraft, validateCraftWorkbenchDraft, writeCraftWorkbenchDraft } from '../../storage/craftStorage';
import { formatRarityLabel, getItemStateBadges } from './craftingGuide';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  registerPoe2RunesData(read('runes'));
  registerUniques(read('uniques'));
  ctx = buildCraftDataContext()!;
});
afterEach(() => vi.unstubAllGlobals());

function body() {
  const entry = getUniquesForGame('poe2').find(u => u.en === 'Morior Invictus')!;
  return createUniqueCraftingItem(entry, ctx);
}

describe('PoE 2 Unique workbench', () => {
  it('uses the Unique from handoff, equipment or pasted PoB text', () => {
    const item = exportCraftingItemToCore(body());
    const draft = bootstrapWorkbench(ctx, { slot: 'Body Armour', item }, 'Amulet', undefined, () => 'Gold Amulet');
    expect(draft.craftState).toMatchObject({ rarity: 'UNIQUE', uniqueName: item.name, socketCount: 4 });
    expect(bootstrapWorkbench(ctx, null, 'Body Armour', item, () => 'Rusted Cuirass').craftState.uniqueName).toBe(item.name);
    const pasted = parseItemText(['Rarity: UNIQUE', item.name, item.baseName, 'Sockets: S S S S S', 'Implicits: 1',
      '{enchant}+10 to Dexterity', '{tags:life}+100 to maximum Life', 'Twice Corrupted'].join('\n'),
    undefined, 'poe2', { preserveCraftTags: true })!;
    const state = bootstrapWorkbench(ctx, { slot: 'Body Armour', item: pasted }, 'Amulet', undefined, () => 'Gold Amulet').craftState;
    expect(state).toMatchObject({ rarity: 'UNIQUE', doubleCorrupted: true, corruptedImplicits: ['+10 to Dexterity'],
      socketCount: 5, baseSocketMax: 4, corruptedBonusSockets: 1 });
    expect(state.uniqueExplicits?.[0]?.modTags).toEqual(['life']);
    expect(getItemStateBadges(state, 'zh-CN')).toContain('双倍腐化');
  });

  it('searches the complete catalog by English and localized names or base', () => {
    const entry = getUniquesForGame('poe2').find(u => u.en === 'Morior Invictus')!;
    expect(searchCraftUniques(ctx, 'en', '')).toHaveLength(getUniquesForGame('poe2').length);
    for (const term of [entry.en, entry.zh!, entry.bz!, entry.b]) {
      expect(searchCraftUniques(ctx, 'zh-CN', term).some(x => x.displayName.includes(entry.zh!))).toBe(true);
    }
    expect(formatRarityLabel('UNIQUE', 'zh-TW')).toBe('傳奇');
  });

  it('round-trips Unique drafts and undo history and rejects malformed mod lines', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key), setItem: (key: string, v: string) => data.set(key, v) });
    const item = body();
    const craftState = applyCraftAction(item, { kind: 'double_corrupt' }, [], ctx, () => 0.999).nextState;
    const draft = bootstrapWorkbench(ctx, { slot: 'Body Armour', item: exportCraftingItemToCore(item) }, 'Body Armour', undefined, () => '');
    expect(writeCraftWorkbenchDraft({ ...draft, craftState, historyPast: [item] })).toBe(true);
    const snapshot = readCraftWorkbenchDraft()!;
    expect(snapshot.craftState).toEqual(craftState);
    expect(snapshot.historyPast).toEqual([item]);
    expect(validateCraftWorkbenchDraft({ ...snapshot, craftState: { ...item, uniqueExplicits: [null] } })).toBeNull();
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('offers rune replacement, removal and filling after double corruption in %s', locale => {
    const item = { ...body(), corrupted: true, doubleCorrupted: true, runes: ['Iron Rune'] };
    const applicableRunes = getApplicableCraftRunes(item.itemClass, item).filter(r => r.en === 'Iron Rune');
    const html = renderToStaticMarkup(createElement(RuneTools, {
      locale, ctx, applicableRunes, craftState: item, anointOptions: [], onApplyAction: vi.fn(),
      onPreviewHinekora: vi.fn(), onPreviewRecombine: vi.fn(), onExecuteRecombine: vi.fn(), onLoadRecombinedItem: vi.fn(),
    }));
    const labels = locale === 'en' ? ['Replace', 'Unsocket', 'Fill All Empty']
      : locale === 'zh-CN' ? ['替换', '拆卸', '一键填满空孔'] : ['替換', '拆卸', '一鍵填滿空孔'];
    for (const label of labels) {
      expect(html).toContain('>' + label + '</button>');
      expect(html).not.toMatch(new RegExp('<button[^>]*disabled=""[^>]*>' + label + '</button>'));
    }
    expect(html).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  });
});
