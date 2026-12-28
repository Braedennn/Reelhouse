// StreamPlay's Vidlink source. PlavioHD remains the adaptive primary pool;
// this provider adds its independently resolved progressive/HLS fallbacks.

import { cachedValue } from '@/lib/server/cache';
import { upstreamText } from '@/lib/server/upstream';
import {
  VIDLINK_PROVIDER_ID,
  VIDLINK_PROVIDER_LABEL,
  vidlinkCandidates,
} from '@/lib/vidlink';
import type { Provider } from '@/lib/server/providers/types';

const CACHE_TTL_MS = 10 * 60_000;

export function createVidlinkProvider(): Provider {
  return {
    id: VIDLINK_PROVIDER_ID,
    label: VIDLINK_PROVIDER_LABEL,
    priority: 90,
    kinds: ['movie', 'tv'],

    async resolve(query) {
      const sources = await cachedValue(
        `vidlink:${query.kind}:${query.id}:${query.season ?? 0}:${query.episode ?? 0}`,
        { ttlMs: CACHE_TTL_MS, staleMs: 20 * 60_000 },
        () => vidlinkCandidates(query, async (url, options) => {
          const response = await upstreamText(url, {
            headers: options?.headers,
            timeoutMs: 12_000,
          });
          return { status: response.status, body: response.body };
        }),
      );
      if (sources.length === 0) return [];

      return [{
        providerId: VIDLINK_PROVIDER_ID,
        providerEpisodeId: `${query.kind}:${query.id}:${query.season ?? 0}:${query.episode ?? 0}`,
        seasonNumber: query.season ?? 0,
        episodeNumber: query.episode ?? 0,
        sources,
      }];
    },
  };
}
