import assert from 'node:assert/strict';
import test from 'node:test';
import { findNextEpisode, findTitlePlayback, findTitleResume } from '../lib/utils.ts';

const point = (t, at, dur = 1_000) => ({ t, dur, at });

test('a movie resumes from its saved position', () => {
  const resume = findTitleResume({ 'movie:tt123': point(240, 10) }, 'tt123', 'movie');
  assert.equal(resume?.key, 'movie:tt123');
  assert.equal(resume?.point.t, 240);
  assert.equal(resume?.season, undefined);
});

test('a series resumes the most recently watched episode', () => {
  const resume = findTitleResume(
    {
      'tv:tt123:1:1': point(200, 10),
      'tv:tt123:2:4': point(360, 30),
      'tv:tt123:1:3': point(280, 20),
      'tv:tt999:3:1': point(900, 40),
    },
    'tt123',
    'tv',
  );
  assert.equal(resume?.key, 'tv:tt123:2:4');
  assert.equal(resume?.season, 2);
  assert.equal(resume?.episode, 4);
});

test('new but insignificant progress does not hide a useful resume point', () => {
  const resume = findTitleResume(
    {
      'tv:tt123:1:1': point(240, 10),
      'tv:tt123:1:2': point(20, 20),
      'tv:tt123:1:3': point(950, 30),
    },
    'tt123',
    'tv',
  );
  assert.equal(resume?.key, 'tv:tt123:1:1');
});

test('archive ids containing colons retain their full identity', () => {
  const resume = findTitleResume(
    { 'tv:ia:classic-show:2:3': point(300, 10) },
    'ia:classic-show',
    'tv',
  );
  assert.equal(resume?.key, 'tv:ia:classic-show:2:3');
  assert.equal(resume?.season, 2);
  assert.equal(resume?.episode, 3);
});

test('titles without a worthwhile resume point return nothing', () => {
  assert.equal(findTitleResume({ 'movie:tt123': point(30, 10) }, 'tt123', 'movie'), undefined);
  assert.equal(findTitleResume({ 'movie:tt123': point(240, 10) }, 'tt999', 'movie'), undefined);
});

const episode = (seasonNumber, episodeNumber) => ({
  id: seasonNumber * 100 + episodeNumber,
  seasonNumber,
  episodeNumber,
  title: `Episode ${episodeNumber}`,
});
const details = {
  seasons: [
    { id: 1, number: 1, name: 'Season 1', episodeCount: 2 },
    { id: 2, number: 2, name: 'Season 2', episodeCount: 0 },
    { id: 3, number: 3, name: 'Season 3', episodeCount: 1 },
  ],
  episodes: {
    1: [episode(1, 1), episode(1, 2)],
    2: [],
    3: [episode(3, 1)],
  },
};

test('finishing an episode makes the title play action advance to the next one', () => {
  const playback = findTitlePlayback(
    { 'tv:tt123:1:1': { ...point(1_000, 20), completed: true } },
    'tt123',
    'tv',
    details,
  );
  assert.equal(playback.season, 1);
  assert.equal(playback.episode, 2);
  assert.equal(playback.resume, undefined);
});

test('finishing a season advances to the first episode of the next available season', () => {
  const next = findNextEpisode(details, 1, 2);
  assert.equal(next?.seasonNumber, 3);
  assert.equal(next?.episodeNumber, 1);

  const playback = findTitlePlayback(
    { 'tv:tt123:1:2': { ...point(1_000, 20), completed: true } },
    'tt123',
    'tv',
    details,
  );
  assert.equal(playback.season, 3);
  assert.equal(playback.episode, 1);
});

test('new in-progress activity still takes precedence over older completions', () => {
  const playback = findTitlePlayback(
    {
      'tv:tt123:1:1': { ...point(1_000, 10), completed: true },
      'tv:tt123:1:2': point(240, 20),
    },
    'tt123',
    'tv',
    details,
  );
  assert.equal(playback.season, 1);
  assert.equal(playback.episode, 2);
  assert.equal(playback.resume?.key, 'tv:tt123:1:2');
});

test('a just-started episode remains the play target instead of moving backward', () => {
  const playback = findTitlePlayback(
    {
      'tv:tt123:1:1': { ...point(1_000, 10), completed: true },
      'tv:tt123:1:2': point(20, 20),
    },
    'tt123',
    'tv',
    details,
  );
  assert.equal(playback.season, 1);
  assert.equal(playback.episode, 2);
  assert.equal(playback.resume, undefined);
});

test('a title with no activity plays its first available episode', () => {
  const playback = findTitlePlayback({}, 'tt123', 'tv', details);
  assert.equal(playback.season, 1);
  assert.equal(playback.episode, 1);
});
