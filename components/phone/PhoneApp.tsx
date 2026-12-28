'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Check, House, Play, Plus, Search } from 'lucide-react';
import { fetchCatalog, fetchSearch, fetchSources, fetchTitle } from '@/lib/api';
import { playNative } from '@/lib/android/native-player';
import { getPrefs, getProgressFor, saveProgress, useList, useProgressMap } from '@/lib/store';
import { formatRuntime, formatTime, isResumeWorthwhile, progressKey } from '@/lib/utils';
import type { Episode, MediaKind, MediaSummary } from '@/lib/types';

function link(media: MediaSummary) {
  return `#${media.kind}/${encodeURIComponent(media.id)}`;
}

function Poster({ item }: { item: MediaSummary }) {
  return (
    <a href={link(item)} className="block min-w-0">
      <div className="aspect-[2/3] overflow-hidden rounded-xl bg-white/5">
        {item.poster && <img src={item.poster} alt="" loading="lazy" className="h-full w-full object-cover" />}
      </div>
      <p className="mt-2 truncate text-sm font-medium">{item.title}</p>
      <p className="text-xs text-white/60">{item.year}</p>
    </a>
  );
}

function Shelf({ title, items }: { title: string; items: readonly MediaSummary[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-3 px-4 text-lg font-semibold">{title}</h2>
      <div className="grid auto-cols-[35%] grid-flow-col gap-3 overflow-x-auto px-4 sm:auto-cols-[155px]">
        {items.map(item => <Poster key={link(item)} item={item} />)}
      </div>
    </section>
  );
}

function Details({ kind, id }: { kind: MediaKind; id: string }) {
  const query = useQuery({ queryKey: ['title', kind, id], queryFn: () => fetchTitle(id, kind) });
  const { list, toggle } = useList();
  const progress = useProgressMap();
  const [season, setSeason] = React.useState<number>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const active = React.useRef(0);
  React.useEffect(() => () => { active.current++; }, []);
  const detail = query.data;
  if (!detail) return <Status failed={query.isError} retry={() => void query.refetch()} />;
  const { media, episodes } = detail;
  const seasons = Object.keys(episodes).map(Number).sort((a, b) => a - b);
  const recent = Object.entries(progress)
    .filter(([key]) => key.startsWith(`tv:${id}:`))
    .sort((a, b) => b[1].at - a[1].at)[0]?.[1];
  const selected = season ?? recent?.season ?? seasons.find(n => n > 0) ?? seasons[0] ?? 1;
  const entries = episodes[selected] ?? [];
  const episode = entries.find(e => e.episodeNumber === recent?.episode) ?? entries[0];
  const keyFor = (entry?: Episode) => progressKey(id, kind, entry?.seasonNumber, entry?.episodeNumber);
  const point = progress[keyFor(episode)];

  async function play(entry?: Episode) {
    const request = ++active.current;
    setBusy(true);
    setError(false);
    try {
      const prefs = getPrefs();
      const key = keyFor(entry);
      const saved = getProgressFor(key);
      const startAt = saved && !saved.completed && isResumeWorthwhile(saved.t, saved.dur) ? saved.t : 0;
      const result = await fetchSources({
        kind, id, title: media.title, year: media.year, runtimeMinutes: entry?.runtime ?? media.runtime,
        season: entry?.seasonNumber, episode: entry?.episodeNumber, preferredQuality: prefs.quality,
      });
      const record = (time: number, duration: number, completed = false) => {
        if (duration > 0) saveProgress(key, {
          t: time, dur: duration, completed, season: entry?.seasonNumber,
          episode: entry?.episodeNumber, episodeTitle: entry?.title,
        });
      };
      for (const source of result.sources) {
        if (active.current !== request) return;
        if (source.alive === false) continue;
        try {
          const playback = await playNative({
            src: source.proxyUrl, kind: source.kind, subtitles: source.subtitles, startAt,
            title: entry ? `${media.title} · ${entry.title}` : media.title,
            preferredQuality: prefs.quality, autoPlay: true, pictureFit: prefs.fit,
          }, event => record(event.position, event.duration));
          if (playback.error) continue;
          record(playback.position, playback.duration, playback.ended);
          return;
        } catch {
          // Try the next playable server.
        }
      }
      if (request === active.current) setError(true);
    } catch {
      if (request === active.current) setError(true);
    } finally {
      if (request === active.current) setBusy(false);
    }
  }

  return (
    <article>
      <div className="relative h-[32vh] overflow-hidden">
        {(media.backdrop || media.poster) && <img alt="" src={media.backdrop || media.poster || ''} className="h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-void to-transparent" />
      </div>
      <div className="relative -mt-12 px-4">
        <h1 className="text-3xl font-bold">{media.title}</h1>
        <p className="my-3 text-sm text-white/70">{[media.year, formatRuntime(media.runtime), media.genres?.slice(0, 2).join(' / ')].filter(Boolean).join(' · ')}</p>
        <div className="flex gap-2">
          <button disabled={busy || (kind === 'tv' && !episode)} onClick={() => void play(episode)}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-gold px-2 font-semibold text-black disabled:opacity-60">
            <Play size={18} fill="currentColor" />
            {busy ? 'Finding a stream…' : (point && !point.completed && isResumeWorthwhile(point.t, point.dur) ? 'Resume' : 'Play')}
            {!busy && episode && ` S${selected} E${episode.episodeNumber}`}
          </button>
          <button aria-label="My list" aria-pressed={list.includes(keyForList(kind, id))}
            className="grid h-12 w-12 place-items-center rounded-xl bg-white/10" onClick={() => toggle(keyForList(kind, id))}>
            {list.includes(keyForList(kind, id)) ? <Check /> : <Plus />}
          </button>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-gold">No stream opened. Tap Play to retry.</p>}
        <p className="my-5 text-sm leading-relaxed text-white/75">{media.overview}</p>
        {kind === 'tv' && <section>
          <select aria-label="Season" value={selected} onChange={event => setSeason(Number(event.target.value))}
            className="mb-2 min-h-12 rounded-xl bg-void-800 px-3">
            {seasons.map(n => <option value={n} key={n}>Season {n}</option>)}
          </select>
          {entries.map(e => <button key={e.id} disabled={busy} onClick={() => void play(e)}
            className="flex min-h-14 w-full items-center gap-3 border-b border-white/10 py-3 text-left">
            <span className="text-gold">{e.episodeNumber}</span>
            <span className="flex-1">{e.title}</span>
            {progress[keyFor(e)] && <span className="text-xs text-white/60">{formatTime(progress[keyFor(e)]!.t)}</span>}
            <Play size={16} />
          </button>)}
          {!entries.length && <p>No episodes available.</p>}
        </section>}
      </div>
      <Shelf title="More like this" items={detail.similar} />
    </article>
  );
}

function keyForList(kind: MediaKind, id: string) {
  return `${kind}/${encodeURIComponent(id)}`;
}

function Status({ failed, retry }: { failed: boolean; retry: () => void }) {
  return <div className="grid min-h-64 place-items-center text-gold">
    {failed ? <button className="p-4" onClick={retry}>Couldn’t load titles. Tap to retry.</button> : 'Loading…'}
  </div>;
}

function Saved({ path }: { path: string }) {
  const [kind, encoded] = path.split('/');
  const id = decodeURIComponent(encoded ?? '');
  const { data } = useQuery({ queryKey: ['title', kind, id], queryFn: () => fetchTitle(id, kind === 'tv' ? 'tv' : 'movie') });
  return data ? <Poster item={data.media} /> : <a href={`#${path}`} className="rounded-xl bg-white/5 p-3">{id}</a>;
}

export default function PhoneApp() {
  const [route, setRoute] = React.useState('');
  const [term, setTerm] = React.useState('');
  const [query, setQuery] = React.useState('');
  const { list } = useList();
  const progress = useProgressMap();
  React.useEffect(() => {
    const navigate = () => { setRoute(location.hash.slice(1)); window.scrollTo(0, 0); };
    navigate();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  React.useEffect(() => {
    const timer = setTimeout(() => setQuery(term.trim()), 350);
    return () => clearTimeout(timer);
  }, [term]);
  const home = useQuery({ queryKey: ['catalog'], queryFn: fetchCatalog, enabled: !route });
  const search = useQuery({ queryKey: ['search', query], queryFn: () => fetchSearch(query), enabled: route === 'search' && !!query });
  const [kind, encoded] = route.split('/');
  const details = encoded && (kind === 'tv' || kind === 'movie');
  const hero = home.data?.hero[0] ?? home.data?.trending[0];
  const recent = Array.from(new Set(Object.entries(progress).filter(([, point]) => !point.completed && isResumeWorthwhile(point.t, point.dur))
    .sort((a,b) => b[1].at - a[1].at).map(([key]) => key.split(':').slice(0, 2).join('/'))));
  const grid = 'grid grid-cols-3 gap-3 px-4 sm:grid-cols-5';
  return (
    <main className="mx-auto min-h-screen max-w-3xl pb-28 text-white" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <header className="flex h-14 items-center gap-2 px-4">
        {details && <button aria-label="Back" className="grid h-11 w-11 place-items-center" onClick={() => history.length > 1 ? history.back() : location.hash = ''}><ArrowLeft /></button>}
        <a href="#" className="font-bold tracking-[0.16em]">REEL<span className="text-gold">HOUSE</span></a>
      </header>
      {details ? <Details key={route} kind={kind} id={decodeURIComponent(encoded)} /> :
        route === 'search' ? <>
          <input type="search" placeholder="Search films and shows" aria-label="Search" value={term} onChange={event => setTerm(event.target.value)}
            className="mx-4 mb-5 h-12 w-[calc(100%-2rem)] rounded-xl bg-white/10 px-4" />
          {query && !search.data && <Status failed={search.isError} retry={() => void search.refetch()} />}
          {search.data?.length === 0 && <p className="px-4">No matches found.</p>}
          <div className={grid}>{search.data?.map(item => <Poster item={item} key={link(item)} />)}</div>
        </> : route === 'list' ? <>
          <h1 className="mb-5 px-4 text-2xl font-semibold">My list</h1>
          {!list.length && <p className="px-4 text-white/60">Tap + on a title to save it here.</p>}
          <div className={grid}>{list.map(path => <Saved path={path} key={path} />)}</div>
        </> : !home.data ? <Status failed={home.isError} retry={() => void home.refetch()} /> : <>
          {hero && <a href={link(hero)} className="relative mx-4 block aspect-[5/4] overflow-hidden rounded-2xl bg-white/5 sm:aspect-video">
            {hero.backdrop && <img className="h-full w-full object-cover" alt="" src={hero.backdrop} />}
            <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black via-black/20 to-transparent p-5">
              <span className="text-xs font-bold uppercase tracking-widest text-gold">Featured</span>
              <h1 className="mt-2 text-3xl font-bold">{hero.title}</h1>
            </div>
          </a>}
          {recent.length > 0 && <><h2 className="mb-3 mt-6 px-4 text-lg font-semibold">Continue watching</h2>
            <div className={grid}>{recent.slice(0, 6).map(path => <Saved key={path} path={path} />)}</div></>}
          <Shelf title="Trending" items={home.data.trending} />
          <Shelf title="Popular movies" items={home.data.popularMovies} />
          <Shelf title="Popular shows" items={home.data.popularShows} />
          <Shelf title="Top rated movies" items={home.data.topRatedMovies} />
          <Shelf title="Top rated shows" items={home.data.topRatedShows} />
        </>}
      <nav className="fixed inset-x-0 bottom-0 flex justify-around border-t border-white/10 bg-void-900" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {([['', 'Home', House], ['search', 'Search', Search], ['list', 'My list', Bookmark]] as const).map(([path, label, Icon]) =>
          <a href={`#${path}`} key={path} className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-xs ${route === path ? 'text-gold' : 'text-white/65'}`}>
            <Icon size={21} />{label}
          </a>)}
      </nav>
    </main>
  );
}
