import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { SHIELD_ITEM_TYPES } from '@webpob/core';
import { localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import {
  baseMatchesEquipmentSlot, getBaseItemStats, getBaseNameByTypeId, getLocalizedBaseName,
  registerBaseItems, registerLocaleOverlay, resolveBaseItemName,
  type CompactBaseItemsPayload, type CompactUniquesPayload, type CraftMetaPayload, type LocaleOverlayPack,
} from '../index.js';

const read = <T>(name: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
const catalog = read<CompactBaseItemsPayload>('bases');
const overlay = read<LocaleOverlayPack>('i18n-zh-TW');
const transforms = read<CraftMetaPayload>('craft-meta').verisiumTransforms!;
const { uniques } = read<CompactUniquesPayload>('uniques');

beforeAll(() => {
  registerBaseItems(catalog);
  registerLocaleOverlay('poe2', 'zh-TW', overlay);
});

describe('Verisium equipment', () => {
  it('resolves the reinforced jacket through current and legacy names without losing ward', () => {
    const jacket = 'Runemastered Reckoner Jacket';
    expect(getLocalizedBaseName(jacket, 'zh-CN', 'poe2')).toBe('符文师匠清算外衣');
    expect(getLocalizedBaseName(jacket, 'zh-TW', 'poe2')).toBe('符煉制裁者外衣');
    expect(overlay.bases['Runemastered Torment Jacket']).toBe('符煉苦難外衣');
    for (const name of [jacket, 'Runemastered Torment Jacket', '符文师匠清算外衣', '符文师匠磨难外衣',
      '符炼苦难外衣', '符煉苦難外衣', '符炼制裁者外衣', '符煉制裁者外衣']) {
      const resolved = resolveBaseItemName(name, 'poe2');
      expect(resolved, name).toBe(jacket);
      expect(getBaseItemStats(resolved!, 0, 'poe2')?.armour).toEqual({ evasion: 223, energyShield: 68, ward: 150 });
    }
    expect(transforms['Reckoner Jacket']).toEqual(['Runeforged Reckoner Jacket', jacket]);
    expect(catalog.bases['Reckoner Jacket']!.rq).toEqual([61, 0, 58, 58]);
    expect(catalog.bases['Runeforged Exquisite Vest']!.rq).toEqual([61, 0, 105, 0]);
    expect(catalog.bases['Runeforged Champion Cuirass']!.a).toEqual([402, 0, 0, 0, 117]);
    for (const amulet of ['Enriched Crimson Amulet', 'Enriched Bloodstone Amulet']) {
      expect(getBaseItemStats(amulet, 0, 'poe2')?.req?.level).toBe(52);
    }
  });

  it('retains the new transform IDs, bilingual labels and complete base stats', () => {
    const mastered = ['Ascetic Garb', 'Chieftain Cuirass', 'Gladiator Armour', 'Lamellar Mail', 'Maji Platemail',
      'Frayed Shoes', 'Featherweight Boots', 'Reefsteel Greaves', 'Monument Greaves', 'Bold Sabatons',
      'Destroyer Mitts', 'Shaded Mask', 'Goliath Greathelm', 'Closed Helm', 'Lavish Crown',
      'Laminate Buckler', 'Deified Crest Shield'];
    const forged = ['Glass Shank', 'Crone Knife', 'Bloodletting Dagger', 'Piercing Crossbow'];
    for (const parent of [...mastered, ...forged]) {
      const name = (mastered.includes(parent) ? 'Runemastered ' : 'Runeforged ') + parent;
      const base = catalog.bases[name]!;
      expect(transforms[parent], parent).toContain(name);
      expect(getBaseNameByTypeId('poe2', base.bid), name).toBe(name);
      expect(base.a ?? base.w, name).toBeDefined();
      expect(base.rq, name).toEqual(base.r);
      expect(base.zh, name).toMatch(/^符文/);
      expect(overlay.bases[name], name).toMatch(/^符[煉鍛]/);
      expect(base.tg, name).toContain('runeforged');
    }
    expect(catalog.bases['Runeforged Glass Shank']!.we).toEqual({ Cold: [30, 56] });
    // VerisiumCrafts lists this metadata ID even though Bases/body omits it.
    // The matching PoE2DB entry supplies the armour, evasion and ward.
    expect(transforms['Maji Platemail']).toEqual(['Runemastered Maji Platemail']);
    expect(catalog.bases['Runemastered Maji Platemail']).toMatchObject({
      bid: 'Metadata/Items/Armours/BodyArmours/FourBodyStrDexVerisium1Unique1', a: [232, 211, 0, 0, 193],
    });
  });

  it('preserves viewer categories and accepts the split off-hand classes', () => {
    for (const [name, base] of Object.entries(catalog.bases)) {
      if (base.tg?.includes('shield')) expect(base.t, name).toBe('Shield');
      if (base.t === 'Quarterstaff') expect(base.st, name).toBe('Warstaff');
    }
    expect(catalog.bases['Runemastered Laminate Buckler']!.st).toBe('Evasion');
    expect(catalog.bases['Runemastered Deified Crest Shield']!.st).toBe('Armour/Energy Shield');
    for (const itemType of SHIELD_ITEM_TYPES) {
      expect(baseMatchesEquipmentSlot('Weapon 2', { itemType }, 'poe2')).toBe(true);
      expect(baseMatchesEquipmentSlot('Weapon 1', { itemType }, 'poe2')).toBe(false);
    }
  });
});

it('provides exactly the generic shield augments and their localized bonded lines', () => {
  type Slot = { lines: string[]; zh: string[]; zhTw: string[]; bonded?: string[]; bondedZh?: string[]; bondedZhTw?: string[] };
  const { runes } = read<{ runes: Record<string, { shield?: Slot }> }>('runes');
  const names = Object.keys(runes).filter(name => runes[name]!.shield);
  expect(names.sort()).toEqual([
    'Soul Core of Ticaba', 'Warding Rune of Stability', 'Ancient Rune of Retaliation', 'Rune of Vitality',
    'Legacy of Dionadair', 'Legacy of Wulfsbane', "Legacy of Chernobog's Pillar", 'Legacy of Alkem Eira',
    'Legacy of Oaksworn', 'Legacy of Svalinn', 'Legacy of Eyes of the Runefather', 'Legacy of Aegis Aurora',
    'Ox Idol', 'Idol of Silk',
  ].sort());
  for (const name of names) {
    const slot = runes[name]!.shield!;
    expect(slot.zh).toHaveLength(slot.lines.length);
    expect(slot.zhTw).toHaveLength(slot.lines.length);
    if (slot.bonded) {
      expect(slot.bondedZh).toHaveLength(slot.bonded.length);
      expect(slot.bondedZhTw).toHaveLength(slot.bonded.length);
    }
    for (const line of [...slot.zh, ...slot.zhTw, ...slot.bondedZh ?? [], ...slot.bondedZhTw ?? []]) {
      expect(line, name).toMatch(/[\u3400-\u9fff]/);
    }
  }
  expect(runes['Idol of Silk']!.shield!.bonded).toEqual(['+3% to maximum Block chance']);
  for (const name of ['Idol of Greust', 'Ancient Rune of Dueling', 'Legacy of Dunkelhalt', 'Legacy of Rondel de Ezo']) {
    expect(runes[name]!.shield).toBeUndefined();
  }
});

it.each([
  ["Winter's Bite", 'Freezes targets with Opening Blows, no more than once per enemy', 'elemental,cold,ailment'],
  ['Cradle of Blood', 'Cannot be used more than once per second', 'flask'],
] as const)('retains ranged and localized modifiers on %s', (name, line, tags) => {
  expect(uniques).toHaveLength(509);
  const item = uniques.find(u => u.en === name)!;
  expect(item.e).toContain(line);
  expect(item.er).toContain(line);
  expect(item.modTags?.[line]).toBe(tags);
  for (const locale of ['zh-CN', 'zh-TW'] as const) {
    const localized = localizeStatLine(line, locale, 'poe2');
    expect(localized).not.toMatch(/[A-Za-z]/);
    expect(normalizeStatLineToEn(localized, 'poe2')).toBe(line);
  }
});

it('accepts the old and new capitalization of the trap cooldown implicit', () => {
  const cooldown = 'Skills which Throw Traps have +1 Cooldown use';
  for (const locale of ['zh-CN', 'zh-TW'] as const) {
    const translated = localizeStatLine(cooldown, locale, 'poe2');
    expect(translated).toEqual(localizeStatLine(cooldown.replace('use', 'Use'), locale, 'poe2'));
    expect(normalizeStatLineToEn(translated, 'poe2').toLowerCase()).toBe(cooldown.toLowerCase());
  }
});
