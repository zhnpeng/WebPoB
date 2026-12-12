#!/usr/bin/env tsx
/**
 * End-to-end live PoE 1 Legion / Timeless Jewel Trade verifier.
 *
 * Runs the real `@webpob/calc` LUT seed search (`searchTimelessJewelSeeds`) and
 * Trade query builder (`buildTimelessTradeQueryJson`) on the real PoE 1 3.30
 * passive tree and classic binary LUTs, then validates EVERY emitted Trade URL
 * and JSON payload against live public Tencent CN Official Trade metadata
 * (`https://poe.game.qq.com/api/trade/data/{leagues,filters,stats,items}`).
 *
 * Uses ONLY public read-only metadata endpoints (zero cookies, zero login, zero auth).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import {
  getTreeForGame,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import {
  buildTimelessTradeQueryJson,
  listMilitantFaithDevotionMods,
  listTimelessFinderJewels,
  listTimelessJewelSockets,
  searchTimelessJewelSeeds,
  TENCENT_TRADE_URL_MAX_LEN,
  type SearchableTimelessJewelKey,
} from '@webpob/calc';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'apps/web/public/data');
const API_PREFIX = 'https://poe.game.qq.com/api/trade/data';

interface TradeStatsResponse {
  result: Array<{ entries: Array<{ id: string; text?: string }> }>;
}
interface TradeItemsResponse {
  result: Array<{ entries: Array<{ name?: string; type?: string }> }>;
}
interface TradeLeaguesResponse {
  result: Array<{ id: string; text?: string }>;
}
interface TradeFiltersResponse {
  result: Array<{
    id: string;
    filters?: Array<{
      id: string;
      option?: { options?: Array<{ id: string; text?: string }> };
    }>;
  }>;
}

const CLASSIC_DESIRED: Record<
  'lethalPride' | 'brutalRestraint' | 'militantFaith' | 'elegantHubris' | 'heroicTragedy',
  number
> = {
  lethalPride: 40,
  brutalRestraint: 67,
  militantFaith: 93,
  elegantHubris: 469,
  heroicTragedy: 507,
};

let failures = 0;
let checkedQueries = 0;

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`  ✓ ${label}${detail ? `: ${detail}` : ''}`);
  } else {
    failures++;
    console.error(`  ✗ ${label}${detail ? `: ${detail}` : ''}`);
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  console.log('\n=== PoE 1 Legion / Timeless Jewel Live Trade E2E Verifier ===');

  const timelessData = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe1-timeless-jewels.json'), 'utf8'),
  ) as {
    radius: number;
    reachableNodeIds: number[];
    jewels: Record<SearchableTimelessJewelKey, { file?: string; minSeed: number; maxSeed: number }>;
  };
  registerTimelessJewelData('poe1', timelessData as unknown as Parameters<typeof registerTimelessJewelData>[1]);
  for (const desc of Object.values(timelessData.jewels)) {
    if (!desc.file) continue;
    const raw = inflateRawSync(fs.readFileSync(path.join(DATA_DIR, desc.file)));
    registerTimelessLutBuffer(desc.file, raw);
  }
  const treePayload = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe1-tree-3_30.json'), 'utf8'),
  ) as CompactTreePayload;
  registerTreeData(hydrateCompactTree(treePayload));
  const tree = getTreeForGame('poe1', '3_30');
  const sockets = listTimelessJewelSockets(tree, new Set());
  const socket = sockets.find(s => s.nodeId === 26725)?.nodeId ?? sockets[0]!.nodeId;
  const center = tree.nodes[socket]!;
  const allocated = new Set([
    socket,
    ...timelessData.reachableNodeIds.filter(id => {
      const node = tree.nodes[id];
      return (
        node?.kind === 'notable' &&
        (node.x - center.x) ** 2 + (node.y - center.y) ** 2 <= timelessData.radius ** 2
      );
    }),
  ]);

  const [leaguesData, filtersData, statsData, itemsData] = await Promise.all([
    fetchJson<TradeLeaguesResponse>(`${API_PREFIX}/leagues`),
    fetchJson<TradeFiltersResponse>(`${API_PREFIX}/filters`),
    fetchJson<TradeStatsResponse>(`${API_PREFIX}/stats`),
    fetchJson<TradeItemsResponse>(`${API_PREFIX}/items`),
  ]);

  const leagueIds = new Set(leaguesData.result.map(l => l.id));
  const statusOptions = new Set(
    (
      filtersData.result
        .find(g => g.id === 'status_filters')
        ?.filters?.find(f => f.id === 'status')
        ?.option?.options ?? []
    ).map(o => o.id),
  );
  const statTextById = new Map<string, string>();
  for (const g of statsData.result) {
    for (const e of g.entries) statTextById.set(e.id, e.text ?? '');
  }
  const officialItemPairs = new Set(
    itemsData.result
      .flatMap(g => g.entries)
      .filter(e => e.name && e.type)
      .map(e => `${e.name!.trim()}|${e.type!.trim()}`),
  );

  function validateLiveTencentQuery(
    label: string,
    built: ReturnType<typeof buildTimelessTradeQueryJson>,
    league: 'current' | 'standard',
  ): void {
    checkedQueries++;
    const url = new URL(built.tradeUrl);
    const decoded = JSON.parse(url.searchParams.get('q') ?? 'null') as {
      query: {
        status: { option: string };
        name: string;
        type: string;
        stats: Array<{
          type: string;
          value?: { min?: number };
          filters: Array<{ id: string; value?: { min?: number; max?: number }; disabled: boolean }>;
        }>;
      };
      sort: { price: string };
    };
    const errors: string[] = [];
    if (built.tradeUrl.length > TENCENT_TRADE_URL_MAX_LEN) {
      errors.push(`URL length ${built.tradeUrl.length} > ${TENCENT_TRADE_URL_MAX_LEN}`);
    }
    if (url.origin !== 'https://poe.game.qq.com') {
      errors.push(`unexpected origin ${url.origin}`);
    }
    if (league === 'standard') {
      const decodedLeague = decodeURIComponent(url.pathname.replace(/^\/trade\/search\//, ''));
      if (!leagueIds.has(decodedLeague)) errors.push(`league "${decodedLeague}" not in live CN API`);
    } else if (url.pathname !== '/trade/search') {
      errors.push(`expected auto-league /trade/search, got ${url.pathname}`);
    }
    if (!statusOptions.has(decoded.query.status.option)) {
      errors.push(`status.option "${decoded.query.status.option}" not accepted by live CN API`);
    }
    const pair = `${decoded.query.name}|${decoded.query.type}`;
    if (!officialItemPairs.has(pair)) {
      errors.push(`item pair "${pair}" not found in live CN /items`);
    }
    if (decoded.sort?.price !== 'asc') {
      errors.push(`expected sort.price=asc`);
    }
    const seedGroup = decoded.query.stats[0];
    if (!seedGroup || seedGroup.type !== 'count' || seedGroup.value?.min !== 1 || !seedGroup.filters.length) {
      errors.push(`invalid count-OR seed stat group`);
    } else {
      for (const f of seedGroup.filters) {
        const text = statTextById.get(f.id);
        if (!text || !text.includes('#')) errors.push(`seed stat "${f.id}" invalid in live CN /stats`);
        if (f.value?.min === undefined || f.value.min !== f.value.max) {
          errors.push(`seed filter "${f.id}" non-exact bounds`);
        }
        if (f.disabled !== false) errors.push(`seed filter "${f.id}" disabled !== false`);
      }
    }
    if (decoded.query.stats[1]) {
      const devGroup = decoded.query.stats[1];
      if (devGroup.type !== 'and' || !devGroup.filters.length) {
        errors.push(`invalid Devotion AND stat group`);
      } else {
        for (const f of devGroup.filters) {
          const text = statTextById.get(f.id);
          if (!text || !text.includes('奉献')) errors.push(`Devotion stat "${f.id}" invalid in live CN /stats`);
        }
      }
    }
    check(
      label,
      errors.length === 0,
      errors.length
        ? errors.join('; ')
        : `${pair}, status=${decoded.query.status.option}, seeds=${built.includedSeedCount}, urlLen=${built.tradeUrl.length}`,
    );
  }

  // 1. Real LUT search -> single & batch live CN trade validation for all 5 classic Legion/Kalguur jewels
  for (const [key, desiredModId] of Object.entries(CLASSIC_DESIRED) as Array<
    [keyof typeof CLASSIC_DESIRED, number]
  >) {
    const matches = searchTimelessJewelSeeds({
      tree,
      allocatedNodeIds: allocated,
      socketNodeId: socket,
      jewelKey: key,
      scope: 'all_in_radius',
      desiredMods: [{ modId: desiredModId, weight: 3, minCount: 1 }],
      limit: 10,
    });
    const seeds = matches.map(m => m.seed);
    check(`${key} real LUT search produced 10 seeds`, seeds.length === 10, `top=#${seeds[0]}`);
    validateLiveTencentQuery(
      `${key} single-seed current league`,
      buildTimelessTradeQueryJson({ jewelKey: key, seeds: [seeds[0]!], realm: 'tencent', league: 'current' }),
      'current',
    );
    validateLiveTencentQuery(
      `${key} batch any-conqueror standard league`,
      buildTimelessTradeQueryJson({
        jewelKey: key,
        seeds,
        conqueror: 'any',
        realm: 'tencent',
        league: 'standard',
      }),
      'standard',
    );
  }

  // 2. Militant Faith real LUT seeds + all 16 Devotion variants (8 distinct pairs) + worst-case packing
  const mfSeeds = searchTimelessJewelSeeds({
    tree,
    allocatedNodeIds: allocated,
    socketNodeId: socket,
    jewelKey: 'militantFaith',
    scope: 'all_in_radius',
    desiredMods: [{ modId: CLASSIC_DESIRED.militantFaith, weight: 3, minCount: 1 }],
    limit: 10,
  }).map(m => m.seed);
  const devotionMods = listMilitantFaithDevotionMods('zh-CN');
  for (let i = 0; i < devotionMods.length; i += 2) {
    const pair = devotionMods.slice(i, i + 2).map(m => m.id);
    validateLiveTencentQuery(
      `militantFaith any-conqueror + Devotion pair [${pair.join(',')}]`,
      buildTimelessTradeQueryJson({
        jewelKey: 'militantFaith',
        seeds: mfSeeds,
        conqueror: 'any',
        realm: 'tencent',
        league: 'standard',
        devotionVariantIds: pair,
      }),
      'standard',
    );
  }

  // 3. All 11 Timeless jewels (including Glorious Vanity + 5 Abyssal jewels) and all 23 conquerors
  const allJewels = listTimelessFinderJewels('zh-CN');
  for (const jewel of allJewels) {
    for (const conqueror of jewel.conquerors) {
      validateLiveTencentQuery(
        `${jewel.id} (${conqueror.id}) seed #${jewel.minSeed}`,
        buildTimelessTradeQueryJson({
          jewelKey: jewel.id,
          seeds: [jewel.minSeed],
          conqueror: conqueror.id,
          realm: 'tencent',
          league: 'current',
        }),
        'current',
      );
    }
  }

  console.log('');
  if (failures > 0) {
    console.error(`FAIL: ${failures} live PoE 1 Timeless Trade E2E check(s) failed (${checkedQueries} queries checked).`);
    process.exit(1);
  }
  console.log(`PASS: All ${checkedQueries} live PoE 1 Timeless Trade queries verified 100% against official Tencent CN Trade API.`);
}

main().catch(err => {
  console.error('ERROR running PoE 1 Timeless Trade Live E2E verifier:', err);
  process.exit(1);
});
