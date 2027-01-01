/** Run with pnpm tsx scripts/oracle-diff/src/passiveProbe.ts --concurrency 2 --write
 * Games run serially. Without --write the CLI just reports the scorecard.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { GameId, PassiveTreeData } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { hydrateCompactTree, registerTreeData, registerGemsData, registerBaseItems, POE1_BLOODLINE_ASCENDANCIES,
  type CompactTreePayload, type CompactTreeNode } from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { registerOracleWorkerData } from '../../../packages/calc/src/oracleTestFixtures.js';
import { resolveActiveTreeNodes } from '../../../packages/calc/src/setupTreeCollection.js';
import { collectAllocatedAnointNodes } from '../../../packages/calc/src/jewelAndTreeSetup.js';
import { buildProbeXml, upstreamPaths } from './matrixScan.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = path.join(root, 'apps/web/public/data');
const lua = path.join(root, 'scripts/oracle-diff/lua');
export const baselineFile = path.join(root, 'fixtures/oracle/passive-probes-baseline.json');
export const versions = { poe1: '3_30', poe2: '1_0' } as const;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const read = (file: string) => JSON.parse(readFileSync(path.join(data, file), 'utf8'));
const treeFile = (game: GameId) => `${game}-tree-${versions[game]}.json`;
const campaign = [9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625];

function carrier(node: CompactTreeNode) {
  const text = node.st?.join(' ') ?? '';
  if (/can't deal Damage with Skills yourself/.test(text)) return 'spell';
  if (/Low Life/i.test(text)) return 'lowLife';
  if (/Reservation|Spirit\b|Aura Skills/i.test(text)) return 'reservation';
  if (/Minion|Companion/i.test(text)) return 'minion';
  if (/Totem/i.test(text)) return 'totem';
  if (/Dual Wield/i.test(text)) return 'dual';
  if (/\bBows?\b|Arrow/i.test(text)) return 'bow';
  if (/Two.Hand|Slam|Fissure/i.test(text)) return 'twoHand';
  if (/Block|holding a Shield|equipped Shield/i.test(text)) return 'shield';
  if (/Ignite|Burning|Ailment|Damage over Time|Poison/i.test(text)) return 'ailment';
  if (/Spell|Cast Speed|Critical/i.test(text)) return 'spell';
  if (/Attack|Melee|Strike|Bleed|Accuracy/i.test(text)) return 'attack';
  return 'defence';
}

// Multi-source BFS uses the compact adjacency order as the stable tie-break.
// Never route an ordinary allocation through another class, mastery or gated branch.
function paths(nodes: Map<number, CompactTreeNode>, roots: number[], asc?: string, oracle = false) {
  const result = new Map(roots.map(id => [id, [id]]));
  const queue = [...roots];
  for (const id of queue) {
    for (const next of nodes.get(id)!.adj) {
      const n = nodes.get(next);
      if (!n || result.has(next) || n.k === 'S' || n.k === 'M' || n.asc !== asc) continue;
      if (!asc && n.uc?.asc && !(oracle && n.uc.asc === 'Oracle')) continue;
      result.set(next, [...result.get(id)!, next]);
      // A convergence node must never be used to reach its own prerequisites.
      if (n.uc && n.uc.n.length > 1) continue;
      queue.push(next);
    }
  }
  return result;
}

// A free or gated node can require several neighbouring branches, including
// ones reached later in BFS. Keep those allocations identical in both arms.
function withRequirements(nodes: Map<number, CompactTreeNode>, routes: Map<number, number[]>, id: number) {
  const route = routes.get(id);
  if (!route) return;
  const allocated = new Set<number>();
  for (const key of route) {
    const node = nodes.get(key)!;
    if (node.uc && !node.uc.asc && !node.vr) {
      for (const prerequisite of node.uc.n) {
        const branch = routes.get(prerequisite);
        if (!branch || branch.includes(id)) return;
        for (const n of branch) allocated.add(n);
      }
    }
    allocated.add(key);
  }
  return [...allocated];
}

// Explicit choices with an observable effect on the short-range Spark carrier.
const sparkChoices = new Map([[18158, 60556], [42416, 41875], [60287, 37397]]);

export function plan(game: GameId) {
  const raw: CompactTreePayload = read(treeFile(game));
  const nodes = new Map(raw.nodes.map(node => [node.id, node]));
  const starts = raw.nodes.filter(n => n.k === 'S');
  const ordinary = paths(nodes, starts.map(n => n.id));
  const single = game === 'poe2' ? starts.map(n => paths(nodes, [n.id])) : [];
  const oracle = game === 'poe2' ? paths(nodes, [raw.classStartNodeIds.Druid!], undefined, true) : undefined;
  const ascPaths = new Map<string, Map<number, number[]>>();
  const owners = new Map<string, string>();
  if (game === 'poe1') {
    for (const { id, startNodeId } of POE1_BLOODLINE_ASCENDANCIES) {
      if (!nodes.has(startNodeId)) continue;
      owners.set(id, 'Witch');
      ascPaths.set(id, paths(nodes, [startNodeId], id));
    }
  }
  for (const cls of read(game + '-classes.json').classes) {
    for (const asc of cls.ascendancies) {
      owners.set(asc.id, cls.id);
      const start = raw.nodes.find(n => n.asc && n.en === asc.id && !n.st);
      if (start) ascPaths.set(asc.id, paths(nodes, [start.id], start.asc));
    }
  }
  return raw.nodes.filter(n => n.k === 'K' || n.k === 'n').map(node => {
    const asc = (node.asc === 'Raider' ? 'Warden' : node.asc) ?? node.uc?.asc;
    const anoint = !asc && !node.adj.length && node.sid?.startsWith('DeliriumAnoint_');
    const owner = asc && owners.get(asc);
    let route = ordinary.get(node.id);
    if (node.uc && !asc) route = single.map(map => withRequirements(nodes, map, node.id))
      .filter((route): route is number[] => !!route)
      .sort((a, b) => a.length - b.length)[0];
    if (anoint) route = [54447];
    if (asc && owner) {
      const branch = ascPaths.get(asc);
      const tail = node.asc ? branch && withRequirements(nodes, branch, node.id) : oracle?.get(node.id);
      const prerequisite = node.uc?.asc ? branch?.get(node.uc.n[0]!) : [];
      route = tail && prerequisite ? [...new Set([raw.classStartNodeIds[owner]!, ...prerequisite, ...tail])] : undefined;
    }
    const kind = anoint ? 'anoint' : game === 'poe2' && node.id === 46742 ? 'event_cycle'
      : asc?.startsWith('bloodline_') ? 'bloodline' : asc ? 'ascendancy' : route ? 'connected' : 'disconnected';
    const control = route ? (anoint ? route : route.slice(0, -1)) : [];
    const choice = game === 'poe2' && node.ve?.find(v => v.id === sparkChoices.get(node.id));
    const branch = (route ?? []).map(id => nodes.get(id)!).find(n => n.vr);
    return {
      id: node.id, type: node.k, name: node.en, kind, carrier: game === 'poe2' && node.id === 4086 ? 'embankment' : carrier(node),
      className: owner || nodes.get(control[0]!)?.cs, asc,
      control: game === 'poe2' && route ? [...control, ...campaign] : control,
      variant: choice ? { n: node.id, e: choice.id } : branch?.vr, weaponSet: node.ows ? 1 : undefined,
    };
  });
}
export type Target = ReturnType<typeof plan>[number];

function template(game: GameId, target: Target) {
  const second = game === 'poe2';
  const c = target.carrier;
  const one = second ? 'Flanged Mace' : 'Siege Axe';
  const two = second ? 'Anvil Maul' : 'Karui Maul';
  const shield = second ? 'Aged Tower Shield' : 'Archon Kite Shield';
  const items: Array<{ slot: string; text: string }> = [];
  function equip(slot: string, base: string) {
    items.push({ slot, text: 'Rarity: NORMAL\n' + base + '\nImplicits: 0' });
  }
  const gem = (name: string, skillId: string) => ({
    name, effect: { name, skillId, weaponTypes: [], support: skillId.startsWith('Support') },
  });
  let main = second ? gem('Spark', 'SparkPlayer') : gem('Fireball', 'Fireball');
  if (c === 'defence') {
    equip('Body Armour', second ? 'Arcane Raiment' : 'Vaal Regalia');
    equip('Weapon 2', shield);
  } else if (c === 'bow' || (second && c === 'ailment')) {
    equip('Weapon 1', 'Composite Bow');
    main = c === 'ailment' ? gem('Poisonburst Arrow', 'PoisonBurstArrowPlayer')
      : gem('Lightning Arrow', second ? 'LightningArrowPlayer' : 'LightningArrow');
  } else if (['attack', 'shield', 'dual', 'twoHand'].includes(c)) {
    equip('Weapon 1', c === 'twoHand' ? two : one);
    if (c === 'shield' || c === 'dual') equip('Weapon 2', c === 'dual' ? one : shield);
    main = second ? gem('Mace Strike', c === 'twoHand' ? 'Melee2HMacePlayer'
      : c === 'dual' ? 'MeleeMaceMacePlayer' : 'Melee1HMacePlayer') : gem('Heavy Strike', 'HeavyStrike');
  } else if (c === 'minion') {
    main = second ? gem('Raise Zombie', 'RaiseZombiePlayer') : gem('Summon Raging Spirit', 'SummonRagingSpirit');
  } else if (c === 'totem' && second) {
    equip('Weapon 1', two);
    main = gem('Shockwave Totem', 'ShockwaveTotemPlayer');
  }
  if (c === 'embankment') equip('Weapon 1', 'Alloy Crossbow');
  if (second && c === 'reservation') equip('Weapon 1', one);
  const gems = [main];
  if (c === 'totem' && !second) gems.push(gem('Spell Totem', 'SupportSpellTotem'));
  const groups = [{ gems }];
  if (c === 'embankment') groups.push({ gems: [gem('Artillery Ballista', 'ArtilleryBallistaPlayer')] });
  if (c === 'reservation') groups.push({ gems: [second ? gem('Herald of Thunder', 'HeraldOfThunderPlayer') : gem('Wrath', 'Wrath')] });
  const config: Record<string, boolean | number> | undefined = c === 'lowLife' ? { conditionLowLife: true, conditionEnemyLowLife: true }
    : c === 'embankment' ? { totemsSummoned: 1 } : undefined;
  return buildProbeXml(game, groups, {}, { items, config });
}

// Let the codec encode version-specific class indices and variant overrides.
// Replace only the Spec in the synthetic carrier so items and skill groups stay fixed.
export function pair(game: GameId, target: Target) {
  const xml = template(game, target);
  const build = xmlToBuild(xml);
  build.classId = target.className!;
  build.ascendancyId = target.kind === 'bloodline' ? '' : target.asc ?? '';
  if (target.kind === 'bloodline') build.secondaryAscendancyId = target.asc;
  build.treeSpecs = [build.tree];
  build.tree.allocatedNodeIds = target.control;
  if (target.variant) build.tree.masteryEffects = { [target.variant.n]: String(target.variant.e) };
  const serialize = () => buildToPobXml(build).match(/<Spec\b[^>]*(?:\/>|>[\s\S]*?<\/Spec>)/)![0];
  const spec = serialize();
  const control = xml.replace(/<Spec\b[\s\S]*?<\/Spec>/, spec)
    .replace(/className="[^"]*" ascendClassName="None"/,
      `className="${target.className}" ascendClassName="${build.ascendancyId || 'None'}"`);
  if (target.weaponSet) {
    // PoB reads the WeaponSet1 child, Web also accepts the compact attribute.
    // The Spec node list is the union of shared and weapon-specific allocations.
    build.tree.weaponSet1NodeIds = [target.id];
    return [control, control.replace(spec, serialize())] as const;
  }
  const experiment = target.kind === 'anoint'
    ? control.replace('+400 to all Attributes', '+400 to all Attributes\nAllocates ' + target.name)
    : control.replace(/\bnodes="([^"]*)"/, `nodes="$1,${target.id}"`);
  return [control, experiment] as const;
}

type Metrics = Record<string, number | undefined>;
type Sample = {
  variants?: Record<number, number>;
  sets?: Record<number, number>;
  allocated: number[];
  values: Metrics;
  skill?: string;
  supports?: string[];
  minion?: boolean;
};

function web(xml: string, tree: PassiveTreeData): Sample {
  const build = xmlToBuild(xml);
  if (build.tree.treeVersion !== tree.version || build.tree.allocatedNodeIds.some(id => id === 1100 || id === 5100)) {
    throw new Error('Unexpected passive registry or version');
  }
  const active = resolveActiveTreeNodes(build, tree);
  const grants = collectAllocatedAnointNodes(build, tree, active);
  const { offence: o, defence: d } = calculateBuild(build);
  return { allocated: [...active, ...grants.map(n => n.id)], skill: o.mainSkillName.en, values: {
    Life: d.life, Mana: d.mana, EnergyShield: d.energyShield, LifeRegen: d.lifeRegen,
    Str: d.str, Dex: d.dex, Int: d.int, Armour: d.armour, Evasion: d.evasion,
    FireResist: d.fireResist, ChaosResist: d.displayedChaosResist ?? d.chaosResist, BlockChance: d.blockChance, BlockEffect: d.blockEffectPct,
    ColdResist: d.coldResist, LightningResist: d.lightningResist, SpellBlockChance: d.spellBlockChance,
    ManaRegen: d.manaRegen, EnergyShieldRegen: d.esRegen, EffectiveMovementSpeedMod: d.movementSpeedPct / 100,
    ManaUnreserved: d.manaUnreserved, Spirit: d.spirit, SpiritReserved: d.spiritReserved,
    TotalDPS: o.hitDps, Speed: o.speed, CritChance: o.critChance, CritMultiplier: o.critMultiplier,
    HitChance: o.hitChance, IgniteDPS: o.igniteDps, BleedDPS: o.bleedDps, TotalPoisonDPS: o.poisonDps,
  } };
}

export function compare(lua: [Metrics, Metrics], web: [Metrics, Metrics]) {
  const changes: Record<string, number[]> = {};
  const rawChanges: Record<string, number[]> = {};
  const fields: string[] = [];
  let zero = false, gap = false, compared = 0, controlGaps = 0;
  const different = (a: number, b: number) => Math.abs(a - b) > Math.max(0.05, 0.005 * Math.abs(a));
  for (const field of Object.keys(web[0])) {
    // Some upstream outputs already use percentage points. Normalize each
    // endpoint independently before checking either controls or deltas.
    const points = (n: number) => field === 'CritMultiplier' && n <= 10 ? n * 100 : n;
    const a = points(lua[0][field]!), b = points(lua[1][field]!), x = web[0][field]!, y = web[1][field]!;
    if (![a, b, x, y].every(Number.isFinite)) continue;
    fields.push(field);
    compared++;
    if (different(a, x)) controlGaps++;
    const dl = b - a, dw = y - x;
    if (Math.max(Math.abs(dl), Math.abs(dw)) < 1e-8) continue;
    rawChanges[field] = [lua[0][field]!, lua[1][field]!, x, y];
    changes[field] = [dl, dw].map(n => Number(n.toFixed(6)));
    if ((Math.abs(dl) < 1e-8) !== (Math.abs(dw) < 1e-8)) zero = true;
    if (different(dl, dw)) gap = true;
  }
  const status = !compared ? 'MISSING' : !Object.keys(changes).length ? 'NO_SIGNAL'
    : zero ? 'ZERO_MISMATCH' : gap ? 'DELTA_GAP' : 'PASS';
  return { status, compared, controlGaps, changes, fields, rawChanges };
}

export function isolated(target: Target, before: number[], after: number[]) {
  const a = new Set(before), b = new Set(after);
  return !a.has(target.id) && b.has(target.id) && b.size === a.size + 1 &&
    target.control.every(id => a.has(id)) && [...a].every(id => b.has(id));
}

async function batch(game: GameId, files: Map<string, string>, dir: string) {
  const { executable, cwd, env } = upstreamPaths(game);
  await mkdir(path.join(dir, 'profile'), { recursive: true });
  const manifest = path.join(dir, 'manifest.tsv');
  const lines = [];
  for (const [id, xml] of files) {
    const file = path.join(dir, id + '.xml');
    await writeFile(file, xml);
    lines.push(id + '\t' + file);
  }
  await writeFile(manifest, lines.join('\n'));
  const { stdout } = await promisify(execFile)(executable, [path.join(lua, 'run_passive_probe.lua'), manifest,
    path.join(dir, 'profile'), path.join(lua, 'run_oracle_batch.lua')], { cwd, env, maxBuffer: 32 * 1024 * 1024 });
  const results = new Map<string, Sample>();
  for (const line of stdout.split('__ORACLE_BATCH_START__\n')[1]!.split('__ORACLE_BATCH_END__')[0]!.trim().split('\n')) {
    const row = JSON.parse(line);
    if (!row.ok || row.disabled) throw new Error(`Invalid Lua carrier ${row.id}: ${row.error ?? row.disabled}`);
    results.set(row.id, { sets: row.sets, variants: row.variants, allocated: row.allocated, values: row, skill: row.skillId, supports: row.supports, minion: row.minion });
  }
  if (files.size !== results.size) throw new Error('Incomplete Lua batch');
  return results;
}

export function available(game: GameId) {
  const { executable, cwd } = upstreamPaths(game);
  return existsSync(path.join(cwd, 'HeadlessWrapper.lua')) && (existsSync(executable) || process.env.PATH?.split(path.delimiter)
    .some(dir => existsSync(path.join(dir, executable))));
}

export function inputDigests(files: string[]) {
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(path.join(data, file)))]));
}

export async function runGame(game: GameId, targets: Target[], concurrency: number) {
  if (![1, 2].includes(concurrency)) throw new Error('Use --concurrency 1 or 2');
  const upstream = upstreamPaths(game);
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: upstream.cwd, encoding: 'utf8' }).trim();
  const loaded = registerOracleWorkerData(game);
  const tree = hydrateCompactTree(read(treeFile(game)));
  registerTreeData(tree);
  registerGemsData(game, read(game + '-gems.json'));
  registerBaseItems(read(game + '-bases.json'));
  loaded.push(treeFile(game), game + '-gems.json', game + '-bases.json');
  const digests = inputDigests(loaded);
  const files = new Map<string, string>();
  const probes = targets.map(target => {
    const ids = target.control.length ? pair(game, target).map(xml => {
      const id = hash(xml);
      files.set(id, xml);
      return id;
    }) : [];
    return { target, ids };
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'passive-probe-'));
  try {
    const chunks = Array.from({ length: Math.min(files.size, concurrency) }, () => new Map<string, string>());
    let i = 0;
    for (const [id, xml] of files) chunks[i++ % chunks.length]!.set(id, xml);
    const batches = await Promise.allSettled(chunks.map((chunk, index) => batch(game, chunk, path.join(dir, String(index)))));
    const oracle = new Map<string, Sample>();
    for (const result of batches) {
      if (result.status === 'rejected') throw result.reason;
      for (const [key, row] of result.value) oracle.set(key, row);
    }
    const samples = new Map<string, Sample>();
    const fieldSets: string[][] = [];
    const rows = probes.map(({ target, ids }) => {
      const base = { ...target, xmlSha256: ids };
      if (!ids.length) return { ...base, status: 'UPSTREAM_UNSUPPORTED', reason: 'No connected branch in compact tree' };
      const [a, b] = ids.map(id => oracle.get(id)!) as [Sample, Sample];
      const [x, y] = ids.map(id => {
        if (!samples.has(id)) samples.set(id, web(files.get(id)!, tree));
        return samples.get(id)!;
      }) as [Sample, Sample];
      const identity = { skill: a.skill, supports: a.supports, actor: a.minion ? 'minion' : 'player', webSkill: x.skill };
      const upstreamOk = isolated(target, a.allocated, b.allocated) &&
        (!target.weaponSet || b.sets?.[target.id] === target.weaponSet) &&
        (target.variant?.n !== target.id || b.variants?.[target.id] === target.variant.e);
      const webOk = isolated(target, x.allocated, y.allocated);
      if (target.kind === 'bloodline' && webOk && !b.allocated.includes(target.id) &&
          !a.allocated.includes(target.control[1]!) && !b.allocated.includes(target.control[1]!)) {
        return { ...base, ...identity, status: 'UPSTREAM_UNSUPPORTED', reason: 'Secondary ascendancy removed by Lua' };
      }
      if (!upstreamOk && target.asc === 'Master at Arms' && target.name.startsWith('Warband: ') &&
          !b.allocated.includes(target.id)) {
        return { ...base, ...identity, status: 'UPSTREAM_UNSUPPORTED', reason: 'Unselected Warband placeholder removed by Lua' };
      }
      if (!upstreamOk || !webOk || a.skill !== b.skill || x.skill !== y.skill || a.minion !== b.minion ||
          JSON.stringify(a.supports) !== JSON.stringify(b.supports)) {
        if (process.env.DEBUG_PASSIVE) console.error(target.id, target.kind, target.control,
          a.allocated, b.allocated, x.allocated, y.allocated, files.get(ids[1]!)?.match(/<Spec[^>]+>/)?.[0]);
        return { ...base, ...identity, status: 'INVALID', upstreamOk, webOk };
      }
      const { fields, rawChanges, ...score } = compare([a.values, b.values], [x.values, y.values]);
      let fieldSet = fieldSets.findIndex(set => set.join() === fields.join());
      if (fieldSet < 0) fieldSet = fieldSets.push(fields) - 1;
      return { ...base, ...identity, ...score, fieldSet,
        ...(Object.keys(score.changes).length && { rawChanges }) };
    });
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
    return { game, version: versions[game], revision, digests, counts, fieldSets, rows };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main(args: string[]) {
  const workers = args.indexOf('--concurrency');
  const concurrency = workers < 0 ? 1 : Number(args[workers + 1]);
  const reports = [];
  for (const game of ['poe1', 'poe2'] as const) {
    const all = plan(game);
    const selected = args.includes('--quick') ? all.filter((n, i) => n.type === 'K' || i % 37 === 0 || n.id === 20686) : all;
    const report = await runGame(game, selected, concurrency);
    console.log(game, report.counts, report.rows.find(r => r.id === (game === 'poe1' ? 41970 : 20686)));
    reports.push(report);
  }
  if (args.includes('--write') && !args.includes('--quick')) {
    writeFileSync(baselineFile, JSON.stringify(reports, null, 2) + '\n');
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
}
