import { getWeaponSetNodeIds } from '@webpob/core';
import type { Build, Item, Locale, PassiveTreeData } from '@webpob/core';
import { localizeText, uiText } from '@webpob/i18n';

export interface JewelTransparencyHint {
  tone: 'amber' | 'sky';
  shortBadge: string;
  detailText: string;
}

const POE2_HEROIC_TRAGEDY_KEYSTONE_BY_LEADER: Record<
  'vorana' | 'medved' | 'olroth',
  { en: string; zh: string; zhTw: string }
> = {
  vorana: { en: 'Circular Teaching', zh: '循环教义', zhTw: '循環教義' },
  medved: { en: 'Circular Teachings', zh: '循环教义（护甲）', zhTw: '循環教義（護甲）' },
  olroth: { en: 'Knightly Tenets', zh: '骑士信条', zhTw: '騎士信條' },
};

// PoE 2 Heroic Tragedy / Undying Hate: Very Large = 1500 * PassiveTreeJewelDistanceMultiplier (1.2) = 1800px
// (matches upstream PoB 2 Data/Uniques/jewel.lua + Modules/Data.lua and WeGame talent_tree.jewel_data.radius)
const POE2_TIMELESS_VERY_LARGE_RADIUS = 1800;

function detectPoe2HeroicLeader(item: Item): 'vorana' | 'medved' | 'olroth' | null {
  const joined = [...item.implicits, ...item.explicits].join(' ');
  if (/vorana|沃拉娜/i.test(joined)) return 'vorana';
  if (/medved|梅德[韦韋]德/i.test(joined)) return 'medved';
  if (/olroth|[欧歐][罗羅]什/i.test(joined)) return 'olroth';
  return null;
}

/**
 * Lightweight UI transparency hint for special passive-tree jewels
 * (e.g. WeGame Megalomaniac with omitted API mods, or PoE 2 Heroic Tragedy keystone replacement).
 */
export function getJewelTransparencyHint(
  item: Item | undefined,
  socketNodeId: number,
  build: Build,
  tree: PassiveTreeData,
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

  if (build.game === 'poe2' && (nameLower === 'heroic tragedy' || item.nameZh === '英雄的悲歌')) {
    const leader = detectPoe2HeroicLeader(item);
    if (!leader) return null;
    const targetKs = POE2_HEROIC_TRAGEDY_KEYSTONE_BY_LEADER[leader];
    const targetLabel = uiText(locale, targetKs.zh, targetKs.en, targetKs.zhTw);
    const sockNode = tree.nodes[socketNodeId];
    const activeNodeIds = new Set<number>([
      ...build.tree.allocatedNodeIds,
      ...(getWeaponSetNodeIds(build.tree, build.activeWeaponSet)),
    ]);

    const replacedKeystones: string[] = [];
    if (sockNode) {
      for (const nid of activeNodeIds) {
        const n = tree.nodes[nid];
        if (!n || n.kind !== 'keystone') continue;
        const dx = n.x - sockNode.x;
        const dy = n.y - sockNode.y;
        if (Math.hypot(dx, dy) <= POE2_TIMELESS_VERY_LARGE_RADIUS) {
          replacedKeystones.push(localizeText(n.name, locale));
        }
      }
    }

    if (replacedKeystones.length > 0) {
      const fromKs = replacedKeystones.join(' / ');
      return {
        tone: 'sky',
        shortBadge: uiText(locale, `基石→${targetKs.zh}`, `KS→${targetKs.en}`, `基石→${targetKs.zhTw}`),
        detailText: uiText(
          locale,
          `已自动生效领袖基石（${fromKs} → ${targetLabel}）；种子对应的半径大点由 PoE 2 服务端计算，接口未返回暂无法自动还原。`,
          `Leader keystone active (${fromKs} → ${targetLabel}); seed-rolled notables in radius are computed server-side in PoE 2 and not exposed by profile APIs.`,
          `已自動生效領袖基石（${fromKs} → ${targetLabel}）；種子對應的半徑大點由 PoE 2 伺服器計算，介面未回傳暫無法自動還原。`,
        ),
      };
    }

    return {
      tone: 'sky',
      shortBadge: uiText(locale, `基石:${targetKs.zh}`, `KS:${targetKs.en}`, `基石:${targetKs.zhTw}`),
      detailText: uiText(
        locale,
        `范围内基石将自动生效领袖基石（${targetLabel}）；种子对应的半径大点由 PoE 2 服务端计算，接口未返回暂无法自动还原。`,
        `Keystones in radius convert to leader keystone (${targetLabel}); seed-rolled notables in radius are computed server-side in PoE 2 and not exposed by profile APIs.`,
        `範圍內基石將自動生效領袖基石（${targetLabel}）；種子對應的半徑大點由 PoE 2 伺服器計算，介面未回傳暫無法自動還原。`,
      ),
    };
  }

  return null;
}
