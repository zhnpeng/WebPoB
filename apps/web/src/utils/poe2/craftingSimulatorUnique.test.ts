import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@webpob/codec';
import {
  applyCraftAction, buildCraftDataContext, createBlankCraftingItem, createUniqueCraftingItem, exportCraftingItemToCore,
  getApplicableCraftRunes, importCoreItemToCrafting, type CraftDataContext, type CraftingItemState,
} from '@webpob/craft';
import {
  getUniquesForGame, registerBaseItems, registerCraftMeta, registerItemMods, registerPoe2RunesData, registerUniques,
} from '@webpob/data';
import { bootstrapWorkbench, searchCraftUniques } from '../../components/poe2/CraftingSimulatorTab';
import { RuneTools } from '../../components/poe2/CraftingEndgameToolsPanel';
import { readCraftWorkbenchDraft, validateCraftWorkbenchDraft, writeCraftWorkbenchDraft } from '../../storage/craftStorage';
import { corruptionChoices, saveUnique, setCorruptedEnchant, setCorruptionMode, uniqueRolls } from './uniqueWorkbench';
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

function body(name = 'Morior Invictus') {
  const entry = getUniquesForGame('poe2').find(u => u.en === name)!;
  return createUniqueCraftingItem(entry, ctx);
}

function renderRunes(item: CraftingItemState, locale: 'en' | 'zh-CN' | 'zh-TW' = 'en') {
  return renderToStaticMarkup(createElement(RuneTools, {
    locale, ctx, applicableRunes: getApplicableCraftRunes(item.itemClass, item), craftState: item,
    anointOptions: [], onApplyAction: vi.fn(), onPreviewHinekora: vi.fn(), onPreviewRecombine: vi.fn(),
    onExecuteRecombine: vi.fn(), onLoadRecombinedItem: vi.fn(),
  }));
}

describe('PoE 2 Unique workbench', () => {
  it('replaces a stale draft immediately after Items max rolls and keeps them through clone and restore', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key), setItem: (key: string, v: string) => data.set(key, v) });
    const equipped = exportCraftingItemToCore(body('Astramentis'));
    const send = (item: typeof equipped) => bootstrapWorkbench(ctx, { slot: 'Amulet', item }, 'Body Armour', undefined, () => '');
    const original = send(equipped);
    expect(writeCraftWorkbenchDraft({ ...original, historyPast: [original.craftState] })).toBe(true);
    const edited = saveUnique(equipped, uniqueRolls(equipped).map(row => row.roll === undefined ? row : { ...row, roll: 1 }));
    const live = { ...edited, craftState: equipped.craftState };
    expect(live.craftState?.uniqueImplicits?.[0]?.line).toBe('+6 to all Attributes');
    expect(live.craftState?.uniqueExplicits?.[0]?.line).toBe('+75 to all Attributes');
    const draft = send(live);
    const persisted = readCraftWorkbenchDraft()!;
    expect(persisted).toMatchObject({ targetSlot: 'Amulet', historyPast: [], selectedBaseName: 'Stellar Amulet' });
    const restored = bootstrapWorkbench(ctx, null, 'Body Armour', equipped, () => '');
    for (const item of [draft.craftState, importCoreItemToCrafting(live, ctx), persisted.craftState, restored.craftState]) {
      const result = exportCraftingItemToCore(item);
      expect(result.implicits[0]).toBe('+7 to all Attributes');
      expect(result.explicits[0]).toBe('+100 to all Attributes');
    }
  });

  it('clears and replaces double-corrupted simulator enchants across handoff, clone, draft and re-export', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key), setItem: (key: string, v: string) => data.set(key, v) });

    for (const [name, slot] of [
      ['Astramentis', 'Amulet'],
      ['Bonemeld', 'Amulet'],
      ['Morior Invictus', 'Body Armour'],
    ] as const) {
      const corruptedState = applyCraftAction(body(name), { kind: 'double_corrupt' }, [], ctx, () => 0.4).nextState;
      expect(corruptedState.corruptedImplicits).toHaveLength(2);
      expect(corruptedState.corruptedImplicitGroups).toHaveLength(2);
      const [firstOld, secondOld] = corruptedState.corruptedImplicits!;
      const [firstOldGroup, secondOldGroup] = corruptedState.corruptedImplicitGroups!;

      const rawExport = exportCraftingItemToCore(corruptedState);
      const equipped = name === 'Astramentis'
        ? saveUnique(rawExport, uniqueRolls(rawExport).map(row => row.roll === undefined ? row : { ...row, roll: 1 }))
        : rawExport;
      const send = (item: typeof equipped) => bootstrapWorkbench(ctx, { slot, item }, 'Helmet', undefined, () => '');

      // Seed an active simulator draft with the double-corrupted state first.
      const seeded = send(rawExport);
      expect(writeCraftWorkbenchDraft({ ...seeded, historyPast: [corruptedState] })).toBe(true);

      // 1. Clear corruption in Items -> verify handoff, clone, persisted draft, restore and re-export have zero enchants/groups.
      const cleared = setCorruptionMode(equipped, 'clean', slot);
      const clearedDraft = send(cleared);
      expect(writeCraftWorkbenchDraft(clearedDraft)).toBe(true);
      const clearedPersisted = readCraftWorkbenchDraft()!;
      const clearedRestored = bootstrapWorkbench(ctx, null, slot, cleared, () => '');
      for (const state of [
        clearedDraft.craftState,
        importCoreItemToCrafting(cleared, ctx),
        clearedPersisted.craftState,
        clearedRestored.craftState,
      ]) {
        expect(state.corrupted).toBe(false);
        expect(state.doubleCorrupted).toBeFalsy();
        expect(state.corruptedImplicits ?? []).toEqual([]);
        expect(state.corruptedImplicitGroups ?? []).toEqual([]);
        if (name === 'Morior Invictus') {
          expect(state.socketCount).toBe(4);
          expect(state.corruptedBonusSockets ?? 0).toBe(0);
        }
        const reexported = exportCraftingItemToCore(state);
        expect(reexported.corrupted).toBeFalsy();
        expect(reexported.corruptedImplicits).toBeUndefined();
        expect(reexported.implicits.some(line => line.includes('{enchant}'))).toBe(false);
        expect(reexported.implicits).not.toContain(firstOld);
        expect(reexported.implicits).not.toContain(secondOld);
        if (name === 'Astramentis') {
          expect(reexported.implicits[0]).toBe('+7 to all Attributes');
          expect(reexported.explicits[0]).toBe('+100 to all Attributes');
        }
      }

      // 2. Replace the first enchant -> verify only the replacement + second enchant and their groups survive.
      const choices = corruptionChoices(equipped);
      const replacementMod =
        choices.find(m => /Leech.*Physical Attack Damage as Life/i.test(m.s[0] ?? '') && m.g !== firstOldGroup && m.g !== secondOldGroup) ??
        choices.find(m => m.g !== firstOldGroup && m.g !== secondOldGroup)!;
      const replaced = setCorruptedEnchant(equipped, uniqueRolls(equipped), 0, replacementMod);
      const expectedText = uniqueRolls(replaced).filter(r => r.enchant).map(r => r.text);
      expect(expectedText).toHaveLength(2);
      expect(expectedText[1]).toBe(secondOld);
      expect(expectedText[0]).not.toBe(firstOld);

      const replacedDraft = send(replaced);
      expect(writeCraftWorkbenchDraft(replacedDraft)).toBe(true);
      const replacedPersisted = readCraftWorkbenchDraft()!;
      const replacedRestored = bootstrapWorkbench(ctx, null, slot, replaced, () => '');
      for (const state of [
        replacedDraft.craftState,
        importCoreItemToCrafting(replaced, ctx),
        replacedPersisted.craftState,
        replacedRestored.craftState,
      ]) {
        expect(state.corrupted).toBe(true);
        expect(state.doubleCorrupted).toBe(true);
        expect(state.corruptedImplicits).toEqual(expectedText);
        expect(state.corruptedImplicitGroups).toEqual([replacementMod.g, secondOldGroup]);
        const reexported = exportCraftingItemToCore(state);
        expect(reexported.corruptedImplicits).toEqual(expectedText);
        expect(reexported.implicits.filter(line => line.startsWith('{enchant}'))).toEqual(
          expectedText.map(line => `{enchant}${line}`),
        );
      }

      // 3. Remove the first enchant while keeping doubleCorrupted -> only the second enchant remains.
      const oneRemoved = setCorruptedEnchant(equipped, uniqueRolls(equipped), 0, undefined);
      const oneRemovedState = importCoreItemToCrafting(oneRemoved, ctx);
      expect(oneRemovedState.corruptedImplicits).toEqual([secondOld]);
      expect(oneRemovedState.corruptedImplicitGroups).toEqual([secondOldGroup]);
    }
  });

  it('shows only permitted augment choices and hides the jewel-only picker', () => {
    const armour = renderRunes(body("Atziri's Splendour"));
    expect(armour).not.toContain('Adept Rune');
    expect(armour).toContain('Soul Core of Devotion');
    expect(armour).toContain('Soul Core of Vitality');
    const fork = renderRunes(body("Runeseeker's Call"));
    expect(fork).toContain('Adept Rune');
    expect(fork).not.toContain('Soul Core of Endurance');
    expect(renderRunes(body('Tabula Rasa'))).toBe('');
  });

  it('keeps removal and replacement available after conversion without showing more augments', () => {
    const gloves = createBlankCraftingItem('Burnished Gauntlets', ctx);
    const punched = applyCraftAction(gloves, { kind: 'artificer_max' }, [], ctx).nextState;
    const corrupted = applyCraftAction(punched, { kind: 'double_corrupt' }, [], ctx, () => .999).nextState;
    const item = applyCraftAction(corrupted, { kind: 'socket_rune', runeName: "Cadigan's Epiphany" }, [], ctx).nextState;
    const html = renderRunes(item);
    expect(html).toContain('Jewel sockets × 1');
    expect(html).toContain('>Replace</button>');
    expect(html).toContain('>Unsocket</button>');
    expect(html).not.toContain('Iron Rune');
    expect(html).not.toContain('1 / 0');
    expect(renderRunes(item, 'zh-CN')).toContain('卡迪甘的顿悟');
  });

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
