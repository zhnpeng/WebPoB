/**
 * Official CN/TW -> EN canonical name map for PoE 2 socketable Idols (and common augment aliases).
 * Ensures WeGame CN imports and pasted CN/TW items resolve to the exact English keys in `poe2-runes.json`,
 * enabling `Fox Idol` Bonded modifier unlocking (`+5% to Quality of all Skills`) and `countPoe2EquipmentAugments`.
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
  '艾格林之雕像': 'Idol of Egrin',
  '艾米尔之雕像': 'Idol of Eramir',
  '古斯特之雕像': 'Idol of Greust',
  '格罗尔德之雕像': 'Idol of Grold',
  '克雷顿之雕像': 'Idol of Kraityn',
  '玛萨留斯之雕像': 'Idol of Maxarius',
  '欧克之雕像': 'Idol of Oak',
  '拉克斯之雕像': 'Idol of Ralakesh',
  '流丝之雕像': 'Idol of Silk',
  '西里乌斯之雕像': 'Idol of Sirrius',
  '舒尔达纳之雕像': 'Idol of Thruldana',
  '伊娜之雕像': 'Idol of Yeena',
  '殉道者之雕像': 'Idol of the Martyr',
  '法利赛之雕像': 'Idol of the Pharisee',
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
  // Traditional Chinese (zh-TW / International) variants
  '狐狸神像': 'Fox Idol',
  '狡兔神像': 'Rabbit Idol',
  '巨熊神像': 'Bear Idol',
  '野豬雕像': 'Boar Idol',
  '野豬神像': 'Boar Idol',
  '靈貓雕像': 'Cat Idol',
  '靈貓神像': 'Cat Idol',
  '鷹隼雕像': 'Hawk Idol',
  '鷹隼神像': 'Hawk Idol',
  '貓頭鷹雕像': 'Owl Idol',
  '貓頭鷹神像': 'Owl Idol',
  '惡狼雕像': 'Wolf Idol',
  '惡狼神像': 'Wolf Idol',
  '雕琢詭詐': 'Carved Cunning',
  '雕琢威嚴': 'Carved Majesty',
  '雕琢禍心': 'Carved Mischief',
  '雕琢堅韌': 'Carved Tenacity',
};

/**
 * Resolves a PoE 2 socketable Idol/Rune name (CN, TW, or EN) to its canonical English key
 * in `poe2-runes.json`, preserving unknown names as-is.
 */
export function resolvePoe2RuneNameToEn(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const direct = POE2_IDOL_ZH_TO_EN[trimmed];
  if (direct) return direct;
  if (trimmed.endsWith('神像')) {
    const asDiaoxiang = `${trimmed.slice(0, -2)}雕像`;
    if (POE2_IDOL_ZH_TO_EN[asDiaoxiang]) return POE2_IDOL_ZH_TO_EN[asDiaoxiang]!;
  }
  return trimmed;
}
