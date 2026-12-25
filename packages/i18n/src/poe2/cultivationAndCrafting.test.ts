import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { interpolatePobRanges, localizeStatLine, normalizeStatLineToEn } from '../normalizer.js';

interface ItemMod {
  id: string;
  p: string;
  w: Record<string, number>;
  s: string[];
  sz: string[];
  stw: string[];
}

function catalog(name: string) {
  return JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
}

const { mods, essences }: { mods: ItemMod[]; essences: { mods: Record<string, string> }[] } = catalog('item-mods');
const { families }: { families: { pool: string; tiers: { id: string }[] }[] } = catalog('craft-mods');
const essenceIds = new Set([
  ...essences.flatMap(e => Object.values(e.mods)),
  ...families.filter(f => f.pool === 'essence').flatMap(f => f.tiers.map(t => t.id)),
]);
const cultivated = mods.filter(m => m.p === 'cultivated');
const alloys = mods.filter(m => m.p === 'alloy' && Object.keys(m.w).length);
const guaranteed = mods.filter(m => essenceIds.has(m.id));

describe('PoE 2 Cultivated, Alloy and Essence stats', () => {
  it.each(['of your', 'player'])('localizes minion bonuses per 100 %s maximum Life', actor => {
    const damage = `Minions deal 7% increased Damage per 100 ${actor} maximum Life`;
    const crit = `Minions have 2% increased Critical Hit Chance per 100 ${actor} maximum Life`;
    expect(localizeStatLine(damage, 'zh-CN', 'poe2')).toBe('你每有 100 点生命上限，召唤生物造成的伤害提高 7%');
    expect(localizeStatLine(crit, 'zh-CN', 'poe2')).toBe('你每有 100 点生命上限，召唤生物的暴击率提高 2%');
    expect(localizeStatLine(damage, 'zh-TW', 'poe2')).toBe('你每有100最大生命，即增加7%召喚物傷害');
    expect(localizeStatLine(crit, 'zh-TW', 'poe2')).toBe('你每有100最大生命，即增加2%召喚物暴擊率');
  });

  it('covers every active outcome and every Essence currency mapping', () => {
    expect(cultivated).toHaveLength(231);
    expect(alloys).toHaveLength(46);
    expect(essences).toHaveLength(84);
    expect(guaranteed).toHaveLength(essenceIds.size);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('localizes previews and imports actual client rolls in %s', locale => {
    for (const mod of [...cultivated, ...alloys, ...guaranteed]) {
      const lines = locale === 'zh-CN' ? mod.sz : mod.stw;
      expect(lines, mod.id).toHaveLength(mod.s.length);
      for (const [index, en] of mod.s.entries()) {
        const client = lines[index]!;
        const rolled = interpolatePobRanges(en);
        for (const text of new Set([en, rolled])) {
          const localized = localizeStatLine(text, locale, 'poe2');
          expect(localized, mod.id).toMatch(/[\u3400-\u9fff]/);
          expect(localized, mod.id).not.toMatch(/[a-z\[\]{}]|[+-][+-]/i);
        }
        expect(normalizeStatLineToEn(interpolatePobRanges(client), 'poe2').toLowerCase(), mod.id)
          .toBe(rolled.toLowerCase());
        if (mod.p === 'cultivated' || mod.p === 'alloy') {
          expect(normalizeStatLineToEn(client, 'poe2').toLowerCase(), mod.id).toBe(en.toLowerCase());
        }
      }
    }
  });

  it.each([
    ['镶嵌的增幅器物品效果提高 20%', '20% increased effect of Socketed Augment Items'],
    ['损失符文结界时攻击速度提高 10%', '10% increased Attack Speed while missing Runic Ward'],
    ['损失符文结界时，获得等同于 21% 伤害的额外火焰伤害', 'Gain 21% of Damage as Extra Fire Damage while you are missing Runic Ward'],
    ['将承受的火焰伤害的 26% 吸纳为生命', '26% of Fire Damage taken Recouped as Life'],
    ['将承受的冰霜伤害的 26% 吸纳为生命', '26% of Cold Damage taken Recouped as Life'],
    ['将承受的闪电伤害的 26% 吸纳为生命', '26% of Lightning Damage taken Recouped as Life'],
    ['承受深渊领主的印记', 'Bears the Mark of the Abyssal Lord'],
    ['拥有深渊领主的印记', 'Bears the Mark of the Abyssal Lord'],
    ['外延抗性词缀增幅提高 25%', '25% increased Explicit Resistance Modifier magnitudes'],
    ['25% increased Magnitude of Explicit Resistance Modifiers', '25% increased Explicit Resistance Modifier magnitudes'],
  ])('preserves the scope of %s', (line, expected) => {
    expect(normalizeStatLineToEn(line, 'poe2')).toBe(expected);
  });

  it('rolls negative-to-positive ranges without doubling the sign', () => {
    for (const line of ['(-30-30)% reduced Totem Duration', 'Leech Life (-25-25)% slower']) {
      const n = line.includes('Totem') ? 30 : 25;
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const translated = localizeStatLine(line, locale, 'poe2');
        expect(interpolatePobRanges('{range:0}' + translated)).toContain('-' + n + '%');
        expect(interpolatePobRanges('{range:1}' + translated)).toContain(n + '%');
      }
    }
    expect(interpolatePobRanges('{range:0}+(-60-60)')).toBe('{range:0}-60');
    expect(interpolatePobRanges('{range:1}+(-60-60)')).toBe('{range:1}+60');
  });
});
