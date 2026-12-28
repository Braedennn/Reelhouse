import assert from 'node:assert/strict';
import test from 'node:test';
import { qualityLabel, selectQualityLevel } from '../lib/quality.ts';

const levels = [
  { index: 0, width: 640, height: 266, bitrate: 730_000 },
  { index: 1, width: 1280, height: 534, bitrate: 2_380_000 },
  { index: 2, width: 1920, height: 800, bitrate: 4_410_000 },
  { index: 3, width: 3840, height: 1600, bitrate: 12_000_000 },
];

test('scope renditions use their width-based quality class', () => {
  assert.equal(qualityLabel(levels[2]), '1080p');
  assert.equal(qualityLabel(levels[1]), '720p');
  assert.equal(qualityLabel(levels[0]), '360p');
  assert.equal(qualityLabel({ width: 2560, height: 1066 }), '1440p');
});

test('auto starts on the best rendition', () => {
  assert.equal(selectQualityLevel(levels)?.index, 3);
});

test('an explicit preference never selects a higher class', () => {
  assert.equal(selectQualityLevel(levels, '1080p')?.index, 2);
  assert.equal(selectQualityLevel(levels, '720p')?.index, 1);
  assert.equal(selectQualityLevel(levels, '480p')?.index, 0);
});

test('a preference below the ladder selects the lowest available rung', () => {
  assert.equal(selectQualityLevel(levels, '240p')?.index, 0);
});
