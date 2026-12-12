import type { Build, Item, Locale, PassiveTreeData } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export interface JewelTransparencyHint {
  tone: 'amber' | 'sky';
  shortBadge: string;
  detailText: string;
}

/**
 * Lightweight UI transparency hint for special passive-tree jewels
 * (e.g. WeGame Megalomaniac with omitted API mods).
 */
export function getJewelTransparencyHint(
  item: Item | undefined,
  _socketNodeId: number,
  _build: Build,
  _tree: PassiveTreeData,
  locale: Locale,
): JewelTransparencyHint | null {
  if (!item) return null;

  const nameLower = item.name.trim().toLowerCase();
  const isMegalomaniac = nameLower === 'megalomaniac' || item.nameZh === '妄想症';
  if (isMegalomaniac && item.explicits.length === 0) {
    return {
      tone: 'amber',
      shortBadge: uiText(locale, '待补选大点', 'Missing Notables', '待補選大點'),
      detailText: uiText(
        locale,
        'WeGame 接口未返回「妄想症」的涂油大点词缀，请点击「对比 / 编辑」手动补充对应 Allocates 词缀以计入面板。',
        'WeGame API omits Megalomaniac anointed notables. Click "Compare / Edit" to add its Allocates modifiers.',
        'WeGame 介面未回傳「妄想症」的塗油大點詞綴，請點擊「對比 / 編輯」手動補充對應 Allocates 詞綴以計入面板。',
      ),
    };
  }

  return null;
}
