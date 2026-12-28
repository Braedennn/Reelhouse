// The Android-side API surface.
//
// The pages import the same four functions they always have from @/lib/api;
// on Android those names answer from the local client instead of a server
// route, so not a single TV page knows the difference.

import { androidGet, isAndroid } from './http';
import { androidSourcePeek } from './source-probe-http';
import { androidHome, androidSearch, androidTitle } from './catalog';
import {
  PLAVIO_PROVIDER_ID,
  PLAVIO_PROVIDER_LABEL,
  plavioCandidates,
} from '@/lib/plavio';
import {
  VIDLINK_PROVIDER_ID,
  VIDLINK_PROVIDER_LABEL,
  vidlinkCandidates,
} from '@/lib/vidlink';
import { registerSourceHeaders, schemeUrl } from './hls-loader';
import type { CatalogHome, MediaKind, PlaybackSource, ProviderReport, ResolveResult } from '@/lib/types';
import type { ProviderSourceCandidate } from '@/lib/server/providers/types';
import { qualityValue } from '@/lib/quality';
import {
  androidSourceScore,
  mapAndroidProbes,
  probeAndroidSource,
  unprobedAndroidSource,
} from './source-probe';

interface SourceEntry {
  readonly source: ProviderSourceCandidate;
  readonly providerId: string;
  readonly providerLabel: string;
}

async function settleProvider<T>(promise: Promise<T>, label: string): Promise<PromiseSettledResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled: Promise<PromiseSettledResult<T>> = promise.then(
    (value) => ({ status: 'fulfilled', value } as const),
    (reason) => ({ status: 'rejected', reason } as const),
  );
  const deadline = new Promise<PromiseSettledResult<T>>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'rejected', reason: new Error(`${label} timed out`) }), 15_000);
  });
  try {
    return await Promise.race([settled, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function androidSourcesResult(query: {
  kind: MediaKind;
  id: string;
  season?: number;
  episode?: number;
  title?: string;
  year?: number;
  preferredQuality?: string;
}): Promise<ResolveResult> {
  const started = Date.now();
  const [plavioResult, vidlinkResult] = await Promise.all([
    settleProvider(plavioCandidates(
      { ...query, title: query.title ?? query.id },
      async (url) => {
        const response = await androidGet(url, { timeoutMs: 15_000 });
        return { status: response.status, body: response.body };
      },
    ), PLAVIO_PROVIDER_LABEL),
    settleProvider(vidlinkCandidates(query, async (url, options) => {
      const response = await androidGet(url, {
        headers: options?.headers,
        timeoutMs: 12_000,
      });
      return { status: response.status, body: response.body };
    }), VIDLINK_PROVIDER_LABEL),
  ]);

  const plavio = plavioResult.status === 'fulfilled' ? plavioResult.value : [];
  const vidlink = vidlinkResult.status === 'fulfilled' ? vidlinkResult.value : [];
  const entries: SourceEntry[] = [];
  const seen = new Set<string>();
  const add = (
    candidates: readonly ProviderSourceCandidate[],
    providerId: string,
    providerLabel: string,
  ) => {
    for (const source of candidates) {
      if (seen.has(source.url)) continue;
      seen.add(source.url);
      entries.push({ source, providerId, providerLabel });
    }
  };

  if (qualityValue(query.preferredQuality ?? 'auto') === 0) {
    add(plavio.filter((source) => source.kind === 'hls'), PLAVIO_PROVIDER_ID, PLAVIO_PROVIDER_LABEL);
    add(vidlink, VIDLINK_PROVIDER_ID, VIDLINK_PROVIDER_LABEL);
    add(plavio.filter((source) => source.kind !== 'hls'), PLAVIO_PROVIDER_ID, PLAVIO_PROVIDER_LABEL);
  } else {
    add(plavio.slice(0, 1), PLAVIO_PROVIDER_ID, PLAVIO_PROVIDER_LABEL);
    add(vidlink, VIDLINK_PROVIDER_ID, VIDLINK_PROVIDER_LABEL);
    add(plavio.slice(1), PLAVIO_PROVIDER_ID, PLAVIO_PROVIDER_LABEL);
  }

  // Measure real media transfers on Android instead of trusting the provider's
  // order. Playlist audio renditions are inspected during the same preflight.
  const probes = await mapAndroidProbes(
    entries,
    6,
    Date.now() + 8_000,
    (entry) => probeAndroidSource(
      entry.source,
      { get: androidGet, peek: androidSourcePeek },
      query.preferredQuality,
    ),
  );
  const inspected = entries.map((entry, index) => ({
    ...entry,
    probe: probes[index] ?? unprobedAndroidSource(entry.source),
  })).filter((entry) => !entry.probe.foreignOnly);

  // Once a usable English source exists, never fall through to an unknown
  // language server after an error. If every English probe failed, unknown
  // tracks remain a last resort and Media3 still rejects decoded foreign audio.
  const hasUsableEnglish = inspected.some((entry) => entry.probe.hasEnglish && entry.probe.alive !== false);
  const eligible = (hasUsableEnglish ? inspected.filter((entry) => entry.probe.hasEnglish) : inspected)
    .sort((a, b) => androidSourceScore(b.source, b.probe, query.preferredQuality)
      - androidSourceScore(a.source, a.probe, query.preferredQuality));

  const ready: PlaybackSource[] = eligible.map(({ source, providerId, providerLabel, probe }, index) => {
    const headers = {
      ...source.headers,
      ...(source.referer ? { referer: source.referer } : {}),
    };
    registerSourceHeaders(source.url, headers);
    const id = `android-${providerId}-${index}`;
    return {
      id,
      providerId,
      providerLabel: source.label ?? providerLabel,
      kind: source.kind,
      quality: source.quality ?? 'auto',
      proxyUrl: source.kind === 'hls' ? schemeUrl('man', source.url) : source.url,
      latencyMs: probe.latencyMs || undefined,
      alive: probe.alive,
      note: probe.note,
      score: androidSourceScore(source, probe, query.preferredQuality),
      sizeBytes: source.sizeBytes,
      subtitles: (source.subtitles ?? []).map((track, subtitleIndex) => ({
        id: `${id}-sub-${subtitleIndex}`,
        label: track.label ?? track.language.toUpperCase(),
        language: track.language,
        url: track.url,
        kind: track.kind ?? 'subtitles',
        default: track.default,
      })),
      audioTracks: probe.audioTracks.map((track) => ({
        id: track.id,
        label: track.label,
        language: track.language,
        channels: track.channels,
      })),
    };
  });

  const report = (
    id: string,
    label: string,
    result: PromiseSettledResult<readonly ProviderSourceCandidate[]>,
  ): ProviderReport => ({
    id,
    label,
    ok: result.status === 'fulfilled',
    sourceCount: result.status === 'fulfilled' ? result.value.length : 0,
    note: result.status === 'rejected'
      ? result.reason instanceof Error ? result.reason.message : `${label} could not be reached`
      : undefined,
    elapsedMs: Date.now() - started,
  });
  const providers = [
    report(PLAVIO_PROVIDER_ID, PLAVIO_PROVIDER_LABEL, plavioResult),
    report(VIDLINK_PROVIDER_ID, VIDLINK_PROVIDER_LABEL, vidlinkResult),
  ];

  return {
    state: ready.length > 0
      ? 'ready'
      : providers.some((provider) => !provider.ok) ? 'unknown' : 'empty',
    sources: ready,
    providers,
    resolvedAt: Date.now(),
  };
}

export { androidHome, androidSearch, androidTitle, isAndroid, schemeUrl };
export { registerReferer } from './hls-loader';
