// Shared shapes between the catalog, the resolver and the player.

export type MediaKind = 'movie' | 'tv';

/**
 * Titles are keyed by IMDb id ("tt1375666"). It is the key a provider is most
 * likely to file things under, so the resolver can match on it directly.
 */
export type MediaId = string;

export interface MediaSummary {
  readonly id: MediaId;
  readonly kind: MediaKind;
  readonly title: string;
  readonly originalTitle?: string;
  readonly overview?: string;
  readonly poster?: string | null;
  readonly backdrop?: string | null;
  readonly logo?: string | null;
  readonly year?: number;
  readonly rating?: number;
  readonly voteCount?: number;
  readonly runtime?: number;
  readonly genres?: readonly string[];
  readonly tagline?: string;
  readonly certification?: string;
}

export interface Season {
  readonly id: number;
  readonly number: number;
  readonly name: string;
  readonly episodeCount: number;
  readonly poster?: string | null;
  readonly overview?: string;
}

export interface Season {
  readonly id: number;
  readonly number: number;
  readonly name: string;
  readonly episodeCount: number;
  readonly poster?: string | null;
  readonly overview?: string;
}

export interface Episode {
  readonly id: number;
  readonly seasonNumber: number;
  readonly episodeNumber: number;
  readonly title: string;
  readonly overview?: string;
  readonly still?: string | null;
  readonly runtime?: number;
  readonly airDate?: string;
  readonly rating?: number;
}

export interface CastMember {
  readonly id: number;
  readonly name: string;
  readonly character?: string;
  readonly profile?: string | null;
}

export interface CrewMember {
  readonly id: number;
  readonly name: string;
  readonly job?: string;
  readonly department?: string;
  readonly profile?: string | null;
}

export interface Trailer {
  readonly key: string;
  readonly site: string;
  readonly name: string;
  readonly type?: string;
}

export interface Collection {
  readonly id: number;
  readonly name: string;
  readonly parts: readonly MediaSummary[];
}

export interface TitleDetails {
  readonly media: MediaSummary;
  readonly tagline?: string;
  readonly status?: string;
  readonly homepage?: string;
  readonly cast: readonly CastMember[];
  readonly crew: readonly CrewMember[];
  readonly trailer?: Trailer;
  readonly seasons: readonly Season[];
  readonly episodes: Readonly<Record<number, readonly Episode[]>>;
  readonly similar: readonly MediaSummary[];
  readonly recommendations: readonly MediaSummary[];
  readonly collection?: Collection;
  readonly keywords?: readonly string[];
}

/* ------------------------------------------------------------------ */
/* Playback                                                            */
/* ------------------------------------------------------------------ */

export type StreamKind = 'hls' | 'mp4';

export interface SubtitleTrack {
  readonly id: string;
  readonly label: string;
  readonly language: string;
  /** Same-origin URL the player attaches as a <track>. */
  readonly url: string;
  readonly kind?: 'subtitles' | 'captions';
  readonly default?: boolean;
}

export interface AudioTrack {
  readonly id: string;
  readonly label: string;
  readonly language: string;
  readonly channels?: string;
}

export interface PlaybackSource {
  /** Stable within a resolve — the player addresses the server by this id. */
  readonly id: string;
  readonly providerId: string;
  readonly providerLabel: string;
  readonly kind: StreamKind;
  /** '2160p' | '1080p' | '720p' | '480p' | 'auto' */
  readonly quality: string;
  /** Same-origin URL the player loads. The upstream URL never leaves the server. */
  readonly proxyUrl: string;
  readonly latencyMs?: number;
  readonly alive?: boolean;
  /** When not alive: the upstream complaint that made it so. */
  readonly note?: string;
  readonly score?: number;
  readonly sizeBytes?: number;
  readonly subtitles: readonly SubtitleTrack[];
  readonly audioTracks: readonly AudioTrack[];
  readonly stale?: boolean;
}

export type ResolveState =
  /** At least one source answered and is playable. */
  | 'ready'
  /** Nothing is published for this episode yet. */
  | 'empty'
  /** The providers could not be reached. */
  | 'unknown';

export interface ResolveResult {
  readonly state: ResolveState;
  readonly sources: readonly PlaybackSource[];
  /** Which providers were consulted, and what each of them said. */
  readonly providers: readonly ProviderReport[];
  readonly resolvedAt: number;
}

export interface ProviderReport {
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly sourceCount: number;
  readonly note?: string;
  readonly elapsedMs: number;
}

export interface CatalogSection {
  readonly id: string;
  readonly title: string;
  readonly items: readonly MediaSummary[];
}

export interface CatalogHome {
  readonly hero: readonly MediaSummary[];
  readonly trending: readonly MediaSummary[];
  readonly trendingWeekly?: readonly MediaSummary[];
  readonly popularMovies: readonly MediaSummary[];
  readonly popularShows: readonly MediaSummary[];
  readonly topRatedMovies: readonly MediaSummary[];
  readonly topRatedShows: readonly MediaSummary[];
  readonly nowPlaying?: readonly MediaSummary[];
  readonly comingSoon?: readonly MediaSummary[];
  readonly newMovies?: readonly MediaSummary[];
  readonly newShows?: readonly MediaSummary[];
  /** Public-domain features from the Internet Archive. */
  readonly publicDomain?: readonly MediaSummary[];
  /** Complete classic series from the Internet Archive. */
  readonly classicTv?: readonly MediaSummary[];
  readonly genres: readonly { id: number; name: string }[];
}
