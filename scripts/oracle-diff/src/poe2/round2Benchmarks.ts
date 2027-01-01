import { readFileSync } from 'node:fs';
import type { CompactTreePayload } from '@webpob/data';

export interface Reconnection {
  pathTo: number[];
  remote?: number[];
  removeNode?: number;
  metric: string;
  rationale?: string;
}

const tree: CompactTreePayload = JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'));
const nodes = new Map(tree.nodes.map(n => [n.id, n]));

function route(start: number, target: number) {
  const queue = [[start]];
  const seen = new Set([start]);
  for (const path of queue) {
    const last = path.at(-1)!;
    if (last === target) return path;
    for (const id of nodes.get(last)!.adj) {
      const n = nodes.get(id);
      if (!n || seen.has(id) || n.asc || n.uc || n.k === 'S' || n.k === 'M') continue;
      seen.add(id);
      queue.push([...path, id]);
    }
  }
  throw new Error('Disconnected benchmark target ' + target);
}

// Only reviewed synthetic cases use these paths. Preserve the original
// ascendancy allocations and the deliberately unlinked, jewel-granted points.
export function reconnect(xml: string, recipe: Reconnection) {
  const start = tree.classStartNodeIds[xml.match(/className="([^"]+)"/)![1]!]!;
  const original = xml.match(/ nodes="([^"]+)"/)![1]!.split(',').map(Number);
  const retained = original.filter(id => nodes.get(id)?.asc);
  const paths = recipe.pathTo.flatMap(target => route(start, target));
  const allocation = new Set([start, ...retained, ...paths, ...recipe.remote ?? []]);
  let result = xml.replace(/ nodes="[^"]+"/, ` nodes="${[...allocation]}"`);
  if (recipe.pathTo.includes(47055)) result = result.replace('Socket nodeId="7960"', 'Socket nodeId="47055"');
  if (recipe.removeNode === 36728) result = result.replace(/\+45% to (Fire|Cold|Lightning) Resistance/g, '+65% to $1 Resistance');
  if (recipe.removeNode === 64601) result = result.replaceAll('Spark', 'IceStrike').replace('nameSpec="IceStrike"', 'nameSpec="Ice Strike"');
  return result
    .replace('SkillGemSkeletalWarrior"', 'SkillGemSkeletalWarriorWeaponSkill" variantId="SkeletalWarrior"')
    .replace('Gems/SkillGemAscendancyDemonForm"', 'Gem/SkillGemAscendancyDemonForm" variantId="DemonForm"');
}

export const beastId = 'poe2_1_0_spirit_companion_ancestral_bond';

export function beastCompanionBenchmark(legacy: string, campaign: string) {
  return {
    id: beastId, game: 'poe2' as const,
    title: 'PoE 2 1.0 — Diretusk Boar and two Ancestral Bond totems',
    xml: legacy.replace('treeVersion="0_5"', 'treeVersion="1_0"')
      .replace('nodes="54447"', `nodes="54447,${campaign}"`)
      .replaceAll('Metadata/Monsters/LeagueAbyss/Lightless/Cocoon3Spectre', 'Metadata/Monsters/GoreCharger/GoreCharger')
      .replace('Lightless Abomination', 'Diretusk Boar'),
  };
}
