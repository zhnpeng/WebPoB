import { describe, expect, it } from 'vitest';
import { localizeStatLine } from './normalizer.js';
import { projectStatLine } from './statProjection.js';

const poe1 = { game: 'poe1', treeVersion: '3_30', kind: 'item' } as const;
const poe2 = { game: 'poe2', treeVersion: '1_0', kind: 'item' } as const;

describe.each([poe1, poe2])('$game stat projection', scope => {
  it.each([
    ['en', '+78 to maximum Life'], ['zh-CN', '+78 最大生命'], ['zh-TW', '+78 最大生命'],
  ] as const)('normalizes %s without changing canonical English', (locale, rawLine) => {
    for (const kind of ['custom', 'item', 'tree'] as const) {
      const projection = projectStatLine({ ...scope, locale, rawLine, kind });
      expect(projection).toMatchObject({
        rawLine, kind, canonicalEn: '+78 to maximum Life', idempotent: true,
        matchTier: locale === 'en' ? 'english' : 'localized',
      });
    }
  });

  it('preserves repeated rolls and ordered prefix and suffix annotations', () => {
    const rows = ['{rune}+30 最大生命', '+30 最大生命', '+30 最大生命', '{fractured}+30 最大生命{crafted}{desecrated}'];
    const projections = rows.map(rawLine => projectStatLine(Object.freeze({
      ...scope, locale: 'zh-TW', rawLine, slot: 'Gloves', tags: Object.freeze(['life']),
    } as const)));
    expect(projections.map(row => row.rawLine)).toEqual(rows);
    expect(projections.map(row => row.canonicalEn)).toEqual(Array(4).fill('+30 to maximum Life'));
    expect(projections.map(row => row.tags)).toEqual([
      ['life', '{rune}'], ['life'], ['life'], ['life', '{fractured}', '{crafted}', '{desecrated}'],
    ]);
    expect(projections[3]).toMatchObject({ prefixTags: ['{fractured}'], suffixTags: ['{crafted}', '{desecrated}'] });
  });

  it('keeps unrecognized custom text verbatim', () => {
    const rawLine = '  未知自定义机制 [原文]  ';
    expect(projectStatLine({ ...scope, locale: 'zh-CN', kind: 'custom', rawLine }))
      .toMatchObject({ canonicalEn: rawLine, matchTier: 'unmatched' });
  });
});

function checkPoe1(en: string, cn: string, tw: string, ...aliases: string[]) {
  expect(localizeStatLine(en, 'zh-CN', 'poe1')).toBe(cn);
  expect(localizeStatLine(en, 'zh-TW', 'poe1')).toBe(tw);
  for (const rawLine of [en, cn, tw, ...aliases]) {
    const locale = rawLine === en ? 'en' : /滿|擊/.test(rawLine) ? 'zh-TW' : 'zh-CN';
    expect(projectStatLine({ ...poe1, locale, rawLine }), rawLine).toMatchObject({ canonicalEn: en, idempotent: true });
  }
}

it.each([
  ['Power', '暴击', '暴擊'], ['Frenzy', '狂怒', '狂怒'], ['Endurance', '耐力', '耐力'],
])('retains the additional curse condition at maximum %s charges', (en, cn, tw) => {
  checkPoe1('You can apply an additional Curse while at maximum ' + en + ' Charges',
    '满' + cn + '球时，你能施加一个额外诅咒', '滿' + tw + '球時，你可以套用一個額外詛咒',
    '满' + cn + '球时，你可以施加一个额外诅咒');
});

it.each([
  ['Word', '语', '語'], ['Edict', '令', '令'], ['Decree', '敕', '敕'], ['Commandment', '诫', '誡'],
])('retains the %s of Inferno trigger tier', (en, cn, tw) => {
  checkPoe1('Trigger ' + en + ' of Inferno on Kill', '击败敌人时触发炼狱之' + cn,
    '擊殺時觸發煉獄之' + tw, '击杀时触发炼狱之' + cn, '擊敗敵人時觸發煉獄之' + tw);
});
