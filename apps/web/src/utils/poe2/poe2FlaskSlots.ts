import { getCleanItemModLines, stripPoe2ClientKeyMarkup, type Build, type EquipmentSlotId, type Item, type Locale } from '@webpob/core';
import { getBaseItemStats } from '@webpob/data';
import { normalizeStatLineToEn, toSimplifiedZh, uiText } from '@webpob/i18n';

type FlaskSlot = 'Flask 1' | 'Flask 2';
const anyFlaskSlot = /^Life and Mana Flasks can be equipped in (?:either slot|any Flask slot)$/i;

export function hasPoe2LifeManaFlaskAnySlot(build: Build): boolean {
  if (build.game !== 'poe2') return false;
  const belt = build.equipped.Belt && build.items[build.equipped.Belt];
  return !!belt && getCleanItemModLines(belt).some(line => {
    const text = stripPoe2ClientKeyMarkup(line).trim();
    return anyFlaskSlot.test(text) || anyFlaskSlot.test(normalizeStatLineToEn(line, 'poe2').trim()) ||
      /^(?:生命和魔力药剂|生命与魔力药剂)(?:可装备于任意药剂栏位内?|可以装备在任一药剂栏位内?)$/.test(toSimplifiedZh(text));
  });
}

export function naturalPoe2FlaskSlot(item: Pick<Item, 'baseName' | 'baseNameZh' | 'baseNameZhTw' | 'name'>): FlaskSlot | undefined {
  const base = getBaseItemStats(item.baseName, 0, 'poe2');
  const tags = base?.tags ?? base?.craftTags;
  if (base?.subType === 'Mana' || tags?.includes('mana_flask')) return 'Flask 2';
  if (base?.subType === 'Life' || tags?.includes('life_flask')) return 'Flask 1';
  for (const hint of [item.baseName, item.baseNameZh, item.baseNameZhTw, item.name]) {
    if (!hint) continue;
    if (/\b(?:Anemic|Mana)\s+Flask\b|魔力药剂|魔力藥劑|贫血药剂|貧血藥劑/i.test(hint)) return 'Flask 2';
    if (/\bLife\s+Flask\b|生命药剂|生命藥劑/i.test(hint)) return 'Flask 1';
  }
}

export function resolvePoe2FlaskSlot(build: Build, natural: FlaskSlot | undefined, preferred: EquipmentSlotId): FlaskSlot {
  if (!natural) return preferred === 'Flask 2' ? 'Flask 2' : 'Flask 1';
  if (!hasPoe2LifeManaFlaskAnySlot(build)) return natural;
  if (preferred === 'Flask 1' || preferred === 'Flask 2') return preferred;
  const other = natural === 'Flask 1' ? 'Flask 2' : 'Flask 1';
  return build.equipped[natural] && !build.equipped[other] ? other : natural;
}

export function getDisabledPoe2Flasks(build: Build, locale: Locale): Partial<Record<EquipmentSlotId, string>> {
  const disabled: Partial<Record<EquipmentSlotId, string>> = {};
  if (build.game !== 'poe2' || hasPoe2LifeManaFlaskAnySlot(build)) return disabled;
  for (const slot of ['Flask 1', 'Flask 2'] as const) {
    const itemId = build.equipped[slot];
    const item = itemId && build.items[itemId];
    if (!item) continue;
    const natural = naturalPoe2FlaskSlot(item);
    if (natural && natural !== slot) {
      disabled[slot] = uiText(locale, '需装备「腰际之门」才可跨槽装备生命/魔力药剂',
        'Requires Waistgate to equip Life/Mana Flasks in either slot', '需裝備「腰際之門」才可跨欄位裝備生命/魔力藥劑');
    }
  }
  return disabled;
}
