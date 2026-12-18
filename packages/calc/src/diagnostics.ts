import { getWeaponSetNodeIds } from '@webpob/core';
import type { Build, CalcOutput, LocalizedText } from '@webpob/core';
import { getTreeForGame } from '@webpob/data';

export type DiagnosticSeverity = 'critical' | 'warning' | 'tip';

export interface BuildDiagnostic {
  id: string;
  severity: DiagnosticSeverity;
  title: LocalizedText;
  detail: LocalizedText;
  actionTab?: 'tree' | 'skills' | 'items' | 'config';
  quickAction?: 'activate_flasks';
}

/**
 * Inspects a live build + calculation output and surfaces actionable PoE 1 & PoE 2
 * optimization diagnostics (uncapped resists, low hit chance, over-reserved mana/spirit,
 * empty jewel sockets, inactive flasks, missing ascendancy, low EHP pool).
 */
export function analyzeBuildDiagnostics(build: Build, calc: CalcOutput): BuildDiagnostic[] {
  const list: BuildDiagnostic[] = [];
  const { offence, defence } = calc;

  // 1. Over-reserved Mana / Spirit
  const hasOverReservedMana = calc.warnings.some((w) => w.code === 'OVER_RESERVED_MANA');
  const reservedManaPct =
    defence.mana > 0 ? Math.round(((defence.mana - defence.manaUnreserved) / defence.mana) * 100) : 0;
  if (hasOverReservedMana || defence.manaUnreserved < 0) {
    list.push({
      id: 'over_reserved_mana',
      severity: 'critical',
      title: { en: 'Mana Over-Reserved', zh: '魔力保留已超限', zhTw: '魔力保留已超限' },
      detail: {
        en: `Mana reservation exceeds 100% (unreserved ${defence.manaUnreserved}). Review enabled skills and their reservation costs${build.game === 'poe1' ? '; check compatible Enlighten Support or Mana Reservation Efficiency' : ''}.`,
        zh: `当前魔力保留已超限（剩余 ${defence.manaUnreserved}），请检查已启用技能及其保留消耗${build.game === 'poe1' ? '，并确认启蒙辅助的适用性或补充魔力保留效率' : ''}。`,
        zhTw: `目前魔力保留已超限（剩餘 ${defence.manaUnreserved}），請檢查已啟用技能及其保留消耗${build.game === 'poe1' ? '，並確認啟蒙輔助的適用性或補充魔力保留效率' : ''}。`,
      },
      actionTab: 'skills',
    });
  } else if (offence.manaCost > 0 && defence.manaUnreserved < offence.manaCost) {
    list.push({
      id: 'insufficient_unreserved_mana',
      severity: 'warning',
      title: { en: 'Unreserved Mana Below Skill Cost', zh: '剩余魔力不足以施放主技能', zhTw: '剩餘魔力不足以施放主技能' },
      detail: {
        en: `Unreserved Mana (${defence.manaUnreserved}, ${reservedManaPct}% reserved) is below main skill cost (${offence.manaCost}).`,
        zh: `未保留魔力（${defence.manaUnreserved}，已保留 ${reservedManaPct}%）低于主技能单次消耗（${offence.manaCost}），实战可能无法施放。`,
        zhTw: `未保留魔力（${defence.manaUnreserved}，已保留 ${reservedManaPct}%）低於主技能單次消耗（${offence.manaCost}），實戰可能無法施放。`,
      },
      actionTab: 'skills',
    });
  }

  if (build.game === 'poe2' && defence.spiritUnreserved < 0) {
    const demandedSpirit = Math.max(defence.spiritReserved, defence.spirit - defence.spiritUnreserved);
    list.push({
      id: 'over_reserved_spirit',
      severity: 'critical',
      title: { en: 'Spirit Over-Reserved', zh: '精魂保留已超过上限', zhTw: '精魂保留已超過上限' },
      detail: {
        en: `Reserved ${demandedSpirit} Spirit out of ${defence.spirit} available. Add +Spirit on Amulet/Body Armour or disable a persistent buff.`,
        zh: `已保留精魂 ${demandedSpirit} 超出上限 ${defence.spirit}，需在项链/胸甲补充精魂或关闭部分持续光环。`,
        zhTw: `已保留精魂 ${demandedSpirit} 超出上限 ${defence.spirit}，需在項鍊/胸甲補充精魂或關閉部分持續光環。`,
      },
      actionTab: 'items',
    });
  }

  // 2. Uncapped Elemental Resistances
  const missingEle: string[] = [];
  const missingEleZh: string[] = [];
  const missingEleZhTw: string[] = [];
  if (defence.fireResist < defence.fireMaxResist) {
    const gap = defence.fireMaxResist - defence.fireResist;
    missingEle.push(`Fire -${gap}%`);
    missingEleZh.push(`火抗缺 ${gap}%`);
    missingEleZhTw.push(`火抗缺 ${gap}%`);
  }
  if (defence.coldResist < defence.coldMaxResist) {
    const gap = defence.coldMaxResist - defence.coldResist;
    missingEle.push(`Cold -${gap}%`);
    missingEleZh.push(`冰抗缺 ${gap}%`);
    missingEleZhTw.push(`冰抗缺 ${gap}%`);
  }
  if (defence.lightningResist < defence.lightningMaxResist) {
    const gap = defence.lightningMaxResist - defence.lightningResist;
    missingEle.push(`Light -${gap}%`);
    missingEleZh.push(`雷抗缺 ${gap}%`);
    missingEleZhTw.push(`電抗缺 ${gap}%`);
  }
  if (missingEle.length > 0) {
    const severe =
      defence.fireResist < 60 || defence.coldResist < 60 || defence.lightningResist < 60;
    const isPoe2 = build.game === 'poe2';
    list.push({
      id: 'uncapped_ele_res',
      severity: severe ? 'critical' : 'warning',
      title: { en: 'Elemental Resistances Uncapped', zh: '元素抗性未满上限', zhTw: '元素抗性未滿上限' },
      detail: isPoe2
        ? {
            en: `Missing ${missingEle.join(', ')}. Cap elemental resistances via gear affixes, socketed Runes / Soul Cores, or passive tree nodes.`,
            zh: `${missingEleZh.join('、')}。建议通过装备词缀、符文/灵魂核心插槽或天赋树补足元素抗性。`,
            zhTw: `${missingEleZhTw.join('、')}。建議透過裝備詞綴、符文／靈魂核心插槽或天賦樹補足元素抗性。`,
          }
        : {
            en: `Missing ${missingEle.join(', ')}. Craft resistances on rings/belt/boots or select Bandit Alira (+15% all res).`,
            zh: `${missingEleZh.join('、')}。建议通过戒指/腰带制作台补抗，或盗贼选择阿莉亚（+15%全抗）。`,
            zhTw: `${missingEleZhTw.join('、')}。建議透過戒指/腰帶工藝台補抗，或盜賊選擇阿莉亞（+15%全抗）。`,
          },
      actionTab: 'items',
    });
  }

  // 3. Low Chaos Resistance (non-CI)
  if (defence.life > 1 && defence.chaosResist < 0 && build.level >= 70) {
    list.push({
      id: 'negative_chaos_res',
      severity: 'tip',
      title: {
        en: `Negative Chaos Resistance (${defence.chaosResist}%)`,
        zh: `混沌抗性为负（${defence.chaosResist}%）`,
        zhTw: `混沌抗性為負（${defence.chaosResist}%）`,
      },
      detail: {
        en: 'Endgame Chaos hits deal amplified damage below 0%. Amethyst Ring or Chaos Res mods greatly raise EHP.',
        zh: '终局异界混沌伤害威胁较高，建议通过紫晶戒指或装备词缀将混沌抗性提升至 0% 以上。',
        zhTw: '終局異界混沌傷害威脅較高，建議透過紫晶戒指或裝備詞綴將混沌抗性提升至 0% 以上。',
      },
      actionTab: 'items',
    });
  }

  // 4. Low Attack Hit Chance (< 99%)
  if (offence.skillType === 'Attack' && offence.hitChance < 99) {
    list.push({
      id: 'low_hit_chance',
      severity: offence.hitChance < 90 ? 'critical' : 'warning',
      title: {
        en: `Attack Hit Chance is ${offence.hitChance.toFixed(0)}%`,
        zh: `攻击命中率偏低（${offence.hitChance.toFixed(0)}%）`,
        zhTw: `攻擊命中率偏低（${offence.hitChance.toFixed(0)}%）`,
      },
      detail: {
        en: build.game === 'poe1' ? 'Review Accuracy and compatible Precision aura options. Resolute Technique prevents critical strikes; compare that tradeoff before allocating it.' : 'Review Accuracy on equipment and passives, skill range and enemy settings. Check the costs and restrictions of any accuracy solution.',
        zh: build.game === 'poe1' ? '请检查命中词缀及精准光环的适用性。「坚毅之心」会禁止暴击，分配前请比较其取舍。' : '请检查装备与天赋的命中、技能距离及敌人设置，并确认命中方案的消耗与限制。',
        zhTw: build.game === 'poe1' ? '請檢查命中詞綴及精準光環的適用性。「堅毅之心」會禁止暴擊，配置前請比較其取捨。' : '請檢查裝備與天賦的命中、技能距離及敵人設定，並確認命中方案的消耗與限制。',
      },
      actionTab: 'skills',
    });
  }

  // 5. Equipped Utility Flasks toggled Off (PoE 1)
  if (build.game === 'poe1') {
    const inactiveFlasks = (['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const).filter(
      (slot) => Boolean(build.equipped[slot]) && !build.activeFlaskSlots?.[slot],
    );
    if (inactiveFlasks.length > 0) {
      list.push({
        id: 'inactive_flasks',
        severity: 'tip',
        title: {
          en: `${inactiveFlasks.length} Equipped Flask(s) Toggled Off`,
          zh: `${inactiveFlasks.length} 瓶已装备药剂未启用`,
          zhTw: `${inactiveFlasks.length} 瓶已裝備藥劑未啟用`,
        },
        detail: {
          en: 'Enable equipped flasks to include their DPS and defence buffs in calculations.',
          zh: '开启已装备的功能药剂以在攻防面板中计入实战增益。',
          zhTw: '開啟已裝備的功能藥劑以在攻防面板中計入實戰增益。',
        },
        actionTab: 'items',
        quickAction: 'activate_flasks',
      });
    }
  }

  // 6. Allocated Empty Jewel Sockets on the Passive Tree
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const allAllocated = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.game === 'poe2'
      ? getWeaponSetNodeIds(build.tree, build.activeWeaponSet)
      : []),
  ]);
  let emptyJewelSockets = 0;
  for (const nodeId of allAllocated) {
    const node = tree.nodes[nodeId];
    if (node?.kind === 'jewel' && !build.tree.socketedJewels?.[nodeId]) {
      emptyJewelSockets++;
    }
  }
  if (emptyJewelSockets > 0) {
    list.push({
      id: 'empty_jewel_sockets',
      severity: 'tip',
      title: {
        en: `${emptyJewelSockets} Empty Allocated Jewel Socket(s)`,
        zh: `天赋树有 ${emptyJewelSockets} 个已点亮的空珠宝槽`,
        zhTw: `天賦樹有 ${emptyJewelSockets} 個已配置的空珠寶槽`,
      },
      detail: {
        en: build.game === 'poe1' ? 'Open an allocated Jewel Socket to choose a compatible Jewel, Cluster Jewel, or Timeless Jewel. Check socket and radius restrictions.' : 'Open an allocated Jewel Socket to choose a compatible Jewel or use the Timeless Jewel workshop. Check socket and radius restrictions.',
        zh: build.game === 'poe1' ? '点击已分配的珠宝槽，选择适用的普通珠宝、星团珠宝或永恒珠宝，并确认插槽与半径限制。' : '点击已分配的珠宝槽，选择适用的珠宝或使用永恒珠宝工坊，并确认插槽与半径限制。',
        zhTw: build.game === 'poe1' ? '點擊已配置的珠寶槽，選擇適用的普通珠寶、星團珠寶或永恆珠寶，並確認插槽與半徑限制。' : '點擊已配置的珠寶槽，選擇適用的珠寶或使用永恆珠寶工坊，並確認插槽與半徑限制。',
      },
      actionTab: 'tree',
    });
  }

  // 7. Low Combined Life + ES Pool at Endgame
  const totalPool = defence.life + defence.energyShield + (defence.ward ?? 0);
  const targetPool = build.level >= 80 ? 3200 : build.level >= 65 ? 2200 : 0;
  if (targetPool > 0 && totalPool < targetPool) {
    list.push({
      id: 'low_hit_pool',
      severity: 'warning',
      title: {
        en: `Low Life + ES Pool (${totalPool.toLocaleString()})`,
        zh: `总生命+护盾池偏低（${totalPool.toLocaleString()}）`,
        zhTw: `總生命+護盾池偏低（${totalPool.toLocaleString()}）`,
      },
      detail: {
        en: `For Lv.${build.level}, ${targetPool.toLocaleString()} combined Life/ES is a rough review threshold. Survival also depends on mitigation, recovery, enemy damage and encounter settings; this pool does not guarantee survival.`,
        zh: `${build.level} 级的生命与护盾合计 ${targetPool.toLocaleString()} 仅为粗略检查参考。生存还取决于减伤、恢复、敌人伤害与场景设置，资源池并不保证生存。`,
        zhTw: `${build.level} 級的生命與護盾合計 ${targetPool.toLocaleString()} 僅為粗略檢查參考。生存還取決於減傷、恢復、敵人傷害與場景設定，資源池並不保證生存。`,
      },
      actionTab: 'tree',
    });
  }

  // 8. Missing Ascendancy at Lv.40+
  if (build.level >= 40 && (!build.ascendancyId || build.ascendancyId === 'None')) {
    list.push({
      id: 'missing_ascendancy',
      severity: 'warning',
      title: { en: 'No Ascendancy Selected', zh: '尚未选择升华职业', zhTw: '尚未選擇昇華職業' },
      detail: {
        en: 'Select an Ascendancy in the top bar and allocate Ascendancy notables on the Passive Tree.',
        zh: '请在顶部栏选择升华职业，并在天赋树中点击「升华」分配升华天赋点。',
        zhTw: '請在頂部欄選擇昇華職業，並在天賦樹中點擊「昇華」配置昇華天賦點。',
      },
      actionTab: 'tree',
    });
  }

  return list;
}
