import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KeywordFlag, type Poe2RunesDataset } from '@webpob/core';
import {
  baseMatchesEquipmentSlot,
  registerBaseItems,
  getBaseItemStats,
  resolveBaseItemName,
  type CompactBaseItemsPayload,
} from './baseItems.js';
import {
  lookupUniqueNameEnFromZh,
  registerUniques,
  type CompactUniquesPayload,
} from './uniques.js';
import { registerLocaleOverlay, applyLocaleOverlayToUniques, type LocaleOverlayPack } from './localeOverlay.js';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

function readJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')) as T;
}

describe('PoE 2 1.0.0.1 official content contract (gems, bases, runes, i18n)', () => {
  const gemsPayload = readJson<CompactGemsPayload>('poe2-gems.json');
  const basesPayload = readJson<CompactBaseItemsPayload>('poe2-bases.json');
  const runesPayload = readJson<Poe2RunesDataset>('poe2-runes.json');
  const twOverlay = readJson<{ bases: Record<string, string>; gems: Record<string, string> }>('poe2-i18n-zh-TW.json');

  it('includes playable PoE 2 1.0 active & support gems with clean trilingual names and zero DNT/WIP leaks', () => {
    const hydrated = registerGemsData('poe2', gemsPayload);
    expect(hydrated.length).toBe(1376);

    expect(hydrated.some(gem => gem.id === 'poe2_removedskill')).toBe(false);
    const added = gemsPayload.gems.slice(986);
    expect(added).toHaveLength(390);
    expect(new Set(added.map(gem => gem.color))).toEqual(new Set(['red', 'green', 'blue', 'white']));
    for (const gem of added) {
      expect(Array.isArray(gem.cls), gem.id).toBe(true);
      expect(gem.reqLv, gem.id).toHaveLength(2);
      expect(gem.reqLv!.every(level => Number.isFinite(level) && level >= 0), gem.id).toBe(true);
      for (const field of ['st', 'stZh', 'stZhTw'] as const) {
        for (const line of gem[field] ?? []) {
          expect(line, gem.id + ':' + field).not.toMatch(/[\[\]{}|<>]/);
          if (field !== 'st') expect(line, gem.id + ':' + field).toMatch(/[\u3400-\u9fff]/);
        }
      }
    }

    const byEn = new Map(hydrated.map((g) => [g.name.en, g]));
    for (const expectedName of [
      'Viper Strike',
      'Earthrend',
      'Blade Plunge',
      'Sword Slash',
      'Dagger Stab',
      'Shield Throw',
      'Demon Magus',
      'Soul Extraction',
      'Dark Pact',
      'Pure Brutality',
      'Surprise Attack',
      'Elemental Penetration',
      'Heavy Projectiles I',
      'Inexorable Critical',
    ]) {
      const gem = byEn.get(expectedName);
      expect(gem, expectedName).toBeDefined();
      expect(gem!.name.zh, `${expectedName}:zh`).toMatch(/[\u4e00-\u9fff]/);
      expect(gem!.name.zhTw, `${expectedName}:zhTw`).toMatch(/[\u4e00-\u9fff]/);
      expect(twOverlay.gems[gem!.id], `${expectedName}:twOverlay`).toMatch(/[\u4e00-\u9fff]/);
    }

    for (const gem of hydrated) {
      expect(gem.name.en).not.toMatch(/^\[DNT|\bDNT\b|UNUSED|\bWIP\b|Coming Soon|^Playtest\b/i);
    }

    // Regression: preserve explicit 100% attackDamageMultiplierPct entries in levelScaling (never fall back to Lv20 am!)
    const viper = byEn.get('Viper Strike')!;
    expect(viper.levelScaling?.[6]?.attackDamageMultiplierPct).toBe(93);
    expect(viper.levelScaling?.[7]?.attackDamageMultiplierPct).toBe(100);
    expect(viper.levelScaling?.[8]?.attackDamageMultiplierPct).toBe(106);

    const forge = byEn.get('Forge of the Molten One')!;
    expect(forge.levelScaling?.[11]?.attackDamageMultiplierPct).toBe(94);
    expect(forge.levelScaling?.[12]?.attackDamageMultiplierPct).toBe(100);
    expect(forge.levelScaling?.[13]?.attackDamageMultiplierPct).toBe(106);

    for (const lv1Name of ['Sword Slash', 'Dagger Stab', 'Chargedflame', 'Perfect Squall', "Viper's Bite"]) {
      const gem = byEn.get(lv1Name)!;
      expect(gem.levelScaling?.[1]?.attackDamageMultiplierPct, `${lv1Name} lv=1`).toBe(100);
      expect(gem.levelScaling?.[2]?.attackDamageMultiplierPct, `${lv1Name} lv=2`).toBe(110);
    }

    // Every new 1.0 attack gem with levelScaling must start at level 1 and keep explicit am across 1..maxLv
    for (const compact of gemsPayload.gems.slice(986)) {
      if (compact.am == null || !compact.ls) continue;
      const levels = Object.keys(compact.ls).map(Number).sort((a, b) => a - b);
      expect(levels[0], `${compact.id} must include level 1`).toBe(1);
      for (let lv = 1; lv <= levels[levels.length - 1]!; lv++) {
        if (lv === 20) continue;
        expect(compact.ls[lv]?.am, `${compact.id} lv=${lv} missing explicit am`).toBeTypeOf('number');
      }
    }
  });

  it('hydrates the eight item-granted skills with localized names, descriptions and upstream scaling', () => {
    const hydrated = registerGemsData('poe2', gemsPayload);
    const expected = [
      ['triggeredimpalingbladeonstun', 'Impaling Blade', '穿刺之刃', '穿刺利刃'],
      ['triggeredbloodnovafromlifeflask', 'Blood Nova', '鲜血新星', '鮮血新星'],
      ['triggeredtoxicpustuleonpoison', 'Toxic Pustules', '剧毒芽孢', '劇毒膿包'],
      ['triggeredfleshchunksonkill', 'Flesh Chunks', '血肉块', '血肉塊'],
      ['triggeredmoonbeamfrompowercharge', 'Moonbeams', '月华碎影', '映月光束'],
      ['triggeredburiedbladefromfrenzycharge', 'Buried Blade', '埋藏之刃', '埋藏之刃'],
      ['triggeredskitteringstoneonslam', 'Skittering Stone', '飞掠石', '飛掠之石'],
      ['lightlessstalker', 'Lightless Stalker', '暗光潜行者', '黯光懼靈'],
    ];
    expect(gemsPayload.count).toBe(1376);
    expect(gemsPayload.gems.slice(-8).map(gem => gem.id)).toEqual(expected.map(([id]) => `poe2_${id}`));
    const levelRequirements = [0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84];
    for (const [suffix, en, zh, zhTw] of expected) {
      const id = `poe2_${suffix}`;
      const gem = hydrated.find(gem => gem.id === id)!;
      expect(gem.name, id).toEqual({ en, zh, zhTw });
      expect(gem.reqLevels, id).toEqual([0, 90]);
      expect(gem.description?.en, id).toMatch(/[A-Za-z]/);
      expect(gem.description?.zh, id).toMatch(/^\P{Script=Latin}+$/u);
      expect(gem.description?.zhTw, id).toMatch(/^\P{Script=Latin}+$/u);
      expect(twOverlay.gems[id], id).toBe(zhTw);
      expect(Object.keys(gem.levelScaling ?? {}), id).toHaveLength(40);
      for (let level = 1; level <= 40; level++) {
        expect(gem.levelScaling?.[level]?.reqLevel, `${id} Lv.${level}`).toBe(levelRequirements[level - 1] ?? 90);
      }
    }
    const impalingBlade = hydrated.find(gem => gem.id === 'poe2_triggeredimpalingbladeonstun')!;
    expect(impalingBlade.attackDamageMultiplierPct).toBe(343);
    expect(impalingBlade.levelScaling?.[17]?.attackDamageMultiplierPct).toBe(296);
    const bloodNova = hydrated.find(gem => gem.id === 'poe2_triggeredbloodnovafromlifeflask')!;
    expect(bloodNova.levelScaling?.[1]?.attackDamageMultiplierPct).toBe(100);
    expect(bloodNova.parts?.map(part => part.name)).toEqual(['Nova', 'Blood Ground']);
    expect(bloodNova.parts?.[1]).toMatchObject({ hit: false, skillData: { duration: 8, PhysicalDot: 10.08 } });
    const fleshChunks = gemsPayload.gems.find(gem => gem.id === 'poe2_triggeredfleshchunksonkill')!;
    expect(fleshChunks.sdata?.extraBaseProjectiles).toBe(0);
    for (const entry of [fleshChunks, ...Object.values(fleshChunks.ls ?? {})]) {
      expect(entry.st ?? []).not.toContain('Fires 1 additional Projectile');
      expect(entry.stZh ?? []).not.toContain('额外发射 1 个投射物');
      expect(entry.stZhTw ?? []).not.toContain('額外發射 1 個投射物');
    }
  });

  it('retains Bleed I–IV as tierless legacy supports with their base modifiers', () => {
    const hydrated = registerGemsData('poe2', gemsPayload);
    for (const suffix of ['', 'two', 'three', 'four']) {
      const id = `poe2_bleedsupport${suffix}`;
      const compact = gemsPayload.gems.find(gem => gem.id === id)!;
      const gem = hydrated.find(gem => gem.id === id)!;
      expect(compact.legacyRemoved, id).toBe(true);
      expect(compact.tier, id).toBeUndefined();
      expect(gem.legacyRemoved, id).toBe(true);
      expect(gem.uncutTier, id).toBeUndefined();
      expect(gem.compiledMods?.map(mod => [mod.name, mod.type, mod.value]), id)
        .toEqual(compact.cmods?.map(mod => [mod.n, mod.t, mod.v]));
    }
  });


  it.each(['poe1', 'poe2'] as const)('keeps %s official TW dictionaries CJK-only with complete unique coverage', game => {
    const overlay = readJson<LocaleOverlayPack>(game + '-i18n-zh-TW.json');
    for (const section of ['classes', 'ascendancies', 'nodes', 'gems', 'bases', 'uniques', 'clusters'] as const) {
      for (const [key, value] of Object.entries(overlay[section] ?? {})) {
        expect(value, section + ':' + key).toMatch(/[\u3400-\u9fff]/);
      }
    }
    const catalog = readJson<CompactUniquesPayload>(game + '-uniques.json');
    const coverage = catalog.uniques.filter(unique => /[\u3400-\u9fff]/.test(overlay.uniques[unique.en] ?? ''));
    expect(coverage.length).toBeGreaterThanOrEqual(game === 'poe1' ? 1280 : 425);
    if (game === 'poe2') expect(Object.keys(overlay.uniques).length).toBeGreaterThanOrEqual(1800);
  });

  it('rejects non-CJK TW unique and base overlays without replacing existing translations', () => {
    const official = readJson<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    registerLocaleOverlay('poe2', 'zh-TW', {
      ...official,
      uniques: { 'Synthetic Unique': ' synthetic unique ', 'Other Unique': 'Different English' },
      bases: { 'Synthetic Base': 'Synthetic Base', 'Other Base': 'Other English Base' },
    });
    try {
      const unique = { en: 'Synthetic Unique', b: 'Synthetic Base', s: 'Amulet', e: [], zhTw: '繁體傳奇', bzTw: '繁體基底' };
      const other = { en: 'Other Unique', b: 'Other Base', s: 'Ring', e: [], zhTw: '保留繁體', bzTw: '保留基底' };
      applyLocaleOverlayToUniques('poe2', [unique, other]);
      expect(unique.zhTw).toBe('繁體傳奇');
      expect(unique.bzTw).toBe('繁體基底');
      expect(other.zhTw).toBe('保留繁體');
      expect(other.bzTw).toBe('保留基底');
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', official);
    }
  });

  it('reverse-resolves official Traditional Chinese unique names back to English and disambiguates collisions by base', () => {
    registerUniques(readJson<CompactUniquesPayload>('poe2-uniques.json'));
    registerLocaleOverlay('poe2', 'zh-TW', readJson<LocaleOverlayPack>('poe2-i18n-zh-TW.json'));
    registerUniques(readJson<CompactUniquesPayload>('poe1-uniques.json'));
    registerLocaleOverlay('poe1', 'zh-TW', readJson<LocaleOverlayPack>('poe1-i18n-zh-TW.json'));

    expect(lookupUniqueNameEnFromZh('夏烏拉之眼', 'poe2')).toBe('Eye of Chayula');
    expect(lookupUniqueNameEnFromZh('拒絕命運', 'poe2')).toBe('Defiance of Destiny');
    expect(lookupUniqueNameEnFromZh('時空之物', 'poe2')).toBe('Temporalis');
    expect(lookupUniqueNameEnFromZh('獵首', 'poe1')).toBe('Headhunter');
    expect(lookupUniqueNameEnFromZh('魔血', 'poe1')).toBe('Mageblood');
    // Colliding CN/TW aliases disambiguated cleanly by base item type
    expect(lookupUniqueNameEnFromZh('野火', 'poe1', 'Opal Sceptre')).toBe('Balefire');
    expect(lookupUniqueNameEnFromZh('野火', 'poe1', 'Crimson Jewel')).toBe('Wildfire');
    expect(lookupUniqueNameEnFromZh('死亡之聲', 'poe2', 'Ornate Gauntlets')).toBe('Death Articulated');
    expect(lookupUniqueNameEnFromZh('死亡之聲', 'poe2', 'Twig Focus')).toBe('Deathrattle');
  });

  it('round-trips Cursed Blade and Hexed Blade without ambiguous Chinese aliases', () => {
    registerBaseItems(basesPayload);
    for (const [en, zh] of [['Cursed Blade', '诅咒之刃'], ['Hexed Blade', '巫蛊之刃']]) {
      expect(basesPayload.bases[en!]!.zh).toBe(zh);
      expect(resolveBaseItemName(zh!, 'poe2')).toBe(en);
      expect(getBaseItemStats(resolveBaseItemName(zh!, 'poe2')!, 0, 'poe2')).toEqual(getBaseItemStats(en!, 0, 'poe2'));
    }
    expect(resolveBaseItemName('诅咒巨刃', 'poe2')).toBe('Cursed Blade');
  });

  it('includes PoE 2 1.0 Swords, Daggers, and Trap Tools with 100% zh-CN coverage and slot equippability', () => {
    registerBaseItems(basesPayload);
    expect(Object.keys(basesPayload.bases).length).toBe(1861);

    const checks: Array<[string, string, 'Weapon 1' | 'Weapon 2']> = [
      ['Kopis', 'One Hand Sword', 'Weapon 1'],
      ['Sabre', 'One Hand Sword', 'Weapon 2'],
      ['Claymore', 'Two Hand Sword', 'Weapon 1'],
      ['Twilight Longsword', 'Two Hand Sword', 'Weapon 1'],
      ['Basket Trap', 'Trap', 'Weapon 1'],
      ['Bladed Trap', 'Trap', 'Weapon 1'],
    ];

    for (const [baseName, expectedType, slot] of checks) {
      const stats = getBaseItemStats(baseName, 0, 'poe2');
      expect(stats, baseName).toBeDefined();
      expect(stats!.itemType, baseName).toBe(expectedType);
      expect(basesPayload.bases[baseName]?.zh, `${baseName}:zh`).toMatch(/[\u4e00-\u9fff]/);
      expect(twOverlay.bases[baseName], `${baseName}:tw`).toMatch(/[\u4e00-\u9fff]/);
      expect(baseMatchesEquipmentSlot(slot, stats!, 'poe2', baseName), `${baseName} -> ${slot}`).toBe(true);
    }

    // Two-handed swords must not equip in offhand Weapon 2
    const claymore = getBaseItemStats('Claymore', 0, 'poe2')!;
    expect(baseMatchesEquipmentSlot('Weapon 2', claymore, 'poe2', 'Claymore')).toBe(false);
    for (const name of ['Basket Trap', 'Bladed Trap']) {
      expect(baseMatchesEquipmentSlot('Weapon 2', getBaseItemStats(name, 0, 'poe2')!, 'poe2', name)).toBe(false);
    }
  });

  it('includes PoE 2 1.0 Runes and Legacy Soul Cores with rendered English lines and TW overlay', () => {
    const runes = runesPayload.runes ?? {};
    expect(Object.keys(runes).length).toBe(320);
    for (const runeName of [
      'Rune of Liberation',
      'Ancient Rune of Blades',
      'Ancient Rune of Extraction',
      'Ancient Rune of Mechanism',
      'Legacy of Mjölner',
      'Legacy of Aegis Aurora',
      'Legacy of Redbeak',
    ]) {
      const def = runes[runeName];
      expect(def, runeName).toBeDefined();
      const firstSlot = Object.values(def!)[0];
      expect(firstSlot?.lines?.length ?? 0, runeName).toBeGreaterThan(0);
      expect(twOverlay.bases[runeName], `${runeName}:tw`).toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('keeps generic shield augments distinct from the four shield subtypes', () => {
    const contract = runesPayload as {
      runes: Record<string, Record<string, { lines?: string[]; bonded?: string[] }>>;
      slotResolution: { specificOverrides: Record<string, string> };
    };
    const obsolete = ['buckler or targe', 'non-parrying shields', 'martial weapon wand or staff'];
    for (const [name, slots] of Object.entries(contract.runes)) {
      for (const key of obsolete) expect(Object.keys(slots), name).not.toContain(key);
    }
    const silk = contract.runes['Idol of Silk']!;
    for (const key of ['buckler', 'targe', 'crest shield', 'tower shield', 'shield']) {
      expect(silk[key]?.lines, key).toEqual(['15% increased Block chance while your Companion is in your Presence']);
      expect(silk[key]?.bonded, key).toEqual(key === 'buckler'
        ? ['+3% to maximum Block chance', '30% increased Parry Range']
        : ['+3% to maximum Block chance']);
    }
    expect(contract.slotResolution.specificOverrides).toMatchObject({
      'shield:armour': 'tower shield',
      'shield:evasion': 'buckler',
      'shield:armour/evasion': 'targe',
      'shield:armour/energy shield': 'crest shield',
    });
  });

  it('stores per-second mana costs for ManaPerMinute channeling gems and full 1_0 anoint recipes', () => {
    const byId = new Map(gemsPayload.gems.map((g) => [g.id, g]));
    for (const [id, maxMc] of [
      ['poe2_cyclone', 60],
      ['poe2_bladeplunge', 60],
      ['poe2_soulextraction', 100],
      ['poe2_stormhunt', 60],
      ['poe2_candlemakersincinerate', 60],
      ['poe2_kelarisjudgement', 60],
      ['poe2_bladevortex', 40],
      ['poe2_maligarosextraction', 40],
      ['poe2_liberatorschariot', 15],
      ['poe2_holyflamelink', 10],
    ] as const) {
      const gem = byId.get(id);
      expect(gem, id).toBeDefined();
      expect(gem!.mc, id).toBeGreaterThan(0);
      expect(gem!.mc, id).toBeLessThanOrEqual(maxMc);
    }
    const recipes = readJson<Record<string, [string, string, string]>>('poe2-anoint-recipes.json');
    expect(Object.keys(recipes).length).toBeGreaterThanOrEqual(979);
    expect(recipes['4544']).toEqual(['DilutedLiquidGreed', 'DilutedLiquidGuilt', 'LiquidDespair']);
    expect(recipes['6229']).toEqual(['ConcentratedLiquidFear', 'DilutedLiquidIre', 'LiquidDisgust']);
  });
});

describe('Round 1 gem and tree data regressions', () => {
  const payload = readJson<CompactGemsPayload>('poe2-gems.json');
  it('keeps gem stat formatting clean, neutral supports current, and internal records addressable', () => {
    const gems = registerGemsData('poe2', payload);
    expect(gems.filter(g => g.internalOnly)).toHaveLength(13);
    for (const compact of payload.gems) {
      for (const value of [compact.st, compact.stZh, compact.stZhTw].flat()) {
        expect(value ?? '', compact.id).not.toMatch(/@\d/);
      }
      if (compact.cat === 'support') expect(compact.cls?.length, compact.id).not.toBe(8);
      const internal = Boolean(compact.internalOnly) || (compact.tags.includes('support') && !compact.zh &&
        (/^Support[A-Z].*Player$/.test(compact.en) || compact.en === 'SpiritVesselSupport'));
      const gem = gems.find(g => g.id === compact.id || g.altIds?.includes(compact.id));
      expect(gem, compact.id).toBeDefined();
      expect(Boolean(gem!.internalOnly), compact.id).toBe(internal);
    }
    const byId = new Map(gems.map(g => [g.id, g]));
    expect(byId.get('poe2_remnantpotencysupportthree')!.name.zhTw).toBe('痕跡強度 III');
    expect(byId.get('poe2_upwellingsupporttwo')!.name.zhTw).toBe('湧升流 II');
    const abiding = byId.get('poe2_abidinghexsupport')!;
    expect(abiding.description?.en).toContain('Power Charges');
    expect(abiding.description?.zh).toContain('暴击球');
    expect(abiding.description?.zhTw).toContain('暴擊球');
  });

  it('preserves every localized stat line for the three restored gems', () => {
    const gems = registerGemsData('poe2', payload);
    for (const id of ['poe2_chainreactionsupport', 'poe2_whirlingblades', 'poe2_castwhilechannelling']) {
      const gem = gems.find(g => g.id === id)!;
      const source = payload.gems.find(g => g.id === id)!;
      expect(gem.stats, id).toEqual(source.st);
      for (const lines of [gem.statsZh, gem.statsZhTw]) {
        expect(lines, id).toHaveLength(source.st!.length);
        for (const line of lines!) expect(line, id).toMatch(/[\u3400-\u9fff]/);
      }
    }
    expect(gems.find(g => g.id === 'poe2_castwhilechannelling')!.statsZhTw![1]).toContain('25');
  });

  it('retains the localized Zarokh gift stat', () => {
    const tree = readJson<{ nodes: Array<{ id: number; sz?: string[] }> }>('poe2-tree-1_0.json');
    expect(tree.nodes.find(n => n.id === 11184)?.sz).toEqual(['邪恶珠宝插槽']);
  });

  it('upgrades the legacy all-class support set while preserving curated specialization', async () => {
    const os = await import('node:os');
    const modulePath = path.resolve(__dirname, '../../../scripts/sync-data/src/enrichGemArchetypes.ts');
    const { enrichGemsFileFromUpstream, POE2_CLASS_IDS } = await import(modulePath);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-enrichment-'));
    try {
      fs.mkdirSync(path.join(temporary, 'src/Data/Skills'), { recursive: true });
      fs.writeFileSync(path.join(temporary, 'src/Data/Gems.lua'), 'return {}');
      const gemsJsonPath = path.join(temporary, 'gems.json');
      const legacy = POE2_CLASS_IDS.filter((id: string) => !['Duelist', 'Shadow'].includes(id));
      fs.writeFileSync(gemsJsonPath, JSON.stringify({ game: 'poe2', count: 3, gems: [
        { id: 'neutral', en: 'Neutral Support', cat: 'support', color: 'white', tags: ['support'], cls: legacy },
        { id: 'curated', en: 'Curated Support', cat: 'support', color: 'white', tags: ['support'], cls: ['Warrior'] },
        { id: 'active', en: 'Curated Active', cat: 'active', color: 'white', tags: [], cls: legacy },
      ] }));
      enrichGemsFileFromUpstream({ game: 'poe2', gemsJsonPath, upstreamPobDir: temporary });
      const actual = JSON.parse(fs.readFileSync(gemsJsonPath, 'utf8')).gems;
      expect(actual[0].cls).toEqual(POE2_CLASS_IDS);
      expect(actual[1].cls).toEqual(['Warrior']);
      expect(actual[2].cls).toEqual(legacy);
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  });
});

describe('Round 2 authoritative GGG 1.0.0.1 damage contracts', () => {
  const payload = readJson<CompactGemsPayload>('poe2-gems.json');
  const byId = new Map(payload.gems.map(g => [g.id, g]));

  it.each([
    ['poe2_viperstrike', KeywordFlag.Poison],
    ['poe2_serpentbearer', KeywordFlag.Poison],
    ['poe2_vipersbite', KeywordFlag.Poison],
    ['poe2_guillotine', KeywordFlag.Bleed],
    ['poe2_bloodiedblade', KeywordFlag.Bleed],
    ['poe2_gladiatorsprowess', KeywordFlag.Bleed],
  ] as const)('scopes %s magnitude modifiers to their named ailment', (id, keyword) => {
    const gem = byId.get(id)!;
    const magnitude = [...(gem.cmods ?? []), ...(gem.qmods ?? [])].filter(m => m.n === 'AilmentMagnitude');
    expect(magnitude.length).toBeGreaterThan(0);
    for (const mod of magnitude) expect(mod.k).toBe(keyword);
    if (id === 'poe2_viperstrike') {
      expect(gem.cmods!.some(m => m.n === 'AilmentMagnitude' && m.k === keyword)).toBe(true);
      expect(gem.qmods!.some(m => m.n === 'AilmentMagnitude' && m.k === keyword)).toBe(true);
    }
  });

  it.each([
    ['poe2_candlemakersincinerate', 'FireDot', [11.65, 348.4333, 1248.6167]],
    ['poe2_soulextraction', 'ChaosDot', [2.5833, 151.6, 789.3667]],
    ['poe2_soulextraction', 'ChaosDotDecayBonus', [25.9, 1515.9667, 7893.6]],
    ['poe2_bloodpool', 'PhysicalDot', [9.1667, 536.9, 2795.65]],
  ] as const)('preserves exact %s %s at every level', (id, key, expected) => {
    const gem = byId.get(id)!;
    for (let level = 1; level <= 40; level++) {
      if (level !== 20) expect(gem.ls?.[level]?.sdata?.[key], id + ':' + level).toBeGreaterThan(0);
      const data = { ...gem.sdata, ...gem.ls?.[level]?.sdata };
      expect(data[key], id + ':' + level).toBeGreaterThan(0);
      if ([1, 20, 30].includes(level)) expect(data[key]).toBe(expected[[1, 20, 30].indexOf(level)]);
    }
    const hydrated = registerGemsData('poe2', payload).find(g => g.id === id)!;
    for (const [index, level] of [1, 20, 30].entries()) {
      const data = { ...hydrated.skillData, ...hydrated.levelScaling?.[level]?.skillData };
      expect(data[key]).toBe(expected[index]);
    }
  });

  it('preserves native Shield Throw base damage and per-15 Armour plus Evasion modifiers', () => {
    const gem = byId.get('poe2_shieldthrow')!;
    for (const [level, min, max] of [[1, 3, 5], [20, 20, 29], [30, 34, 51]]) {
      const data = { ...gem.sdata, ...gem.ls?.[level!]?.sdata };
      expect(data.setOffHandPhysicalMin).toBe(min);
      expect(data.setOffHandPhysicalMax).toBe(max);
    }
    for (const [name, value] of [['PhysicalMin', 3], ['PhysicalMax', 5]] as const) {
      expect(gem.cmods).toContainEqual(expect.objectContaining({
        n: name, t: 'BASE', v: value,
        tags: expect.arrayContaining([
          { type: 'Condition', var: 'OffHandAttack' },
          { type: 'PerStat', stat: 'ArmourEvasionOnWeapon 2', div: 15 },
        ]),
      }));
    }
    // All ShieldSkill entries that deal direct off-hand shield hits carry native setOffHandPhysicalMin;
    // buffs/warcries/parry/raise-shield skills (v0.26.0 expanded ShieldSkill tag) do not fabricate one.
    const directShieldHitIds = [
      'poe2_nightfallembracethefallplayer',
      'poe2_resonatingshield',
      'poe2_shieldcharge',
      'poe2_shieldthrow',
      'poe2_shieldwall',
      'poe2_nightfallshieldthrow',
    ];
    for (const id of directShieldHitIds) {
      const entry = byId.get(id)!;
      expect(entry.stypes, id).toContain('ShieldSkill');
      expect(typeof entry.sdata?.setOffHandPhysicalMin, id).toBe('number');
    }
  });
});
