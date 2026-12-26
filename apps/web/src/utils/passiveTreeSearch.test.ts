import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Locale, PassiveNode } from '@webpob/core';
import { analyzeConfigRelevance } from './configRelevance';
import { createSamplePoe2Build } from '@webpob/data';
import { hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import {
  buildPassiveSearchIndex,
  compilePassiveSearchQuery,
  filterPassiveSearchIndex,
  isUnsafeRegexPattern,
  matchesCompiledPassiveSearch,
  matchesPassiveSearchEntry,
} from './passiveTreeSearch';

function loadTreeNodes(filename: string): PassiveNode[] {
  const raw = JSON.parse(
    readFileSync(new URL(`../../public/data/${filename}`, import.meta.url), 'utf8'),
  ) as CompactTreePayload;
  const tree = hydrateCompactTree(raw);
  return Object.values(tree.nodes);
}

const literalQuery = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('passiveTreeSearch', () => {
  it('accepts a quoted literal bracket mixed with percentage and phrase tokens', () => {
    expect(() => compilePassiveSearchQuery('Life "[" "10%" "Attack Speed"')).not.toThrow();
  });

  const syntheticNodes: PassiveNode[] = [
    {
      id: 101,
      name: { en: 'Arcane Surge', zh: '秘术增强', zhTw: '秘術增強' },
      kind: 'notable',
      x: 0,
      y: 0,
      stats: ['+20 to maximum Life', '15% increased Life Recovery rate'],
      statsZh: ['最大生命 +20', '生命回复率提高 15%'],
      statsZhTw: ['+20 最大生命', '生命回復率增加 15%'],
      adjacent: [],
    },
    {
      id: 202,
      name: { en: 'Split Line Node', zh: '分行节点' },
      kind: 'small',
      x: 10,
      y: 10,
      stats: ['+30 to maximum Life', '10% increased Mana Recovery rate'],
      statsZh: ['最大生命 +30', '魔力回复率提高 10%'],
      adjacent: [],
    },
    {
      id: 303,
      name: { en: 'Elemental Mastery', zh: '元素专精' },
      kind: 'notable',
      x: 20,
      y: 20,
      stats: ['+10% (local) to Fire Resistance', '12% increased Critical Strike Chance'],
      statsZh: ['+10% (本地) 火焰抗性', '暴击率提高 12%', '火焰伤害'],
      adjacent: [],
    },
    {
      id: 404,
      name: { en: 'Traditional Crit', zh: '', zhTw: '暴擊大師' },
      kind: 'notable',
      x: 30,
      y: 30,
      stats: ['25% increased Critical Damage Bonus'],
      statsZh: [],
      statsZhTw: ['暴擊加成增加 25%'],
      adjacent: [],
    },
  ];

  it('reuses base entries across locales and refreshes deferred Traditional Chinese overlays', () => {
    const node = { ...syntheticNodes[1]!, name: { ...syntheticNodes[1]!.name } };
    const base = buildPassiveSearchIndex([node])[0]!;
    expect(buildPassiveSearchIndex([node], 'zh-CN', { masteryEffects: { [node.id]: 'unrelated' } })[0]).toBe(base);
    expect(buildPassiveSearchIndex([{ ...node }])[0]).not.toBe(base);
    node.name.zhTw = '額外名稱';
    const renamed = buildPassiveSearchIndex([node], 'zh-TW')[0]!;
    expect(renamed.raw).toContain('額外名稱');
    node.statsZhTw = ['額外詞綴'];
    const updated = buildPassiveSearchIndex([node])[0]!;
    expect(updated.raw).toContain('額外詞綴');
    expect(buildPassiveSearchIndex([node], 'zh-CN')[0]).toBe(updated);
  });

  it('matches English, Simplified/Traditional Chinese, exact #id, and fallback stats', () => {
    const fallbackNode: PassiveNode = {
      id: 205,
      name: { en: 'Fallback Node', zh: '回退节点' },
      kind: 'small',
      x: 15,
      y: 15,
      stats: ['+30 to maximum Life'],
      adjacent: [],
    };
    const nodes = [syntheticNodes[0]!, fallbackNode];

    const cnIndex = buildPassiveSearchIndex(nodes, 'zh-CN');
    expect(filterPassiveSearchIndex(cnIndex, '')).toEqual([]);
    expect(filterPassiveSearchIndex(cnIndex, '   ')).toEqual([]);
    expect(filterPassiveSearchIndex(cnIndex, '#101').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '秘術增強').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '秘术增强').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '生命').map((n) => n.id)).toEqual([101, 205]);

    const twIndex = buildPassiveSearchIndex(nodes, 'zh-TW');
    expect(filterPassiveSearchIndex(twIndex, '最大生命').map((n) => n.id)).toEqual([101, 205]);

    // Backward-compatible direct entry matcher
    expect(matchesPassiveSearchEntry(cnIndex[0]!, 'arcane surge', 'arcane surge')).toBe(true);
    expect(matchesPassiveSearchEntry(cnIndex[1]!, 'arcane surge', 'arcane surge')).toBe(false);
  });

  it('scopes regex wildcards and line anchors to individual name/stat lines', () => {
    const index = buildPassiveSearchIndex(syntheticNodes, 'zh-CN');

    // `生命.*回复` matches node 101 ("生命回复率提高 15%") but NOT node 202
    // where "生命" and "回复" appear on two separate stat lines.
    expect(filterPassiveSearchIndex(index, '生命.*回复').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(index, '生命.*?回复').map((n) => n.id)).toEqual([101]);

    // Line-start and line-end anchors work per line via /im.
    expect(filterPassiveSearchIndex(index, '^暴击').map((n) => n.id)).toEqual([303, 404]);
    expect(filterPassiveSearchIndex(index, '^暴擊').map((n) => n.id)).toEqual([303, 404]);
    expect(filterPassiveSearchIndex(index, '伤害$').map((n) => n.id)).toEqual([303]);

    // Cross-script grouped alternation & character class regexes.
    expect(filterPassiveSearchIndex(index, '暴擊(率|加成)').map((n) => n.id)).toEqual([303, 404]);
    expect(filterPassiveSearchIndex(index, '\\+\\d+%').map((n) => n.id)).toEqual([303]);
    expect(filterPassiveSearchIndex(index, '[0-9]+%').map((n) => n.id)).toEqual([101, 202, 303, 404]);

    // Optional `/pattern/flags` slash-delimited syntax.
    const slashCompiled = compilePassiveSearchQuery('/^暴击|火焰抗性/i');
    expect(slashCompiled.mode).toBe('regex');
    expect(filterPassiveSearchIndex(index, '/^暴击|火焰抗性/i').map((n) => n.id)).toEqual([303, 404]);

    // `matchesCompiledPassiveSearch` matches all modes directly.
    const idCompiled = compilePassiveSearchQuery('#303');
    expect(idCompiled.mode).toBe('id');
    expect(matchesCompiledPassiveSearch(index[2]!, idCompiled)).toBe(true);
    expect(matchesCompiledPassiveSearch(index[0]!, idCompiled)).toBe(false);
  });

  it('gracefully falls back to literal substring matching on invalid/incomplete regexes without throwing', () => {
    const index = buildPassiveSearchIndex(syntheticNodes, 'zh-CN');

    for (const invalidQuery of ['[', '(', '\\', '火焰|(', '+10% (']) {
      const compiled = compilePassiveSearchQuery(invalidQuery);
      expect(compiled.mode, invalidQuery).toBe('regex-fallback');
      expect(compiled.fallbackReason, invalidQuery).toBe('invalid');
      expect(() => filterPassiveSearchIndex(index, invalidQuery)).not.toThrow();
    }

    // Literal substring fallback still finds nodes containing `+10% (`!
    expect(filterPassiveSearchIndex(index, '+10% (').map((n) => n.id)).toEqual([303]);
  });

  it('blocks ReDoS / unsafe regex patterns while allowing legitimate regexes', () => {
    const allowedPatterns = [
      '火焰|冰冷',
      '生命.*回复',
      '^暴击',
      'attack|spell',
      '(物理|混沌).*伤害',
      '(火焰|冰冷|闪电)抗性',
      '\\+\\d+',
      '[0-9]+%',
      '暴击(率|伤害)',
      '护甲.*闪避|能量护盾',
      '(最大)?生命',
      '生命.*?回复',
      '(?=.*生命).*回复',
    ];
    for (const pattern of allowedPatterns) {
      expect(isUnsafeRegexPattern(pattern), `should allow: ${pattern}`).toBe(false);
      expect(compilePassiveSearchQuery(pattern).mode, `should compile: ${pattern}`).toBe('regex');
    }

    const unsafePatterns = [
      '(a+)+b',
      '([a-z]+)+$',
      '(.*a){100}',
      `${'a'.repeat(200)}|b`,
      '(a|aa)+b',
      '((a+))+$',
      'a++',
      'a{51}',
      '(((((((a)))))))',
      '/(a+)+b/i',
    ];
    for (const query of unsafePatterns) {
      const body = query.startsWith('/') ? query.slice(1, query.lastIndexOf('/')) : query;
      expect(isUnsafeRegexPattern(body), `should reject: ${query}`).toBe(true);
      const compiled = compilePassiveSearchQuery(query);
      expect(compiled.mode, `should fallback: ${query}`).toBe('regex-fallback');
      expect(compiled.fallbackReason, `should be unsafe: ${query}`).toBe('unsafe');
    }
  });

  describe('real PoE 2 1.0 passive tree (4,982 nodes)', () => {
    const poe2Nodes = loadTreeNodes('poe2-tree-1_0.json');
    const poe2Index = buildPassiveSearchIndex(poe2Nodes, 'zh-CN');

    it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('indexes every unselected ascendancy option name and stat in %s', locale => {
      for (const id of [635, 16433, 57141]) {
        const node = poe2Nodes.find(node => node.id === id)!;
        expect(node.variantEffects?.length).toBeGreaterThan(1);
        const index = buildPassiveSearchIndex([node], locale);
        for (const effect of node.variantEffects!) {
          const terms = [effect.name.en, effect.name.zh, effect.name.zhTw!,
            ...effect.stats, ...effect.statsZh!, ...effect.statsZhTw!];
          for (const term of terms) {
            expect(filterPassiveSearchIndex(index, literalQuery(term)).map(hit => hit.id), term).toEqual([id]);
          }
        }
      }
    });

    it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('narrows each selected ascendancy option without sibling leakage in %s', locale => {
      for (const id of [635, 16433, 57141]) {
        const node = poe2Nodes.find(node => node.id === id)!;
        for (const selected of node.variantEffects!) {
          for (const value of [String(selected.id), selected.name.en]) {
            const index = buildPassiveSearchIndex([node], locale, { masteryEffects: { [id]: value } });
            for (const name of [selected.name.en, selected.name.zh, selected.name.zhTw!]) {
              expect(filterPassiveSearchIndex(index, literalQuery(name)).map(hit => hit.id)).toEqual([id]);
            }
            const selectedLines = new Set([...node.stats, ...node.statsZh ?? [], ...node.statsZhTw ?? [],
              ...selected.stats, ...selected.statsZh!, ...selected.statsZhTw!]);
            for (const sibling of node.variantEffects!.filter(effect => effect !== selected)) {
              for (const name of [sibling.name.en, sibling.name.zh, sibling.name.zhTw!]) {
                expect(filterPassiveSearchIndex(index, literalQuery(name)), name).toEqual([]);
              }
              for (const stat of [...sibling.stats, ...sibling.statsZh!, ...sibling.statsZhTw!]) {
                if (!selectedLines.has(stat)) expect(index[0]!.raw.split('\n'), stat).not.toContain(stat.toLowerCase());
              }
            }
          }
        }
      }
    });

    it('supports alternation, line-scoped wildcards, anchors, groups, cross-script, and slash regexes', () => {
      expect(poe2Nodes.length).toBeGreaterThan(4500);

      const fireHits = filterPassiveSearchIndex(poe2Index, '火焰');
      const coldHits = filterPassiveSearchIndex(poe2Index, '冰冷');
      const fireOrColdHits = filterPassiveSearchIndex(poe2Index, '火焰|冰冷');
      expect(fireHits.length).toBeGreaterThan(20);
      expect(coldHits.length).toBeGreaterThan(20);
      expect(fireOrColdHits.length).toBeGreaterThanOrEqual(
        Math.max(fireHits.length, coldHits.length),
      );
      expect(fireOrColdHits.length).toBeLessThanOrEqual(fireHits.length + coldHits.length);

      // Slash syntax matches the same set as bare alternation.
      const slashFireOrColdHits = filterPassiveSearchIndex(poe2Index, '/火焰|冰冷/i');
      expect(slashFireOrColdHits.map((n) => n.id)).toEqual(fireOrColdHits.map((n) => n.id));

      // Case-insensitive English alternation.
      const atkOrSpell = filterPassiveSearchIndex(poe2Index, 'attack|spell');
      const upperAtkOrSpell = filterPassiveSearchIndex(poe2Index, 'ATTACK|SPELL');
      expect(atkOrSpell.length).toBeGreaterThan(100);
      expect(upperAtkOrSpell.map((n) => n.id)).toEqual(atkOrSpell.map((n) => n.id));

      // Line-scoped wildcard: every hit must have `生命.*回复` on a single line.
      const lifeRecovery = filterPassiveSearchIndex(poe2Index, '生命.*回复');
      expect(lifeRecovery.length).toBeGreaterThan(0);
      const entryById = new Map(poe2Index.map((e) => [e.node.id, e]));
      for (const node of lifeRecovery) {
        const entry = entryById.get(node.id)!;
        expect(/生命.*回复/im.test(entry.raw) || /生命.*回复/im.test(entry.simp)).toBe(true);
      }

      // Anchors, grouped alternation, character classes, and Traditional -> Simplified cross-script.
      const startsWithCritCn = filterPassiveSearchIndex(poe2Index, '^暴击');
      const startsWithCritTw = filterPassiveSearchIndex(poe2Index, '^暴擊');
      expect(startsWithCritCn.length).toBeGreaterThan(10);
      expect(startsWithCritTw.map((n) => n.id)).toEqual(startsWithCritCn.map((n) => n.id));

      expect(filterPassiveSearchIndex(poe2Index, '伤害$').length).toBeGreaterThan(10);
      expect(filterPassiveSearchIndex(poe2Index, '(火焰|冰冷).*抗性').length).toBeGreaterThan(0);
      expect(filterPassiveSearchIndex(poe2Index, '\\+\\d+').length).toBeGreaterThan(100);
    });

    it('runs plain text, regex, and ReDoS-guarded queries well within performance budgets', () => {
      const queries = ['暴击', '火焰|冰冷', '生命.*回复', '^暴击'];
      for (const query of queries) {
        const t0 = performance.now();
        const hits = filterPassiveSearchIndex(poe2Index, query);
        const elapsedMs = performance.now() - t0;
        expect(hits.length, query).toBeGreaterThan(0);
        expect(elapsedMs, `${query} took ${elapsedMs.toFixed(1)}ms`).toBeLessThan(50);
      }

      for (const unsafe of ['(a+)+b', '([a-z]+)+$', '(.*a){100}', `${'a'.repeat(200)}|b`]) {
        const t0 = performance.now();
        filterPassiveSearchIndex(poe2Index, unsafe);
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs, `${unsafe} took ${elapsedMs.toFixed(1)}ms`).toBeLessThan(10);
      }
    });
  });

  describe('real PoE 1 3.30 passive tree compatibility', () => {
    const poe1Nodes = loadTreeNodes('poe1-tree-3_30.json');
    const poe1Index = buildPassiveSearchIndex(poe1Nodes, 'zh-CN');

    it('supports English and Chinese regex queries on PoE 1 trees', () => {
      expect(poe1Nodes.length).toBeGreaterThan(1000);

      const enHits = filterPassiveSearchIndex(poe1Index, 'fire|cold');
      const zhHits = filterPassiveSearchIndex(poe1Index, '火焰|冰霜');
      expect(enHits.length).toBeGreaterThan(30);
      expect(zhHits.length).toBeGreaterThan(30);
    });
  });

  it('retains TW fallback search vocabulary (distinct CN/TW wording) in EN, zh-CN, and zh-TW before overlay loads', () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const tree = hydrateCompactTree(raw);
    const node1709 = tree.nodes[1709]!;
    expect(node1709).toBeDefined();
    expect(node1709.stats).toContain('6% increased Hazard Area of Effect');

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const idx = buildPassiveSearchIndex([node1709], locale);
      expect(filterPassiveSearchIndex(idx, '危險').map((n) => n.id)).toEqual([1709]);
      expect(filterPassiveSearchIndex(idx, '危害').map((n) => n.id)).toEqual([1709]);
    }
  });

  it('indexes active Tattoo nodeOverrides, PoE 2 attributeOverrides, Warband variants, and chosen masteries', () => {
    const strNode: PassiveNode = {
      id: 301,
      name: { en: 'Strength', zh: '力量' },
      kind: 'small',
      x: 0,
      y: 0,
      stats: ['+10 to Strength'],
      adjacent: [],
    };
    const attrNode: PassiveNode = {
      id: 722,
      name: { en: 'Attribute', zh: '属性' },
      kind: 'small',
      x: 10,
      y: 0,
      stats: ['+5 to any Attribute'],
      adjacent: [],
    };
    const rawTree = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const realTree = hydrateCompactTree(rawTree);
    const warbandNode = realTree.nodes[635]!;
    expect(warbandNode.variantEffects?.length).toBeGreaterThanOrEqual(3);
    const firstVariant = warbandNode.variantEffects![0]!;

    const masteryNode: PassiveNode = {
      id: 404,
      name: { en: 'Life Mastery', zh: '生命专精' },
      kind: 'mastery',
      x: 30,
      y: 0,
      stats: [],
      masteryEffects: [
        { id: 9001, stats: ['+30 to maximum Life'], statsZh: ['最大生命 +30'], statsZhTw: ['+30 最大生命'] },
        { id: 9002, stats: ['15% increased maximum Life if there are no Life Modifiers on Equipped Body Armour'] },
      ],
      adjacent: [],
    };

    const nodes = [strNode, attrNode, warbandNode, masteryNode, syntheticNodes[2]!];
    const base = buildPassiveSearchIndex(nodes);
    const withOverrides = buildPassiveSearchIndex(nodes, 'zh-CN', {
      nodeOverrides: {
        301: { name: 'Tattoo of the Rongokurai Warrior', stats: ['6% increased Armour'] },
      },
      attributeOverrides: { 722: 'dex' },
      masteryEffects: { 635: String(firstVariant.id), 404: '+30 to maximum Life' },
    });
    expect(filterPassiveSearchIndex(withOverrides, 'Rongokurai').map((n) => n.id)).toEqual([301]);
    expect(filterPassiveSearchIndex(withOverrides, '6% increased Armour').map((n) => n.id)).toEqual([301]);
    expect(filterPassiveSearchIndex(withOverrides, '+10 to Strength')).toEqual([]);
    expect(filterPassiveSearchIndex(withOverrides, '+5 to Dexterity').map((n) => n.id)).toEqual([722]);
    expect(filterPassiveSearchIndex(withOverrides, '敏捷').map((n) => n.id)).toEqual([722]);
    expect(filterPassiveSearchIndex(withOverrides, '+5 to any Attribute')).toEqual([]);
    expect(filterPassiveSearchIndex(withOverrides, firstVariant.name.en).map((n) => n.id)).toEqual([635]);
    expect(filterPassiveSearchIndex(withOverrides, firstVariant.stats[0]!).map((n) => n.id)).toEqual([635]);
    expect(filterPassiveSearchIndex(withOverrides, '+30 to maximum Life').map((n) => n.id)).toEqual([404]);
    expect(filterPassiveSearchIndex(withOverrides, '最大生命').map((n) => n.id)).toEqual([404]);

    const changed = buildPassiveSearchIndex(nodes, 'zh-TW', {
      nodeOverrides: { 301: { name: 'Runegraft', stats: ['+10 to Intelligence'] } },
      attributeOverrides: { 722: 'int' },
      masteryEffects: { 635: String(warbandNode.variantEffects![1]!.id), 404: '9002' },
    });
    for (let i = 0; i < 4; i++) {
      expect(withOverrides[i]).not.toBe(base[i]);
      expect(changed[i]).not.toBe(withOverrides[i]);
    }
    expect(changed[4]).toBe(base[4]);
    expect(changed[0]!.raw).toContain('runegraft');
    expect(changed[1]!.raw).toContain('+5 to intelligence');
    expect(changed[2]!.raw).toContain(warbandNode.variantEffects![1]!.name.en.toLowerCase());
    expect(changed[3]!.raw).toContain('no life modifiers');
    buildPassiveSearchIndex(nodes).forEach((entry, i) => expect(entry).toBe(base[i]));

    // Removing the override restores the original Strength node searchability
    const withoutOverrides = buildPassiveSearchIndex([strNode, attrNode], 'zh-CN', {});
    expect(filterPassiveSearchIndex(withoutOverrides, 'Rongokurai')).toEqual([]);
    expect(filterPassiveSearchIndex(withoutOverrides, '+10 to Strength').map((n) => n.id)).toEqual([301]);
  });
});

describe('Decay config relevance', () => {
  it('shows both trilingual controls for PoE 2 mechanics and existing config', () => {
    const b = createSamplePoe2Build();
    b.skills = []; b.items = {}; b.equipped = {};
    b.tree = { ...b.tree, allocatedNodeIds: [] };
    b.config = { ...b.config, customMods: '', rawInputs: {} };
    expect(analyzeConfigRelevance(b).byId.decayInflictedPerSecond?.visible).toBe(false);
    b.config.customMods = '17% increased Decay inflicted';
    expect(analyzeConfigRelevance(b).byId.decayInflictedPerSecond?.visible).toBe(true);
    b.config.customMods = ''; b.config.conditionEnemyAlwaysDecayed = true;
    const controls = analyzeConfigRelevance(b).byId;
    expect(controls.decayInflictedPerSecond?.visible).toBe(true);
    expect(controls.conditionEnemyAlwaysDecayed?.labelEn).toBe('Enemy always has Decay');
    expect(controls.conditionEnemyAlwaysDecayed?.labelZhCn).toBe('敌人始终处于腐朽状态');
    expect(controls.conditionEnemyAlwaysDecayed?.labelZhTw).toBe('敵人始終處於腐朽狀態');
    expect(controls.decayInflictedPerSecond?.labelZhTw).toBe('額外每秒施加腐朽');
    b.game = 'poe1';
    expect(analyzeConfigRelevance(b).byId.decayInflictedPerSecond).toBeUndefined();
  });
});
