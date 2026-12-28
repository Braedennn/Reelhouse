// Client-side API access.
//
// On the desktop and Windows builds every call goes to this app's own routes
// — the renderer never talks to the catalog or to a source host, because the
// server owns the upstream URLs. The Android build has no server, so the
// same four names answer from the local client instead, talking to those
// hosts through Capacitor's native HTTP plugin. Pages import these names
// and know nothing about the difference.

import type {
  CatalogHome,
  MediaKind,
  MediaId,
  MediaSummary,
  ResolveResult,
  TitleDetails,
} from '@/lib/types';

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!response.ok) {
    throw new Error(payload?.error ?? `Request failed (${response.status})`);
  }
  if (!payload) throw new Error('Empty response');
  return payload;
}

/** True when the client itself can serve these calls (the Android app). */
async function androidRuntime(): Promise<boolean> {
  const { isAndroid } = await import('./android/http');
  return isAndroid();
}

export async function fetchCatalog(): Promise<CatalogHome> {
  if (await androidRuntime()) {
    const { androidHome } = await import('./android/catalog');
    return androidHome();
  }
  return getJson<CatalogHome>('/api/catalog');
}

export async function fetchSearch(
  query: string,
  kind: MediaKind | 'all' = 'all',
): Promise<MediaSummary[]> {
  if (await androidRuntime()) {
    const { androidSearch } = await import('./android/catalog');
    return androidSearch(query, kind);
  }
  const payload = await getJson<{ results: MediaSummary[] }>(
    `/api/search?q=${encodeURIComponent(query)}&kind=${kind}`,
  );
  return payload.results;
}

export async function fetchTitle(id: MediaId, kind: MediaKind): Promise<TitleDetails> {
  if (await androidRuntime()) {
    const { androidTitle } = await import('./android/catalog');
    return androidTitle(id, kind);
  }
  const payload = await getJson<{ details: TitleDetails }>(`/api/title/${id}?kind=${kind}`);
  return payload.details;
}

export interface SourcesParams {
  readonly kind: MediaKind;
  readonly id: MediaId;
  readonly title: string;
  readonly year?: number;
  readonly season?: number;
  readonly episode?: number;
  readonly episodeTitle?: string;
  /** Runtime in minutes, when the catalog knows it. */
  readonly runtimeMinutes?: number;
  readonly preferredProvider?: string;
  readonly preferredQuality?: string;
  readonly fresh?: boolean;
}

export async function fetchSources(params: SourcesParams): Promise<ResolveResult> {
  if (await androidRuntime()) {
    const { androidSourcesResult } = await import('./android/api');
    return androidSourcesResult({
      kind: params.kind,
      id: params.id,
      title: params.title,
      year: params.year,
      season: params.season,
      episode: params.episode,
      preferredQuality: params.preferredQuality,
    });
  }
  const search = new URLSearchParams({
    kind: params.kind,
    id: params.id,
    title: params.title,
  });
  if (params.year !== undefined) search.set('year', String(params.year));
  if (params.season !== undefined) search.set('s', String(params.season));
  if (params.episode !== undefined) search.set('e', String(params.episode));
  if (params.episodeTitle) search.set('episodeTitle', params.episodeTitle);
  if (params.runtimeMinutes !== undefined) search.set('runtime', String(params.runtimeMinutes));
  if (params.preferredProvider) search.set('preferred', params.preferredProvider);
  if (params.fresh) search.set('fresh', '1');
  return getJson<ResolveResult>(`/api/sources?${search.toString()}`);
}

export interface AppStatus {
  readonly catalog: { configured: boolean; provider: string; note?: string };
  readonly providers: readonly {
    id: string;
    label: string;
    priority: number;
    kinds: readonly MediaKind[];
    source: 'builtin' | 'file';
  }[];
  readonly providerErrors: readonly { file: string; message: string }[];
  readonly providerLocations: readonly string[];
  readonly version: string;
}

export async function fetchStatus(): Promise<AppStatus> {
  if (await androidRuntime()) {
    // No server on Android: the app reports the sources it carries locally.
    return {
      catalog: { configured: true, provider: 'Cinemeta (Stremio)', note: 'No API key required' },
      providers: [
        { id: 'plaviohd', label: 'PlavioHD', priority: 100, kinds: ['movie', 'tv'], source: 'builtin' },
        { id: 'streamplay-vidlink', label: 'StreamPlay · Vidlink', priority: 90, kinds: ['movie', 'tv'], source: 'builtin' },
      ],
      providerErrors: [],
      providerLocations: [],
      version: process.env.NEXT_PUBLIC_REELHOUSE_VERSION ?? '1.0.0',
    };
  }
  return getJson<AppStatus>('/api/status');
}
