import type { GameId } from '@webpob/core';
import { buildTradeSearchUrlWithPayload, type TradeLeague, type TradeRealm } from './itemDisplayName';

export function candidateTradeUrl(game: GameId, realm: TradeRealm, payload: unknown, league: TradeLeague | 'custom', customLeague = ''): string {
  const url = new URL(buildTradeSearchUrlWithPayload(game, realm, payload, league === 'custom' ? 'current' : league));
  if (league === 'custom' && customLeague.trim()) url.pathname += `/${encodeURIComponent(customLeague.trim())}`;
  return url.href;
}

export function isValidTradeMinimum(value: number): boolean { return Number.isFinite(value) && value > 0; }
