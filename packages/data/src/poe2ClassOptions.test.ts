import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyLocaleOverlayToTree,
  hydrateCompactTree,
  normalizeAscendancyTreeKey,
  POE1_CLASSES,
  POE2_CLASSES,
  POE2_TREE,
  registerLocaleOverlay,
  resolveCanonicalPassiveNodeId,
  resolvePassiveNodeForClass,
  type CompactTreePayload,
  type LocaleOverlayPack,
} from './index.js';

const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/web/public/data',
);

function loadJson<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8')) as T;
}

describe('official PoE 2 1.0 Simplified Chinese names', () => {
  it('uses the official names for revised keystones, passives, and class starts', () => {
    const tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-1_0.json'));
    for (const [id, zh] of [
      [52, '狂热誓言'], [33369, '瓦尔冥约'], [33420, '特拉特斯匠心'],
      [55208, '奥法箭术'], [59451, '枯萎崩解'], [143, '黑焰陈酿'],
      [326, '节杖效果范围'], [44683, '行者 / 暗影'], [50986, '佣兵 / 决斗者'],
    ] as const) {
      expect(tree.nodes[id]?.name.zh, String(id)).toBe(zh);
    }
    for (const node of Object.values(tree.nodes)) {
      expect(node.name.zh, String(node.id)).toMatch(/[\u3400-\u9fff]/);
      expect(node.name.zh, String(node.id)).not.toMatch(/\[[^\]]*\|/);
    }
    expect(POE2_TREE.nodes[5200]?.name.zh).toBe('行者起点');
    expect(POE2_TREE.nodes[7101]?.name.zh).toBe('原始力量');
    expect(POE2_TREE.nodes[7505]?.name.zh).toBe('坚毅之心');
  });

  it('keeps the shipped and fallback class catalogs aligned with official CN names', () => {
    const expected: Record<string, string> = {
      Sorceress: '魔巫', Monk: '行者', Ranger: '游侠', Warrior: '战士',
      Mercenary: '佣兵', Witch: '女巫', Huntress: '女猎手', Druid: '德鲁伊',
      Duelist: '决斗者', Shadow: '暗影', Stormweaver: '风暴编织者',
      Chronomancer: '塑时术师', 'Disciple of Varashta': '瓦拉煞的门徒',
      'Martial Artist': '武圣', Invoker: '祈求者', 'Acolyte of Chayula': '夏乌拉追随者',
      Deadeye: '锐眼', Pathfinder: '追猎者', Titan: '泰坦', Warbringer: '战争使者',
      'Smith of Kitava': '奇塔弗匠师', Tactician: '战术家', Witchhunter: '猎巫人',
      'Gemling Legionnaire': '古灵使徒斗士', Infernalist: '驱炎使', 'Blood Mage': '命源法师',
      Lich: '巫妖', 'Abyssal Lich': '深渊巫妖', Amazon: '亚马逊',
      'Spirit Walker': '灵魂行者', Ritualist: '仪祭师', Oracle: '神谕者', Shaman: '萨满',
      'Master at Arms': '武器大师', Knight: '骑士', Assassin: '刺客', Infiltrator: '潜行者',
    };
    const shipped = loadJson<{ classes: typeof POE2_CLASSES }>('poe2-classes.json').classes;
    for (const classes of [shipped, POE2_CLASSES]) {
      const entries = classes.flatMap(cls => [cls, ...cls.ascendancies]);
      expect(entries).toHaveLength(37);
      expect(Object.fromEntries(entries.map(entry => [entry.id, entry.name.zh]))).toEqual(expected);
    }
    expect(POE1_CLASSES.find(cls => cls.id === 'Templar')?.name.zh).toBe('圣堂武僧');
    expect(POE1_CLASSES.find(cls => cls.id === 'Shadow')?.name.zh).toBe('暗影刺客');
  });
});

describe('PoE 2 switchable class-option shadow deduplication (Issues #4/#5)', () => {
  it('marks all same-coordinate class-option shadow nodes across PoE 2 0_1–0_5 with zero visible coordinate overlaps and keeps PoE 1 untouched', () => {
    const expectedPoe2Shadows: Array<[string, number]> = [
      ['poe2-tree-0_1.json', 20],
      ['poe2-tree-0_2.json', 38],
      ['poe2-tree-0_3.json', 61],
      ['poe2-tree-0_4.json', 72],
      ['poe2-tree-0_5.json', 72],
    ];

    for (const [file, expectedCount] of expectedPoe2Shadows) {
      const tree = hydrateCompactTree(loadJson<CompactTreePayload>(file));
      const allNodes = Object.values(tree.nodes);
      const shadows = allNodes.filter((n) => n.isClassOptionShadow);
      expect(shadows.length, `${file} shadow count`).toBe(expectedCount);

      for (const s of shadows) {
        expect(s.shadowOfNodeId).toBeTypeOf('number');
        const primary = tree.nodes[s.shadowOfNodeId!];
        expect(primary).toBeDefined();
        expect(primary!.classOptions).toBeDefined();
        expect(resolveCanonicalPassiveNodeId(tree, s.id)).toBe(primary!.id);
      }

      // Verify zero duplicate coordinates among visible nodes for every active class/ascendancy.
      const combos: Array<[string, string]> = [
        ['Sorceress', 'Stormweaver'],
        ['Druid', 'Oracle'],
        ['Huntress', 'Amazon'],
        ['Witch', 'Lich'],
        ['Witch', 'Abyssal Lich'],
        ['Ranger', 'Deadeye'],
      ];
      for (const [classId, ascendancyId] of combos) {
        const ascKey = normalizeAscendancyTreeKey(ascendancyId);
        const visible = allNodes
          .filter((n) => {
            if (n.isClassOptionShadow) return false;
            if (!n.ascendancyId) return true;
            return n.ascendancyId.toLowerCase() === ascKey;
          })
          .map((n) => resolvePassiveNodeForClass(n, 'poe2', classId, ascendancyId));

        const seen = new Set<string>();
        let duplicates = 0;
        for (const n of visible) {
          if (n.x <= -90000 || n.y <= -90000) continue;
          const key = `${Math.round(n.x * 10)}:${Math.round(n.y * 10)}`;
          if (seen.has(key)) duplicates++;
          else seen.add(key);
        }
        expect(duplicates, `${file} ${classId}/${ascendancyId} duplicate coords`).toBe(0);
      }
    }

    // PoE 1 tree must remain completely untouched (zero class-option shadows).
    const poe1Tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe1-tree-3_30.json'));
    expect(Object.values(poe1Tree.nodes).filter((n) => n.isClassOptionShadow)).toHaveLength(0);
  });

  it('dynamically resolves Huntress, Druid, Witch, and Abyssal Lich class options with clean Chinese stats and zero zh-TW cross-class leakage', () => {
    const tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-0_5.json'));
    registerLocaleOverlay('poe2', 'zh-TW', loadJson<LocaleOverlayPack>('poe2-i18n-zh-TW.json'));
    applyLocaleOverlayToTree(tree);

    // 1. Druid switchable node #5777 (default: Deadly Swarm; shadow #54594: Natural Essence)
    const n5777 = tree.nodes[5777]!;
    const s54594 = tree.nodes[54594]!;
    expect(s54594.isClassOptionShadow).toBe(true);
    expect(s54594.shadowOfNodeId).toBe(5777);

    const stormweaver5777 = resolvePassiveNodeForClass(n5777, 'poe2', 'Sorceress', 'Stormweaver');
    expect(stormweaver5777.name.en).toBe('Deadly Swarm');
    expect(stormweaver5777.name.zh).toBe('群凶毕至');

    const druid5777 = resolvePassiveNodeForClass(n5777, 'poe2', 'Druid', 'Oracle');
    expect(druid5777.name.en).toBe('Natural Essence');
    expect(druid5777.stats).toContain('16% increased Armour');
    // Mislabeled local-equipment prefix "该装备的护甲提高 16%" must be cleaned to "护甲提高 16%".
    expect(druid5777.statsZh?.[0]).toBe('护甲提高 16%');
    expect(druid5777.statsZh?.some((s) => s.includes('该装备'))).toBe(false);
    // Default class zh-TW overlay must NOT leak onto the Druid override!
    expect(druid5777.name.zhTw).toBeUndefined();
    expect(druid5777.statsZhTw).toBeUndefined();

    // 2. Witch switchable node #1755 (default: Spell Damage; shadow #31707: Spell and Minion Damage)
    const n1755 = tree.nodes[1755]!;
    expect(tree.nodes[31707]?.isClassOptionShadow).toBe(true);
    expect(tree.nodes[31707]?.shadowOfNodeId).toBe(1755);
    const sorc1755 = resolvePassiveNodeForClass(n1755, 'poe2', 'Sorceress', 'Stormweaver');
    expect(sorc1755.name.en).toBe('Spell Damage');
    const witch1755 = resolvePassiveNodeForClass(n1755, 'poe2', 'Witch', 'Blood Mage');
    expect(witch1755.name.en).toBe('Spell and Minion Damage');
    expect(witch1755.name.zh).toBe('法术和召唤生物伤害');
    expect(witch1755.statsZh).toEqual(['法术伤害提高 8%', '召唤生物的伤害提高 8%']);

    // 3. Huntress switchable node (find first Huntress primary in 0_5)
    const huntressPrimary = Object.values(tree.nodes).find(
      (n) => !n.isClassOptionShadow && Boolean(n.classOptions?.Huntress),
    )!;
    expect(huntressPrimary).toBeDefined();
    const huntressShadowId = huntressPrimary.classOptions!.Huntress!.shadowNodeId!;
    expect(tree.nodes[huntressShadowId]?.isClassOptionShadow).toBe(true);
    expect(tree.nodes[huntressShadowId]?.shadowOfNodeId).toBe(huntressPrimary.id);
    const huntressResolved = resolvePassiveNodeForClass(huntressPrimary, 'poe2', 'Huntress', 'Amazon');
    expect(huntressResolved.name.en).toBe(huntressPrimary.classOptions!.Huntress!.name);
    expect(huntressResolved.stats).toEqual(huntressPrimary.classOptions!.Huntress!.stats);
    expect(huntressResolved.statsZh?.length).toBe(huntressResolved.stats.length);

    // 4. Abyssal Lich ascendancy switchable node #2516 (Lich: Price of Power -> Abyssal Lich: Steward of Kulemak)
    const n2516 = tree.nodes[2516]!;
    expect(tree.nodes[11705]?.isClassOptionShadow).toBe(true);
    expect(tree.nodes[11705]?.shadowOfNodeId).toBe(2516);
    const lich2516 = resolvePassiveNodeForClass(n2516, 'poe2', 'Witch', 'Lich');
    expect(lich2516.name.en).toBe('Price of Power');
    const abyssal2516 = resolvePassiveNodeForClass(n2516, 'poe2', 'Witch', 'Abyssal Lich');
    expect(abyssal2516.name.en).toBe('Steward of Kulemak');
    expect(abyssal2516.statsZh?.[0]).toContain('深渊幻象');
    expect(abyssal2516.name.zhTw).toBeUndefined();
    expect(abyssal2516.statsZhTw).toBeUndefined();

    // 5. Verify zero class-option statsZh lines retain raw PoE 2 [Key|Display] markup or "该装备" prefix
    for (const node of Object.values(tree.nodes)) {
      if (!node.classOptions) continue;
      for (const opt of Object.values(node.classOptions)) {
        for (const line of opt.statsZh ?? []) {
          expect(line).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
          expect(line).not.toContain('该装备');
        }
      }
    }
  });
});

describe('explicit PoE 2 1.0 class-option locales', () => {
  it('projects all 89 nodes with their complete native CN/TW names and stats', () => {
    const payload = loadJson<CompactTreePayload>('poe2-tree-1_0.json');
    const tree = hydrateCompactTree(payload);
    const options = payload.nodes.filter(node => node.co);
    expect(options).toHaveLength(89);
    for (const node of options) {
      for (const [cls, option] of Object.entries(node.co!)) {
        const projected = resolvePassiveNodeForClass(tree.nodes[node.id]!, 'poe2', cls, cls);
        expect(projected.name, node.id + ':' + cls).toEqual({ en: option.en, zh: option.zh, zhTw: option.zhTw });
        expect(projected.statsZh).toEqual(option.sz);
        expect(projected.statsZhTw).toEqual(option.szTw);
        for (const localized of [projected.name.zh, projected.name.zhTw, ...projected.statsZh!, ...projected.statsZhTw!]) {
          expect(localized, node.id + ':' + cls).toMatch(/[\u3400-\u9fff]/);
          expect(localized, node.id + ':' + cls).not.toMatch(/[A-Za-z]|@\d|\[[^\]]*\|/);
          expect(localized, node.id + ':' + cls).not.toMatch(/该装备|該裝備/);
        }
        expect(projected.statsZh).toHaveLength(projected.stats.length);
        expect(projected.statsZhTw).toHaveLength(projected.stats.length);
      }
    }
    for (const [id, cls] of [[2455, 'Duelist'], [11037, 'Duelist'], [7344, 'Shadow'], [63064, 'Shadow']] as const) {
      const node = resolvePassiveNodeForClass(tree.nodes[id]!, 'poe2', cls);
      expect(node.name.zh, String(id)).toBe(payload.nodes.find(n => n.id === id)!.co![cls]!.zh);
      expect(node.name.zh).not.toBe(node.name.en);
    }
  });

  it('keeps explicit class-option locales ahead of legacy shadow metadata', () => {
    const payload = loadJson<CompactTreePayload>('poe2-tree-0_5.json');
    const primary = payload.nodes.find(n => n.co)!;
    const [cls, option] = Object.entries(primary.co!)[0]!;
    option.zh = '原生名称';
    option.zhTw = '原生名稱';
    option.sz = option.st.map(() => '原生属性');
    option.szTw = option.st.map(() => '原生屬性');
    const tree = hydrateCompactTree(payload);
    const projected = resolvePassiveNodeForClass(tree.nodes[primary.id]!, 'poe2', cls, cls);
    expect(projected.name.zh).toBe('原生名称');
    expect(projected.name.zhTw).toBe('原生名稱');
    expect(projected.statsZh).toEqual(option.sz);
    expect(projected.statsZhTw).toEqual(option.szTw);
  });

  it('sanitizes mislabeled local-equipment CN prefixes on explicit global class-option stats', () => {
    const payload = loadJson<CompactTreePayload>('poe2-tree-1_0.json');
    const druidNode = payload.nodes.find(n => n.id === 5777)!;
    druidNode.co!.Druid!.sz = ['该装备的护甲提高 16%', '该装备的闪避值提高 15%'];
    druidNode.co!.Druid!.st = ['16% increased Armour', '15% increased Evasion Rating'];
    const tree = hydrateCompactTree(payload);
    const projected = resolvePassiveNodeForClass(tree.nodes[5777]!, 'poe2', 'Druid');
    expect(projected.statsZh).toEqual(['护甲提高 16%', '闪避值提高 15%']);
  });
});
