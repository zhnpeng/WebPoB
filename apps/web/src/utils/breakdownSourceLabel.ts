import type { EquipmentSlotId, GameId, Locale } from '@webpob/core';
import { findGemByName } from '@webpob/data';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';

const KNOWN_SLOTS: readonly EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Ring 3',
  'Belt',
  'Flask 1',
  'Flask 2',
  'Flask 3',
  'Flask 4',
  'Flask 5',
];

const DAMAGE_TYPE_TAG_LABELS: Record<string, [string, string, string]> = {
  physical: ['物理', 'Physical', '物理'],
  fire: ['火焰', 'Fire', '火焰'],
  cold: ['冰霜', 'Cold', '冰冷'],
  lightning: ['闪电', 'Lightning', '閃電'],
  chaos: ['混沌', 'Chaos', '混沌'],
};

const EXACT_PROVENANCE_LABELS: Record<string, [string, string, string]> = {
  'skill base projectile': ['技能基础投射物', 'Skill Base Projectile', '技能基礎投射物'],
  'weapon base crit chance': ['武器基础暴击率', 'Weapon Base Crit Chance', '武器基礎暴擊率'],
  'skill base crit chance': ['技能基础暴击率', 'Skill Base Crit Chance', '技能基礎暴擊率'],
  'weapon / skill base aps': ['武器 / 技能基础攻速', 'Weapon / Skill Base APS', '武器 / 技能基礎攻速'],
  'skill base cast rate': ['技能基础施法速度', 'Skill Base Cast Rate', '技能基礎施放速度'],
  'action speed (tailwind / boots)': [
    '行动速度（顺风 / 鞋履）',
    'Action Speed (Tailwind / Boots)',
    '行動速度（順風 / 鞋子）',
  ],
  'custom mod': ['自定义词缀', 'Custom Mod', '自訂詞綴'],
  'custom mods': ['自定义词缀', 'Custom Mods', '自訂詞綴'],
  'character base': ['角色基础', 'Character Base', '角色基礎'],
  base: ['角色基础', 'Base', '角色基礎'],
  'dual wield': ['双持加成', 'Dual Wield', '雙持加成'],
  'main hand': ['主手武器', 'Main Hand', '主手武器'],
  'off hand': ['副手', 'Off Hand', '副手'],
  shock: ['感电', 'Shock', '感電'],
  'enemy shock': ['感电', 'Enemy Shock', '感電'],
  intimidate: ['威吓', 'Intimidate', '威嚇'],
  intimidated: ['威吓', 'Intimidated', '威嚇'],
  unnerve: ['惊恐', 'Unnerve', '驚恐'],
  unnerved: ['惊恐', 'Unnerved', '驚恐'],
  'covered in ash': ['灰烬缠身', 'Covered in Ash', '灰燼纏身'],
  'covered in frost': ['冰霜缠身', 'Covered in Frost', '冰霜纏身'],
  brittle: ['脆骨', 'Brittle', '脆骨'],
  scorch: ['烧灼', 'Scorch', '燒灼'],
  scorched: ['烧灼', 'Scorched', '燒灼'],
  sap: ['精疲力尽', 'Sap', '精疲力竭'],
  sapped: ['精疲力尽', 'Sapped', '精疲力竭'],
  wither: ['凋零', 'Wither', '凋零'],
  withered: ['凋零', 'Withered', '凋零'],
  'fire exposure': ['火焰曝露', 'Fire Exposure', '火焰曝露'],
  'cold exposure': ['冰霜曝露', 'Cold Exposure', '冰冷曝露'],
  'lightning exposure': ['闪电曝露', 'Lightning Exposure', '閃電曝露'],
  'elemental exposure': ['元素曝露', 'Elemental Exposure', '元素曝露'],
  onslaught: ['猛攻', 'Onslaught', '猛攻'],
  tailwind: ['顺风', 'Tailwind', '順風'],
  elusive: ['灵巧', 'Elusive', '靈巧'],
  adrenaline: ['肾上腺素', 'Adrenaline', '腎上腺素'],
  rage: ['盛怒', 'Rage', '盛怒'],
  berserk: ['狂战', 'Berserk', '狂戰'],
  'elemental overload': ['元素超载', 'Elemental Overload', '元素超載'],
  omniscience: ['全知', 'Omniscience', '全知'],
  'crystallised omniscience': ['结晶全知', 'Crystallised Omniscience', '結晶全知'],
  'power charge': ['暴击球', 'Power Charge', '暴擊球'],
  'frenzy charge': ['狂怒球', 'Frenzy Charge', '狂怒球'],
  'endurance charge': ['耐力球', 'Endurance Charge', '耐力球'],
  'ally accuracy': ['友军命中加成', 'Ally Accuracy', '友軍命中加成'],
};

const PREFIX_PROVENANCE_LABELS: ReadonlyArray<[string, [string, string, string]]> = [
  ['Support: ', ['辅助宝石', 'Support', '輔助寶石']],
  ['Skill: ', ['主动技能', 'Skill', '主動技能']],
  ['Tree: ', ['天赋', 'Tree', '天賦']],
  ['Mastery: ', ['专精', 'Mastery', '專精']],
  ['Ascendancy: ', ['升华', 'Ascendancy', '昇華']],
  ['Class: ', ['职业', 'Class', '職業']],
  ['Anoint: ', ['涂油', 'Anoint', '塗油']],
  ['Config: ', ['配置', 'Config', '配置']],
  ['Pantheon: ', ['万神殿', 'Pantheon', '萬神殿']],
  ['Unique: ', ['传奇机制', 'Unique', '傳奇機制']],
  ['Aura/Buff: ', ['光环/增益', 'Aura/Buff', '光環/增益']],
  ['Aura: ', ['光环', 'Aura', '光環']],
  ['Curse: ', ['诅咒', 'Curse', '詛咒']],
  ['Mark: ', ['印记', 'Mark', '印記']],
  ['Custom Mod: ', ['自定义词缀', 'Custom Mod', '自訂詞綴']],
];

function stripPoe2Markup(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2');
}

function localizeSlotName(slot: string, locale: Locale): string {
  if (KNOWN_SLOTS.includes(slot as EquipmentSlotId)) {
    return getSlotLabel(locale, slot as EquipmentSlotId);
  }
  return slot;
}

function localizeAttrName(attr: string, locale: Locale): string {
  const lower = attr.toLowerCase();
  if (lower === 'strength') return uiText(locale, '力量', 'Strength', '力量');
  if (lower === 'dexterity') return uiText(locale, '敏捷', 'Dexterity', '敏捷');
  if (lower === 'intelligence') return uiText(locale, '智慧', 'Intelligence', '智慧');
  return attr;
}

function localizeGemNameIfKnown(rawName: string, locale: Locale, game?: GameId): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  const order: GameId[] = game === 'poe2' ? ['poe2', 'poe1'] : ['poe1', 'poe2'];
  const lookup = (candidate: string): string | null => {
    for (const g of order) {
      const hit = findGemByName(g, candidate);
      if (hit) return localizeText(hit.name, locale);
    }
    return null;
  };
  const direct = lookup(trimmed);
  if (direct) return direct;

  // Handle level- or note-decorated gem provenance such as `Unholy Trinity (Lv.20)` or `Rage (Lv.20, >=10 Rage)`
  const mDecorated = trimmed.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mDecorated) {
    const baseHit = lookup(mDecorated[1]!.trim());
    if (baseHit) {
      return `${baseHit} (${mDecorated[2]!.trim()})`;
    }
  }
  return rawName;
}

/**
 * Extracts and localizes known trailing suffixes (`[Physical]..[Chaos]`, `[Implicit]`,
 * `(Enemy)`, `(Enemy Res)`, `(Enemy Debuff)`, `(Boss Curse Effect)`, `(Squire)`, `(Quality)`, etc.)
 * so prefix + core + suffix are all cleanly localized without leaking English tags.
 */
function peelTrailingProvenanceSuffixes(
  input: string,
  locale: Locale,
): { core: string; suffix: string } {
  let core = input.trim();
  const localizedSuffixes: string[] = [];

  for (let guard = 0; guard < 6; guard++) {
    const mDmg = core.match(/\s*\[(Physical|Fire|Cold|Lightning|Chaos)\]$/i);
    if (mDmg) {
      const tuple = DAMAGE_TYPE_TAG_LABELS[mDmg[1]!.toLowerCase()]!;
      localizedSuffixes.unshift(` [${uiText(locale, ...tuple)}]`);
      core = core.slice(0, mDmg.index).trimEnd();
      continue;
    }
    const mImp = core.match(/\s*\[Implicit\]$/i);
    if (mImp) {
      localizedSuffixes.unshift(uiText(locale, ' [基底]', ' [Implicit]', ' [基底]'));
      core = core.slice(0, mImp.index).trimEnd();
      continue;
    }
    const mEnemyRes = core.match(/\s*\(Enemy Res\)$/i);
    if (mEnemyRes) {
      localizedSuffixes.unshift(uiText(locale, '（敌人抗性）', ' (Enemy Res)', '（敵人抗性）'));
      core = core.slice(0, mEnemyRes.index).trimEnd();
      continue;
    }
    const mEnemy = core.match(/\s*\(Enemy\)$/i);
    if (mEnemy) {
      localizedSuffixes.unshift(uiText(locale, '（敌人）', ' (Enemy)', '（敵人）'));
      core = core.slice(0, mEnemy.index).trimEnd();
      continue;
    }
    const mEnemyDebuff = core.match(/\s*\(Enemy Debuff\)$/i);
    if (mEnemyDebuff) {
      localizedSuffixes.unshift(uiText(locale, '（敌人减益）', ' (Enemy Debuff)', '（敵人減益）'));
      core = core.slice(0, mEnemyDebuff.index).trimEnd();
      continue;
    }
    const mBossCurse = core.match(/\s*\(Boss Curse Effect\)$/i);
    if (mBossCurse) {
      localizedSuffixes.unshift(
        uiText(locale, '（Boss 诅咒效果）', ' (Boss Curse Effect)', '（Boss 詛咒效果）'),
      );
      core = core.slice(0, mBossCurse.index).trimEnd();
      continue;
    }
    const mSquire = core.match(/\s*\(Squire\)$/i);
    if (mSquire) {
      localizedSuffixes.unshift(uiText(locale, '（侍从）', ' (Squire)', '（侍從）'));
      core = core.slice(0, mSquire.index).trimEnd();
      continue;
    }
    const mQuality = core.match(/\s*\(Quality\)$/i);
    if (mQuality) {
      localizedSuffixes.unshift(uiText(locale, '（品质）', ' (Quality)', '（品質）'));
      core = core.slice(0, mQuality.index).trimEnd();
      continue;
    }
    const mAttrParen = core.match(/\s*\((Strength|Dexterity|Intelligence)\s+(\d+)\)$/i);
    if (mAttrParen) {
      localizedSuffixes.unshift(
        ` (${localizeAttrName(mAttrParen[1]!, locale)} ${mAttrParen[2]})`,
      );
      core = core.slice(0, mAttrParen.index).trimEnd();
      continue;
    }
    break;
  }

  return { core, suffix: localizedSuffixes.join('') };
}

function localizeCoreSource(core: string, locale: Locale, game?: GameId): string {
  const exact = EXACT_PROVENANCE_LABELS[core.toLowerCase()];
  if (exact) {
    return uiText(locale, ...exact);
  }

  const mHit = core.match(/^Hit Confirmation \((\d+(?:\.\d+)?)% Hit Chance\)$/);
  if (mHit) {
    return uiText(
      locale,
      `命中检定（命中率 ${mHit[1]}%）`,
      core,
      `命中檢定（命中率 ${mHit[1]}%）`,
    );
  }

  const mSocketed = core.match(/^Socketed \(([^)]+)\)(?::\s*(.+))?$/);
  if (mSocketed) {
    const slotText = localizeSlotName(mSocketed[1]!, locale);
    const prefix = uiText(locale, '插槽装备', 'Socketed', '插槽裝備');
    const rest = mSocketed[2]?.trim();
    if (!rest || rest === 'Item') return `${prefix} (${slotText})`;
    return `${prefix} (${slotText}): ${rest}`;
  }

  const mItem = core.match(/^Item \(([^)]+)\):\s*(.+)$/);
  if (mItem) {
    const slotText = localizeSlotName(mItem[1]!, locale);
    let rest = mItem[2]!;
    if (rest === 'Item') rest = slotText;
    else if (rest.startsWith('Item ')) rest = `${slotText}${rest.slice(4)}`;
    return `${uiText(locale, '装备', 'Item', '裝備')} (${slotText}): ${rest}`;
  }

  const mSup = core.match(/^Support:\s*(.+?)\s*\(([^)]+)\s+Lv\.(\d+)\)$/);
  if (mSup) {
    const slotText = localizeSlotName(mSup[2]!, locale);
    const localizedGem = localizeGemNameIfKnown(mSup[1]!, locale, game);
    return `${uiText(locale, '装备自带辅助', 'Item Support', '裝備自帶輔助')} (${slotText} Lv.${mSup[3]}): ${localizedGem}`;
  }

  for (const [prefix, tuple] of PREFIX_PROVENANCE_LABELS) {
    if (core.startsWith(prefix)) {
      const rest = core.slice(prefix.length).trim();
      const isGemPrefixed =
        prefix === 'Support: ' ||
        prefix === 'Skill: ' ||
        prefix === 'Aura/Buff: ' ||
        prefix === 'Aura: ' ||
        prefix === 'Curse: ' ||
        prefix === 'Mark: ';
      const localizedRest = EXACT_PROVENANCE_LABELS[rest.toLowerCase()]
        ? uiText(locale, ...EXACT_PROVENANCE_LABELS[rest.toLowerCase()]!)
        : isGemPrefixed
          ? localizeGemNameIfKnown(rest, locale, game)
          : rest;
      return `${uiText(locale, ...tuple)}: ${localizedRest}`;
    }
  }

  const mFlask = core.match(/^Flask \(([^)]+)\):\s*(.+)$/);
  if (mFlask) {
    const slotText = localizeSlotName(mFlask[1]!, locale);
    return `${uiText(locale, '药剂', 'Flask', '藥劑')} (${slotText}): ${mFlask[2]}`;
  }

  const mCluster = core.match(/^Cluster (Notable|Small) \((\d+)\):\s*(.+)$/);
  if (mCluster) {
    const kind =
      mCluster[1] === 'Notable'
        ? uiText(locale, '星团核心', 'Cluster Notable', '星團核心')
        : uiText(locale, '星团小点', 'Cluster Small', '星團小點');
    return `${kind}: ${mCluster[3]}`;
  }

  const mJewel = core.match(/^Jewel \((\d+)\):\s*(.+)$/);
  if (mJewel) {
    return `${uiText(locale, '珠宝', 'Jewel', '珠寶')}: ${mJewel[2]}`;
  }

  if (core.startsWith('Timeless Jewel (')) {
    return core.replace(
      /^Timeless Jewel \(/,
      `${uiText(locale, '永恒珠宝', 'Timeless Jewel', '永恆珠寶')} (`,
    );
  }

  const mChargeScale = core.match(/^(Power|Frenzy|Endurance) Charge Scaling \((\d+)\)$/i);
  if (mChargeScale) {
    const type = mChargeScale[1]!.toLowerCase();
    const label =
      type === 'power'
        ? uiText(locale, '暴击球加成', 'Power Charge Scaling', '暴擊球加成')
        : type === 'frenzy'
          ? uiText(locale, '狂怒球加成', 'Frenzy Charge Scaling', '狂怒球加成')
          : uiText(locale, '耐力球加成', 'Endurance Charge Scaling', '耐力球加成');
    return `${label} (${mChargeScale[2]})`;
  }

  const mAttrStack = core.match(/^Attribute Stacking \((Strength|Dexterity|Intelligence) (\d+)\)$/i);
  if (mAttrStack) {
    return `${uiText(locale, '属性堆叠', 'Attribute Stacking', '屬性堆疊')} (${localizeAttrName(mAttrStack[1]!, locale)} ${mAttrStack[2]})`;
  }

  const mAttr = core.match(/^(Strength|Dexterity|Intelligence) \((\d+)\)$/i);
  if (mAttr) {
    return `${localizeAttrName(mAttr[1]!, locale)} (${mAttr[2]})`;
  }

  const mLv = core.match(/^Level (\d+)$/);
  if (mLv) {
    return `${uiText(locale, '角色等级', 'Level', '角色等級')} ${mLv[1]}`;
  }

  return core;
}

/**
 * Localizes calc breakdown provenance strings (`Support: ...`, `Item (Gloves): ...`,
 * `Socketed (Gloves): ...`, `Tree: ...`, `Ascendancy: ...`, `Anoint: ...`, `Config: ...`,
 * `Pantheon: ...`, `Hit Confirmation (...)`, trailing `[Physical]`..`[Chaos]` & `(Enemy)` tags,
 * etc.) for Chinese UI and strips PoE 2 `[Key|Display]` inline markup across all locales.
 */
export function localizeBreakdownSource(rawSource: string, locale: Locale, game?: GameId): string {
  const cleaned = stripPoe2Markup(rawSource);
  if (locale === 'en') return cleaned;
  const { core, suffix } = peelTrailingProvenanceSuffixes(cleaned, locale);
  return `${localizeCoreSource(core, locale, game)}${suffix}`;
}
