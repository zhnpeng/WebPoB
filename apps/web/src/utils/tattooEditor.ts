import type { Build, PassiveNode } from '@webpob/core';
import { localizeStatLine } from '@webpob/i18n';

export type PassiveNodeOverride = NonNullable<Build['tree']['nodeOverrides']>[number];
export interface TattooOption extends PassiveNodeOverride {
  name: string;
  zh: string;
  zhTw: string;
  target: 'Strength' | 'Dexterity' | 'Intelligence' | 'mastery';
}

/** Canonical PoB stat text from upstream src/Data/TattooPassives.lua is retained for runtime evaluation and XML export. */
export const tattooOptions: TattooOption[] = [
  { name: 'Tattoo of the Rongokurai Warrior', zh: '隆格库莱战士纹身', zhTw: '隆格庫萊戰士紋身', target: 'Strength', stats: ['6% increased Armour'] },
  { name: 'Tattoo of the Kitava Warrior', zh: '奇塔弗战士纹身', zhTw: '奇塔弗戰士紋身', target: 'Strength', stats: ['5% increased Physical Damage'] },
  { name: 'Tattoo of the Ramako Scout', zh: '雷默科斥候纹身', zhTw: '雷默科斥候紋身', target: 'Dexterity', stats: ['6% increased Evasion Rating'] },
  { name: 'Tattoo of the Ramako Shaman', zh: '雷默科萨满纹身', zhTw: '雷默科薩滿紋身', target: 'Dexterity', stats: ['+2% chance to Suppress Spell Damage'] },
  { name: 'Tattoo of the Hinekora Warrior', zh: '希娜蔻拉战士纹身', zhTw: '希娜蔻拉戰士紋身', target: 'Intelligence', stats: ['3% increased maximum Energy Shield'] },
  { name: 'Tattoo of the Hinekora Storyteller', zh: '希娜蔻拉说书人纹身', zhTw: '希娜蔻拉說書人紋身', target: 'Intelligence', stats: ['+3% to Chaos Resistance'] },
  { name: 'Runegraft of the Fortress', zh: '堡垒符文嫁接', zhTw: '堡壘符文嫁接', target: 'mastery', stats: ['10% reduced Attributes', '40% increased Defences', 'Limited to 1 Runegraft of the Fortress'] },
  { name: 'Runegraft of Gemcraft', zh: '宝石工艺符文嫁接', zhTw: '寶石工藝符文嫁接', target: 'mastery', stats: ['+1 to Level of all non-Exceptional Support Gems', 'Limited to 1 Runegraft of Gemcraft'] },
];

export function tattooNodeTarget(node: PassiveNode): TattooOption['target'] | null {
  if (node.kind === 'mastery') return 'mastery';
  if (node.kind !== 'small' || node.stats.length !== 1) return null;
  return node.stats[0]!.match(/^\+10 to (Strength|Dexterity|Intelligence)$/)?.[1] as TattooOption['target'] ?? null;
}

export function eligibleTattooNodes(build: Build, nodes: Record<number, PassiveNode>): PassiveNode[] {
  if (build.game !== 'poe1') return [];
  return build.tree.allocatedNodeIds.map(id => nodes[id]).filter((node): node is PassiveNode => Boolean(node && tattooNodeTarget(node)));
}

export function withPassiveNodeOverride(build: Build, nodeId: number, override: PassiveNodeOverride | null): Build {
  if (build.game !== 'poe1' || !build.tree.allocatedNodeIds.includes(nodeId)) return build;
  if (override?.name?.startsWith('Runegraft ') && Object.entries(build.tree.nodeOverrides ?? {}).some(([id, existing]) => Number(id) !== nodeId && existing.name === override.name && build.tree.allocatedNodeIds.includes(Number(id)))) return build;
  const nodeOverrides = { ...build.tree.nodeOverrides };
  if (override) nodeOverrides[nodeId] = { name: override.name, stats: [...override.stats] };
  else delete nodeOverrides[nodeId];
  return { ...build, tree: { ...build.tree, nodeOverrides } };
}

export function overrideLabel(override: PassiveNodeOverride, locale: string): string {
  const option = tattooOptions.find(option => option.name === override.name);
  return option ? locale === 'en' ? option.name : locale === 'zh-TW' ? option.zhTw : option.zh : override.name ?? '';
}

const tattooStatLabels: Record<string, [string, string]> = {
  '6% increased Armour': ['护甲提高 6%', '增加 6% 護甲'],
  '5% increased Physical Damage': ['物理伤害提高 5%', '增加 5% 物理傷害'],
  '6% increased Evasion Rating': ['闪避值提高 6%', '增加 6% 閃避值'],
  '+2% chance to Suppress Spell Damage': ['法术伤害压制率 +2%', '+2% 法術傷害壓抑機率'],
  '3% increased maximum Energy Shield': ['最大能量护盾提高 3%', '增加 3% 最大能量護盾'],
  '+3% to Chaos Resistance': ['混沌抗性 +3%', '+3% 混沌抗性'],
  '10% reduced Attributes': ['属性降低 10%', '減少 10% 屬性'],
  '40% increased Defences': ['防御提高 40%', '增加 40% 防禦'],
  '+1 to Level of all non-Exceptional Support Gems': ['所有非卓越辅助宝石等级 +1', '所有非卓越輔助寶石等級 +1'],
};

export function overrideStatLabel(stat: string, locale: 'en' | 'zh-CN' | 'zh-TW'): string {
  if (locale === 'en') return stat;
  const limited = stat.match(/^Limited to 1 (Runegraft .+)$/);
  if (limited) return locale === 'zh-TW' ? `限定 1 個${overrideLabel({ name: limited[1], stats: [] }, locale)}` : `限用 1 个${overrideLabel({ name: limited[1], stats: [] }, locale)}`;
  return tattooStatLabels[stat]?.[locale === 'zh-TW' ? 1 : 0] ?? localizeStatLine(stat, locale);
}
