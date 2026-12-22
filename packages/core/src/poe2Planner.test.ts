import { describe, expect, it } from 'vitest';
import {
  combinePoe2PlannerSlotHint,
  parsePoe2BuildPlannerRichText,
  sanitizePoe2BuildPlannerMetadata,
  sanitizePoe2BuildPlannerRichText,
  sliceUtf16Safe,
  truncatePoe2PlannerRichText,
} from './poe2Planner.js';

describe('poe2Planner rich text & metadata helpers', () => {
  it('preserves balanced GGG markup, auto-closes unclosed tags, strips client [Key|Display], and escapes stray braces', () => {
    expect(sanitizePoe2BuildPlannerRichText('<red>{【必选】}前缀物理点伤\r\n<gold>{【可妥协】}[Resistances|火焰抗性]可换属性')).toBe(
      '<red>{【必选】}前缀物理点伤\n<gold>{【可妥协】}火焰抗性可换属性',
    );
    expect(sanitizePoe2BuildPlannerRichText('<b>{<red>{必选}} + {raw} + <blue>{未闭合')).toBe(
      '<b>{<red>{必选}} + (raw) + <blue>{未闭合}',
    );
    expect(sanitizePoe2BuildPlannerRichText('unmatched } brace and <script>{alert}')).toBe(
      'unmatched ) brace and <script>(alert)',
    );
    expect(sanitizePoe2BuildPlannerRichText('<rgb(200, 103, 110)>{Str} <#ff8800>{Fire}')).toBe(
      '<rgb(200, 103, 110)>{Str} <#ff8800>{Fire}',
    );
  });

  it('parses nested GGG markup into styled segments cleanly', () => {
    const segs = parsePoe2BuildPlannerRichText('<red>{【必选】}<b>{<gold>{物理点伤}} 普通文本');
    expect(segs).toEqual([
      { text: '【必选】', color: 'red' },
      { text: '物理点伤', color: 'gold', bold: true },
      { text: ' 普通文本' },
    ]);
  });

  it('combines auto item hint and custom slot note across prepend, append, replace, and empty item states', () => {
    const auto = '<gold>{测试胸甲}\n<grey>{+100 生命}';
    expect(combinePoe2PlannerSlotHint(auto, { text: '<gold>{【可妥协】}抗性可换敏捷' })).toBe(
      '<gold>{【可妥协】}抗性可换敏捷\n\n<gold>{测试胸甲}\n<grey>{+100 生命}',
    );
    expect(combinePoe2PlannerSlotHint(auto, { text: '<blue>{【平替】}过渡用白袍', mode: 'append' })).toBe(
      '<gold>{测试胸甲}\n<grey>{+100 生命}\n\n<blue>{【平替】}过渡用白袍',
    );
    expect(combinePoe2PlannerSlotHint(auto, { text: '<red>{【必选】}高精魂底材', mode: 'replace' })).toBe(
      '<red>{【必选】}高精魂底材',
    );
    expect(combinePoe2PlannerSlotHint(undefined, { text: '<gold>{【可妥协】}任意补抗戒指' })).toBe(
      '<gold>{【可妥协】}任意补抗戒指',
    );
    expect(combinePoe2PlannerSlotHint(auto, { text: '   ' })).toBe(auto);
    expect(combinePoe2PlannerSlotHint(undefined, { text: '   ' })).toBeUndefined();
  });

  it('sanitizes Build.poe2Planner metadata while rejecting prototype keys and unknown slots', () => {
    const raw = JSON.parse(
      '{"name":"  电球开荒  ","author":" Tester ","description":" 核心思路 ","slotNotes":{"Body Armour":{"text":" 抗性可妥协 ","mode":"append"},"__proto__":{"text":"bad"},"InvalidSlot":{"text":"bad"},"Ring 1":{"text":"   "}}}',
    );
    expect(sanitizePoe2BuildPlannerMetadata(raw)).toEqual({
      name: '电球开荒',
      author: 'Tester',
      description: '核心思路',
      slotNotes: {
        'Body Armour': { text: '抗性可妥协', mode: 'append' },
      },
    });
    expect(sanitizePoe2BuildPlannerMetadata({ description: '   ', slotNotes: {} })).toBeUndefined();
  });

  it('truncates rich text and UTF-16 strings without leaving literal tags, empty wrappers, or lone surrogates', () => {
    const x3994 = 'x'.repeat(3994);
    expect(truncatePoe2PlannerRichText(`${x3994}<gold>{X}`, 4000)).toBe(x3994);
    const x3992 = 'x'.repeat(3992);
    expect(truncatePoe2PlannerRichText(`${x3992}<gold>{X}`, 4000)).toBe(x3992);
    const x159Emoji = `${'x'.repeat(159)}🔥`;
    expect(sliceUtf16Safe(x159Emoji, 160)).toBe('x'.repeat(159));
    expect(sliceUtf16Safe(`${'x'.repeat(3999)}🔥`, 4000)).toBe('x'.repeat(3999));
    const meta = sanitizePoe2BuildPlannerMetadata({
      name: x159Emoji,
      author: `${'a'.repeat(159)}🔥`,
      description: `${'d'.repeat(3999)}🔥`,
      slotNotes: { Helmet: { text: `${'s'.repeat(7999)}🔥` } },
    });
    expect(meta?.name).toBe('x'.repeat(159));
    expect(meta?.author).toBe('a'.repeat(159));
    expect(meta?.description).toBe('d'.repeat(3999));
    expect(meta?.slotNotes?.Helmet?.text).toBe('s'.repeat(7999));

    // Oversized rich-text tags in metadata and auto-only hints must truncate atomically.
    const metaTags = sanitizePoe2BuildPlannerMetadata({
      description: `${'x'.repeat(3994)}<gold>{X}`,
      slotNotes: { Helmet: { text: `${'y'.repeat(7994)}<gold>{X}` } },
    });
    expect(metaTags?.description).toBe('x'.repeat(3994));
    expect(metaTags?.slotNotes?.Helmet?.text).toBe('y'.repeat(7994));
    const autoOnly = combinePoe2PlannerSlotHint('a'.repeat(8001), undefined);
    expect(autoOnly).toBe('a'.repeat(8000));
  });
});
