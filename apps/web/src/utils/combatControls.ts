import { getWeaponSetRomanLabel, getWeaponSetForSlot, isSlotActiveForWeaponSet, syncChargeOverridesInConfigPatch } from '@webpob/core';
import type { Build, CalcOutput, GemDefinition, GemInstance, Locale, SkillGroup, SkillPartDefinition, SpiritReservationEntry, WeaponSetId } from '@webpob/core';
import { getGemsForGame } from '@webpob/data';
import { canSupportActiveSkill } from '@webpob/calc';
import { localizeText, uiText } from '@webpob/i18n';

export function getDemandedSpirit(calc?: CalcOutput | null, spiritRows: readonly Pick<SpiritReservationEntry, 'reserved'>[] = []): number {
  const defence = calc?.defence;
  // PoB caps SpiritReserved at the pool size; negative free Spirit retains the unmet demand.
  return defence
    ? Math.max(defence.spiritReserved ?? 0, (defence.spirit ?? 0) - (defence.spiritUnreserved ?? 0))
    : spiritRows.reduce((sum, row) => sum + row.reserved, 0);
}

export interface SpiritSkillRow extends SpiritReservationEntry {
  instanceId: string;
  active: boolean;
  estimatedSpirit: number;
  supportSpirit: number;
  weaponSet: WeaponSetId;
  specialKey?: SpiritBuffKey;
  isSpiritSkill: boolean;
}

export function buildSpiritSkillRows(build: Build, calc?: CalcOutput | null): SpiritSkillRow[] {
  if (build.game !== 'poe2') return [];
  const definitions = getGemsForGame('poe2');
  const byId = new Map(definitions.map(def => [def.id, def]));
  const byAlias = new Map(definitions.flatMap(def => (def.altIds ?? []).map(id => [id.toLowerCase(), def] as const)));
  const definition = (gem: GemInstance) => byId.get(gem.gemId) ?? byAlias.get(gem.gemId.toLowerCase()) ?? definitions.find(def => def.name.en === gem.nameSpec);
  const entries = calc?.defence?.spiritReservations;
  return build.skills.flatMap(group => {
    const isEnduringLegacyDef = (d: GemDefinition | undefined) =>
      Boolean(d && (d.id === 'poe2_enduringlegacy' || d.name.en === 'Enduring Legacy'));
    const isBannerDef = (d: GemDefinition | undefined) =>
      Boolean(
        d?.category === 'active' &&
          (d.tags.some(tag => tag.toLowerCase() === 'banner') ||
            d.skillTypes?.includes('Banner') ||
            d.gemType === 'Banner'),
      );
    const activeLegacyGem = group.gems.find(other =>
      other.enabled && isEnduringLegacyDef(definition(other)),
    );
    const activeLegacyBannerCount = activeLegacyGem
      ? group.gems.filter(other => other.enabled && isBannerDef(definition(other))).length
      : 0;
    const legacyExact = activeLegacyGem
      ? entries?.find(entry => entry.groupId === group.id && entry.gemId === activeLegacyGem.gemId && entry.instanceId === activeLegacyGem.instanceId)
        ?? entries?.find(entry => entry.groupId === group.id && entry.gemId === activeLegacyGem.gemId)
      : undefined;

    return group.gems.flatMap(gem => {
      const def = definition(gem);
      if (def?.category === 'support') return [];
      const specialKey = (Object.keys(spiritSkills) as SpiritBuffKey[]).find(key => matchesSpiritSkill(gem, key));
      const exact = entries?.find(entry => entry.groupId === group.id && entry.gemId === gem.gemId && entry.instanceId === gem.instanceId)
        ?? entries?.find(entry => entry.groupId === group.id && entry.gemId === gem.gemId && entry.instanceId === undefined && group.gems.filter(other => other.gemId === gem.gemId).length === 1);
      const isDuplicateLegacyGem = Boolean(
        activeLegacyGem && isEnduringLegacyDef(def) && gem !== activeLegacyGem && !exact,
      );
      const absorbedByEnduringLegacy = Boolean(
        (activeLegacyGem && isBannerDef(def) && !exact) || isDuplicateLegacyGem,
      );
      const legacyBaseFlat =
        isEnduringLegacyDef(def) && gem === activeLegacyGem && activeLegacyBannerCount > 0
          ? Number(def?.skillData?.enduringLegacyReservationFlatSpirit ?? 60) * activeLegacyBannerCount
          : 0;
      const baseFlat = absorbedByEnduringLegacy
        ? 0
        : (gem.spiritReservationOverride ?? def?.spiritReservation ?? legacyBaseFlat);
      const types = [...(def?.tags ?? []), ...(def?.skillTypes ?? [])].join(' ').toLowerCase();
      const persistent = /persistent|herald|companion/.test(types);
      const itemGranted = gem.fromItem || gem.spiritReservationOverride === 0 || /^Item:/i.test(group.source ?? '');
      const supportSpirit = !absorbedByEnduringLegacy && def ? group.gems.reduce((sum, support) => {
        const supportDef = definition(support);
        return support.enabled && supportDef?.category === 'support' && (supportDef.spiritReservation ?? 0) > 0 &&
          canSupportActiveSkill(supportDef, def, { activeIsFromItem: Boolean(gem.fromItem) })
          ? sum + supportDef.spiritReservation! : sum;
      }, 0) : 0;
      const spiritSkill = def?.category === 'active' && (baseFlat > 0 || persistent ||
        ((/aura/.test(types) || def.isAuraOrBuff) && itemGranted) || (supportSpirit > 0 && (def.isAuraOrBuff || /meta|minion|spectre/.test(types))));
      if (!specialKey && !spiritSkill && !exact) return [];
      const count = def?.minionBase ? Math.max(1, Math.floor(gem.count ?? 1)) : 1;
      const estimatedSpirit = absorbedByEnduringLegacy ? 0 : Math.max(0, (baseFlat + supportSpirit) * count);
      const slotSet = getWeaponSetForSlot(group.slot);
      const activeInWeaponSet = isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) &&
        (!group.weaponSets || group.weaponSets.includes(build.activeWeaponSet));
      const enabled = group.enabled && gem.enabled;
      const active = specialKey === 'fallingthunder' ? resolveEffectiveSkillPart(gem, group) === 2 : enabled &&
        (specialKey !== 'chargedstaff' || (build.config.usePowerCharges && build.config.powerCharges > 0)) &&
        (specialKey !== 'demonform' || build.config.rawInputs?.inDemonForm !== false);
      const effectiveExact = exact ?? (absorbedByEnduringLegacy ? legacyExact : undefined);
      return [{ groupId: group.id, instanceId: gem.instanceId, gemId: gem.gemId,
        skillName: def?.name ?? exact?.skillName ?? { en: gem.nameSpec || gem.gemId, zh: gem.nameSpec || gem.gemId },
        enabled, active, baseFlat, count, supportSpirit, estimatedSpirit, specialKey, isSpiritSkill: Boolean(spiritSkill || exact),
        weaponSet: slotSet ?? group.weaponSets?.[0] ?? build.activeWeaponSet,
        activeInWeaponSet: effectiveExact?.activeInWeaponSet ?? activeInWeaponSet,
        inactiveReason: effectiveExact ? effectiveExact.inactiveReason : activeInWeaponSet ? undefined : 'inactive_weapon_set',
        reserved: absorbedByEnduringLegacy ? 0 : (enabled ? exact?.reserved ?? (activeInWeaponSet ? estimatedSpirit : 0) : 0),
        ...(exact ? { baseFlat: exact.baseFlat, basePercent: exact.basePercent, count: exact.count, freeCount: exact.freeCount } : {}),
      }];
    });
  });
}

export function spiritSkillStatus(row: SpiritSkillRow, locale: Locale): string {
  const spirit = uiText(locale, '精魂', 'Spirit', '精魂');
  if (row.inactiveReason === 'inactive_weapon_set') return `0 ${spirit} · ${uiText(locale, '武器组', 'Set', '武器組')} ${getWeaponSetRomanLabel(row.weaponSet)}`;
  if (row.inactiveReason === 'weapon_requirement') return `0 ${spirit} · ${uiText(locale, '武器不满足', 'Weapon Req', '武器不滿足')}`;
  if (!row.active) return uiText(locale, `未开启 (${row.estimatedSpirit} ${spirit})`, `Off (${row.estimatedSpirit} ${spirit})`, `未開啟 (${row.estimatedSpirit} ${spirit})`);
  return `${row.reserved} ${spirit}`;
}

export function applyGenericSpiritSkillToggle(build: Build, groupId: string, instanceId: string, enabled: boolean): Build {
  if (build.game !== 'poe2') return build;
  const gem = build.skills.find(group => group.id === groupId)?.gems.find(gem => gem.instanceId === instanceId);
  if (!gem) return build;
  const special = (Object.keys(spiritSkills) as SpiritBuffKey[]).find(key => matchesSpiritSkill(gem, key));
  if (special) return applySpiritBuffToggle(build, special, enabled);
  return { ...build, skills: build.skills.map(group => group.id !== groupId ? group : {
    ...group, enabled: enabled ? true : group.enabled,
    gems: group.gems.map(gem => gem.instanceId === instanceId ? { ...gem, enabled } : gem),
  }) };
}

export function resolveEffectiveSkillPart(gem: GemInstance, group?: SkillGroup): number {
  return gem.skillPart ?? gem.statSetIndex ?? group?.skillPart ?? group?.statSetIndex ?? 1;
}

export function showGemSkillPart(def: GemDefinition): boolean {
  return def.category === 'active' && (def.parts?.length ?? 0) > 1;
}

type PartLabels = Record<string, readonly [zhCn: string, zhTw: string]>;

// Lowercase keys also cover spelling variants such as "Melee Hit" and "Melee hit".
const partLabels: PartLabels = {
  // Hits, attacks and skill phases
  'base': ['基础', '基礎'],
  'standard': ['普通', '普通'],
  'attack': ['攻击', '攻擊'],
  'spell': ['法术', '法術'],
  'melee': ['近战', '近戰'],
  'melee hit': ['近战击中', '近戰擊中'],
  'initial hit': ['初始击中', '初始擊中'],
  'area hit': ['范围击中', '範圍擊中'],
  'area of effect': ['效果范围', '效果範圍'],
  'first hit': ['第一次击中', '第一次擊中'],
  'second hit': ['第二次击中', '第二次擊中'],
  'third hit': ['第三次击中', '第三次擊中'],
  'maximum hits': ['最大击中次数', '最大擊中次數'],
  'target': ['目标', '目標'],
  'single target': ['单个目标', '單一目標'],
  'multi target': ['多个目标', '多個目標'],
  'impact': ['撞击', '撞擊'],
  'initial impact': ['初始撞击', '初始撞擊'],
  'first impact': ['首次撞击', '首次撞擊'],
  'subsequent impacts': ['后续撞击', '後續撞擊'],
  'collision': ['碰撞', '碰撞'],
  'strike': ['打击', '打擊'],
  'strikes': ['连续打击', '連續打擊'],
  'initial strike': ['初始打击', '初始打擊'],
  'normal strikes': ['普通打击', '普通打擊'],
  'fast strikes': ['快速打击', '快速打擊'],
  'third strike': ['第三击', '第三擊'],
  'fourth strike': ['第四击', '第四擊'],
  'final strike': ['最后一击', '最終打擊'],
  'slam': ['猛击', '猛擊'],
  'first slam': ['第一次猛击', '第一次猛擊'],
  'second slam': ['第二次猛击', '第二次猛擊'],
  'aftershock': ['余震', '餘震'],
  'thrust': ['突刺', '突刺'],
  'stab': ['刺击', '刺擊'],
  'swing': ['挥砍', '揮砍'],
  'one slash': ['单次斩击', '單次斬擊'],
  'both slashes': ['两次斩击', '兩次斬擊'],
  'dash': ['冲刺', '衝刺'],
  'normal dash': ['普通冲刺', '普通衝刺'],
  'perfect dash': ['完美冲刺', '完美衝刺'],
  'charge': ['冲锋', '衝鋒'],
  'footsteps': ['踩踏', '踩踏'],
  'first form': ['第一形态', '第一型態'],
  'second form': ['第二形态', '第二型態'],
  'blood': ['血姿态', '血姿態'],
  'blood stance': ['血姿态', '血姿態'],
  'sand': ['沙姿态', '沙姿態'],
  'sand stance': ['沙姿态', '沙姿態'],

  // Casting, channelling and damage estimates
  'cast': ['施放', '施放'],
  'self cast': ['自行施放', '自行施放'],
  'cast on player': ['对自身施放', '對自身施放'],
  'cast on skeleton': ['对骷髅施放', '對骷髏施放'],
  'channelling': ['持续吟唱', '引導'],
  'channel & release': ['吟唱并释放', '引導並釋放'],
  'release': ['释放', '釋放'],
  'idle': ['未吟唱', '未引導'],
  'no stages': ['零层', '零層'],
  'max stages': ['满层', '滿層'],
  'maximum stages': ['最大层数', '最大層數'],
  'manual stages': ['手动设置层数', '手動設定層數'],
  'manual stacks': ['手动设置叠加层数', '手動設定堆疊層數'],
  'maximum sustainable stacks': ['可维持的最大叠加层数', '可維持的最大堆疊層數'],
  'wait for max charges': ['等待充能全满', '等待充能全滿'],
  'unimproved': ['未强化', '未強化'],
  'max ruin': ['摧灭层数上限', '毀滅層數上限'],
  'average': ['平均值', '平均值'],
  'average damage': ['平均伤害', '平均傷害'],
  'average dps': ['平均每秒伤害', '平均每秒傷害'],
  'damage over time': ['持续伤害', '持續傷害'],
  'ground dot': ['地面持续伤害', '地面持續傷害'],
  'buff': ['增益效果', '增益效果'],
  'primary debuff': ['主要减益效果', '主要減益效果'],
  'secondary debuff': ['次级减益效果', '次要減益效果'],
  'no ailment': ['无异常状态', '無異常狀態'],
  'frozen': ['冰冻', '冰凍'],
  'shocked': ['感电', '感電'],
  'frozen & shocked': ['冰冻且感电', '冰凍且感電'],
  'vs frozen': ['对冰冻敌人', '對冰凍敵人'],
  'vs armour broken': ['对完全破甲的敌人', '對完全破甲的敵人'],
  'vs dazed': ['对恍惚敌人', '對目眩敵人'],

  // Projectiles and weapons
  'projectile': ['投射物', '投射物'],
  'projectiles': ['投射物', '投射物'],
  'projectile damage': ['投射物伤害', '投射物傷害'],
  'single projectile': ['单支投射物', '單支投射物'],
  'combined average projectiles': ['综合平均投射物', '綜合平均投射物'],
  'all projectiles': ['全部投射物', '全部投射物'],
  'all primary projectiles': ['全部主要投射物', '全部主要投射物'],
  'secondary projectile': ['次级投射物', '次級投射物'],
  'secondary projectiles': ['次级投射物', '次級投射物'],
  'outgoing projectile': ['飞出的投射物', '飛出的投射物'],
  'returning projectile': ['返回的投射物', '返回的投射物'],
  'single projectile hit': ['单个投射物击中', '單個投射物擊中'],
  'all projectiles hit': ['全部投射物击中', '全部投射物擊中'],
  'arrow': ['箭矢', '箭矢'],
  'thorn arrows': ['荆棘之箭', '荊棘箭矢'],
  'bolt': ['闪电箭', '雷彈'],
  'one bolt': ['单次闪电', '單次雷擊'],
  'all bolts in range': ['范围内的所有闪电', '範圍內的所有雷擊'],
  'half bolts hitting': ['一半闪电击中', '一半雷擊命中'],
  'all bolts hitting': ['所有闪电击中', '全部雷擊命中'],
  'lightning bolt': ['闪电箭', '閃電箭'],
  'lightning bolts': ['闪电箭', '閃電箭'],
  'arcing bolt': ['闪电弧', '電弧弩箭'],
  'ice bolts': ['冰霜箭雨', '寒冰彈'],
  'improved bolt': ['强化箭雨', '強化冰彈'],
  'firebolts': ['火焰弹', '火彈'],
  'shield': ['盾牌', '盾牌'],
  'shard': ['碎片', '碎片'],
  'shards': ['碎片', '碎片'],
  'shrapnel': ['弹片', '破片'],
  'grenade': ['掷弹', '擲彈'],
  'primary grenade': ['主掷弹', '主擲彈'],
  'mini grenades': ['小型掷弹', '小型擲彈'],
  'spear': ['战矛', '長矛'],
  'lodged spear': ['插入地面的战矛', '插在地面的長矛'],
  'artillery': ['弩炮射击', '砲塔射擊'],
  'holy hammer': ['神圣之锤', '神聖之錘'],
  'first hammer': ['第一柄神圣之锤', '第一柄神聖之錘'],
  'other hammers': ['其余神圣之锤', '其餘神聖之錘'],
  'blades': ['刀刃', '刀刃'],
  'icy blades': ['冰霜之刃', '冰霜之刃'],
  'enhanced blades': ['强化刀刃', '強化刀刃'],
  'charged blades': ['充能利刃', '充能利刃'],
  'blade hits per cast': ['每次施放的刀刃击中次数', '每次施放的刀刃擊中次數'],
  'blade hits per sec': ['每秒刀刃击中次数', '每秒刀刃擊中次數'],
  'bladestorm': ['剑刃风暴', '旋天劍舞'],

  // Waves, beams and pulses
  'cone': ['锥形范围', '錐形範圍'],
  'cone aoe': ['锥形范围伤害', '錐形範圍傷害'],
  'wave': ['波浪', '波浪'],
  'both waves': ['两道波浪', '兩道波浪'],
  'first wave area': ['首道波浪的范围', '第一道波浪的範圍'],
  'final wave area': ['最后一道波浪的范围', '最後一道波浪的範圍'],
  'icy wave': ['冰霜波', '冰之波動'],
  'shockwave': ['冲击波', '衝擊波'],
  'shockwaves': ['冲击波', '衝擊波'],
  'maim shockwave': ['瘫痪冲击波', '癱瘓衝擊波'],
  'shockwave repeat': ['重复冲击波', '重複衝擊波'],
  'tempest shockwave': ['风雷钟冲击波', '風暴之鐘衝擊波'],
  'beam': ['光束', '光束'],
  'beams': ['光束', '光束'],
  'beam implosion': ['光束内爆', '光束內爆'],
  'pulse': ['脉冲', '脈衝'],
  'autopulse': ['自动脉冲', '自動脈衝'],
  'normal pulse': ['普通脉冲', '普通脈衝'],
  'stronger pulse': ['强化脉冲', '強化脈衝'],
  'energy pulse': ['能量脉冲', '能量脈衝'],
  'max pulse per brand': ['每个烙印的最大脉冲次数', '每個烙印的最大脈衝次數'],
  'initial bursts': ['初始爆发', '初始爆發'],
  'final burst': ['最终爆发', '最終爆發'],
  'ring': ['环形范围', '環形範圍'],
  'nova': ['新星', '新星'],

  // Explosions, traps and flasks
  'explosion': ['爆炸', '爆炸'],
  'explosions': ['多次爆炸', '多次爆炸'],
  'implosion': ['内爆', '內爆'],
  'detonation': ['引爆', '引爆'],
  'aoe explosion': ['范围爆炸', '範圍爆炸'],
  'primary explosion': ['主要爆炸', '主要爆炸'],
  'small explosions': ['小型爆炸', '小型爆炸'],
  'corpse explosion': ['灵柩爆炸', '屍體爆炸'],
  'minion explosion': ['召唤生物爆炸', '召喚物爆炸'],
  'self explosion': ['自身爆炸', '自身爆炸'],
  'storm explosion': ['风暴爆炸', '風暴爆炸'],
  'gas explosion': ['毒气爆炸', '毒氣爆炸'],
  '# of fuses': ['引信数量', '引信數量'],
  'maximum sustainable fuses': ['可维持的最大引信数量', '可維持的最大引信數量'],
  'one explosion hitting': ['单次爆炸击中', '單次爆炸擊中'],
  'average explosions hitting': ['平均爆炸击中次数', '平均爆炸擊中次數'],
  'all explosions hitting': ['所有爆炸击中', '所有爆炸擊中'],
  'trap': ['陷阱', '陷阱'],
  'one trap': ['单个陷阱', '單個陷阱'],
  'average # traps': ['平均陷阱数量', '平均陷阱數量'],
  'good placement': ['放置位置良好', '放置位置良好'],
  'bad placement': ['放置位置不佳', '放置位置不佳'],
  'one wave hitting': ['一波击中', '一波擊中'],
  'average waves hitting configured size enemy': ['按敌人体型计算的平均击中波数', '依敵人體型計算的平均擊中波數'],
  'all waves hitting': ['全部波次击中', '全部波次擊中'],
  'average active traps': ['平均生效陷阱数', '平均生效陷阱數'],
  'one wave': ['一波', '一波'],
  'average waves': ['平均波数', '平均波數'],
  'all waves': ['全部波次', '全部波次'],
  'flask': ['药剂', '藥劑'],
  'mini flasks': ['小型药剂', '小型藥劑'],
  'no flask': ['不消耗药剂', '不消耗藥劑'],
  'no flasks': ['不消耗药剂', '不消耗藥劑'],
  'all flasks': ['所有药剂', '所有藥劑'],
  'sapphire': ['蓝玉药剂', '藍玉藥劑'],
  'topaz': ['黄玉药剂', '黃玉藥劑'],
  'ruby': ['红玉药剂', '紅玉藥劑'],
  'life': ['生命药剂', '生命藥劑'],
  'acidic burst': ['酸性爆发', '酸性爆發'],
  'gas cloud': ['毒气云', '毒氣雲'],
  'poison burst': ['毒素爆发', '毒爆'],

  // Elements, infusions and ground effects
  'physical': ['物理', '物理'],
  'chaos': ['混沌', '混沌'],
  'fire': ['火焰', '火焰'],
  'cold': ['冰霜', '冰冷'],
  'lightning': ['闪电', '閃電'],
  'fiery explosion': ['烈焰爆炸', '烈炎爆炸'],
  'fire explosion': ['火焰爆炸', '火焰爆炸'],
  'hit': ['击中', '擊中'],
  'aoe': ['范围伤害', '範圍傷害'],
  'surge': ['涌动', '波動'],
  'ice burst': ['寒冰爆发', '寒冰爆發'],
  'icy blast': ['冰霜爆炸', '冰冷爆炸'],
  'ice chunk': ['冰块', '冰岩'],
  'volatile ice': ['不稳定的冰霜', '易變寒冰'],
  'ignite': ['点燃', '點燃'],
  'ignited ground': ['点燃地面', '點燃地面'],
  'oil ground': ['黏油地面', '油滑地面'],
  'fissure': ['裂缝', '裂縫'],
  'fissures': ['裂缝', '裂縫'],
  'ground fissure': ['地面裂缝', '地面裂縫'],
  'eruption': ['喷发', '噴發'],
  'jagged ground eruption': ['锯齿地面喷发', '鋸齒地面噴發'],
  'fire-infused': ['火焰灌注', '火焰灌注'],
  'cold-infused': ['冰霜灌注', '冰冷灌注'],
  'lightning-infused': ['闪电灌注', '閃電灌注'],
  'verisium-infused': ['维金灌注', '維里西姆灌注'],
  'frenzy-charged': ['消耗狂怒球', '消耗狂怒球'],
  'lightning-charged': ['闪电充能', '閃電充能'],
  'empowered': ['强化', '強化'],
  'enraged': ['消耗怒火', '消耗盛怒'],

  // Orbs and storms
  'orb': ['法球', '球體'],
  '1 orb tick': ['单个法球单次伤害', '單個法球單次傷害'],
  'max channelled orbs': ['吟唱时的最大法球数', '引導時的最大法球數'],
  'max duration explode': ['最大持续时间下的爆炸', '最大持續時間下的爆炸'],
  'magma balls': ['熔岩球', '熔岩球'],
  'average balls': ['平均熔岩球数', '平均熔岩球數'],
  'average balls hitting': ['平均击中的熔岩球数', '平均擊中的熔岩球數'],
  'total weighted ball average': ['熔岩球总加权平均值', '熔岩球總加權平均值'],
  'storm': ['风暴', '風暴'],
  'rage storm': ['怒火风暴', '盛怒風暴'],
  'tornado': ['龙卷风', '龍捲風'],
  'whirlwind': ['旋风', '旋風'],
  'large squall': ['大型狂飙', '大型狂颮'],
  'small squall': ['小型狂飙', '小型狂颮'],
  'star fall': ['流星坠落', '星辰墜落'],
  'small star': ['小型星辰', '小型殞星'],
  'large star': ['大型星辰', '大型殞星'],

  // Stances and secondary effects
  'blood-enhanced': ['鲜血强化', '鮮血強化'],
  'sand-enhanced': ['沙戮强化', '沙戮強化'],
  'blood ground': ['血池', '血池'],
  'blood wave': ['血浪', '血浪'],
  'blood waves': ['血浪', '血浪'],
  'sand disk': ['沙盘', '沙盤'],
  'sand disks': ['沙盘', '沙盤'],
  'readied spin': ['准备姿态旋转', '準備姿態旋轉'],
  'stealth': ['潜行', '潛行'],
  'ambushing': ['伏击', '伏擊'],
  'drill': ['钻刺', '鑽刺'],
  'tear': ['裂隙', '裂隙'],
  'extraction': ['抽取穿刺', '抽取穿刺'],
  'spike': ['尖刺', '尖刺'],
  'tendrils': ['赤色光束', '血液觸手'],
  'serpent': ['灵蛇', '靈蛇'],
  'spirits': ['荒林之灵', '荒林魂靈'],
  'vines': ['藤蔓', '藤蔓'],
  'pustules': ['剧毒芽孢', '劇毒膿包'],
  'mushroom': ['蘑菇', '蘑菇'],
  'wall': ['墙壁', '牆壁'],
  'crystal': ['冰晶', '冰晶'],
  'pillars': ['冰晶长矛', '冰晶之槍'],
  'core': ['核心', '核心'],
  'rune': ['符文', '符文'],
  'bells': ['灵体铃铛', '幻影之鐘'],
  'banners': ['斗旗', '鬥旗'],
  'hands': ['裂痕之手', '裂痕之手'],
  'crushing vacuum': ['粉碎真空', '粉碎真空'],
};

const countedParts: PartLabels = {
  stage: ['层', '層'],
  stack: ['层', '層'],
  pulse: ['次脉冲', '次脈衝'],
  seal: ['个封印', '個封印'],
  blade: ['把刀刃', '把刀刃'],
  arrow: ['支箭矢', '支箭矢'],
  projectile: ['个投射物', '個投射物'],
  charge: ['次充能', '次充能'],
  hit: ['次击中', '次擊中'],
  wave: ['道波浪', '道波浪'],
  improvement: ['次强化', '次強化'],
};

// A few shared part names refer to different effects in each skill description.
const skillPartOverrides: Record<string, PartLabels> = {
  poe2_bitterdead: { core: ['苦痛核心', '苦澀核心'] },
  poe2_volatiledead: { core: ['无常之核', '易爆核心'] },
  poe2_heraldofthunder: { bolt: ['闪电', '雷擊'] },
  poe2_stormcallerarrow: { bolt: ['闪电', '閃電彈'] },
  poe2_valakoscharge: { bolt: ['连锁闪电箭', '連鎖雷彈'] },
  poe2_firestorm: { 'lightning bolts': ['闪电箭雨', '雷彈'] },
  poe2_windserpentsfury: { serpent: ['腾蛇', '勁風蝮蛇'] },
  poe2_vipersbite: { serpent: ['巨蛇', '巨蛇'] },
};

function partTerm(name: string, lang: 0 | 1): string | undefined {
  const label = partLabels[name]?.[lang];
  if (label) return label;

  const count = /^(\d+) ([a-z]+?)s?$/.exec(name);
  if (count) {
    const unit = countedParts[count[2]!]?.[lang];
    if (unit) return `${count[1]} ${unit}`;
  }
  const stage = /^stage (\d+)$/.exec(name);
  if (stage) return lang === 0 ? `第 ${stage[1]} 阶段` : `第 ${stage[1]} 階段`;
  const release = /^release at (\d+) stages?$/.exec(name);
  if (release) return lang === 0 ? `${release[1]} 层时释放` : `${release[1]} 層時釋放`;
  const attack = /^(\d+)(?:st|nd|rd|th) attack$/.exec(name);
  if (attack) return lang === 0 ? `第 ${attack[1]} 次攻击` : `第 ${attack[1]} 次攻擊`;
  const debuff = /^debuff explosion - (\d+) stacks?$/.exec(name);
  if (debuff) return lang === 0 ? `减益爆炸（${debuff[1]} 层）` : `減益爆炸（${debuff[1]} 層）`;
  const waves = /^(\d+) overlapping waves$/.exec(name);
  if (waves) return lang === 0 ? `${waves[1]} 道重叠波浪` : `${waves[1]} 道重疊波浪`;

  const elemental = /^(fire|cold|lightning) (attack|aoe|hit|surge)$/.exec(name);
  if (elemental) return partLabels[elemental[1]!]![lang] + partLabels[elemental[2]!]![lang];
  const conversion = /^convert to (fire|cold|lightning)$/.exec(name);
  if (conversion) return (lang === 0 ? '转化为' : '轉換為') + partLabels[conversion[1]!]![lang];
}

export function localizeSkillPartLabel(def: GemDefinition, part: SkillPartDefinition, locale: Locale): string {
  if (def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') {
    if (part.index === 1) return uiText(locale, '近战敲击', 'Melee Slam', '近戰敲擊');
    if (part.index === 2) return uiText(locale, '闪电投射物 (吃暴击球)', 'Projectiles (Power Charges)', '閃電投射物 (吃暴擊球)');
  }
  const fallback = part.name || `#${part.index}`;
  if (locale === 'en') return fallback;
  if (part.name === def.name.en) return localizeText(def.name, locale);

  const lang = locale === 'zh-CN' ? 0 : 1;
  const name = fallback.trim().toLowerCase();
  const label = skillPartOverrides[def.id]?.[name]?.[lang] ?? partTerm(name, lang);
  if (label) return label;

  // Only compose known terms. Preserve unfamiliar labels intact for custom gems.
  const qualified = /^(.+) \(([^()]+)\)$/.exec(name);
  if (qualified) {
    const base = partTerm(qualified[1]!, lang);
    const qualifier = partTerm(qualified[2]!, lang);
    if (base && qualifier) return `${base}（${qualifier}）`;
  }
  const combined = /^(.+?)(, | \+ )(.+)$/.exec(name);
  if (combined) {
    const left = partTerm(combined[1]!, lang);
    const right = partTerm(combined[3]!, lang);
    if (left && right) return left + (combined[2] === ', ' ? '，' : ' + ') + right;
  }
  return fallback;
}

const spiritSkills = {
  trinity: 'Trinity', elementalconflux: 'Elemental Conflux', fallingthunder: 'Falling Thunder',
  chargedstaff: 'Charged Staff', chargeregulation: 'Charge Regulation', winddancer: 'Wind Dancer',
  scavengedplating: 'Scavenged Plating', demonform: 'Demon Form',
} as const;
export type SpiritBuffKey = keyof typeof spiritSkills;
function matchesSpiritSkill(gem: GemInstance, key: SpiritBuffKey): boolean {
  return gem.gemId === `poe2_${key}` || gem.nameSpec === spiritSkills[key];
}

export function applyRawConfigInput(build: Build, key: string, value: boolean | number | string): Build {
  return { ...build, config: { ...build.config, rawInputs: { ...build.config.rawInputs, [key]: value } } };
}

function withPowerCharges(build: Build): Build {
  const patch = syncChargeOverridesInConfigPatch(build.config, {
    usePowerCharges: true,
    powerCharges: Math.max(1, build.config.powerCharges || 3),
  });
  return { ...build, config: { ...build.config, ...patch } };
}

export function applyGemSkillPart(build: Build, groupId: string, instanceId: string, partIndex: number): Build {
  const normalized = Number.isFinite(partIndex) ? Math.max(1, Math.trunc(partIndex)) : 1;
  let charged = false;
  const skills = build.skills.map(group => group.id !== groupId || !group.gems.some(gem => gem.instanceId === instanceId) ? group : {
    ...group,
    ...(group.skillPart !== undefined ? { skillPart: normalized } : {}),
    ...(group.statSetIndex !== undefined ? { statSetIndex: normalized } : {}),
    gems: group.gems.map(gem => {
      if (gem.instanceId !== instanceId) return gem;
      charged = build.game === 'poe2' && matchesSpiritSkill(gem, 'fallingthunder') && normalized === 2;
      return { ...gem, skillPart: normalized, ...(build.game === 'poe2' ? { statSetIndex: normalized } : {}) };
    }),
  });
  const next = { ...build, skills };
  return charged && !build.config.usePowerCharges ? withPowerCharges(next) : next;
}

export function spiritAndChargeControls(build: Build) {
  const controls = (Object.keys(spiritSkills) as SpiritBuffKey[]).map(key => {
    const matches = build.skills.flatMap(group => group.gems.filter(gem => matchesSpiritSkill(gem, key)).map(gem => ({ group, gem })));
    const active = matches.some(({ group, gem }) => key === 'fallingthunder'
      ? resolveEffectiveSkillPart(gem, group) === 2
      : group.enabled && gem.enabled && (key !== 'chargedstaff' || (build.config.usePowerCharges && build.config.powerCharges > 0)) &&
        (key !== 'demonform' || build.config.rawInputs?.inDemonForm !== false));
    return { key, present: matches.length > 0, active };
  });
  return { visible: build.game === 'poe2' && controls.some(control => control.present), controls };
}

export function applySpiritBuffToggle(build: Build, key: SpiritBuffKey, enabled: boolean): Build {
  if (build.game !== 'poe2') return build;
  if (key === 'fallingthunder') return applyFallingThunderChargedToggle(build, enabled);
  let next: Build = { ...build, skills: build.skills.map(group => {
    if (!group.gems.some(gem => matchesSpiritSkill(gem, key))) return group;
    return { ...group, enabled: enabled ? true : group.enabled,
      gems: group.gems.map(gem => matchesSpiritSkill(gem, key) ? { ...gem, enabled } : gem) };
  }) };
  if (enabled && key === 'chargedstaff') next = withPowerCharges(next);
  const defaults = { trinity: ['configResonanceCount', 300], winddancer: ['windDancerStacks', 4],
    scavengedplating: ['scavengedPlatingStacks', 10] } as const;
  if (enabled && key in defaults) {
    const [input, value] = defaults[key as keyof typeof defaults];
    if (!(Number(next.config.rawInputs?.[input]) > 0)) next = applyRawConfigInput(next, input, value);
  }
  if (key === 'demonform') next = applyRawConfigInput(next, 'inDemonForm', enabled);
  return next;
}

export function applyFallingThunderChargedToggle(build: Build, charged: boolean): Build {
  if (build.game !== 'poe2') return build;
  let next = build;
  for (const group of build.skills) for (const gem of group.gems) {
    if (matchesSpiritSkill(gem, 'fallingthunder')) next = applyGemSkillPart(next, group.id, gem.instanceId, charged ? 2 : 1);
  }
  return charged ? withPowerCharges(next) : next;
}

export function getGemDefaultMaxStages(def: GemDefinition): number | undefined {
  for (const mod of def.compiledMods ?? []) {
    if (/^Multiplier:.*MaxStages$/i.test(mod.name) && typeof mod.value === 'number' && mod.value > 1) {
      return Math.round(mod.value);
    }
  }
  return undefined;
}

export function showGemStageCount(def: GemDefinition, gem: GemInstance, group?: SkillGroup): boolean {
  return def.category === 'active' && !def.isAuraOrBuff && (
    (gem.stageCount ?? 1) > 1 ||
    getGemDefaultMaxStages(def) !== undefined ||
    def.id === 'poe2_whirlingassault' ||
    def.id === 'poe2_flickerstrike' ||
    (def.altIds ?? []).some(id => /FlickerStrike/i.test(id)) ||
    ((def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') && resolveEffectiveSkillPart(gem, group) === 2) ||
    (def.altIds ?? []).some(id => /WhirlingAssault/i.test(id)) ||
    // Legacy timing-based controls remain supported. additionalAttackTime only changes
    // base weapon timing; actual staged skills retain Channel/Stage metadata or explicit IDs.
    (def.compiledMods ?? []).some(mod => mod.name === 'TotalAttackTime' && Number(mod.value) > 0) ||
    (def.skillTypes ?? []).some(type => /Channel|Stage/i.test(type)) ||
    Boolean(
      def.skillTypes?.includes('CrossbowAmmoSkill') &&
      (def.additionalSkillTypeSets ?? []).some(set => set.skillTypes.some(type => /Channel|Stage/i.test(type))),
    ) ||
    /blade flurry|scourge arrow|incinerate|divine ire|flameblast|storm burst|winter orb|bv|blade vortex|reap|exsanguinate/i.test(def.name.en)
  );
}

export function martialArtistControls(build: Build) {
  const cfg = build.config;
  const gems = build.skills.filter(group => group.enabled).flatMap(group => group.gems.filter(gem => gem.enabled));
  const isMartialArtist = build.ascendancyId === 'Martial Artist';
  const mountainMod = /Allocates Way of the Mountain|分配\s*高山之道|配置\s*高山之道|100% Surpassing chance per enemy Power to gain Mountain's Teachings|获得一层山之教诲/i;
  const mountainReady = [build.tree.allocatedNodeIds, build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds, build.tree.weaponSet3NodeIds ?? []].some(nodes => nodes.includes(51546)) ||
    mountainMod.test(cfg.customMods) || Object.values(build.equipped).some(id => {
      const item = id ? build.items[id] : undefined;
      return item ? [...item.implicits, ...item.explicits].some(mod => mountainMod.test(mod)) : false;
    });
  const formReady = gems.some(gem => gem.gemId === 'poe2_hollowform' || gem.nameSpec === 'Hollow Form');
  const bellsReady = gems.some(gem => gem.gemId === 'poe2_hollowfocus' || gem.gemId === 'poe2_hollowresonance' ||
    gem.nameSpec === 'Hollow Focus' || gem.nameSpec === 'Hollow Resonance');
  return {
    visible: build.game === 'poe2' && (isMartialArtist || mountainReady || formReady || bellsReady),
    mountain: isMartialArtist || mountainReady,
    form: isMartialArtist || formReady,
    bells: isMartialArtist || bellsReady,
    mountainReady,
    formReady,
    bellsReady,
  };
}
