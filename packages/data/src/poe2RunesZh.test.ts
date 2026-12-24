import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { POE2_RUNE_ZH_CN_NAMES, POE2_IDOL_ZH_TO_EN, resolvePoe2RuneNameToEn } from './poe2RunesZh.js';
import { lookupBaseNameZh, resolveBaseItemName } from './baseItems.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const runesJsonPath = path.resolve(__dirname, '../../../apps/web/public/data/poe2-runes.json');
// Load the UI reference only at test runtime, keeping it outside the data package build.
const editorPath = path.resolve(__dirname, '../../../apps/web/src/utils/poe2/poe2RuneEditor.ts');
const { getLocalizedPoe2RuneName } = await import(editorPath);

describe('Tencent CN equipment labels before the base dataset loads', () => {
  it.each([
    ['Oracular Focus', '神谕法器'], ['Druidic Staff', '德鲁伊长杖'],
    ['Garment', '华服装束'], ['Gilded Vestments', '鎏金长衣'],
  ])('uses the official fallback for %s even when a legacy alias shares its label', (en, zh) => {
    expect(lookupBaseNameZh(en!, 'poe2')).toBe(zh);
  });
  it.each([
    ['玛格思法器', 'Oracular Focus'], ['鬼灵长杖', 'Druidic Staff'],
    ['阿科扬战矛', 'Akoyan Spear'], ['阿寇亚战矛', 'Akoyan Spear'],
  ])('keeps official and previous base alias %s available offline', (zh, en) => {
    expect(resolveBaseItemName(zh!, 'poe2')).toBe(en);
  });
});

describe('official 1.0 rune names', () => {
  const tw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../apps/web/public/data/poe2-i18n-zh-TW.json'), 'utf8')).bases;
  const names = [
    'Ancient Rune of Extraction', 'Ancient Rune of Blades', 'Ancient Rune of Mechanism', 'Rune of Liberation',
    'Legacy of Horns of Brynden', 'Legacy of Mjölner', 'Legacy of Eyes of the Runefather',
    "Legacy of Winter's Bite", 'Legacy of Shiversting', 'Legacy of Greentusk', 'Legacy of Bluetongue',
    'Legacy of Redbeak', 'Legacy of Aegis Aurora', 'Legacy of The Fallen Formation',
    "Legacy of Seske's Spoon", "Legacy of Ervig's Cane", 'Legacy of Gatecrasher',
  ];
  it.each(names)('resolves EN, CN and official TW for %s', name => {
    expect(typeof tw[name]).toBe('string');
    for (const alias of [name, getLocalizedPoe2RuneName(name, 'zh-CN'), tw[name]]) {
      expect(resolvePoe2RuneNameToEn(alias)).toBe(name);
      for (const dot of ['·', '．', '・']) expect(resolvePoe2RuneNameToEn(alias.replace(/[·．・]/g, dot))).toBe(name);
    }
  });
});

describe('full PoE 2 augment contract', () => {
  const names = Object.keys(JSON.parse(fs.readFileSync(runesJsonPath, 'utf8')).runes);
  it('covers all 320 canonical dataset entries', () => expect(names).toHaveLength(320));
  it('preserves clean Traditional Chinese display for all 320 augments without 守咒/庇咒/回複 corruption', () => {
    const traditional = Object.fromEntries([...names].sort().map(name => [name, getLocalizedPoe2RuneName(name, 'zh-TW')]));
    expect(traditional['Emergent Protection']).toBe('湧現守護符文');
    expect(traditional['Warding Rune of Protection']).toBe('結界庇護符文');
    expect(traditional['Rune of Culmination']).toBe('巔峰符文');
    expect(traditional['Bat Idol']).toBe('蝙蝠魔偶');
    expect(Object.values(traditional).some((label) => /守咒符文|庇咒符文|回複|恢複/.test(label))).toBe(false);
    expect(createHash('sha256').update(JSON.stringify(traditional)).digest('hex'))
      .toBe('44f0ef73381b7e1360d5e31d7b7f1891aea952c866a9c4e30f4bdf42a777b5a0');
  });
  it('pins all official Tencent CN labels and displays and reverse-parses every catalog entry', () => {
    const official = Object.fromEntries(names.sort().map(name => [name, POE2_RUNE_ZH_CN_NAMES[name]]));
    // Digest of the independently verified 1.0.1 CN catalog, sorted by English name.
    expect(createHash('sha256').update(JSON.stringify(official)).digest('hex'))
      .toBe('464f41172c86f60d072b16f2af02cb592703f132a6a3f5a82124b9b717404003');
    for (const [name, zh] of Object.entries(official)) {
      const canonical = name.replace('Mjolner', 'Mjölner').replace('Horns of Bynden', 'Horns of Brynden');
      expect(getLocalizedPoe2RuneName(name, 'zh-CN'), name).toBe(zh);
      expect(zh, name).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
      expect(resolvePoe2RuneNameToEn(zh!), name).toBe(canonical);
      expect(POE2_IDOL_ZH_TO_EN[zh!], name).toBe(canonical);
    }
  });
  it.each([
    ['Adept Rune', '行家符文', '灵巧符文'],
    ["Atziri's Soul Core of Alacrity", '阿兹里的敏捷灵核', '阿兹里的迅捷灵魂核心'],
    ['Legacy of Ashrend', '拂烬之遗产', '传承·拂烬'],
    ['Legacy of Mjölner', '沉默之雷之遗产', '传承·沉默之雷'],
    ['Bat Idol', '蝠影雕像', '蝙蝠雕像'],
  ])('displays official %s and keeps its previous CN alias', (en, official, previous) => {
    expect(getLocalizedPoe2RuneName(en!, 'zh-CN')).toBe(official);
    expect(resolvePoe2RuneNameToEn(official!)).toBe(en);
    expect(resolvePoe2RuneNameToEn(previous!)).toBe(en);
  });
  it.each(names)('resolves CN, TW and English casing for %s', (name) => {
    const canonical = name.replace('Mjolner', 'Mjölner').replace('Horns of Bynden', 'Horns of Brynden');
    expect(resolvePoe2RuneNameToEn(getLocalizedPoe2RuneName(name, 'zh-CN'))).toBe(canonical);
    expect(resolvePoe2RuneNameToEn(getLocalizedPoe2RuneName(name, 'zh-TW'))).toBe(canonical);
    expect(resolvePoe2RuneNameToEn(name.toLowerCase())).toBe(canonical);
    expect(resolvePoe2RuneNameToEn(name.toUpperCase())).toBe(canonical);
  });
  it.each([
    ['完美钢铁符文', 'Perfect Iron Rune'], ['完美鋼鐵符文', 'Perfect Iron Rune'],
    ...['进阶', '高阶', '高级', '强效'].map(t => [t + '钢铁符文', 'Greater Iron Rune']),
    ...['次级', '低阶', '初阶', '弱效'].map(t => [t + '钢铁符文', 'Lesser Iron Rune']),
    ...['塔卡提的灵魂核心', '塔卡提之灵魂之核', '塔卡提魂核'].map(t => [t, 'Soul Core of Tacati']),
    ['希特克拉多的论纲', "Citaqualotl's Thesis"],
    ['阿茲里之迅捷魂核', "Atziri's Soul Core of Alacrity"],
    ['法瑞爾之追獵符文', "Farrul's Rune of the Chase"],
    ['阿曼納姆之凝視', "Amanamu's Gaze"],
    ['蝙蝠雕像', 'Bat Idol'],
    ['蝠影雕像', 'Bat Idol'],
  ])('resolves official alias %s', (input, expected) => {
    expect(resolvePoe2RuneNameToEn(input!)).toBe(expected);
  });
});

describe('resolvePoe2RuneNameToEn (F9 complete CN/TW/suffix coverage for all 36 PoE 2 Idols)', () => {
  const ALL_35_IDOL_CASES: ReadonlyArray<{ en: string; cn: string; tw: string; shenxiang: string }> = [
    { en: 'Bat Idol', cn: '蝠影雕像', tw: '蝙蝠魔偶', shenxiang: '蝙蝠神像' },
    { en: 'Bear Idol', cn: '巨熊雕像', tw: '巨熊雕像', shenxiang: '巨熊神像' },
    { en: 'Boar Idol', cn: '野猪雕像', tw: '野豬雕像', shenxiang: '野豬神像' },
    { en: 'Carved Cunning', cn: '雕琢诡诈', tw: '雕琢詭詐', shenxiang: '雕琢詭詐' },
    { en: 'Carved Majesty', cn: '雕琢威严', tw: '雕琢威嚴', shenxiang: '雕琢威嚴' },
    { en: 'Carved Mischief', cn: '雕琢祸心', tw: '雕琢禍心', shenxiang: '雕琢禍心' },
    { en: 'Carved Tenacity', cn: '雕琢坚韧', tw: '雕琢堅韌', shenxiang: '雕琢堅韌' },
    { en: 'Cat Idol', cn: '灵猫雕像', tw: '靈貓雕像', shenxiang: '靈貓神像' },
    { en: 'Fox Idol', cn: '狐狸雕像', tw: '狐狸雕像', shenxiang: '狐狸神像' },
    { en: 'Hawk Idol', cn: '鹰隼雕像', tw: '鷹隼雕像', shenxiang: '鷹隼神像' },
    { en: 'Idol of Alira', cn: '阿莉亚之雕像', tw: '阿莉亞之雕像', shenxiang: '阿莉亞之神像' },
    { en: 'Idol of Eeshta', cn: '埃什塔之雕像', tw: '埃什塔之雕像', shenxiang: '埃什塔神像' },
    { en: 'Idol of Egrin', cn: '艾格林之雕像', tw: '艾格林之雕像', shenxiang: '艾格林神像' },
    { en: 'Idol of Eramir', cn: '艾米尔之雕像', tw: '艾米爾之雕像', shenxiang: '艾米爾之神像' },
    { en: 'Idol of Greust', cn: '古斯特之雕像', tw: '古斯特之雕像', shenxiang: '古斯特神像' },
    { en: 'Idol of Grold', cn: '格罗尔德之雕像', tw: '格羅爾德之雕像', shenxiang: '格羅爾德之神像' },
    { en: 'Idol of Kraityn', cn: '克雷顿之雕像', tw: '克雷頓之雕像', shenxiang: '克雷頓之神像' },
    { en: 'Idol of Maxarius', cn: '玛萨留斯之雕像', tw: '瑪薩留斯之雕像', shenxiang: '瑪薩留斯神像' },
    { en: 'Idol of Oak', cn: '欧克之雕像', tw: '歐克之雕像', shenxiang: '歐克之神像' },
    { en: 'Idol of Ralakesh', cn: '拉克斯之雕像', tw: '拉克斯之雕像', shenxiang: '拉克斯神像' },
    { en: 'Idol of Silk', cn: '流丝之雕像', tw: '流絲之雕像', shenxiang: '流絲之神像' },
    { en: 'Idol of Sirrius', cn: '西里乌斯之雕像', tw: '西里烏斯之雕像', shenxiang: '西里烏斯神像' },
    { en: 'Idol of Thruldana', cn: '舒尔达纳之雕像', tw: '舒爾達納之雕像', shenxiang: '舒爾達納之神像' },
    { en: 'Idol of Yeena', cn: '伊娜之雕像', tw: '伊娜之雕像', shenxiang: '伊娜神像' },
    { en: 'Idol of the Martyr', cn: '殉道者之雕像', tw: '殉道者之雕像', shenxiang: '殉道者神像' },
    { en: 'Idol of the Pharisee', cn: '法利赛之雕像', tw: '法利賽之雕像', shenxiang: '法利賽之神像' },
    { en: 'Idol of the Sycophant', cn: '谄媚者之雕像', tw: '諂媚者之雕像', shenxiang: '諂媚者之神像' },
    { en: 'Owl Idol', cn: '猫头鹰雕像', tw: '貓頭鷹雕像', shenxiang: '貓頭鷹神像' },
    { en: 'Ox Idol', cn: '公牛雕像', tw: '公牛雕像', shenxiang: '公牛神像' },
    { en: 'Panther Idol', cn: '黑豹雕像', tw: '黑豹雕像', shenxiang: '黑豹神像' },
    { en: 'Primate Idol', cn: '狂猿雕像', tw: '狂猿雕像', shenxiang: '狂猿神像' },
    { en: 'Rabbit Idol', cn: '狡兔雕像', tw: '狡兔雕像', shenxiang: '狡兔神像' },
    { en: 'Snake Idol', cn: '毒蛇雕像', tw: '毒蛇雕像', shenxiang: '毒蛇神像' },
    { en: 'Stag Idol', cn: '雄鹿雕像', tw: '雄鹿雕像', shenxiang: '雄鹿神像' },
    { en: 'Stoat Idol', cn: '白鼬雕像', tw: '白鼬雕像', shenxiang: '白鼬神像' },
    { en: 'Wolf Idol', cn: '恶狼雕像', tw: '惡狼雕像', shenxiang: '惡狼神像' },
  ];

  it('covers 100% of Idol keys in poe2-runes.json across CN, TW, and 神像 variants', () => {
    const raw = JSON.parse(fs.readFileSync(runesJsonPath, 'utf8')) as {
      runes: Record<string, Record<string, { type?: string }>>;
    };
    const contractIdols = Object.entries(raw.runes)
      .filter(([, subs]) => Object.values(subs).some((s) => s?.type === 'Idol'))
      .map(([name]) => name)
      .sort();
    const testedIdols = ALL_35_IDOL_CASES.map((c) => c.en).sort();
    expect(testedIdols).toEqual(contractIdols);

    for (const row of ALL_35_IDOL_CASES) {
      expect(resolvePoe2RuneNameToEn(row.cn), `CN ${row.cn}`).toBe(row.en);
      expect(resolvePoe2RuneNameToEn(row.tw), `TW ${row.tw}`).toBe(row.en);
      expect(resolvePoe2RuneNameToEn(row.shenxiang), `神像 ${row.shenxiang}`).toBe(row.en);
      expect(resolvePoe2RuneNameToEn(row.en), `EN ${row.en}`).toBe(row.en);
    }

    // Extra TW & UI transliteration variants
    expect(resolvePoe2RuneNameToEn('瑪薩留斯的雕像')).toBe('Idol of Maxarius');
    expect(resolvePoe2RuneNameToEn('法利賽人神像')).toBe('Idol of the Pharisee');
    expect(resolvePoe2RuneNameToEn('馬克薩里烏斯神像')).toBe('Idol of Maxarius');
    expect(resolvePoe2RuneNameToEn('Emergent Possibility')).toBe('Emergent Possibility');

    // R2-2: Object.prototype property names must safely pass through as strings, never returning inherited functions/objects
    for (const protoKey of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      const resolved = resolvePoe2RuneNameToEn(protoKey);
      expect(typeof resolved).toBe('string');
      expect(resolved).toBe(protoKey);
    }
  });
});

describe('complete Legacy rune locale contract', () => {
  it('provides official labels for all 74 active Legacy runes without Latin letters and canonicalizes spelling aliases', async () => {
    const { POE2_LEGACY_RUNE_LABELS, POE2_IDOL_ZH_TO_EN, lookupPoe2LegacyRuneName } = await import('./poe2RunesZh.js');
    const names = Object.keys(JSON.parse(fs.readFileSync(runesJsonPath, 'utf8')).runes)
      .filter(name => name.startsWith('Legacy of '));
    expect(names).toHaveLength(74);
    for (const en of names) {
      expect(en in POE2_LEGACY_RUNE_LABELS, en).toBe(true);
    }
    const official = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../apps/web/public/data/poe2-i18n-zh-TW.json'), 'utf8')).bases;
    for (const en of names) {
      const canonical = en.replace('Mjolner', 'Mjölner').replace('Horns of Bynden', 'Horns of Brynden');
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const label = lookupPoe2LegacyRuneName(en, locale)!;
        expect(label, en).toMatch(locale === 'zh-CN' ? /之遗产$/ : /^傳承．/);
        expect(label, en).not.toMatch(/[A-Za-z]/);
        if (locale === 'zh-CN') expect(label, en).not.toMatch(/[薔鐘踐禍]/);
        if (locale === 'zh-TW') expect(label).toBe(official[en]);
        expect(resolvePoe2RuneNameToEn(label), en).toBe(canonical);
        expect(POE2_IDOL_ZH_TO_EN[label], en).toBe(canonical);
      }
      expect(resolvePoe2RuneNameToEn(en)).toBe(canonical);
      expect(POE2_IDOL_ZH_TO_EN[en]).toBe(canonical);
    }
  });
});
