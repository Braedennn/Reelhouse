// PlavioHD provider: an HTTP adapter for the source pool made available by
// the PlavioHD plugin in MegaRepo's CloudStream ecosystem. The old embedded
// vidsrc adapter remains in embeds.ts but is not registered by default.

import { cachedValue } from '@/lib/server/cache';
import { upstreamText } from '@/lib/server/upstream';
import {
  PLAVIO_PROVIDER_ID,
  PLAVIO_PROVIDER_LABEL,
  plavioCandidates,
} from '@/lib/plavio';
import type { Provider, ProviderQuery } from '@/lib/server/providers/types';

const CACHE_TTL_MS = 5 * 60_000;

export function createPlavioProvider(): Provider {
  return {
    id: PLAVIO_PROVIDER_ID,
    label: PLAVIO_PROVIDER_LABEL,
    priority: 100,
    kinds: ['movie', 'tv'],

    async resolve(query: ProviderQuery) {
      const sources = await cachedValue(
        `plavio:${query.kind}:${query.id}:${query.season ?? 0}:${query.episode ?? 0}`,
        { ttlMs: CACHE_TTL_MS, staleMs: 30 * 60_000 },
        () => plavioCandidates(query, async (url) => {
          const response = await upstreamText(url, { timeoutMs: 15_000, retries: 1 });
          return { status: response.status, body: response.body };
        }),
      );
      if (sources.length === 0) return [];

      return [{
        providerId: PLAVIO_PROVIDER_ID,
        providerEpisodeId: `${query.kind}:${query.id}:${query.season ?? 0}:${query.episode ?? 0}`,
        seasonNumber: query.season ?? 0,
        episodeNumber: query.episode ?? 0,
        sources,
      }];
    },
  };
}
