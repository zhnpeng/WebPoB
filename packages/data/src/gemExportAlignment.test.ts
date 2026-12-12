import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA_DIR = path.resolve(currentDir, '../../../apps/web/public/data');

const readJson = <T>(file: string): T =>
  JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA_DIR, file), 'utf8')) as T;

const poe1GemsPayload = readJson<CompactGemsPayload>('poe1-gems.json');
const poe2GemsPayload = readJson<CompactGemsPayload>('poe2-gems.json');

type UniqueFile = {
  game: string;
  count: number;
  uniques: Array<{ en: string; zh?: string; b: string; bz?: string; s: string; i?: string[]; e: string[] }>;
};

const poe1Uniques = readJson<UniqueFile>('poe1-uniques.json');
const poe2Uniques = readJson<UniqueFile>('poe2-uniques.json');

function findGem(payload: CompactGemsPayload, name: string) {
  const lower = name.toLowerCase();
  return payload.gems.find(
    (g) => g.en.toLowerCase() === lower || g.en.toLowerCase() === `${lower} support`,
  );
}

describe('gem export alignment (PoE 1 + PoE 2)', () => {
  it.each([
    ['poe1', poe1GemsPayload, 1131, { active: [826, 825, 823, 826], support: [283, 283, 283, 305] }],
    ['poe2', poe2GemsPayload, 1365, { active: [404, 405, 405, 405], support: [566, 566, 566, 579] }],
  ] as const)('hydrates official trilingual descriptions and required levels at high coverage for %s', (game, payload, total, minimums) => {
    expect(payload.gems).toHaveLength(total);
    const hydrated = registerGemsData(game, payload);
    const key = (category: string, name: string): string => `${category}:${name.toLowerCase().trim().replace(/\s+support$/i, '')}`;
    const byKey = new Map(hydrated.map((gem) => [key(gem.category, gem.name.en), gem]));
    for (const category of ['active', 'support'] as const) {
      const gems = payload.gems.filter((gem) => gem.cat === category);
      for (const [index, key] of (['desc', 'descZh', 'descZhTw', 'reqLv'] as const).entries()) {
        expect(gems.filter((gem) => Boolean(gem[key])).length, `${game}:${category}:${key}`)
          .toBeGreaterThanOrEqual(minimums[category][index]!);
      }
    }
    for (const compact of payload.gems) {
      // Curated gems retain their public ID while incorporating official fields.
      const gem = byKey.get(key(compact.cat, compact.en));
      expect(gem, compact.id).toBeDefined();
      if (compact.desc || compact.descZh || compact.descZhTw) {
        expect(gem?.description).toEqual({
          en: compact.desc ?? '', zh: compact.descZh ?? '',
          ...(compact.descZhTw ? { zhTw: compact.descZhTw } : {}),
        });
      }
      for (const text of Object.values(gem?.description ?? {})) {
        expect(text, compact.id).not.toMatch(/\[[^\[\]]+\]|<[^>]+>|\r|\n| {2}/);
      }
      for (const locale of ['zh', 'zhTw'] as const) {
        const text = gem?.description?.[locale];
        if (text) {
          expect(text, `${compact.id}:${locale}`).toMatch(/[\u4e00-\u9fff]/);
          expect(text, `${compact.id}:${locale}`).not.toMatch(/[|\[\]<>]/);
          expect(text, `${compact.id}:${locale}`).not.toMatch(/[A-Za-z]{2,}/);
        }
      }
      if (compact.reqLv) {
        expect(gem?.reqLevels).toEqual(compact.reqLv);
        expect(compact.reqLv.every((level) => Number.isFinite(level) && level >= 0)).toBe(true);
      }
    }
  });

  it('repairs all four malformed official PoE 2 descriptions without dropping translations', () => {
    for (const [name, cn, tw] of [
      ['Crazed Minions', '的召唤技能', '的召喚技能'],
      ['Frost Darts', '投射物', '投射物'],
      ['Herald of Blood', '失血', '失血'],
      ['Reinforced Totems II', '。', '。'],
    ]) {
      const gem = findGem(poe2GemsPayload, name!);
      expect(gem?.descZh, name).toContain(cn);
      expect(gem?.descZhTw, name).toContain(tw);
      for (const text of [gem?.descZh, gem?.descZhTw]) {
        expect(text, name).not.toMatch(/[|\[\]<>]|[A-Za-z]{2,}|。\./);
      }
    }
  });

  it('keeps representative active and support descriptions separate and preserves level-zero requirements', () => {
    const arc = findGem(poe1GemsPayload, 'Arc');
    expect(arc?.desc).toMatch(/arc of lightning/);
    expect(arc?.descZh).toMatch(/电弧/);
    expect(arc?.descZhTw).toMatch(/電弧/);
    expect(arc?.reqLv).toEqual([12, 70]);
    expect(findGem(poe1GemsPayload, 'Added Fire Damage')?.descZhTw).toMatch(/輔助.*擊中/);
    const spark = findGem(poe2GemsPayload, 'Spark');
    expect(spark?.desc).toMatch(/sparking Projectiles/);
    expect(spark?.reqLv).toEqual([0, 90]);
    const echo = findGem(poe2GemsPayload, 'Spell Echo');
    expect(echo?.descZh).toMatch(/辅助.*法术/);
    expect(echo?.descZhTw).toMatch(/輔助.*法術/);
    expect(echo?.reqLv).toEqual([0, 0]);
  });

  it('contains zero +- double-sign stat lines across poe1-gems.json and poe2-gems.json', () => {
    for (const [label, payload] of [
      ['poe1', poe1GemsPayload],
      ['poe2', poe2GemsPayload],
    ] as const) {
      const offenders: string[] = [];
      for (const g of payload.gems) {
        for (const line of g.st ?? []) {
          if (/\+-/.test(line)) offenders.push(`${label}:${g.en}:st:${line}`);
        }
        for (const [lv, snap] of Object.entries(g.ls ?? {})) {
          for (const line of snap.st ?? []) {
            if (/\+-/.test(line)) offenders.push(`${label}:${g.en}:ls[${lv}]:${line}`);
          }
        }
      }
      expect(offenders).toEqual([]);
    }
  });

  it('exports clean Cursed enemies stat lines for PoE 1 & PoE 2 hex curses', () => {
    expect(findGem(poe1GemsPayload, 'Flammability')?.st).toContain(
      'Cursed enemies have -36% to Fire Resistance',
    );
    expect(findGem(poe1GemsPayload, 'Frostbite')?.st).toContain(
      'Cursed enemies have -36% to Cold Resistance',
    );
    expect(findGem(poe1GemsPayload, 'Conductivity')?.st).toContain(
      'Cursed enemies have -36% to Lightning Resistance',
    );
    expect(findGem(poe1GemsPayload, 'Elemental Weakness')?.st).toContain(
      'Cursed enemies have -30% to Elemental Resistances',
    );
    expect(findGem(poe1GemsPayload, 'Despair')?.st).toContain(
      'Cursed enemies have -30% to Chaos Resistance',
    );
    expect(findGem(poe1GemsPayload, 'Vulnerability')?.st).toContain(
      'Cursed enemies take 30% increased Physical Damage',
    );
    expect(findGem(poe1GemsPayload, 'Punishment')?.st).toContain(
      'Cursed enemies take 58% increased Damage',
    );

    expect(findGem(poe2GemsPayload, 'Elemental Weakness')?.st).toContain(
      'Cursed enemies have -59% to Elemental Resistances',
    );
    expect(findGem(poe2GemsPayload, 'Despair')?.st).toContain(
      'Cursed enemies have -49% to Chaos Resistance',
    );
    expect(findGem(poe2GemsPayload, 'Vulnerability')?.st?.some((s) => /Cursed enemies have -\d+ to Armour/.test(s))).toBe(true);
  });

  it('extends levelScaling (ls) up to Lv.40 for PoE 2 Spark and Grim Pillars', () => {
    const spark = findGem(poe2GemsPayload, 'Spark');
    expect(spark?.ls?.['35']?.bd?.Lightning).toBeDefined();
    expect(spark?.ls?.['38']?.bd?.Lightning).toBeDefined();
    expect(spark?.ls?.['40']?.bd?.Lightning).toBeDefined();
    expect(spark!.ls!['38']!.bd!.Lightning![1]).toBeGreaterThan(spark!.ls!['30']!.bd!.Lightning![1]);

    const grimPillars = findGem(poe2GemsPayload, 'Grim Pillars');
    expect(grimPillars?.ls?.['35']?.bd?.Cold).toBeDefined();
    expect(grimPillars?.ls?.['38']?.bd?.Cold).toBeDefined();
    expect(grimPillars?.ls?.['40']?.bd?.Cold).toBeDefined();
    expect(grimPillars!.ls!['36']!.bd!.Cold![1]).toBeGreaterThan(grimPillars!.ls!['30']!.bd!.Cold![1]);
  });

  it('exports full PoE 1 support gem & active buff stats from upstream Lua', () => {
    const multistrike = findGem(poe1GemsPayload, 'Multistrike');
    expect(multistrike?.st).toContain('44% more Attack Speed');
    expect(multistrike?.st).toContain('22% more Damage on First Repeat');
    expect(multistrike?.st).toContain('44% more Damage on Second Repeat');

    expect(findGem(poe1GemsPayload, 'Spell Echo')?.st).toContain('54% more Cast Speed');
    expect(findGem(poe1GemsPayload, 'Archmage')?.st?.some((s) => /Unreserved Mana/i.test(s))).toBe(true);
    expect(findGem(poe1GemsPayload, 'Arcane Surge')?.st).toContain('35% more Spell Damage');
    expect(findGem(poe1GemsPayload, 'Righteous Fire')?.st).toContain('39% more Spell Damage');
    expect(findGem(poe1GemsPayload, 'Trinity')?.st).toContain('30% more Elemental Damage');
    expect(findGem(poe1GemsPayload, 'Trinity')?.st).toContain('Damage Penetrates 16% Elemental Resistance');
    expect(findGem(poe1GemsPayload, 'Infused Channelling')?.st).toContain('29% more Damage');
    expect(findGem(poe1GemsPayload, 'Power Charge On Critical')?.st).toContain('4% more Damage per Power Charge');
    expect(findGem(poe1GemsPayload, 'Volatility')?.st).toContain('58% more Maximum Damage');
    expect(findGem(poe1GemsPayload, 'Ruthless')?.st).toContain('98% more Melee Damage with Ruthless Blows');
    expect(findGem(poe1GemsPayload, 'Pinpoint')?.st).toContain('60% more Projectile Damage');

    const eleHit = findGem(poe1GemsPayload, 'Elemental Hit');
    expect(eleHit?.st?.some((s) => /Adds \d+ to \d+ Fire Damage/.test(s))).toBe(true);
    expect(eleHit?.st?.some((s) => /Adds \d+ to \d+ Cold Damage/.test(s))).toBe(true);
    expect(eleHit?.st?.some((s) => /Adds \d+ to \d+ Lightning Damage/.test(s))).toBe(true);

    const vaalFb = findGem(poe1GemsPayload, 'Vaal Flameblast');
    expect(vaalFb?.st).toContain('3000% more Spell Damage');
  });

  it('exports full PoE 2 support gem & persistent buff stats from upstream Lua', () => {
    expect(findGem(poe2GemsPayload, 'Archmage')?.st).toContain(
      'Gain 4% of Damage as Extra Lightning Damage per 100 Maximum Mana',
    );
    const chargeReg = findGem(poe2GemsPayload, 'Charge Regulation');
    expect(chargeReg?.st).toContain('20% more Armour');
    expect(chargeReg?.st).toContain('20% more Evasion Rating');
    expect(chargeReg?.st).toContain('20% more maximum Energy Shield');
    expect(chargeReg?.st).toContain('26% more Critical Strike Chance');

    expect(findGem(poe2GemsPayload, 'Wind Dancer')?.st).toContain('30% more Evasion Rating');
    expect(findGem(poe2GemsPayload, 'Spell Echo')?.st).toContain('Repeats 1 additional time');
    expect(findGem(poe2GemsPayload, "Rakiata's Flow")?.st).toContain(
      'Hits treat Enemy Monster Elemental Resistance values as inverted',
    );
    expect(findGem(poe2GemsPayload, 'Minion Pact II')?.st).toContain('35% more Damage');
    expect(findGem(poe2GemsPayload, 'Zenith II')?.st).toContain('30% more Damage');
    expect(findGem(poe2GemsPayload, 'Execute III')?.st).toContain('30% more Damage with Hits');
    expect(findGem(poe2GemsPayload, "Garukhan's Resolve")?.st).toContain('Critical Hits are Bifurcated');
    expect(findGem(poe2GemsPayload, "Vorana's Siege")?.st).toContain('20% more Damage with Hits');
    expect(findGem(poe2GemsPayload, 'Urgent Totems III')?.st).toContain('20% increased Cast Speed');
    expect(findGem(poe2GemsPayload, 'Heft')?.st).toContain('30% more Maximum Physical Damage');
    expect(findGem(poe2GemsPayload, 'Aftershock I')?.st).toContain('25% chance to create an Aftershock');
  });

  it('does NOT fabricate fake 18-25% more Damage on utility supports with empty st', () => {
    const hydratedPoe1 = registerGemsData('poe1', poe1GemsPayload);
    const hydratedPoe2 = registerGemsData('poe2', poe2GemsPayload);

    const hextouch = hydratedPoe1.find((g) => g.name.en.toLowerCase().startsWith('hextouch'));
    expect(hextouch).toBeDefined();
    expect(hextouch!.stats.some((s) => /more .*Damage/i.test(s))).toBe(false);

    const arrogance = hydratedPoe1.find((g) => g.name.en.toLowerCase().startsWith('arrogance'));
    expect(arrogance).toBeDefined();
    expect(arrogance!.stats.some((s) => /more .*Damage/i.test(s))).toBe(false);

    const blasphemy = hydratedPoe1.find((g) => g.name.en.toLowerCase().startsWith('blasphemy'));
    expect(blasphemy).toBeDefined();
    expect(blasphemy!.stats.some((s) => /more .*Damage/i.test(s))).toBe(false);

    const cannibalism = hydratedPoe2.find((g) => g.name.en.toLowerCase() === 'cannibalism i');
    expect(cannibalism).toBeDefined();
    expect(cannibalism!.stats).toEqual([]);
  });

  it('preserves all Chinese gem names with zero ZH regression', () => {
    const p1Zh = poe1GemsPayload.gems.filter((g) => g.zh && /[\u4e00-\u9fff]/.test(g.zh)).length;
    const p2Zh = poe2GemsPayload.gems.filter((g) => g.zh && /[\u4e00-\u9fff]/.test(g.zh)).length;
    expect(p1Zh).toBeGreaterThanOrEqual(822);
    expect(p2Zh).toBeGreaterThanOrEqual(961);
  });

  it('strips Corrupted/Version/Influence metadata noise from uniques without losing ZH names', () => {
    const noiseRe = /^(?:Corrupted|Elder Item|Shaper Item|Historic|Synthesised Item|Fractured Item|Mirrored)$|^Version:/;
    for (const [label, dataset] of [
      ['poe1', poe1Uniques],
      ['poe2', poe2Uniques],
    ] as const) {
      const leaked = dataset.uniques.filter((u) => u.e.some((line) => noiseRe.test(line)));
      expect(leaked, `${label} leaked unique metadata`).toEqual([]);
    }
    const p1UniqueZh = poe1Uniques.uniques.filter((u) => u.zh && /[\u4e00-\u9fff]/.test(u.zh)).length;
    const p2UniqueZh = poe2Uniques.uniques.filter((u) => u.zh && /[\u4e00-\u9fff]/.test(u.zh)).length;
    expect(p1UniqueZh).toBeGreaterThanOrEqual(1280);
    expect(p2UniqueZh).toBeGreaterThanOrEqual(420);
  });

  it('hydrates dual-game class archetypes, PoE 2 uncut tiers, and weapon requirements cleanly', () => {
    const hydratedPoe1 = registerGemsData('poe1', poe1GemsPayload);
    const hydratedPoe2 = registerGemsData('poe2', poe2GemsPayload);

    const p1Arc = hydratedPoe1.find((g) => g.name.en === 'Arc' && g.category === 'active');
    expect(p1Arc?.attrWeights).toEqual([0, 0, 100]);
    expect(p1Arc?.gemClasses).toEqual(expect.arrayContaining(['Witch', 'Shadow', 'Templar', 'Scion']));
    expect(p1Arc?.gemClasses).not.toContain('Marauder');

    const p1Abberath = hydratedPoe1.find((g) => g.name.en === "Abberath's Fury");
    expect(p1Abberath?.gemClasses).toEqual(['Scion']);

    const p2Spark = hydratedPoe2.find((g) => g.name.en === 'Spark' && g.category === 'active');
    expect(p2Spark?.uncutTier).toBe(1);
    expect(p2Spark?.gemType).toBe('Spell');
    expect(p2Spark?.gemClasses).toEqual(['Sorceress']);

    const p2SkeletalSniper = hydratedPoe2.find((g) => g.name.en === 'Skeletal Sniper');
    expect(p2SkeletalSniper?.uncutTier).toBe(1);
    expect(p2SkeletalSniper?.gemType).toBe('Minion');
    expect(p2SkeletalSniper?.gemClasses).toEqual(['Witch']);

    const p2LightningArrow = hydratedPoe2.find((g) => g.name.en === 'Lightning Arrow');
    expect(p2LightningArrow?.weaponRequirements).toBe('Bow');
    expect(p2LightningArrow?.gemClasses).toEqual(['Ranger']);

    const p2WhirlingSlash = hydratedPoe2.find((g) => g.name.en === 'Whirling Slash');
    expect(p2WhirlingSlash?.weaponRequirements).toBe('Spear');
    expect(p2WhirlingSlash?.gemClasses).toEqual(['Huntress']);

    expect(hydratedPoe2.find((g) => g.name.en === 'Demon Form')?.gemClasses).toEqual(['Witch']);
    expect(hydratedPoe2.find((g) => g.name.en === 'Summon Infernal Hound')?.gemClasses).toEqual(['Witch']);
    expect(hydratedPoe2.find((g) => g.name.en === 'Unbound Avatar')?.gemClasses).toEqual(['Monk']);
    expect(hydratedPoe2.find((g) => g.name.en === 'Blink')?.gemClasses).toEqual(['Sorceress']);

    for (const unclassifiedName of ['Basic Bolt', 'Crushing Fear', 'Hollow Resonance', 'Temper Weapon', 'Voltaic Barrier']) {
      const proc = hydratedPoe2.find((g) => g.name.en === unclassifiedName);
      expect(proc?.uncutTier, unclassifiedName).toBeUndefined();
      expect(proc?.gemClasses, unclassifiedName).toEqual([]);
    }
  });
});
