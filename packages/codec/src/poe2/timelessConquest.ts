import { getWeaponSetNodeIds, isVariantActiveForItem, type Build, type Item, type PassiveTreeData, type TreeSpec, type WeaponSetId } from '@webpob/core';
import { getTimelessJewelData } from '@webpob/data';
import { matchPoe2TimelessNotable, normalizeStatLineToPoe2En, poe2PassiveStatSignature } from '@webpob/i18n';

type Overrides = NonNullable<TreeSpec['nodeOverrides']>;

const BUILTIN_POE2_CONQUEROR_KEYSTONE_NAMES = new Set([
  'black scythe training', '黑镰的训练', '黑暗血鐮訓練',
  'circular teachings', '循证的训诫', '循環教義', '循环教诲',
  'knightly tenets', '骑士信条', '騎士信條',
  'sacrifice of flesh', '血肉牺牲', '血肉獻祭', '血肉献祭',
  'sacrifice of loyalty', '忠诚牺牲', '忠誠獻祭', '忠诚献祭',
  'sacrifice of mind', '心智牺牲', '心靈獻祭', '心智献祭',
  'sacrifice of blood', '鲜血牺牲', '鮮血獻祭', '鲜血献祭',
  'sacrifice of sight', '视觉牺牲', '遠目獻祭', '视野献祭', '視野獻祭',
]);

const BUILTIN_POE2_CONQUEROR_KEYSTONE_SIGNATURES = new Set([
  poe2PassiveStatSignature(['Gain no inherent bonus from Strength', '1% increased Energy Shield per 2 Strength']),
  poe2PassiveStatSignature(['Strength provides no inherent bonus to Maximum Life', '1% increased maximum Energy Shield per 2 Strength']),
  poe2PassiveStatSignature(['Gain no inherent bonus from Dexterity', '1% increased Armour per 2 Dexterity']),
  poe2PassiveStatSignature(['Gain no inherent bonus from Intelligence', '1% increased Evasion Rating per 2 Intelligence']),
  poe2PassiveStatSignature(['When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds']),
  poe2PassiveStatSignature(['You deal 1% more Damage per 2 total Power of your Undead Minions', 'Undead Minions have 25% less maximum Life']),
  poe2PassiveStatSignature(['Mana Recovery from Regeneration Overflows maximum Mana', '50% less Mana Regeneration Rate']),
  poe2PassiveStatSignature(['Regenerate 1 Life per second per 16 Life spent in the past 4 seconds', '20% more Life Cost of Skills']),
  poe2PassiveStatSignature(['Projectiles do one of the following at random:', 'Fork an additional time', 'Chain an additional time', 'Chain from Terrain an additional time', 'Cannot collide with targets']),
  poe2PassiveStatSignature(['Projectiles do one of the following at random: Fork an additional time, Chain an additional time, Chain from Terrain an additional time, Cannot collide with targets']),
]);

export function isPoe2ConquerorKeystoneEcho(
  name: string | undefined,
  lines: readonly string[],
  dataset = getTimelessJewelData('poe2'),
): boolean {
  const cleanName = name?.trim().toLowerCase() ?? '';
  if (cleanName && BUILTIN_POE2_CONQUEROR_KEYSTONE_NAMES.has(cleanName)) return true;
  const signature = poe2PassiveStatSignature(lines);
  if (signature && BUILTIN_POE2_CONQUEROR_KEYSTONE_SIGNATURES.has(signature)) return true;
  const keystones = dataset?.conquerorKeystones;
  return Array.isArray(keystones) && keystones.some(row =>
    (cleanName && [row?.name, row?.nameZh, row?.nameZhTw].some(n => n?.trim().toLowerCase() === cleanName)) ||
    (signature && Array.isArray(row?.stats) && poe2PassiveStatSignature(row.stats) === signature),
  );
}

export function activePoe2Allocations(build: Build, weaponSet: WeaponSetId = build.activeWeaponSet): Set<number> {
  const spec = build.tree;
  const exclusive = new Set([...spec.weaponSet1NodeIds, ...spec.weaponSet2NodeIds, ...(spec.weaponSet3NodeIds ?? [])]);
  return new Set([
    ...spec.allocatedNodeIds.filter(id => !exclusive.has(id)),
    ...getWeaponSetNodeIds(spec, weaponSet),
  ]);
}

// The codec cannot depend on calc. Traverse shared paths separately so that a
// socket on a shared branch cannot rely on a weapon-set-only connection.
function reachableFromStart(tree: PassiveTreeData, start: number | undefined, allocated: Set<number>) {
  if (start === undefined || !allocated.has(start)) return allocated;
  const reachable = new Set([start]);
  for (const id of reachable) {
    for (const next of tree.nodes[id]?.adjacent ?? []) {
      if (allocated.has(next)) reachable.add(next);
    }
  }
  return reachable;
}

function jewelLines(jewel: Item) {
  const variant = jewel.variant ?? jewel.selectedVariant;
  return [jewel.rawText ?? '', ...jewel.implicits, ...jewel.explicits]
    .flatMap(text => text.split(/\r?\n/))
    .filter(line => variant === undefined || isVariantActiveForItem(line, variant))
    .map(line => normalizeStatLineToPoe2En(line.replace(/\{[^}]+\}/g, '').trim(), { target: 'import' }));
}

function parseOwner(lines: string[], id: number) {
  // Structured lines follow raw text and take precedence over stale item text.
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const kalguur = line.match(/Remembrancing (\d+) songworthy deeds by the line of (Vorana|Medved|Olroth)\b/i);
    const match = kalguur ??
      line.match(/Glorifying the defilement of (\d+) souls in tribute to (Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)\b/i) ??
      line.match(/Honouring (\d+) souls desecrated in the name of (Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)\b/i);
    if (!match || !(Number(match[1]) > 0)) continue;
    const jewelType = kalguur ? 'Heroic Tragedy' : 'Undying Hate';
    const conqueror = match[2]!.charAt(0).toUpperCase() + match[2]!.slice(1).toLowerCase();
    return { jewelType, conqueredBy: [jewelType, conqueror, Number(match[1]), id].join(':') };
  }
}

function activeConquest(
  build: Build,
  tree: PassiveTreeData,
  allocated: Set<number>,
  weaponSet: WeaponSetId = build.activeWeaponSet,
) {
  if (!build.tree.socketedJewels) return;
  const start = tree.classStartNodeIds[build.classId];
  const weaponNodes = new Set(getWeaponSetNodeIds(build.tree, weaponSet));
  const shared = new Set([...allocated].filter(id => !weaponNodes.has(id)));
  const sharedReachable = reachableFromStart(tree, start, shared);
  const reachable = weaponNodes.size
    ? reachableFromStart(tree, start, new Set([...sharedReachable, ...weaponNodes]))
    : sharedReachable;
  // Numeric socket keys enumerate in ascending order. Only the first Historic is active.
  for (const [key, itemId] of Object.entries(build.tree.socketedJewels)) {
    const id = Number(key);
    const socket = tree.nodes[id];
    const jewel = build.items[itemId];
    if (!jewel || socket?.kind !== 'jewel' || !reachable.has(id)) continue;
    const lines = jewelLines(jewel);
    const owner = parseOwner(lines, id);
    if (!owner) {
      if (lines.some(line => /^(?:(?:Limited to|[仅僅]限)\s*[:：]\s*1\s*)?(?:Historic|历史|歷史|史实|史實)$/i.test(line)) ||
          (jewel.rarity === 'UNIQUE' && /^(?:Timeless Jewel|永恒珠宝|永恆珠寶)$/i.test(jewel.baseName))) return;
      continue;
    }
    const radius = /^0_/.test(tree.version) ? 1800 : 1260;
    const grants = new Set<string>();
    for (const line of lines) {
      const grant = line.match(/^Conquered (?:Notable )?Passive Skills(?: in Radius)? also grant\s+(.+)$/i);
      if (grant) grants.add(poe2PassiveStatSignature([grant[1]!]));
    }
    return {
      ...owner, grants,
      covers(nodeId: number) {
        const node = tree.nodes[nodeId];
        return node?.kind === 'notable' && !node.ascendancyId &&
          Math.hypot(node.x - socket.x, node.y - socket.y) <= radius;
      },
    };
  }
}

export function exportablePoe2Overrides(build: Build, tree: PassiveTreeData, allocated: Set<number>): Overrides {
  if (!build.tree.nodeOverrides) return {};
  const active = activeConquest(build, tree, allocated);
  const data = getTimelessJewelData('poe2');
  return Object.fromEntries(Object.entries(build.tree.nodeOverrides).filter(([id, override]) => {
    const owner = override.conqueredBy?.trim();
    if (owner) return active?.covers(Number(id)) && owner.toLowerCase() === active.conqueredBy.toLowerCase();
    const matched = matchPoe2TimelessNotable(override, data);
    return !matched || (active?.covers(Number(id)) && matched.jewelType === active.jewelType);
  }));
}

export function importedPoe2Overrides(
  build: Build,
  tree: PassiveTreeData,
  candidates: Overrides,
  options?: { preserveUnownedCustom?: boolean },
): Overrides {
  const data = getTimelessJewelData('poe2');
  const setConquests = ([1, 2, 3] as const).map(ws => {
    const alloc = activePoe2Allocations(build, ws);
    return { ws, alloc, conquest: activeConquest(build, tree, alloc, ws) };
  });
  const resolveUnambiguousOwner = (id: number, prelimJewelType?: string) => {
    const coveringAllocated = setConquests
      .filter(entry => entry.alloc.has(id) && entry.conquest?.covers(id))
      .map(entry => entry.conquest!);
    let covering = coveringAllocated.length > 0
      ? coveringAllocated
      : setConquests.filter(entry => entry.conquest?.covers(id)).map(entry => entry.conquest!);
    if (prelimJewelType) {
      const byFamily = covering.filter(c => c.jewelType === prelimJewelType);
      if (byFamily.length > 0) covering = byFamily;
    }
    const uniqueByOwner = new Map<string, (typeof covering)[number]>();
    for (const c of covering) {
      const k = c.conqueredBy.toLowerCase();
      if (!uniqueByOwner.has(k)) uniqueByOwner.set(k, c);
    }
    return uniqueByOwner.size === 1 ? [...uniqueByOwner.values()][0] : undefined;
  };
  const isVanillaNotableEcho = (node: PassiveTreeData['nodes'][number], name: string | undefined, stats: readonly string[]) => {
    if (poe2PassiveStatSignature(stats) === poe2PassiveStatSignature(node.stats)) return true;
    const nativeLines = new Set(
      [...node.stats, ...(node.statsZh ?? []), ...(node.statsZhTw ?? [])]
        .flatMap(s => s.split(/\r?\n/))
        .map(s => poe2PassiveStatSignature([s]))
        .filter(Boolean),
    );
    const cleanName = name?.trim().toLowerCase() ?? '';
    const matchesNativeName = !cleanName ||
      [node.name.en, node.name.zh, node.name.zhTw].some(n => n?.trim().toLowerCase() === cleanName);
    return matchesNativeName && nativeLines.size > 0 &&
      stats.every(line => nativeLines.has(poe2PassiveStatSignature([line])));
  };
  const result: Overrides = {};
  for (const [key, candidate] of Object.entries(candidates)) {
    const id = Number(key);
    const node = tree.nodes[id];
    if (node?.kind !== 'notable' || node.ascendancyId) continue;
    const prelimMatched = matchPoe2TimelessNotable({ name: candidate.name, stats: candidate.stats }, data);
    const owner = resolveUnambiguousOwner(id, prelimMatched?.jewelType);
    const unique = new Map<string, string>();
    for (const line of candidate.stats) {
      const signature = poe2PassiveStatSignature([line]);
      if (owner?.grants.has(signature) || (owner?.jewelType === 'Undying Hate' && /^\+[35] to tribute$/.test(signature))) continue;
      unique.set(signature, line);
    }
    const stats = [...unique.values()];
    if (!stats.length) continue;
    const matched = matchPoe2TimelessNotable({ name: candidate.name, stats }, data);
    const vanillaEcho = isVanillaNotableEcho(node, candidate.name, stats);
    if (!matched) {
      if (vanillaEcho) continue;
      if (!owner) {
        if (!options?.preserveUnownedCustom) continue;
        const customStats = stats.filter(line => !/^\+[35] to Tribute$/i.test(line));
        if (!customStats.length) continue;
        result[id] = { ...(candidate.name ? { name: candidate.name } : {}), stats: customStats };
        continue;
      }
    }
    const name = matched?.en || candidate.name;
    result[id] = {
      ...(name ? { name } : {}), stats,
      ...(owner && (!matched || matched.jewelType === owner.jewelType) ? { conqueredBy: owner.conqueredBy } : {}),
    };
  }
  return result;
}
