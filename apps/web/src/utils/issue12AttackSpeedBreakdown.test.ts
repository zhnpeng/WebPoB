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
    expect(localizeBreakdownSource('Action Speed Floor', 'zh-CN', 'poe1', ctx)).toBe('行动速度下限');
    expect(localizeBreakdownSource('Action Speed Cap', 'zh-TW', 'poe1', ctx)).toBe('行動速度上限');
  });

  it('classifies speed provenance categories and extracts impact sort weights accurately', () => {
    expect(classifyBreakdownSourceCategory('Weapon Base APS')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Dual Wield Base APS')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Skill Base Attack Speed: Tornado Shot')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Fixed Skill Base APS')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Trap Base Throw Rate')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Item (Boots): Item [Implicit] (Action Speed)')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Tailwind (Action Speed)')).toBe('config');

    expect(extractBreakdownSortValue({ type: 'BASE', value: '×80% (→1.76 /s)' })).toBe(20);
    expect(extractBreakdownSortValue({ type: 'BASE', value: '×300% (→4.50 /s)' })).toBe(200);
    expect(extractBreakdownSortValue({ type: 'BASE', value: '2.20 /s' })).toBe(2.2);
  });
});
