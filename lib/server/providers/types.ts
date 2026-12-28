// The provider contract.
//
// A provider is anything that can turn "this episode of this title" into a
// list of playable media URLs. The app ships two kinds that need no code
// (a static map and a generic page scraper, both configured in JSON), and the
// interface below is how a site-specific adapter is added when the generic
// scraper is not enough.
//
// The rule that keeps the app safe: a provider returns *upstream* URLs and
// the metadata needed to fetch them. The resolver turns those into
// same-origin proxy URLs, and only the proxy ever talks to the provider.

export type MediaKind = 'movie' | 'tv';

export interface ProviderSubtitle {
  readonly url: string;
  /** BCP-47-ish language tag: 'en', 'es', 'pt'. */
  readonly language: string;
  readonly label?: string;
  readonly kind?: 'subtitles' | 'captions';
  readonly default?: boolean;
}

export interface ProviderAudioTrack {
  readonly id: string;
  readonly label: string;
  readonly language: string;
  readonly channels?: string;
}

export interface ProviderSourceCandidate {
  /** The upstream media URL — a master playlist, a media playlist or a file. */
  readonly url: string;
  readonly kind: 'hls' | 'mp4';
  /** '2160p' | '1080p' | '720p' | '480p' | 'auto'. */
  readonly quality?: string;
  /** Some CDNs check the Referer of the media request. */
  readonly referer?: string;
  /** Extra headers the media request needs. */
  readonly headers?: Record<string, string>;
  readonly subtitles?: readonly ProviderSubtitle[];
  readonly audioTracks?: readonly ProviderAudioTrack[];
  readonly sizeBytes?: number;
  /** A human note shown next to the server row ("1080p · CDN"). */
  readonly label?: string;
}

export interface ProviderEpisode {
  readonly providerId: string;
  /** The provider's own id for this episode. */
  readonly providerEpisodeId: string;
  readonly seasonNumber: number;
  readonly episodeNumber: number;
  readonly title?: string;
  readonly sources: readonly ProviderSourceCandidate[];
}

export interface ProviderQuery {
  readonly kind: MediaKind;
  /** The IMDb id ("tt1375666") — the most reliable key a provider can match. */
  readonly id?: string;
  readonly title: string;
  readonly originalTitle?: string;
  readonly year?: number;
  /** 1-based season number for a series. */
  readonly season?: number;
  /** 1-based episode number for a series. */
  readonly episode?: number;
  readonly episodeTitle?: string;
  /**
   * Runtime in minutes, when the catalog knows it. A provider that matches
   * by name alone — the Archive matches by title and year — uses it to tell
   * the film apart from a short clip or a fan edit with the same name.
   */
  readonly runtimeMinutes?: number;
}

export interface Provider {
  readonly id: string;
  readonly label: string;
  /** Higher wins: the resolver asks the best providers first. */
  readonly priority: number;
  readonly kinds: readonly MediaKind[];
  /**
   * Finds the episode and its playable sources.
   *
   * Returns an empty array when the provider simply does not carry the title
   * — that is not an error, it is an answer. A thrown error means the provider
   * could not be reached and is reported as such.
   */
  resolve(query: ProviderQuery): Promise<readonly ProviderEpisode[]>;
}
