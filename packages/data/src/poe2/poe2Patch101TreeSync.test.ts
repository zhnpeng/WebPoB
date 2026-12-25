import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findShortestPathToNode,
  hydrateCompactTree,
  type CompactTreePayload,
  type LocaleOverlayPack,
} from '../index.js';

const readPublic = <T>(rel: string): T =>
  JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${rel}`, import.meta.url), 'utf8')) as T;

const payload = readPublic<CompactTreePayload>('poe2-tree-1_0.json');
const tree = hydrateCompactTree(payload);
const twPack = readPublic<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
const twScope = twPack.treeOverlays!['1_0']!;
const sprites = readPublic<{
  activeIcons: Record<string, unknown>;
  inactiveIcons: Record<string, unknown>;
  nodeIcons: Record<string, string>;
}>('sprites/poe2-tree-sprites.json');
const anoints = readPublic<Record<string, [string, string, string]>>('poe2-anoint-recipes.json');

describe('PoE 2 1.0.1 passive skill tree sync contract', () => {
  it('adds all 15 new 1.0.1 nodes across Harmony of Elements, Infinite Incantation, and Prospero’s Pact with symmetric edges and sprites', () => {
    const addedIds = [
      // Harmony of Elements cluster (connected to 47168)
      16395, 49751, 8618, 39696, 59154,
      // Infinite Incantation cluster (connected to 57710)
      64037, 26821, 52548, 54612,
      // Prospero's Pact cluster (connected to 722)
      9609, 55540, 22031, 36499, 21486, 39192,
    ];

    expect(payload.nodes).toHaveLength(5029);

    for (const id of addedIds) {
      const node = tree.nodes[id];
      expect(node, `node ${id}`).toBeDefined();
      expect(node!.name.en).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
      expect(node!.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(twScope.nodes[String(id)]).toMatch(/[\u4e00-\u9fff]/);
      expect(node!.stats.length).toBeGreaterThan(0);
      expect(node!.statsZh).toHaveLength(node!.stats.length);
      expect(twScope.nodeStats[String(id)]).toHaveLength(node!.stats.length);
      for (const line of [...(node!.statsZh ?? []), ...(twScope.nodeStats[String(id)] ?? [])]) {
        expect(line, `node ${id}`).not.toMatch(/[A-Za-z]{3}|\[[^\]]+\]|<[^>]+>/);
      }
      for (const adjId of node!.adjacent) {
        expect(tree.nodes[adjId]?.adjacent, `symmetric ${id} <-> ${adjId}`).toContain(id);
      }
      const iconId = sprites.nodeIcons[String(id)];
      expect(iconId, `sprite for ${id}`).toBeDefined();
      expect(sprites.activeIcons[iconId!]).toBeDefined();
      expect(sprites.inactiveIcons[iconId!]).toBeDefined();
    }

    // Verify cluster attachment points and pathfinding reachability
    expect(tree.nodes[47168]!.adjacent).toContain(59154);
    expect(findShortestPathToNode(tree, new Set([47168]), 16395)).toEqual([59154, 49751, 16395]);

    expect(tree.nodes[57710]!.adjacent).toContain(26821);
    expect(findShortestPathToNode(tree, new Set([57710]), 64037)).toEqual([26821, 52548, 64037]);

    expect(tree.nodes[722]!.adjacent).toContain(39192);
    const prosperoPath = findShortestPathToNode(tree, new Set([722]), 9609);
    expect(prosperoPath).toHaveLength(4);
    expect(prosperoPath[0]).toBe(39192);
    expect(prosperoPath[3]).toBe(9609);
    expect(tree.nodes[39192]!.adjacent).toEqual(expect.arrayContaining([722, 55540, 21486]));
    expect(tree.nodes[9609]!.adjacent).toEqual(expect.arrayContaining([22031, 36499]));

    // Verify orbit-2 group radius geometry matches computed positions
    for (const id of [16395, 49751, 8618, 39696, 59154, 9609, 55540, 22031, 36499, 21486, 39192]) {
      const node = tree.nodes[id]!;
      const group = tree.groups![node.group!]!;
      expect(group).toBeDefined();
      expect(node.orbit).toBe(2);
      expect(node.orbitRadius).toBe(164);
      expect(Math.abs(Math.hypot(node.x - group.x, node.y - group.y) - 164)).toBeLessThanOrEqual(1);
    }

    // Verify official 1.0.1 anoint recipes
    expect(anoints['9609']).toEqual(['LiquidDisgust', 'LiquidDisgust', 'DilutedLiquidGuilt']);
    expect(anoints['16395']).toEqual(['LiquidDespair', 'DilutedLiquidGuilt', 'LiquidParanoia']);
    expect(anoints['64037']).toEqual(['LiquidDespair', 'DilutedLiquidIre', 'DilutedLiquidGuilt']);
  });

  it('merges Stormweaver Shaper of Winter (18849) into centered Shaper of Storms (39640) and preserves 0_5 sprite fallback', () => {
    expect(tree.nodes[18849]).toBeUndefined();
    expect(twScope.nodes['18849']).toBeUndefined();
    expect(twScope.nodeStats['18849']).toBeUndefined();
    // Historical 0_5 tree still references 18849 sprite art
    expect(sprites.nodeIcons['18849']).toBeDefined();

    const shaper = tree.nodes[39640]!;
    expect(payload.nodes.find((n) => n.id === 39640)?.a).toBe(0);
    expect(shaper).toMatchObject({
      ascendancyId: 'Stormweaver',
      x: 0,
      y: -16342,
      orbit: 5,
      stats: [
        'All Damage from Hits Contributes to Shock Chance',
        'All Damage from Hits Contributes to Chill Magnitude',
      ],
    });
    expect(shaper.adjacent).toEqual(expect.arrayContaining([7998, 29398]));
    expect(tree.nodes[29398]!.adjacent).toContain(39640);
    expect(tree.nodes[29398]!.adjacent).not.toContain(18849);
    // Reachable from BOTH Shock branch and Chill branch
    expect(findShortestPathToNode(tree, new Set([40721, 49759, 2857, 7998]), 39640)).toEqual([39640]);
    expect(findShortestPathToNode(tree, new Set([40721, 13673, 61985, 29398]), 39640)).toEqual([39640]);
  });

  it('connects Empowering Infusions (8782) to Jewel Socket (13511) and updates Lord of the Squall (27779) position and group center', () => {
    expect(tree.nodes[8782]!.adjacent).toContain(13511);
    expect(tree.nodes[13511]!.adjacent).toContain(8782);
    expect(tree.nodes[27779]).toMatchObject({ x: 271, y: -10174, group: 1057, orbit: 0 });
    expect(tree.groups![1057]).toEqual({ x: 271, y: -10174 });
  });

  it('reflects all 1.0.1 passive balance & wording updates across EN, ZH-CN, and ZH-TW', () => {
    expect(tree.nodes[27417]).toMatchObject({
      name: { en: 'Explosives Expert', zh: '爆破专家' },
      stats: ['15% reduced Trap Detonation Time', '40% increased Critical Damage Bonus with Traps'],
    });
    expect(twScope.nodes['27417']).toBe('爆破專家');
    expect(tree.nodes[64037]!.name).toMatchObject({ en: 'Infinite Incantation', zh: '无尽咏唱' });
    expect(twScope.nodes['64037']).toBe('無盡咒語');
    expect(tree.nodes[16395]!.name).toMatchObject({ en: 'Harmony of Elements', zh: '元素调和' });
    expect(twScope.nodes['16395']).toBe('元素和諧');

    expect(tree.nodes[33964]).toMatchObject({
      name: { en: 'Trap Detonation Time', zh: '陷阱引爆时间' },
      stats: ['10% reduced Trap Detonation Time'],
    });
    expect(tree.nodes[64295]!.name.en).toBe('Trap Detonation Time');

    expect(tree.nodes[35324]!.stats).toEqual([
      'Ignites you inflict deal Damage 15% faster',
      '+1 to Level of all Fire Skills',
    ]);
    expect(tree.nodes[54911]!.stats).toEqual([
      '80% increased Flammability Magnitude',
      'Enemies Ignited by you have -15% to Fire Resistance',
    ]);
    expect(tree.nodes[19125]!.stats).toEqual([
      '25% increased Spell Damage',
      '25% increased Mana Cost Efficiency while on Low Mana',
    ]);
    expect(tree.nodes[11366]!.stats).toContain('Gain 10% of Damage as Extra Fire Damage');
    expect(tree.nodes[43250]!.stats[0]).toContain('+2% to Maximum Resistances');
    expect(tree.nodes[24655]!.stats).toContain('15% increased Fire Damage');
    expect(tree.nodes[18086]!.stats).toContain('15% increased Cold Damage');
    expect(tree.nodes[61338]!.stats).toContain('15% increased Lightning Damage');
    expect(tree.nodes[62963]!.stats).toContain('5% reduced Movement Speed Penalty from using Fire Skills while moving');
    expect(tree.nodes[48699]!.stats).toContain('5% reduced Movement Speed Penalty from using Cold Skills while moving');
    expect(tree.nodes[13515]!.stats).toContain('5% reduced Movement Speed Penalty from using Lightning Skills while moving');
    expect(tree.nodes[52548]!.name).toMatchObject({ en: 'Echoed Spell Area of Effect', zh: '回响法术的效果范围' });
    expect(tree.nodes[27417]!.statsZh).toEqual(['陷阱引爆时间降低 15%', '陷阱的暴击伤害加成提高 40%']);
    expect(tree.nodes[33964]!.statsZh).toEqual(['陷阱引爆时间降低 10%']);
    expect(tree.nodes[64295]!.statsZh).toEqual(['陷阱引爆时间降低 10%']);
    expect(tree.nodes[55540]!.statsZh).toEqual(['陷阱冷却回复速度加快 10%']);
    expect(tree.nodes[22031]!.statsZh).toEqual(['陷阱冷却回复速度加快 10%']);
    expect(tree.nodes[32905]!.stats[0]).toContain('Very Large Radius');
    expect(tree.nodes[32905]!.statsZh).toEqual(['位于已配置的基石天赋极大范围内的非基石天赋，无需与天赋树相连即可配置']);
    expect(twScope.nodeStats['32905']?.[0]).toContain('非常大型範圍');
    expect(tree.nodes[15622]!.stats[3]).toContain('no base Reservation');
    expect(tree.nodes[15622]!.statsZh).toEqual([
      '你潜入了卡古兰人的锻造厂，带着符文锻造的秘密归来：',
      '• 已装备的胸甲每有 5 点护甲和闪避，符文结界上限 +1',
      '• 已装备的胸甲每有 5 点能量护盾，符文结界上限 +2',
      '• 所选技能的符文结界消耗效能提高 100%，且无基础保留',
    ]);
    expect(twScope.nodeStats['15622']?.[3]).toContain('基礎保留');
    expect(tree.nodes[15622]!.variantEffects).toHaveLength(4);
    for (const variant of tree.nodes[15622]!.variantEffects!) {
      expect(variant.stats.some((l) => l.includes('no base Reservation')), `variant ${variant.id} en`).toBe(true);
      expect(variant.stats.some((l) => /no Reservation/.test(l)), `variant ${variant.id} stale en`).toBe(false);
      expect(variant.statsZh?.some((l) => l.includes('且无基础保留')), `variant ${variant.id} zh`).toBe(true);
      expect(variant.statsZh?.some((l) => /符文守护|不产生基础保留/.test(l)), `variant ${variant.id} stale zh`).toBe(false);
      expect(variant.statsZhTw?.some((l) => l.includes('且不產生基礎保留')), `variant ${variant.id} tw`).toBe(true);
    }
    expect(tree.nodes[9609]!.statsZh?.[0]).toContain('因打破潜行状态而触发的陷阱会根据触发顺序为其触发的技能提供加成：');
    expect(twScope.nodeStats['9609']?.[0]).not.toContain('的的');
  });

  it('aligns PoE 2 1.0.1 official CN descriptions in poe2-gems.json and poe2-item-mods.json', () => {
    const { gems } = readPublic<{ gems: Array<{ id: string; descZh?: string; stZh?: string[] }> }>('poe2-gems.json');
    const byGem = new Map(gems.map((g) => [g.id, g]));
    expect(byGem.get('poe2_toxicresiduesupport')).toMatchObject({
      descZh: '辅助产生剧毒云雾的技能，使你或友军发射的投射物穿过云雾时附上毒素涂层。附有涂层的投射物会在击中时施加中毒。',
      stZh: ['投射物穿过被辅助技能生成的毒云后，会在击中时使目标中毒，强度总增 15%'],
    });
    expect(byGem.get('poe2_scatteredfragmentssupport')?.descZh).toBe(
      '辅助产生碎片的技能，使这些碎片以变化更大的角度和速度射出，散布到更广的范围。',
    );
    expect(byGem.get('poe2_multitrapsupport')?.descZh).toBe(
      '辅助陷阱技能，使其可额外投掷陷阱，但可储存的冷却使用次数减少 1 次。若因此失去所有冷却使用次数，该技能可能无法使用。',
    );
    expect(byGem.get('poe2_worldcutter')?.stZh?.[1]).toBe('额外每层使伤害总增 150%');

    const { mods } = readPublic<{ mods: Array<{ id: string; sz?: string[] }> }>('poe2-item-mods.json');
    const byMod = new Map(mods.map((m) => [m.id, m]));
    expect(byMod.get('EssenceVampireCorruptedBloodWithEmpoweredSpells1')?.sz).toEqual([
      '强化的法术在击中时施加等同于所造成伤害 (20-30)% 的腐化之血',
    ]);
    expect(byMod.get('EssenceVampireCorruptedBloodWithCriticalHits1')?.sz).toEqual([
      '使用此武器造成暴击会在击中时施加等同于所造成伤害 (21-27)% 的腐化之血',
    ]);
    expect(byMod.get('ConquerorsShieldFociAdditionalTotem1')?.sz).toEqual(['+1 召唤图腾数量上限']);
    expect(byMod.get('ConquerorsShieldMaxBlock1')?.sz).toEqual(['+(2-4)% 格挡几率上限']);
    expect(byMod.get('ConquerorsShieldFociReducedCritDamageTaken1')?.sz).toEqual([
      '对你的击中的暴击伤害加成降低 (75-100)%',
    ]);
    expect(byMod.get('PuppetMasterChance1')?.sz).toEqual([
      '使用命令技能时，有 (20-35)% 的溢出几率获得一层傀儡大师',
    ]);
    expect(byMod.get('PuppetMasterChance2')?.sz).toEqual([
      '使用命令技能时，有 (36-50)% 的溢出几率获得一层傀儡大师',
    ]);
  });
});
