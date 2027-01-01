import { reconnect, type Reconnection } from './round2Benchmarks.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const pinnedPoe2Commit = '1c42e596f2306aa6a456bae393bdf51070f0472b';
export const campaignNodes = '9654,14354,17386,34570,46213,48343,49123,49308,55625';

interface Promotion {
  reconnect?: Reconnection;
  id: string;
  effect: string;
  actor: 'player' | 'minion';
  statSet: number;
  xmlSha256: string;
}

const ledger = JSON.parse(readFileSync(new URL('../../../../fixtures/oracle/poe2-0_5-contracts.json', import.meta.url), 'utf8'));
export const historicalIds = new Set<string>(ledger.contracts.map((row: { id: string }) => row.id));
export const promotions = new Map<string, Promotion>(ledger.promotions.map((p: Promotion) => [p.id, p]));

// Only audited synthetic benchmarks get campaign rewards. Never migrate user saves.
export function migrateBenchmarkXml(id: string, xml: string): string {
  const target = promotions.get(id);
  if (!target) return xml;
  if (createHash('sha256').update(xml).digest('hex') !== target.xmlSha256) {
    throw new Error(`Historical benchmark changed: ${id}`);
  }
  if (target.reconnect) xml = reconnect(xml, target.reconnect);
  return xml.replace(/<Spec\b[^>]*>/, spec => {
    const migrated = spec.replace('treeVersion="0_5"', 'treeVersion="1_0"')
      .replace(/nodes="([^"]*)"/, (_, nodes: string) => {
        const unique = new Set([...nodes.split(','), ...campaignNodes.split(',')].filter(Boolean));
        return `nodes="${[...unique].join(',')}"`;
      });
    return xml.includes('className="Huntress"') ? migrated.replace('classInternalId="4"', 'classInternalId="8"') : migrated;
  });
}

// Append to the standard runner in the same Lua chunk so checks observe the
// exact main skill and offence actor used to serialize the numeric output.
export const probe = `
local effect = env.player.mainSkill.activeEffect
local nodes = {}
for id in pairs(build.spec.allocNodes) do nodes[#nodes + 1] = id end
table.sort(nodes)
origPrint("__POE2_TARGET__", build.spec.treeVersion, effect.grantedEffect.id, effect.statSet.index,
  offOut == out.Minion and "minion" or "player", table.concat(nodes, ","), out.ManaPerSecondCost, out.BlockEffect, skill.activeEffect.grantedEffect.id, out.Tribute)
`;

export function verifyTarget(id: string, xml: string, stdout: string, output: {
  Life: number; CombinedDPS: number; Speed: number; ManaCost: number;
}) {
  const expected = promotions.get(id);
  const line = stdout.split('\n').find(s => s.startsWith('__POE2_TARGET__\t'));
  const [, version, effect, part, actor, allocated, rate, block, action, tribute] = line?.trim().split('\t') ?? [];
  const expectedPart = expected?.effect === 'SiegeBallistaProjectilePlayer' ? 1 : expected?.statSet;
  if (!expected || version !== '1_0' || effect !== expected.effect ||
      Number(part) !== expectedPart || actor !== expected.actor) {
    throw new Error(`Wrong tree, effect, stat set or actor for ${id}: ${line}`);
  }
  if (!xml.includes('treeVersion="1_0"')) throw new Error(`Wrong input tree for ${id}`);
  const actual = new Set(allocated?.split(','));
  const nodes = xml.match(/<Spec\b[^>]*\bnodes="([^"]+)"/)?.[1]?.split(',');
  if (!nodes?.length || nodes.some(n => !actual.has(n))) throw new Error(`Missing allocation for ${id}`);
  if (expected.reconnect && actual.size !== new Set(nodes).size) throw new Error(`Unexpected allocation for ${id}`);
  if (effect === 'DemonFormPlayer') {
    if (output.ManaCost !== 65 || output.CombinedDPS !== 0 || !(output.Speed > 0)) throw new Error('Inactive Demon Form');
    return {};
  }
  if (effect === 'SummonSkeletalWarriorsPlayer' && expected.reconnect && action !== 'MinionMeleeStep') {
    throw new Error('Unexpected Skeletal Warrior action');
  }
  const utility = ['IncineratePlayer', 'BarragePlayer', 'BoneOfferingPlayer'].includes(effect);
  if (!(output.Life > 0) || !(utility ? output.Speed > 0 : output.CombinedDPS > 0)) {
    throw new Error(`No active signal for ${id}`);
  }
  if (expected.reconnect?.pathTo.includes(47055)) {
    if (!(Number(tribute) > 0)) throw new Error('Missing Tribute');
    return { Tribute: Number(tribute) };
  }
  if (effect === 'ResonatingShieldPlayer') {
    if (output.ManaCost !== 0 || !(Number(rate) > 0)) throw new Error(`Missing sustained cost for ${id}`);
    return { ManaPerSecondCost: Number(rate) };
  }
  if (id === 'poe2_asc_warbringer_turtle_charm_block') {
    if (Number(block) !== 85) throw new Error(`Missing blocked hit mitigation for ${id}`);
    return { BlockEffect: Number(block) };
  }
  return {};
}

// Replace only the requested rows. Keep untouched bytes, including metadata,
// indentation and line endings, even if they differ from JSON.stringify.
export function replaceTargetRows(raw: string, updates: ReadonlyMap<string, { id: string }>): string {
  const seen = new Set<string>();
  const result = raw.replace(/^    \{\r?\n[\s\S]*?^    \}/gm, row => {
    const { id } = JSON.parse(row);
    const update = updates.get(id);
    if (!update) return row;
    if (seen.has(id) || update.id !== id) throw new Error(`Invalid target: ${id}`);
    seen.add(id);
    return JSON.stringify(update, null, 2).replace(/^/gm, '    ');
  });
  if (seen.size !== updates.size) throw new Error('Missing snapshot target');
  return result;
}
