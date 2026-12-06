/**
 * Official CN/TW -> EN canonical name map for PoE 2 socketable Idols (and common augment aliases).
 * Ensures WeGame CN imports, pasted CN/TW items, and WebPoB UI names resolve to the exact English
 * keys in `poe2-runes.json`, enabling `Fox Idol` Bonded modifier unlocking (`+5% to Quality of all Skills`),
 * `Panther Idol` provenance tracking, and `countPoe2EquipmentAugments`.
 */
export const POE2_IDOL_ZH_TO_EN: Readonly<Record<string, string>> = {
  '巨熊雕像': 'Bear Idol',
  '野猪雕像': 'Boar Idol',
  '雕琢诡诈': 'Carved Cunning',
  '雕琢威严': 'Carved Majesty',
  '雕琢祸心': 'Carved Mischief',
  '雕琢坚韧': 'Carved Tenacity',
  '灵猫雕像': 'Cat Idol',
  '狐狸雕像': 'Fox Idol',
  '鹰隼雕像': 'Hawk Idol',
  '阿莉亚之雕像': 'Idol of Alira',
  '埃什塔之雕像': 'Idol of Eeshta',
  '伊什塔之雕像': 'Idol of Eeshta',
  '艾格林之雕像': 'Idol of Egrin',
  '艾米尔之雕像': 'Idol of Eramir',
  '古斯特之雕像': 'Idol of Greust',
  '格鲁斯特之雕像': 'Idol of Greust',
  '格罗尔德之雕像': 'Idol of Grold',
  '格罗德之雕像': 'Idol of Grold',
  '克雷顿之雕像': 'Idol of Kraityn',
  '玛萨留斯之雕像': 'Idol of Maxarius',
  '马克萨里乌斯之雕像': 'Idol of Maxarius',
  '欧克之雕像': 'Idol of Oak',
  '拉克斯之雕像': 'Idol of Ralakesh',
  '流丝之雕像': 'Idol of Silk',
  '西尔克之雕像': 'Idol of Silk',
  '西里乌斯之雕像': 'Idol of Sirrius',
  '舒尔达纳之雕像': 'Idol of Thruldana',
  '瑟尔达纳之雕像': 'Idol of Thruldana',
  '伊娜之雕像': 'Idol of Yeena',
  '殉道者之雕像': 'Idol of the Martyr',
  '法利赛之雕像': 'Idol of the Pharisee',
  '法利赛人之雕像': 'Idol of the Pharisee',
  '谄媚者之雕像': 'Idol of the Sycophant',
  '猫头鹰雕像': 'Owl Idol',
  '公牛雕像': 'Ox Idol',
  '黑豹雕像': 'Panther Idol',
  '狂猿雕像': 'Primate Idol',
  '狡兔雕像': 'Rabbit Idol',
  '毒蛇雕像': 'Snake Idol',
  '雄鹿雕像': 'Stag Idol',
  '白鼬雕像': 'Stoat Idol',
  '恶狼雕像': 'Wolf Idol',
  // Shortened animal aliases used by localized UIs
  '熊雕像': 'Bear Idol',
  '猪雕像': 'Boar Idol',
  '猫雕像': 'Cat Idol',
  '狐雕像': 'Fox Idol',
  '鹰雕像': 'Hawk Idol',
  '牛雕像': 'Ox Idol',
  '豹雕像': 'Panther Idol',
  '猿雕像': 'Primate Idol',
  '兔雕像': 'Rabbit Idol',
  '蛇雕像': 'Snake Idol',
  '鹿雕像': 'Stag Idol',
  '鼬雕像': 'Stoat Idol',
  '狼雕像': 'Wolf Idol',
};

/**
 * Self-contained Traditional -> Simplified character table covering every character that
 * appears across all 35 PoE 2 Idols (and their CN/TW variants) without depending on `@webpob/i18n`.
 */
const IDOL_TRAD_TO_SIMP: Readonly<Record<string, string>> = {
  '豬': '猪',
  '詭': '诡',
  '詐': '诈',
  '嚴': '严',
  '禍': '祸',
  '堅': '坚',
  '韌': '韧',
  '靈': '灵',
  '貓': '猫',
  '鷹': '鹰',
  '亞': '亚',
  '爾': '尔',
  '羅': '罗',
  '頓': '顿',
  '瑪': '玛',
  '薩': '萨',
  '歐': '欧',
  '絲': '丝',
  '裡': '里',
  '裏': '里',
  '烏': '乌',
  '達': '达',
  '納': '纳',
  '賽': '赛',
  '諂': '谄',
  '頭': '头',
  '惡': '恶',
  '魯': '鲁',
  '馬': '马',
  '凱': '凯',
  '維': '维',
  '剋': '克',
  '傑': '杰',
  '麥': '麦',
  '蘇': '苏',
  '蘭': '兰',
  '貝': '贝',
  '聖': '圣',
  '臺': '台',
  '萬': '万',
  '與': '与',
  '師': '师',
  '長': '长',
  '鵰': '雕',
  '彫': '雕',
};

const POE2_IDOL_ZH_MAP: ReadonlyMap<string, string> = new Map(Object.entries(POE2_IDOL_ZH_TO_EN));
const IDOL_TRAD_TO_SIMP_MAP: ReadonlyMap<string, string> = new Map(Object.entries(IDOL_TRAD_TO_SIMP));

function toSimplifiedIdolZh(input: string): string {
  let out = '';
  let changed = false;
  for (const ch of input) {
    const mapped = IDOL_TRAD_TO_SIMP_MAP.get(ch);
    if (mapped !== undefined) {
      out += mapped;
      changed = true;
    } else {
      out += ch;
    }
  }
  return changed ? out : input;
}

/**
 * Resolves a PoE 2 socketable Idol/Rune name (CN, TW, or EN) to its canonical English key
 * in `poe2-runes.json`, safely preserving unknown names (including Object.prototype keys
 * such as `constructor`, `toString`, `__proto__`, `hasOwnProperty`) as plain strings.
 */
export function resolvePoe2RuneNameToEn(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const direct = POE2_IDOL_ZH_MAP.get(trimmed);
  if (direct !== undefined) return direct;

  const simp = toSimplifiedIdolZh(trimmed);
  const directSimp = POE2_IDOL_ZH_MAP.get(simp);
  if (directSimp !== undefined) return directSimp;

  // Normalize suffix variants: `神像` -> `雕像`, `的雕像` -> `之雕像`, `<Name>雕像` <-> `<Name>之雕像`
  const asDiaoxiang = simp.endsWith('神像') ? `${simp.slice(0, -2)}雕像` : simp;
  const fromDiaoxiang = POE2_IDOL_ZH_MAP.get(asDiaoxiang);
  if (fromDiaoxiang !== undefined) return fromDiaoxiang;

  if (asDiaoxiang.endsWith('的雕像')) {
    const asZhi = POE2_IDOL_ZH_MAP.get(`${asDiaoxiang.slice(0, -3)}之雕像`);
    if (asZhi !== undefined) return asZhi;
  }
  if (asDiaoxiang.endsWith('雕像') && !asDiaoxiang.endsWith('之雕像')) {
    const asZhi = POE2_IDOL_ZH_MAP.get(`${asDiaoxiang.slice(0, -2)}之雕像`);
    if (asZhi !== undefined) return asZhi;
  }
  if (asDiaoxiang.endsWith('之雕像')) {
    const withoutZhi = POE2_IDOL_ZH_MAP.get(`${asDiaoxiang.slice(0, -3)}雕像`);
    if (withoutZhi !== undefined) return withoutZhi;
  }

  return trimmed;
}
