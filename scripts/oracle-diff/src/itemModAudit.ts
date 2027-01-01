// pnpm exec tsx scripts/oracle-diff/src/itemModAudit.ts
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import type { GameId, Item } from '@webpob/core';
import { getBaseItemStats, registerBaseItems, type CompactBaseItemsPayload, type CompactUniquesPayload } from '@webpob/data';
import { cleanModLine, extractLocalFlaskEffectPct } from '../../../packages/calc/src/equipmentAndFlasks.js';
import { resolveItemEffectiveStats } from '../../../packages/calc/src/localItem.js';
import { parseModLines } from '../../../packages/calc/src/modParser.js';
import { registerOracleWorkerData, rootDir } from '../../../packages/calc/src/oracleTestFixtures.js';
import { isPoe2LocalFlaskRecovery } from '../../../packages/calc/src/poe2/poe2GuardAndFlasks.js';
import { resolveLuaCacheDir } from '../../sync-data/src/exportGuard.js';

const load = <T>(name: string): T => JSON.parse(readFileSync(path.join(rootDir, 'apps/web/public/data', name + '.json'), 'utf8'));
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cluster = (line: string) => line.replace(/\d+(?:\.\d+)?/g, '#');

export function roll(text: string) {
  return text.replace(/\{[^}]*\}/g, '').replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, '$1').trim();
}

interface Craft {
  families: { id: string; weightKeys: string[]; tiers: { tier: number; template: string }[] }[];
  implicitMods?: Record<string, { template: string }>;
}
interface ItemMod { id: string; lv: number; g: string; s: string[]; w: Record<string, number> }
interface Rune { lines: string[]; bonded?: string[] }
type Entry = [bucket: string, base: string, line: string];

async function* catalog(game: GameId, bases: CompactBaseItemsPayload['bases']): AsyncGenerator<Entry> {
  let step = 0;
  const carriers = new Map<string, string>();
  const key = (tag: string) => tag.toLowerCase().replace(/[ _]/g, '');
  for (const [name, b] of Object.entries(bases)) {
    if (++step % 128 === 0) await setImmediate();
    for (const tag of [b.t, ...b.g ?? [], ...b.tg ?? []]) {
      if (tag && !carriers.has(key(tag))) carriers.set(key(tag), name);
    }
  }
  const carrier = (tags: string[]) => tags.map(tag => carriers.get(key(tag))).find(Boolean) ?? '';
  function* lines(bucket: string, base: string, texts: string[] = []): Generator<Entry> {
    for (const text of texts) for (const raw of text.split(/\r?\n/)) {
      const line = roll(raw);
      if (line) yield [bucket, base, line];
    }
  }

  const { uniques } = load<CompactUniquesPayload>(game + '-uniques');
  for (const item of uniques) {
    if (++step % 128 === 0) await setImmediate();
    yield* lines('uniqueImplicit', item.b, item.i);
    yield* lines('uniqueExplicit', item.b, item.e);
    for (const v of item.variants ?? []) {
      if (++step % 128 === 0) await setImmediate();
      yield* lines('variant', v.b ?? item.b, v.i);
      yield* lines('variant', v.b ?? item.b, v.e);
    }
  }
  const craft = load<Craft>(game + '-craft-mods');
  for (const f of craft.families) {
    if (++step % 128 === 0) await setImmediate();
    yield* lines('craft', carrier(f.weightKeys), [f.tiers.find(t => t.tier === 1)!.template]);
  }
  for (const [id, mod] of Object.entries(craft.implicitMods ?? {})) {
    if (++step % 128 === 0) await setImmediate();
    yield* lines('craftImplicit', carrier([id.split('Implicit')[0]!]), [mod.template]);
  }
  const seen = new Set<string>();
  for (const [base, b] of Object.entries(bases)) {
    if (++step % 128 === 0) await setImmediate();
    for (const row of lines('base', base, b.i ? [b.i] : [])) {
      if (!seen.has(row[2])) yield row;
      seen.add(row[2]);
    }
  }
  if (game !== 'poe2') return;
  const { mods, essences } = load<{ mods: ItemMod[]; essences: { mods: Record<string, string> }[] }>('poe2-item-mods');
  const byId = new Map(mods.map(m => [m.id, m]));
  const groups = new Map<string, ItemMod>();
  for (const m of mods) {
    if (++step % 128 === 0) await setImmediate();
    if ((groups.get(m.g)?.lv ?? -1) < m.lv) groups.set(m.g, m);
  }
  for (const m of groups.values()) {
    if (++step % 128 === 0) await setImmediate();
    yield* lines('itemMod', carrier(Object.keys(m.w ?? {}).filter(k => m.w[k]! > 0)), m.s);
  }
  for (const e of essences) for (const [slot, id] of Object.entries(e.mods)) {
    if (++step % 128 === 0) await setImmediate();
    yield* lines('essence', carrier([slot]), byId.get(id)!.s);
  }
  const { runes } = load<{ runes: Record<string, Record<string, Rune>> }>('poe2-runes');
  for (const slots of Object.values(runes)) for (const [slot, rune] of Object.entries(slots)) {
    if (++step % 128 === 0) await setImmediate();
    const base = carrier([slot, slot === 'caster' ? 'wand' : slot.endsWith('shield') || slot === 'buckler' || slot === 'targe' ? 'shield' : slot]);
    yield* lines('rune', base, rune.lines);
    yield* lines('bonded', base, rune.bonded);
  }
}

function parsers(game: GameId) {
  const clean = new Map<string, string>();
  const signatures = new Map<string, string>();
  const locals = new Map<string, boolean>();
  const canonical = (line: string) => {
    if (!clean.has(line)) clean.set(line, cleanModLine(line, game));
    return clean.get(line)!;
  };
  function signature(line: string) {
    const text = canonical(line);
    if (!signatures.has(text)) {
      const mods = parseModLines([text], 'Item:Baseline', { game });
      signatures.set(text, JSON.stringify(mods.map(m => JSON.stringify([
        m.name, m.type, m.value, m.flags, m.keywordFlags, m.tags, m.target, m.condition, m.omniDiv,
      ])).sort()));
    }
    return signatures.get(text)!;
  }
  function local(base: string, line: string) {
    if (!base) return false;
    const text = canonical(line);
    const id = base + '\n' + text;
    if (!locals.has(id)) {
      const stats = getBaseItemStats(base, 0, game);
      const item: Item = {
        id: 'baseline', rarity: 'RARE', name: base, baseName: base, quality: 0, slotType: 'Any',
        implicits: [], explicits: [text], localStatsPrecomputed: false,
        weaponStats: stats?.weapon, armourStats: stats?.armour,
      };
      const flask = /Flask$/.test(base) && (extractLocalFlaskEffectPct(item, game) !== 0 ||
        (game === 'poe2' && isPoe2LocalFlaskRecovery(text)) ||
        /^\d+% (?:increased|reduced|more|less) (?:Duration|Charge Recovery|Charges per use|Charges used)$/i.test(text));
      locals.set(id, flask || !resolveItemEffectiveStats(item, game).globalExplicits.length);
    }
    return locals.get(id)!;
  }
  return { signature, local };
}

// ModCache is generated one assignment per line. Match exact rolled keys only.
// A missing key and an intentionally ignored ({}, nil) line prove no support.
async function upstream(game: GameId) {
  const cache = resolveLuaCacheDir(process.env.WEBPOB_ORACLE_ROOT || rootDir);
  const file = path.join(cache, game === 'poe1' ? 'upstream-pob' : 'upstream-pob2', 'src/Data/ModCache.lua');
  if (!existsSync(file)) return;
  const raw = readFileSync(file, 'utf8');
  const lookup = new Map<string, 'supported' | 'remainder'>();
  let step = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (++step % 128 === 0) await setImmediate();
    const match = line.match(/^c\[("(?:[^"\\]|\\.)*")\]\s*=\s*\{(nil|\{.*\}),\s*(nil|"(?:[^"\\]|\\.)*")\}$/);
    if (!match) continue;
    const key = JSON.parse(match[1]!);
    if (match[3] !== 'nil') lookup.set(key, 'remainder');
    else if (match[2] !== 'nil' && match[2] !== '{}') lookup.set(key, 'supported');
  }
  if (!lookup.size) throw new Error('Unsupported ModCache format');
  const upstreamSupported_webEmpty = new Map<string, number>();
  const upstreamRemainder_vs_web = new Map<string, number>();
  const top = (counts: Map<string, number>) => [...counts].sort((a, b) =>
    b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 15);
  return {
    record(line: string, parsed: boolean) {
      const kind = lookup.get(line);
      if (!(kind === 'supported' && !parsed || kind === 'remainder' && parsed)) return;
      const counts = parsed ? upstreamRemainder_vs_web : upstreamSupported_webEmpty;
      const pattern = cluster(line);
      counts.set(pattern, (counts.get(pattern) ?? 0) + 1);
    },
    summary: () => ({
      modCacheSha256: createHash('sha256').update(raw).digest('hex'),
      upstreamSupported_webEmpty: top(upstreamSupported_webEmpty),
      upstreamRemainder_vs_web: top(upstreamRemainder_vs_web),
    }),
  };
}

interface TemplateReplay {
  previous: ReadonlyMap<number, readonly string[]>;
  report: (result: { locale: 'zh-CN' | 'zh-TW'; inputs: string; emptyIds: number[]; exceptions: Record<string, string> }) => void;
}

export async function audit(game: GameId, compareUpstream = false, replay?: TemplateReplay) {
  registerOracleWorkerData(game);
  const bases = load<CompactBaseItemsPayload>(game + '-bases');
  registerBaseItems(bases);
  const { signature, local } = parsers(game);
  const oracle = compareUpstream ? await upstream(game) : undefined;
  const inputs: Entry[] = [];
  const totals = () => ({ entries: 0, parsedEn: 0, parsedLocal: 0, parsedGlobal: 0, parsedLocalOrGlobal: 0 });
  const counts = totals();
  const buckets: Record<string, ReturnType<typeof totals>> = {};
  // Ordinals are stable within the exact input digest. Record local scope
  // separately so a weapon mod silently becoming global cannot buy coverage.
  const exceptions: number[] = [], localIds: number[] = [], unparsedLocalIds: number[] = [];
  const localBases = new Map<string, string>();
  let step = 0;
  for await (const entry of catalog(game, bases.bases)) {
    if (++step % 128 === 0) await setImmediate();
    const [bucket, base, line] = entry;
    const id = inputs.push(entry) - 1;
    const en = signature(line) !== '[]', isLocal = local(base, line);
    if (isLocal) {
      localBases.set(cluster(line), base);
      localIds.push(id);
      if (!en) unparsedLocalIds.push(id);
    } else if (!en) exceptions.push(id);
    oracle?.record(line, en || isLocal);
    for (const c of [counts, buckets[bucket] ??= totals()]) {
      c.entries++;
      if (en) c.parsedEn++;
      if (isLocal) c.parsedLocal++;
      else if (en) c.parsedGlobal++;
      if (isLocal || en) c.parsedLocalOrGlobal++;
    }
  }
  const catalogRow = { inputs: digest(inputs), counts, buckets, exceptions, localIds, unparsedLocalIds };
  const templates = load<string[][]>('i18n-item-templates');
  const instantiate = (line: string) => line.replace(/\{(\d+)\}/g, (_, n) => ['25', '40', '15'][Number(n)]!);
  async function scan(locale: 'zh-CN' | 'zh-TW', previous?: TemplateReplay['previous']) {
    const pairs: [number, string, string][] = [];
    const counts = { entries: 0, paired: 0, parsedEn: 0, parsedLocalOrGlobal: 0,
      enHas_locEmpty: 0, structMismatch: 0, locOnly: 0, bothEmpty: 0 };
    const exceptions: Record<string, string> = {};
    const emptyIds: number[] = [];
    for (const [id, template] of templates.entries()) {
      const row = previous?.get(id) ?? template;
      if (++step % 128 === 0) await setImmediate();
      const translation = row[locale === 'zh-CN' ? 1 : 2];
      if (translation === undefined) continue;
      const line = instantiate(row[0]!), localized = instantiate(translation);
      counts.entries++;
      pairs.push([id, line, localized]);
      if (localized) counts.paired++;
      const en = signature(line), loc = signature(localized);
      if (en !== '[]') counts.parsedEn++;
      if (en !== '[]' || local(localBases.get(cluster(line)) ?? '', line)) counts.parsedLocalOrGlobal++;
      if (en === loc) {
        if (en === '[]') {
          counts.bothEmpty++;
          emptyIds.push(id);
        }
        continue;
      }
      const kind = en === '[]' ? 'locOnly' : loc === '[]' ? 'enHas_locEmpty' : 'structMismatch';
      counts[kind]++;
      exceptions[id] = kind;
    }
    return { locale, inputs: digest(pairs), counts, exceptions, emptyIds };
  }
  const locales = [await scan('zh-CN'), await scan('zh-TW')];
  // Replay historical clipboard strings with today's normalizer and parser.
  // Reuse signature caches and never serialize this second pass into the baseline.
  if (replay) for (const { locale } of locales) replay.report(await scan(locale, replay.previous));
  return { game, catalog: catalogRow, locales, upstream: oracle?.summary() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const game of ['poe1', 'poe2'] as const) {
    const { catalog, locales, upstream } = await audit(game, true);
    console.log(JSON.stringify({ game, catalog: catalog.counts, locales: locales.map(r => r.counts),
      upstream: upstream ?? 'No local ModCache' }, null, 2));
  }
}
