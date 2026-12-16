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

  it('aligns PoE 2 1.0 class-switchable starting nodes (co), multi-choice ascendancy options (ve), small nodes, and PoE 1 / 0.5 trees with official CN names', () => {
    const tree10 = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-1_0.json'));
    const coChecks: Array<[number, string, string, string]> = [
      [56910, 'Duelist', 'Untouchable', '不可触及'],
      [41210, 'Duelist', 'Armed to the Teeth', '全副武装'],
      [44605, 'Duelist', 'Guts and Glory', '虎胆龙威'],
      [44836, 'Duelist', 'Effortless Grace', '天生优雅'],
      [11037, 'Duelist', 'Combatant', '好斗分子'],
      [14572, 'Duelist', 'Block and Parry Debuff Magnitude', '格挡和招架减益状态强度'],
      [48198, 'Shadow', 'Shadewalk', '暗影阔步'],
      [34233, 'Shadow', 'Careful Planning', '精巧设计'],
      [36479, 'Shadow', 'Weak Points', '薄弱之处'],
      [32683, 'Shadow', 'Paralysed in Fear', '恐惧麻痹'],
      [49220, 'Shadow', 'Nimble Hands', '灵巧之手'],
      [19104, 'Huntress', 'Reflex Action', '条件反射'],
      [28992, 'Huntress', 'Primal Instinct', '原始本能'],
      [42781, 'Huntress', 'Stalk and Leap', '匿踪突袭'],
      [44527, 'Huntress', 'Attuned with Nature', '自然协同'],
      [6898, 'Druid', 'Guardian of the Wilds', '荒野守卫者'],
      [64299, 'Druid', 'Harbinger of Disaster', '灾厄预兆'],
      [36602, 'Druid', 'Skill Speed while Shapeshifted', '变形时技能速度'],
      [3823, 'Witch', 'Power of the Dead', '亡者之力'],
      [51184, 'Witch', 'Raw Destruction', '纯粹破坏'],
      [2877, 'Abyssal Lich', 'Unwilling Offering', '不甘奉献'],
      [23352, 'Abyssal Lich', 'Rupture the Flesh', '撕裂血肉'],
    ];
    for (const [id, cls, expectedEn, expectedZh] of coChecks) {
      const opt = tree10.nodes[id]?.classOptions?.[cls];
      expect(opt?.name, `co ${id}:${cls}`).toBe(expectedEn);
      expect(opt?.nameZh, `co ${id}:${cls}`).toBe(expectedZh);
    }

    const veChecks: Array<[number, string, string]> = [
      [635, 'Forge of the Molten One', '熔岩者的锻炉'],
      [635, 'Conduit of the Stormy Seas', '怒海导体'],
      [3781, 'Weaving Fire', '火焰编织'],
      [3781, 'Weaving Cold', '冰霜编织'],
      [3781, 'Weaving Lightning', '闪电编织'],
      [11312, 'Veil of Night', '夜幕'],
      [11312, 'Elusive Shade', '无踪幽影'],
      [18158, 'Surrender to Beidat', '臣服贝达特'],
      [18158, 'Surrender to Ghorr', '臣服咕尔'],
      [18158, "Surrender to K'Tash", '臣服科塔席'],
      [30726, 'Pit Fighter', '角斗士'],
      [30726, 'Slumborn Cunning', '陋巷机谋'],
      [57008, 'Bait and Switch', '诱敌反击'],
    ];
    for (const [id, en, expectedZh] of veChecks) {
      const eff = tree10.nodes[id]?.variantEffects?.find((v) => v.name.en === en);
      expect(eff?.name.zh, `ve ${id}:${en}`).toBe(expectedZh);
    }

    // Verified 1.0 top-level ascendancy/notable/small updates + stat description skill-name parity
    expect(tree10.nodes[36863]?.name.zh).toBe('不甘奉献');
    expect(tree10.nodes[390]?.name.zh).toBe('撕裂血肉');
    expect(tree10.nodes[51850]?.name.zh).toBe('叛者之道');
    expect(tree10.nodes[4948]?.name.zh).toBe('护甲粉碎');
    expect(tree10.nodes[2508]?.name.zh).toBe('生命吸纳');
    expect(tree10.nodes[8107]?.name.zh).toBe('荣耀生成');
    expect(tree10.nodes[1226]?.statsZh).toContain('赋予技能：替罪羔羊');
    expect(tree10.nodes[2349]?.statsZh?.join('\n')).toContain('怒海导体');
    expect(tree10.nodes[5252]?.statsZh?.join('\n')).toContain('怒海导体');
    expect(tree10.nodes[635]?.variantEffects?.find((v) => v.name.en === 'Forge of the Molten One')?.statsZh?.[0]).toBe('赋予技能：熔岩者的锻炉');
    // Verified PoE 2 1.0 passive tree, support gem, base item, and unique CN alignments
    expect(tree10.nodes[32979]?.name.zh).toBe('刀剑宗师');
    expect(tree10.nodes[8509]?.name.zh).toBe('你受到的暴击伤害加成');
    expect(tree10.nodes[59061]?.name.zh).toBe('你受到的暴击伤害加成');
    expect(tree10.nodes[11871]?.name.zh).toBe('对致盲目标的伤害');
    expect(tree10.nodes[37519]?.name.zh).toBe('移动速度和你受到的减速效果');
    expect(tree10.nodes[40377]?.name.zh).toBe('护甲对元素伤害生效和能量护盾');

    const poe2Gems = loadJson<{ gems: Array<{ id: string; en: string; zh: string }> }>('poe2-gems.json').gems;
    const gemById = new Map(poe2Gems.map((g) => [g.id, g]));
    for (const [id, expectedZh] of [
      ['poe2_armourbreaksupport', '护甲粉碎'],
      ['poe2_bountysupport', '丰饶'],
      ['poe2_freshclipsupport', '新装箭匣'],
      ['poe2_jaggedgroundsupport', '崎岖之地'],
      ['poe2_novaprojectilessupport', '新星投射物'],
      ['poe2_pinsupport', '定身'],
      ['poe2_practicalmagicsupport', '实用魔法'],
      ['poe2_profanitysupport', '亵渎'],
      ['poe2_projectileaccelerationsupport', '投射物加速'],
      ['poe2_remnantpotencysupport', '残片效能'],
      ['poe2_upheavalsupport', '剧变'],
      ['poe2_imminentdoomsupport', '末日迫近'],
    ] as const) {
      expect(gemById.get(id)?.zh, `gem ${id}`).toBe(expectedZh);
    }

    const poe2Bases = loadJson<{ bases: Record<string, { zh: string }> }>('poe2-bases.json').bases;
    expect(poe2Bases['Phantom Kris']?.zh).toBe('幻影匕首');
    expect(poe2Bases['Robust Crossbow']?.zh).toBe('强固战弩');

    const poe2Uniques = loadJson<{ uniques: Array<{ en: string; zh: string }> }>('poe2-uniques.json').uniques;
    const uniqueByEn = new Map(poe2Uniques.map((u) => [u.en, u]));
    for (const [en, expectedZh] of [
      ["Death's Harp", '冥使之弦'],
      ['Amor Mandragora', '爱神曼陀罗'],
      ['Fury of the King', '君王之怒'],
      ["Hysseg's Claw", '西赛格之爪'],
      ['Spiteful Floret', '怨毒之花'],
      ['Surge of the Tide', '奔涌潮汐'],
    ] as const) {
      expect(uniqueByEn.get(en)?.zh, `unique ${en}`).toBe(expectedZh);
    }

    // PoE 2 0.5 & PoE 1 3.30 official CN alignments
    const tree05 = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-0_5.json'));
    expect(tree05.nodes[13289]?.name.zh).toBe('凯拉里硬币');
    expect(tree05.nodes[48583]?.name.zh).toBe('生命偷取，偷取时护甲和闪避');
    expect(tree05.nodes[58783]?.name.zh).toBe('生命偷取，偷取时护甲和闪避');
    const treeP1 = hydrateCompactTree(loadJson<CompactTreePayload>('poe1-tree-3_30.json'));
    expect(treeP1.nodes[12128]?.name.zh).toBe('苦寒之霜');
    expect(treeP1.nodes[24229]?.name.zh).toBe('长杖暴击率');
    expect(treeP1.nodes[54279]?.name.zh).toBe('元素伤害和抗性');
    expect(treeP1.nodes[5018]?.name.zh).toBe('法术中毒几率');
    expect(Object.values(treeP1.nodes).filter((n) => n.name.en === 'Impale Chance').every((n) => n.name.zh === '穿刺几率')).toBe(true);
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
  it('marks all same-coordinate class-option shadow nodes across PoE 2 0_1–1_0 with zero visible coordinate overlaps and keeps PoE 1 untouched', () => {
    const expectedPoe2Shadows: Array<[string, number]> = [
      ['poe2-tree-0_1.json', 20],
      ['poe2-tree-0_2.json', 38],
      ['poe2-tree-0_3.json', 61],
      ['poe2-tree-0_4.json', 72],
      ['poe2-tree-0_5.json', 72],
      ['poe2-tree-1_0.json', 13],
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
    expect(abyssal2516.name.zhTw).toBe('庫勒馬克的管家');
    // The legacy option has one stat; the 1.0 overlay has two and must not replace it.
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
  it('projects all 102 nodes with their complete native CN/TW names and stats', () => {
    const payload = loadJson<CompactTreePayload>('poe2-tree-1_0.json');
    const tree = hydrateCompactTree(payload);
    const options = payload.nodes.filter(node => node.co);
    expect(options).toHaveLength(102);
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

describe('PoE 2 1.0 Abyssal Lich replacements', () => {
  const replacements = [
    [2516, 11705, 'Steward of Kulemak'],
    [2877, 36863, 'Unwilling Offering'],
    [2995, 12474, 'Energy Shield if Consumed Power Charge'],
    [8611, 28740, 'Curse Area'],
    [20772, 15028, 'Minion Duration'],
    [23352, 390, 'Rupture the Flesh'],
    [26085, 41162, 'Umbral Well'],
    [33141, 30732, 'Life'],
    [36696, 31398, 'Life'],
    [39241, 59609, 'Energy Shield'],
    [51142, 15373, 'Minion Reservation Efficiency'],
    [58751, 35941, 'Energy Shield'],
    [62797, 11965, 'Curse Area'],
  ] as const;

  it('links every replacement to its primary without adding graph edges or replacing the six shared nodes', () => {
    const tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-1_0.json'));
    const primaries = Object.values(tree.nodes).filter(node => node.classOptions?.['Abyssal Lich']);
    expect(primaries.map(node => node.id).sort((a, b) => a - b)).toEqual(replacements.map(([id]) => id));
    for (const [primaryId, shadowId, name] of replacements) {
      const primary = tree.nodes[primaryId]!;
      const shadow = tree.nodes[shadowId]!;
      expect(primary.ascendancyId, String(primaryId)).toBe('Lich');
      expect(primary.classOptions!['Abyssal Lich']!.shadowNodeId, String(primaryId)).toBe(shadowId);
      expect(shadow, String(shadowId)).toMatchObject({
        isClassOptionShadow: true,
        shadowOfNodeId: primaryId,
        ascendancyId: 'Abyssal Lich',
        name: { en: name },
        x: primary.x,
        y: primary.y,
        kind: primary.kind,
        adjacent: [],
      });
      expect(resolveCanonicalPassiveNodeId(tree, shadowId)).toBe(primaryId);
      expect(Object.values(tree.nodes).some(node => node.adjacent.includes(shadowId)), String(shadowId)).toBe(false);
      const resolved = resolvePassiveNodeForClass(primary, 'poe2', 'Witch', 'Abyssal Lich');
      expect(resolved.name.en, String(primaryId)).toBe(name);
      expect(resolved.stats).toEqual(shadow.stats);
      expect(resolved.statsZh).toEqual(shadow.statsZh);
    }
    for (const id of [59, 17788, 23710, 28431, 33570, 58932]) {
      const node = tree.nodes[id]!;
      expect(node.classOptions?.['Abyssal Lich'], String(id)).toBeUndefined();
      expect(resolvePassiveNodeForClass(node, 'poe2', 'Witch', 'Abyssal Lich')).toBe(node);
    }
  });

  it.each([
    {
      id: 2516,
      lich: 'Price of Power',
      name: { en: 'Steward of Kulemak', zh: '库勒马克的管家', zhTw: '庫勒馬克的管家' },
      stats: [
        'Damaging Spells consume a Power Charge if able to trigger Abyssal Apparition',
        'Grants Skill: Abyssal Apparition',
      ],
      statsZh: ['伤害性法术可以消耗一个暴击球，使其触发深渊幻象', '赋予技能：深渊幻象'],
      statsZhTw: ['傷害性法術可以消耗一顆暴擊球，以觸發深淵幻象', '賦予技能：深淵幻象'],
    },
    {
      id: 26085,
      lich: 'Necromantic Conduit',
      name: { en: 'Umbral Well', zh: '幽影之井', zhTw: '幽影之井' },
      stats: ['Skeletal Minions you would create instead grant you Umbral Souls for each Minion you would have created'],
      statsZh: ['你本该创造的每个魔侍召唤生物改为每个召唤生物为你提供一层黑影灵魂'],
      statsZhTw: ['你原本會創造的每個骷髏召喚物，改為賦予你一層黑影靈魂'],
    },
    {
      id: 51142,
      lich: 'Mana',
      name: { en: 'Minion Reservation Efficiency', zh: '召唤生物保留效能', zhTw: '召喚物保留效用' },
      stats: ['6% increased Reservation Efficiency of Minion Skills'],
      statsZh: ['召唤生物技能的保留效能提高 6%'],
      statsZhTw: ['增加6%召喚物技能的保留效用'],
    },
  ])('resolves $id in all three locales while preserving regular Lich', ({ id, lich, ...expected }) => {
    const tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-1_0.json'));
    const primary = tree.nodes[id]!;
    expect(resolvePassiveNodeForClass(primary, 'poe2', 'Witch', 'Abyssal Lich')).toMatchObject(expected);
    const regular = resolvePassiveNodeForClass(primary, 'poe2', 'Witch', 'Lich');
    expect(regular).toBe(primary);
    expect(regular.name.en).toBe(lich);
  });

  it('applies complete Traditional Chinese overlays to all 13 options and shadows', () => {
    const tree = hydrateCompactTree(loadJson<CompactTreePayload>('poe2-tree-1_0.json'));
    const overlay = loadJson<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    registerLocaleOverlay('poe2', 'zh-TW', overlay);
    // Clear the native option locales to prove the overlay itself supplies them.
    for (const [primaryId] of replacements) {
      const option = tree.nodes[primaryId]!.classOptions!['Abyssal Lich']!;
      delete option.nameZhTw;
      delete option.statsZhTw;
    }
    applyLocaleOverlayToTree(tree);
    for (const [primaryId, shadowId] of replacements) {
      const key = String(shadowId);
      const resolved = resolvePassiveNodeForClass(tree.nodes[primaryId]!, 'poe2', 'Witch', 'Abyssal Lich');
      expect(resolved.name.zhTw, key).toBe(overlay.nodes[key]);
      expect(resolved.statsZhTw, key).toEqual(overlay.nodeStats[key]);
      expect(tree.nodes[shadowId]!.name.zhTw, key).toBe(resolved.name.zhTw);
      expect(tree.nodes[shadowId]!.statsZhTw, key).toEqual(resolved.statsZhTw);
      expect(resolved.statsZhTw, key).toHaveLength(resolved.stats.length);
      for (const localized of [resolved.name.zhTw!, ...resolved.statsZhTw!]) {
        expect(localized, key).toMatch(/[\u3400-\u9fff]/);
        expect(localized, key).not.toMatch(/[A-Za-z]|@\d|[\[\]{}|<>]/);
        expect(localized, key).not.toMatch(/[赋术伤触发渊愿献护诅围唤续时敌击层灵]/);
      }
    }
  });
});
