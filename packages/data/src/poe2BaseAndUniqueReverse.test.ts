import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import { lookupBaseNameZh, POE2_CN_BASE_ALIASES, registerBaseItems, resolveBaseItemName, type CompactBaseItemsPayload } from './baseItems.js';
import { POE2_RENAMED_BASES_1_0 } from './poe2RenamedBases.js';
import { registerLocaleOverlay, type LocaleOverlayPack } from './localeOverlay.js';
import { findUniqueTemplate, instantiateUniqueItem, lookupUniqueNameEnFromZh, lookupUniqueNameZh, lookupUniqueNameZhTw, lookupUniqueOfficialBaseZh, registerUniques, getUniquesForGame, type CompactUniquesPayload } from './uniques.js';

const dataDir = path.resolve(import.meta.dirname, '../../../apps/web/public/data');
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

describe('locale-aware base reverse indexing', () => {
  const bases = read<CompactBaseItemsPayload>('poe2-bases.json');
  const overlay = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');

  it('keeps the 1.0 picker canonical while retaining historical EN/CN/TW imports', () => {
    registerBaseItems(bases);
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    for (const [oldName, canonical] of Object.entries(POE2_RENAMED_BASES_1_0)) {
      expect(bases.bases[oldName]).toBeUndefined();
      expect(bases.bases[canonical]).toBeDefined();
      expect(resolveBaseItemName(oldName, 'poe2')).toBe(canonical);
      expect(resolveBaseItemName(overlay.bases[oldName]!, 'poe2')).toBe(canonical);
    }
    for (const [alias, canonical] of Object.entries(POE2_CN_BASE_ALIASES)) {
      if (Object.values(POE2_RENAMED_BASES_1_0).includes(canonical)) {
        expect(resolveBaseItemName(alias, 'poe2'), alias).toBe(canonical);
      }
    }
    expect(resolveBaseItemName('Sturdy Runemastered Torment Jacket of the Fox', 'poe2')).toBe('Runemastered Reckoner Jacket');
    expect(bases.bases['Reckoner Jacket']?.a).toEqual([0, 234, 72, 0]);
    expect(bases.bases['Adorned Coat']?.a).toEqual([0, 451, 0, 0]);
    expect(bases.bases["Scholar's Raiment"]?.a).toEqual([0, 0, 126, 0]);
    expect(bases.bases['Aeonic Quarterstaff']?.w).toEqual([49, 82, 1.3, 10, 'Quarterstaff', 1]);
    expect(bases.bases['Bladed Spear']?.w).toEqual([33, 62, 1.5, 5, 'Spear', 0]);
    expect(bases.bases['Runemastered Reckoner Jacket']?.a).toEqual([0, 223, 68, 0, 150]);
    expect(bases.bases['Regalia Longsword']?.w).toEqual([63, 104, 1.25, 5, 'Sword', 1]);
    expect(bases.bases['Runeforged Lavish Crown']?.a).toEqual([151, 0, 43, 0, 63]);
    expect(bases.bases['Wooden Club']?.w).toEqual([6, 10, 1.45, 5, 'Mace', 0]);
    expect(bases.bases['Massive Greathammer']?.w).toEqual([109, 147, 1.1, 5, 'Mace', 1]);
    expect(bases.bases['Waxed Jacket']?.a).toEqual([0, 53, 25, 0]);
  });

  it.each(['bases-first', 'overlay-first'] as const)('refreshes indexes in %s order', order => {
    const synthetic: CompactBaseItemsPayload = { game: 'poe2', count: 1, bases: {
      'Synthetic Locale Base': { t: 'Gloves', zh: '合成基底' },
    } };
    const pack = { ...overlay, bases: { ...overlay.bases, 'Synthetic Locale Base': '測試護手' } };
    registerLocaleOverlay('poe2', 'zh-TW', { ...overlay, bases: {} });
    if (order === 'bases-first') {
      registerBaseItems(synthetic);
      expect(resolveBaseItemName('測試護手', 'poe2')).toBeUndefined();
      registerLocaleOverlay('poe2', 'zh-TW', pack);
    } else {
      registerLocaleOverlay('poe2', 'zh-TW', pack);
      registerBaseItems(synthetic);
    }
    expect(resolveBaseItemName('測試護手', 'poe2', 'Gloves')).toBe('Synthetic Locale Base');
    expect(resolveBaseItemName('测试护手', 'poe2')).toBe('Synthetic Locale Base');
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    expect(resolveBaseItemName('測試護手', 'poe2')).toBeUndefined();
    registerBaseItems(bases);
  });

  it.each([
    ['華麗護手', 'Gloves', 'Ornate Gauntlets'],
    ['紅玉戒指', 'Ring', 'Ruby Ring'],
    ['符鍛羽毛便帽', 'Helmet', 'Runeforged Plumed Cap'],
    ['符炼精锐巨盔', 'Helmet', 'Runemastered Elite Greathelm'],
    ['短彎刀', 'One Hand Sword', 'Scimitar'],
    ['彎刀', 'One Hand Sword', 'Machete'],
    ['詛咒之刃', 'Two Hand Sword', 'Cursed Blade'],
    ['詛咒之刃', 'Dagger', 'Hexed Blade'],
    ['诅咒巨刃', 'Two Hand Sword', 'Cursed Blade'],
    ['诅咒之刃', 'Dagger', 'Hexed Blade'],
  ])('resolves %s with %s hint to %s', (name, hint, en) => {
    registerBaseItems(bases);
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    expect(resolveBaseItemName(name, 'poe2', hint)).toBe(en);
    expect(resolveBaseItemName(en, 'poe2', hint)).toBe(en);
  });

  it('prefers exact names over shorter aliases, preserves all collisions, and scopes games', () => {
    registerBaseItems(bases);
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    expect(resolveBaseItemName('紅玉戒指', 'poe2')).toBe('Ruby Ring');
    expect(resolveBaseItemName('華麗護手', 'poe2')).toBe('Ornate Gauntlets');
    expect(resolveBaseItemName('闪耀的红玉戒指之烈焰', 'poe2')).toBe('Ruby Ring');
    expect(resolveBaseItemName('UnknownRuby Ringlet', 'poe2')).toBeUndefined();
    registerBaseItems({ game: 'poe2', count: 2, bases: {
      'Synthetic Sword': { t: 'Two Hand Sword', zh: '合成弯刀' },
      'Synthetic Dagger': { t: 'Dagger', zh: '合成弯刀' },
    } });
    expect(resolveBaseItemName('合成弯刀', 'poe2', 'Two Hand Swords')).toBe('Synthetic Sword');
    expect(resolveBaseItemName('合成弯刀', 'poe2', 'Daggers')).toBe('Synthetic Dagger');
    expect(resolveBaseItemName('合成弯刀', 'poe2')).toBe('Synthetic Dagger');
    registerBaseItems(bases);
    expect(resolveBaseItemName('弧刃长剑', 'poe2')).toBe('Arced Longsword');
    expect(resolveBaseItemName('弧刃长剑', 'poe2', 'Two Hand Swords')).toBe('Arced Longsword');
    expect(resolveBaseItemName('弧刃长剑', 'poe2', '双手剑')).toBe('Arced Longsword');
    expect(resolveBaseItemName('弧形弯刀', 'poe2')).toBe('Arced Blade');
    expect(resolveBaseItemName('强盗之锤', 'poe2')).toBe('Brigand Mace');
    expect(resolveBaseItemName('强盗之锤', 'poe2', 'One Hand Maces')).toBe('Brigand Mace');
    expect(resolveBaseItemName('强盗之锤', 'poe2', '单手锤')).toBe('Brigand Mace');
    expect(resolveBaseItemName('秽咒之锤', 'poe2')).toBe('Execratus Hammer');
    expect(resolveBaseItemName('Expert Plumed Focus', 'poe2')).toBeUndefined();
    expect(resolveBaseItemName('Advanced Plumed Focus', 'poe2')).toBeUndefined();
    expect(resolveBaseItemName('合成弯刀', 'poe1')).toBeUndefined();
  });

  it('keeps every official PoE 2 base localized with unmixed CN names and exact TW candidates', () => {
    registerBaseItems(bases);
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    for (const [en, base] of Object.entries(bases.bases)) {
      expect(base.zh, en).toMatch(/[\u3400-\u9fff]/);
      expect([...base.zh!].every(ch => toSimplifiedZh(ch) === ch), en).toBe(true);
      expect(overlay.bases[en], en).toMatch(/[\u3400-\u9fff]/);
      const resolved = resolveBaseItemName(overlay.bases[en]!, 'poe2', base.t);
      if (resolved) {
        expect(overlay.bases[resolved], en).toBe(overlay.bases[en]);
      } else {
        // Ambiguous labels require evidence. The original English base must
        // still be a selectable candidate with the same class and TW name.
        expect(resolveBaseItemName(overlay.bases[en]!, 'poe2', base.t, choices => {
          expect(choices.length).toBeGreaterThan(1);
          return en;
        }), en).toBe(en);
      }
    }
  });
});

describe('unique display/import round trips', () => {
  beforeAll(() => {
    for (const game of ['poe1', 'poe2'] as const) {
      registerBaseItems(read<CompactBaseItemsPayload>(game + '-bases.json'));
      registerUniques(read<CompactUniquesPayload>(game + '-uniques.json'));
      registerLocaleOverlay(game, 'zh-TW', read<LocaleOverlayPack>(game + '-i18n-zh-TW.json'));
    }
  });

  it.each(['Diamond', '宝钻', '寶鑽', '鑽石'])('resolves Pale Sovereign’s Demand aliases on %s', base => {
    const en = "Pale Sovereign's Demand";
    expect(lookupUniqueNameZh(en, 'poe2')).toBe('苍白王谕');
    expect(lookupUniqueNameZhTw(en, 'poe2')).toBe('蒼白君主的號令');
    expect(findUniqueTemplate('poe2', en, base)).toMatchObject({ en, b: 'Diamond' });
    for (const alias of [
      '苍白王谕', '蒼白君主的號令', '蒼白王諭', '苍白君主的号令',
      '苍白君王的苛求', '蒼白君王的苛求', "Conqueror's Demand",
    ]) {
      expect(lookupUniqueNameEnFromZh(alias, 'poe2', base), alias).toBe(en);
      expect(findUniqueTemplate('poe2', alias, base), alias).toMatchObject({ en, b: 'Diamond' });
    }
  });

  it.each(['poe1', 'poe2'] as const)('indexes all %s native and converted display aliases', game => {
    const payload = read<CompactUniquesPayload>(game + '-uniques.json');
    registerBaseItems(read<CompactBaseItemsPayload>(game + '-bases.json'));
    registerUniques(payload);
    registerLocaleOverlay(game, 'zh-TW', read<LocaleOverlayPack>(game + '-i18n-zh-TW.json'));
    expect(payload.count).toBe(game === 'poe1' ? 1304 : 510);
    expect(payload.uniques).toHaveLength(payload.count);
    for (const unique of payload.uniques) {
      for (const name of [unique.zh, unique.zhTw, unique.zh && toTraditionalZh(unique.zh)].filter((s): s is string => Boolean(s))) {
        expect(lookupUniqueNameEnFromZh(name, game, unique.b), unique.en + ':' + name).toBe(unique.en);
      }
    }
  });

  it('ships Chinese names and base hints that round trip before and after the locale overlay loads', () => {
    const payload = read<CompactUniquesPayload>('poe2-uniques.json');
    const overlay = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    registerLocaleOverlay('poe2', 'zh-TW', { ...overlay, bases: {}, uniques: {} });
    try {
      registerUniques(payload);
      for (const item of payload.uniques) {
        for (const field of ['zh', 'bz', 'bzTw'] as const) {
          expect(item[field], item.en + ' ' + field).toMatch(/[\u3400-\u9fff]/);
        }
        expect(lookupUniqueNameEnFromZh(item.zh!, 'poe2', item.bz), item.en).toBe(item.en);
        if (item.zhTw) {
          expect(item.zhTw, item.en + ' zhTw').toMatch(/[\u3400-\u9fff]/);
          expect(lookupUniqueNameEnFromZh(item.zhTw, 'poe2', item.bzTw), item.en).toBe(item.en);
        }
      }
      registerLocaleOverlay('poe2', 'zh-TW', overlay);
      for (const item of payload.uniques) {
        const twName = item.zhTw ?? overlay.uniques[item.en];
        expect(twName, item.en + ' twName').toMatch(/[\u3400-\u9fff]/);
        expect(lookupUniqueNameEnFromZh(twName!, 'poe2', item.bzTw), item.en).toBe(item.en);
      }
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', overlay);
    }
  });

  it('exports the current Original Sin and keeps the Presence override explicit', () => {
    const ring = getUniquesForGame('poe2').find(u => u.en === 'Original Sin')!;
    expect(ring.i).toEqual(['+10% to Chaos Resistance']);
    expect(ring.e).toEqual([
      '100% of Elemental Damage Converted to Chaos Damage',
      '+20% to Chaos Resistance',
      'Chaos Resistance of Enemies in your Presence is 0',
    ]);
  });

  it('keeps only two of the five raw Molten Tenet implicits and all six current explicits', () => {
    const belt = getUniquesForGame('poe2').find(u => u.en === 'Molten Tenet')!;
    expect(belt).toMatchObject({ b: 'Plate Belt', s: 'Belt', bz: '嵌板腰带', bzTw: '板甲腰帶' });
    expect(belt.i).toEqual(['+160 to Armour', 'Has 2 Charm Slot']);
    expect(belt.e).toEqual([
      'Gain 10% of Physical Damage as Extra Fire Damage',
      '+15 to Strength',
      '+37% to Fire Resistance',
      '+38% of Armour also applies to Fire Damage',
      'Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage',
      '10% of Fire Damage prevented Recouped as Life',
    ]);
  });

  it('keeps the PoE 1 Kingsguard separate from its renamed PoE 2 counterpart', () => {
    expect(lookupUniqueNameZh('Kingsguard', 'poe1')).toBe('皇家卫甲');
    expect(lookupUniqueNameEnFromZh('皇家卫甲', 'poe1')).toBe('Kingsguard');
    expect(lookupUniqueNameEnFromZh('皇家卫甲', 'poe2')).toBe('The Biting Gale');
    expect(lookupUniqueNameEnFromZh('狱焰之握', 'poe1')).toBeUndefined();
  });

  it.each([
    ['Molten Tenet', '熔火信条', '熔火信條', 'Infernoclasp', '狱焰之握'],
    ['The Biting Gale', '刺骨狂风', '噬咬狂風', 'Kingsguard', '皇家卫甲'],
    ['Vow of Naoma', '娜奥玛之誓', '納歐瑪之誓', 'The Dancing Mirage', '跃舞蜃影'],
    ['Pledge of Absolution', '净罪誓约', '淨罪誓約', "Aerisvane's Wings", '艾瑞斯维恩之翼'],
    ['Horns of Brynden', '柏安登的犄角', '賓登之角', 'Horns of Bynden', '柏安登的犄角'],
    ['Caged Mammoth', '笼中猛犸', '囚籠猛獸', '', ''],
  ] as const)('round trips %s and its historical names without duplicate picker entries', (en, zh, zhTw, oldEn, oldZh) => {
    const overlay = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    const all = getUniquesForGame('poe2');
    const item = all.find(u => u.en === en)!;
    expect(overlay.uniques[en]).toBe(zhTw);
    expect(lookupUniqueNameZh(en, 'poe2')).toBe(zh);
    expect(lookupUniqueNameZhTw(en, 'poe2')).toBe(zhTw);
    expect(lookupUniqueNameEnFromZh(zh, 'poe2', item.bz)).toBe(en);
    expect(lookupUniqueNameEnFromZh(zhTw, 'poe2', item.bzTw)).toBe(en);
    if (oldEn) {
      expect(all.some(u => u.en === oldEn)).toBe(false);
      expect(lookupUniqueNameZh(oldEn, 'poe2')).toBe(zh);
      expect(lookupUniqueNameZhTw(oldEn, 'poe2')).toBe(zhTw);
      expect(lookupUniqueOfficialBaseZh(oldEn, 'poe2')).toBe(item.bz);
      for (const alias of [oldZh, toTraditionalZh(oldZh), overlay.uniques[oldEn]!]) {
        expect(lookupUniqueNameEnFromZh(alias, 'poe2'), alias).toBe(en);
      }
    }
  });

  it.each([
    'Forbidden Gaze', 'Sandstorm Visage', 'Guiding Palm', 'Byrnabas', 'The Road Warrior', 'Reverie',
    "Eshtera's Path", "Safrin's Resolve", "Zaida's Longevity", 'Splinter of Lorrata',
  ])('round trips %s in both locales', en => {
    const unique = getUniquesForGame('poe2').find(u => u.en === en)!;
    expect(unique, en).toBeDefined();
    for (const name of [unique.zh, unique.zhTw ?? toTraditionalZh(unique.zh!)]) {
      expect(name, en).toMatch(/[\u3400-\u9fff]/);
      expect(lookupUniqueNameEnFromZh(name!, 'poe2', unique.b)).toBe(en);
    }
  });

  it('disambiguates unique names using localized base hints', () => {
    expect(lookupUniqueNameEnFromZh('夜临', 'poe2', '精致腰带')).toBe('Darkness Enthroned');
    expect(lookupUniqueNameEnFromZh('夜临', 'poe2', '冰川要塞')).toBe('Nightfall');
    expect(lookupUniqueNameEnFromZh('夜临', 'poe2', 'Fortress Tower Shield')).toBe('Nightfall');
    expect(lookupUniqueNameEnFromZh('夜臨', 'poe2', '要塞塔盾')).toBe('Nightfall');
    expect(lookupUniqueNameEnFromZh('死亡之聲', 'poe2', '華麗護手')).toBe('Death Articulated');
    expect(lookupUniqueNameEnFromZh('禁忌凝视', 'poe2')).toBe('Forbidden Gaze');
    expect(lookupUniqueNameEnFromZh('禁忌凝視', 'poe2')).toBe('Forbidden Gaze');
    expect(lookupUniqueNameEnFromZh('沙瀑面纱', 'poe2')).toBe('Sandstorm Visage');
    expect(lookupUniqueNameEnFromZh('沙瀑面紗', 'poe2')).toBe('Sandstorm Visage');
    expect(lookupUniqueNameEnFromZh('引导之掌', 'poe2')).toBe('Guiding Palm');
    expect(lookupUniqueNameEnFromZh('引導之掌', 'poe2')).toBe('Guiding Palm');
  });

  it.each([
    ['Forbidden Gaze', '荆棘凝视', '禁忌凝视'],
    ['Sandstorm Visage', '禁域面容', '沙瀑面纱'],
    ['Guiding Palm', '指引之掌', '引导之掌'],
    ['Prism of Belief', '信念的棱镜', '信念的稜鏡'],
    ['Flesh Crucible', '血肉玄炉', '血肉熔炉'],
    ['Heart of the Well', '泉井之心', '深井之心'],
    ["Zalatl's Ire", '扎拉迪之怒', '札尔特之怒'],
  ])('displays the Tencent 1.0 name for %s and imports official and legacy aliases', (en, official, legacy) => {
    const unique = getUniquesForGame('poe2').find(u => u.en === en)!;
    expect(unique.zh).toBe(official);
    expect(lookupUniqueNameZh(en!, 'poe2')).toBe(official);
    for (const name of [official!, legacy!, toTraditionalZh(legacy!)]) {
      expect(lookupUniqueNameEnFromZh(name, 'poe2', unique.b), name).toBe(en);
    }
  });

  it.each([
    ['Enriched Crimson Amulet', '凝血赤红项链', '浓郁赤红项链', '濃郁赤紅護身符'],
    ['Enriched Bloodstone Amulet', '凝血血岩项链', '浓郁血石项链', '濃郁血石護身符'],
  ])('displays official CN 1.0.1 base name for %s and imports legacy aliases', (en, official, legacy, tw) => {
    expect(lookupBaseNameZh(en!, 'poe2')).toBe(official);
    for (const alias of [official!, legacy!, tw!]) {
      expect(resolveBaseItemName(alias, 'poe2'), alias).toBe(en);
    }
  });

  it.each([
    ["Hyrri's Ire", '华丽外套'], ['Vis Mortis', '学者法衣'],
    ['Skin of the Loyal', '华服装束'], ['Tabula Rasa', '华服装束'],
    ["Alpha's Howl", '羽饰便帽'], ['Nebuloch', '强盗之锤'],
    ['The Wailing Wall', '塑像塔盾'], ['Prism Guardian', '宗室纹章盾'],
  ])('pairs %s with the Tencent 1.0 unique base', (en, zhBase) => {
    expect(getUniquesForGame('poe2').find(u => u.en === en)!.bz).toBe(zhBase);
    expect(lookupUniqueOfficialBaseZh(en!, 'poe2')).toBe(zhBase);
  });

  it('keeps each Grand Spectrum variant on its official CN base', () => {
    const variants = getUniquesForGame('poe2').filter(u => u.en === 'Grand Spectrum');
    expect(variants.map(u => [u.b, u.bz])).toEqual([['Ruby', '红玉'], ['Emerald', '翡翠'], ['Sapphire', '蓝玉']]);
  });

  it('strips catalog directives during registration and direct instantiation, including variants', () => {
    const native = getUniquesForGame('poe1').find(u => u.en === 'Mageblood')!;
    const injected = { ...native, i: ['Allow Duplicate Variants: true', '+10 to maximum Life'],
      e: ['allow duplicate variants: false', '+10 to maximum Mana'],
      variants: [{ id: 'test', en: 'Test', i: ['Allow Duplicate Variants: true'], e: ['Allow Duplicate Variants: true', '+20 to maximum Life'] }] };
    for (const variant of [undefined, 'test']) {
      const item = instantiateUniqueItem('poe1', injected, 20, variant);
      expect([...item.implicits, ...item.explicits].join('\n')).not.toMatch(/Allow Duplicate Variants/i);
      expect(item.explicits).toContain(variant ? '+20 to maximum Life' : '+10 to maximum Mana');
    }
    registerUniques({ game: 'poe1', count: 1, uniques: [injected] });
    expect(JSON.stringify(getUniquesForGame('poe1'))).not.toMatch(/Allow Duplicate Variants/i);
    registerUniques(read<CompactUniquesPayload>('poe1-uniques.json'));
  });

  it('disambiguates exact and Magic affix-wrapped bases with English, CN, and TW item class headers', () => {
    expect(resolveBaseItemName('詛咒之刃', 'poe2', 'Daggers')).toBe('Hexed Blade');
    expect(resolveBaseItemName('詛咒之刃', 'poe2', 'Two Hand Swords')).toBe('Cursed Blade');
    expect(resolveBaseItemName('詛咒之刃', 'poe2', '匕首')).toBe('Hexed Blade');
    expect(resolveBaseItemName('詛咒之刃', 'poe2', '雙手劍')).toBe('Cursed Blade');
    expect(resolveBaseItemName('詛咒之刃', 'poe2', '双手剑')).toBe('Cursed Blade');
    // Affix-wrapped Magic TW dagger/2H sword names must still respect itemClassHint.
    expect(resolveBaseItemName('殘忍詛咒之刃之迅捷', 'poe2', 'Daggers')).toBe('Hexed Blade');
    expect(resolveBaseItemName('殘忍詛咒之刃之迅捷', 'poe2', '匕首')).toBe('Hexed Blade');
    expect(resolveBaseItemName('殘忍詛咒之刃之迅捷', 'poe2', 'Two Hand Swords')).toBe('Cursed Blade');
    expect(resolveBaseItemName('殘忍詛咒之刃之迅捷', 'poe2', '雙手劍')).toBe('Cursed Blade');
  });

  it('localizes PoE 2 & PoE 1 Timeless Jewels cold before unique catalogs load and preserves reverse aliases', () => {
    registerUniques({ game: 'poe2', count: 0, uniques: [] });
    registerUniques({ game: 'poe1', count: 0, uniques: [] });
    try {
      expect(lookupUniqueNameZh('Undying Hate', 'poe2')).toBe('不朽之恨');
      expect(lookupUniqueNameZhTw('Undying Hate', 'poe2')).toBe('不朽恨意');
      expect(lookupUniqueNameZh('Heroic Tragedy', 'poe2')).toBe('英雄的悲歌');
      expect(lookupUniqueNameZhTw('Heroic Tragedy', 'poe2')).toBe('英雄悲劇');
      expect(lookupUniqueNameEnFromZh('不朽之恨', 'poe2')).toBe('Undying Hate');
      expect(lookupUniqueNameEnFromZh('不朽恨意', 'poe2')).toBe('Undying Hate');
      expect(lookupUniqueNameEnFromZh('英雄的悲歌', 'poe2')).toBe('Heroic Tragedy');
      expect(lookupUniqueNameEnFromZh('英雄悲劇', 'poe2')).toBe('Heroic Tragedy');

      expect(lookupUniqueNameZh('Lethal Pride', 'poe1')).toBe('致命的骄傲');
      expect(lookupUniqueNameZh('Glorious Vanity', 'poe1')).toBe('光彩夺目');
      expect(lookupUniqueNameZh('Brutal Restraint', 'poe1')).toBe('残酷的约束');
      expect(lookupUniqueNameZh('Militant Faith', 'poe1')).toBe('好战的信仰');
      expect(lookupUniqueNameZh('Elegant Hubris', 'poe1')).toBe('优雅的狂妄');
      expect(lookupUniqueNameZh('Heroic Tragedy', 'poe1')).toBe('英勇悲剧');
    } finally {
      registerUniques(read<CompactUniquesPayload>('poe2-uniques.json'));
      registerUniques(read<CompactUniquesPayload>('poe1-uniques.json'));
    }
  });
});
