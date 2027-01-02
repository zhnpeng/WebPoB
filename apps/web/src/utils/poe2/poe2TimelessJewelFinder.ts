import {
  buildPoe2TimelessTradeQueryJson,
  POE2_TENCENT_TRADE_URL_MAX_LEN,
  type Poe2TimelessTradeBatch,
} from '@webpob/calc';

export const MAX_POE2_TRADE_QUERY_COMPLEXITY = 250;
export const POE2_TRADE_FILTER_COMPLEXITY = 5;

interface Poe2TradeQuery {
  stats?: readonly { type: string; filters: readonly unknown[] }[];
  filters?: Record<string, unknown>;
  name?: unknown;
  type?: unknown;
}

export function estimatePoe2TradeQueryComplexity(query: Poe2TradeQuery): number {
  let complexity = 20;
  for (const group of query.stats ?? []) {
    complexity += (group.type === 'weight' ? 40 : 5) + group.filters.length * POE2_TRADE_FILTER_COMPLEXITY;
  }
  for (const section of Object.values(query.filters ?? {})) {
    if (section === null || typeof section !== 'object') continue;
    complexity += 5;
    if ('filters' in section) {
      for (const key of Object.keys(section.filters ?? {})) {
        complexity += key === 'account' ? 150 : key === 'price' ? 0 : POE2_TRADE_FILTER_COMPLEXITY;
      }
    }
  }
  if (query.name) complexity += POE2_TRADE_FILTER_COMPLEXITY;
  if (query.type) complexity += POE2_TRADE_FILTER_COMPLEXITY;
  return complexity;
}

type TimelessTradeParams = Parameters<typeof buildPoe2TimelessTradeQueryJson>[0];
type TimelessTradeQuery = ReturnType<typeof buildPoe2TimelessTradeQueryJson>;

function fitsTrade2Limits(built: TimelessTradeQuery): boolean {
  return built.tradeUrl.length <= POE2_TENCENT_TRADE_URL_MAX_LEN
    && estimatePoe2TradeQueryComplexity(JSON.parse(built.queryJson).query) <= MAX_POE2_TRADE_QUERY_COMPLEXITY;
}

export function buildPoe2TimelessTradeBatches(params: TimelessTradeParams): {
  batches: Poe2TimelessTradeBatch[];
  totalSeeds: number;
} {
  const seeds = [...new Set(params.seeds)];
  const batches: Poe2TimelessTradeBatch[] = [];
  // Each seed adds at least one stat filter. Keep all conquerors for a seed in the same batch.
  const maxCandidateSeeds = Math.floor(MAX_POE2_TRADE_QUERY_COMPLEXITY / POE2_TRADE_FILTER_COMPLEXITY);
  for (let offset = 0; offset < seeds.length;) {
    const build = (count: number) => buildPoe2TimelessTradeQueryJson({
      ...params, seeds: seeds.slice(offset, offset + count),
    });
    let built = build(maxCandidateSeeds);
    if (!fitsTrade2Limits(built)) {
      let low = 1;
      let high = built.includedSeedCount - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (fitsTrade2Limits(build(middle))) low = middle;
        else high = middle - 1;
      }
      built = build(low);
      if (!fitsTrade2Limits(built)) throw new RangeError('A Timeless Jewel seed exceeds the Trade2 query limits');
    }
    const end = offset + built.includedSeedCount;
    batches.push({
      index: batches.length,
      total: 0,
      seeds: seeds.slice(offset, end),
      tradeBaseUrl: built.tradeBaseUrl,
      tradeUrl: built.tradeUrl,
      queryJson: built.queryJson,
    });
    offset = end;
  }
  for (const batch of batches) batch.total = batches.length;
  return { batches, totalSeeds: seeds.length };
}
