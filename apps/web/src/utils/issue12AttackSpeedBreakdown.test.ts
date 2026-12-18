import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import {
  createSamplePoe1Build,
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerTreeData,
  registerUniques,
  resolveTreeFileFromManifest,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type CompactUniquesPayload,
  type DataManifest,
} from '@webpob/data';
import {
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownSource,
} from './breakdownSourceLabel';

const DATA_DIR = path.resolve(import.meta.dirname, '../../public/data');

beforeAll(() => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'manifest.json'), 'utf8'),
  ) as DataManifest;
  const load = <T,>(file: string): T =>
    JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as T;
  const p1 = manifest.games.poe1;
  if (p1.gems) registerGemsData('poe1', load<CompactGemsPayload>(p1.gems));
  if (p1.bases) registerBaseItems(load<CompactBaseItemsPayload>(p1.bases));
  if (p1.uniques) registerUniques(load<CompactUniquesPayload>(p1.uniques));
  if (p1.clusters) registerClusterNotables(load<CompactClusterNotablesPayload>(p1.clusters));
  const treeFile = resolveTreeFileFromManifest(manifest, 'poe1', '3_30');
  if (treeFile) registerTreeData(hydrateCompactTree(load<CompactTreePayload>(treeFile)));
  const p2 = manifest.games.poe2;
  if (p2.gems) registerGemsData('poe2', load<CompactGemsPayload>(p2.gems));
});

describe('Issue #12 Attack Speed & Action Speed breakdown source localization', () => {
  const bootsItem: Item = {
    id: 'b1',
    name: 'Item',
    baseName: 'Phantom Boots',
    rarity: 'RARE',
    slotType: 'Boots',
    quality: 20,
    implicits: ['6% increased Action Speed'],
    explicits: [],
  };
  const build: Build = {
    ...createSamplePoe1Build(),
    items: { b1: bootsItem },
    equipped: { Boots: 'b1' },
  };
  const ctx = { build };

  it('localizes Weapon Base APS, Skill Base Attack Speed, Action Speed provenance, and Floor/Cap cleanly in zh-CN / zh-TW / en', () => {
    expect(localizeBreakdownSource('Weapon Base APS', 'zh-CN', 'poe1', ctx)).toBe('武器基础攻速');
    expect(localizeBreakdownSource('Weapon Base APS', 'zh-TW', 'poe1', ctx)).toBe('武器基礎攻速');
    expect(localizeBreakdownSource('Weapon Base APS', 'en', 'poe1', ctx)).toBe('Weapon Base APS');

    expect(localizeBreakdownSource('Dual Wield Base APS', 'zh-CN', 'poe1', ctx)).toBe('双持武器基础攻速');
    expect(localizeBreakdownSource('Fixed Skill Base APS', 'zh-CN', 'poe1', ctx)).toBe('技能固定基础攻速');
    expect(localizeBreakdownSource('Trap Base Throw Rate', 'zh-CN', 'poe1', ctx)).toBe('陷阱基础投掷速度');
    expect(localizeBreakdownSource('Mine Base Throw Rate', 'zh-CN', 'poe1', ctx)).toBe('地雷基础投掷速度');

    const tsZh = localizeBreakdownSource('Skill Base Attack Speed: Tornado Shot', 'zh-CN', 'poe1', ctx);
    expect(tsZh).toBe('技能攻击速度效用: 龙卷射击');
    const tsTw = localizeBreakdownSource('Skill Base Attack Speed: Tornado Shot', 'zh-TW', 'poe1', ctx);
    expect(tsTw).toBe('技能攻擊速度效用: 龍捲射擊');

    const poe2RoaZh = localizeBreakdownSource('Skill Base Attack Speed: Rain of Arrows', 'zh-CN', 'poe2', ctx);
    expect(poe2RoaZh).toContain('技能攻击速度效用:');
    expect(poe2RoaZh).not.toMatch(/Skill Base Attack Speed/);

    const bootsActZh = localizeBreakdownSource('Item (Boots): Item [Implicit] (Action Speed)', 'zh-CN', 'poe1', ctx);
    expect(bootsActZh).toContain('装备 (鞋子)');
    expect(bootsActZh).toContain('[基底]');
    expect(bootsActZh).toContain('（行动速度）');
    expect(bootsActZh).not.toMatch(/Action Speed|Implicit|Boots/);

    expect(localizeBreakdownSource('Tailwind (Action Speed)', 'zh-CN', 'poe1', ctx)).toBe('顺风（行动速度）');
    expect(localizeBreakdownSource('Tailwind (Action Speed)', 'zh-TW', 'poe1', ctx)).toBe('順風（行動速度）');
    expect(localizeBreakdownSource('Action Speed Total', 'zh-CN', 'poe1', ctx)).toBe('行动速度总计');
    expect(localizeBreakdownSource('Action Speed Total', 'zh-TW', 'poe1', ctx)).toBe('行動速度總計');
    expect(localizeBreakdownSource('Totem Action Speed Total', 'zh-CN', 'poe1', ctx)).toBe('图腾行动速度总计');
    expect(localizeBreakdownSource('Totem Action Speed Total', 'zh-TW', 'poe1', ctx)).toBe('圖騰行動速度總計');
    expect(localizeBreakdownSource('Action Speed Floor', 'zh-CN', 'poe1', ctx)).toBe('行动速度下限');
    expect(localizeBreakdownSource('Action Speed Cap', 'zh-TW', 'poe1', ctx)).toBe('行動速度上限');
    expect(localizeBreakdownSource('Action Speed Frozen', 'zh-CN', 'poe1', ctx)).toBe('行动速度归零');
    expect(localizeBreakdownSource('Action Speed Frozen', 'zh-TW', 'poe1', ctx)).toBe('行動速度歸零');

    // Real engine Action Speed / Shrine / Tailwind Effect / Cadence labels in both zh-CN and zh-TW
    expect(localizeBreakdownSource('Temporal Chains on Self (Action Speed)', 'zh-CN', 'poe1', ctx)).toBe(
      '自身时空锁链（行动速度）',
    );
    expect(localizeBreakdownSource('Temporal Chains on Self (Action Speed)', 'zh-TW', 'poe1', ctx)).toBe(
      '自身時空鎖鏈（行動速度）',
    );
    expect(localizeBreakdownSource('Temporal Chains Cap', 'zh-CN', 'poe1', ctx)).toBe('时空锁链上限');
    expect(localizeBreakdownSource('Temporal Chains Cap', 'zh-TW', 'poe1', ctx)).toBe('時空鎖鏈上限');
    expect(localizeBreakdownSource('Acceleration Shrine (Action Speed)', 'zh-CN', 'poe1', ctx)).toBe(
      '加速神殿（行动速度）',
    );
    expect(localizeBreakdownSource('Acceleration Shrine (Action Speed)', 'zh-TW', 'poe1', ctx)).toBe(
      '加速神殿（行動速度）',
    );
    expect(localizeBreakdownSource('Lesser Acceleration Shrine (Action Speed)', 'zh-CN', 'poe1', ctx)).toBe(
      '次级加速神殿（行动速度）',
    );
    expect(localizeBreakdownSource('Lesser Acceleration Shrine (Action Speed)', 'zh-TW', 'poe1', ctx)).toBe(
      '次級加速神殿（行動速度）',
    );
    const twEffZh = localizeBreakdownSource('Item (Boots): Item (Tailwind Effect) (Action Speed)', 'zh-CN', 'poe1', ctx);
    expect(twEffZh).toContain('（顺风效果）（行动速度）');
    expect(twEffZh).not.toMatch(/Tailwind Effect|Action Speed|Boots/);
    const twEffTw = localizeBreakdownSource('Item (Boots): Item (Tailwind Effect) (Action Speed)', 'zh-TW', 'poe1', ctx);
    expect(twEffTw).toContain('（順風效果）（行動速度）');
    expect(twEffTw).not.toMatch(/Tailwind Effect|Action Speed|Boots/);

    expect(localizeBreakdownSource('Mine Throw Count (5 Mines)', 'zh-CN', 'poe1', ctx)).toBe('地雷单次投掷（5 颗）');
    expect(localizeBreakdownSource('Mine Throw Count (5 Mines)', 'zh-TW', 'poe1', ctx)).toBe('地雷單次投擲（5 顆）');
    expect(localizeBreakdownSource('Hollow Form Clones (×3)', 'zh-CN', 'poe2', ctx)).toBe('虚空魅影分身（×3）');
    expect(localizeBreakdownSource('Hollow Form Clones (×3)', 'zh-TW', 'poe2', ctx)).toBe('空無型態分身（×3）');
    expect(localizeBreakdownSource('Hollow Form Channel Base', 'zh-CN', 'poe2', ctx)).toBe('虚空魅影引导基础速率');
    expect(localizeBreakdownSource('Hollow Form Channel Base', 'zh-TW', 'poe2', ctx)).toBe('空無型態引導基礎速率');
    expect(localizeBreakdownSource('Cooldown Cap', 'zh-CN', 'poe1', ctx)).toBe('冷却上限');
    expect(localizeBreakdownSource('Cooldown Cap', 'zh-TW', 'poe1', ctx)).toBe('冷卻上限');
    expect(localizeBreakdownSource('Instant Skill', 'zh-CN', 'poe1', ctx)).toBe('瞬发技能');
    expect(localizeBreakdownSource('Zero Crossbow Bolts', 'zh-TW', 'poe2', ctx)).toBe('十字弓彈藥為 0');
    expect(localizeBreakdownSource('Weapon Local Attack Speed', 'zh-CN', 'poe2', ctx)).toBe('武器本地攻击速度');
    expect(localizeBreakdownSource('Weapon Local Attack Speed', 'zh-TW', 'poe2', ctx)).toBe('武器本地攻擊速度');
    expect(localizeBreakdownSource('Custom Mod (Base Time)', 'zh-CN', 'poe1', ctx)).toBe('自定义词缀（基础时间）');
    expect(localizeBreakdownSource('Custom Mod (Main Hand)', 'zh-CN', 'poe1', ctx)).toBe('自定义词缀（主手）');
    expect(localizeBreakdownSource('Custom Mod (Off Hand)', 'zh-TW', 'poe1', ctx)).toBe('自訂詞綴（副手）');
    const cocZh = localizeBreakdownSource('Trigger Rate: Cast on Critical Strike', 'zh-CN', 'poe1', ctx);
    expect(cocZh).toContain('触发频率:');
    expect(cocZh).not.toMatch(/Trigger Rate|Cast on Critical Strike/);
    const cwcZh = localizeBreakdownSource('Trigger Rate: Cast while Channelling', 'zh-CN', 'poe1', ctx);
    expect(cwcZh).toContain('触发频率:');
    expect(cwcZh).not.toMatch(/Trigger Rate|Cast while Channelling/);
    const ssZh = localizeBreakdownSource('Trigger Rate: Spellslinger', 'zh-CN', 'poe1', ctx);
    expect(ssZh).toContain('触发频率:');
    expect(ssZh).not.toMatch(/Trigger Rate|Spellslinger/);
    expect(localizeBreakdownSource('Trigger Rate: Mjölner', 'zh-CN', 'poe1', ctx)).toBe('触发频率: 雷锤');
    expect(localizeBreakdownSource('Trigger Rate: Mjölner', 'zh-TW', 'poe1', ctx)).toBe('觸發頻率: 雷錘');
    expect(localizeBreakdownSource("Trigger Rate: Cospri's Malice", 'zh-CN', 'poe1', ctx)).toBe(
      '触发频率: 卡斯普里的怨恨',
    );
    expect(localizeBreakdownSource('Speed Multiplier Reduced to 0%', 'zh-CN', 'poe1', ctx)).toBe('速度倍率归零');
    expect(localizeBreakdownSource('Speed Multiplier Reduced to 0%', 'zh-TW', 'poe1', ctx)).toBe('速度倍率歸零');
  });

  it('classifies speed provenance categories and extracts impact sort weights accurately', () => {
    expect(classifyBreakdownSourceCategory('Weapon Base APS')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Dual Wield Base APS')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Skill Base Attack Speed: Tornado Shot')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Fixed Skill Base APS')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Trap Base Throw Rate')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Mine Throw Count (5 Mines)')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Hollow Form Clones (×3)')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Trigger Rate: Cast when Stunned')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Item (Boots): Item [Implicit] (Action Speed)')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Tailwind (Action Speed)')).toBe('config');

    expect(extractBreakdownSortValue({ type: 'BASE', value: '×80% (→1.76 /s)' })).toBe(20);
    expect(extractBreakdownSortValue({ type: 'BASE', value: '×300% (→4.50 /s)' })).toBe(200);
    expect(extractBreakdownSortValue({ type: 'BASE', value: '2.20 /s' })).toBe(2.2);
  });
});
