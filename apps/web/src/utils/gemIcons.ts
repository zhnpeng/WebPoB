import type { GameId } from '@webpob/core';
import { fetchVersionedDataJson, getDataManifest, loadDataManifest } from '@webpob/data';

export interface GemIconCatalog {
  schemaVersion: 1;
  game: GameId;
  icons: Record<string, string>;
}

/** Optional sidecar: failure never prevents loading builds or calculating DPS. */
const requests = new Map<GameId, Promise<GemIconCatalog | null>>();
export function loadGemIconCatalog(game: GameId): Promise<GemIconCatalog | null> {
  let request = requests.get(game);
  if (!request) {
    request = Promise.resolve(getDataManifest())
      .then((cached) => cached ?? loadDataManifest('/data').catch(() => null))
      .then((manifest) => fetchVersionedDataJson<GemIconCatalog>('/data', `gem-icons/${game}.json`, manifest))
      .then((catalog) => catalog?.schemaVersion === 1 && catalog.game === game && catalog.icons ? catalog : null)
      .catch(() => null)
      .then((catalog) => {
        if (!catalog) requests.delete(game);
        return catalog;
      });
    requests.set(game, request);
  }
  return request;
}

/** IDs are canonical and game-specific; names and aliases never select runtime art. */
export function resolveGemIcon(catalog: GemIconCatalog | null, game: GameId, gemId: string): string | undefined {
  if (catalog?.game !== game || !Object.hasOwn(catalog.icons, gemId)) return undefined;
  const src = catalog.icons[gemId];
  return typeof src === 'string' && /^\/data\/gem-icons\/art\/[a-f0-9]{24}\.(?:webp|png)$/.test(src) ? src : undefined;
}

export function shouldShowGemIcon(src: string | undefined, failedSrc: string | null): boolean {
  return Boolean(src && src !== failedSrc);
}
