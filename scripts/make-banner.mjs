// Draws the Android TV banner and launcher icons.
//
// The mark is a champagne film reel: a warm projector-light disc with six
// dark sprocket windows and a brass hub, sitting in a deep burgundy plaque.
// It is drawn at the banner's own size so nothing is resampled.

import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const GOLD_STOPS = `
      <stop offset="0%" stop-color="#F7E7C3"/>
      <stop offset="46%" stop-color="#D7B77A"/>
      <stop offset="100%" stop-color="#A57B3F"/>`;

const REEL_HOLES = Array.from({ length: 6 }, (_, index) => {
  const angle = (Math.PI * index) / 3;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

function reel(cx, cy, radius) {
  const orbit = radius * 0.51;
  const hole = radius * 0.142;
  const hub = radius * 0.218;
  const pin = radius * 0.068;
  return `
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="url(#g)"/>
    <circle cx="${cx}" cy="${cy}" r="${radius * 0.89}" fill="none" stroke="#6F4D25" stroke-opacity="0.34" stroke-width="${radius * 0.025}"/>
    ${REEL_HOLES.map(({ x, y }) => `<circle cx="${(cx + x * orbit).toFixed(2)}" cy="${(cy + y * orbit).toFixed(2)}" r="${hole.toFixed(2)}" fill="#24141C"/>`).join('')}
    <circle cx="${cx}" cy="${cy}" r="${hub.toFixed(2)}" fill="#24141C"/>
    <circle cx="${cx}" cy="${cy}" r="${pin.toFixed(2)}" fill="#D7B77A"/>`;
}

const MARK = `
<svg width="320" height="180" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      ${GOLD_STOPS}
    </linearGradient>
  </defs>
  <rect width="320" height="180" fill="#0C090B"/>
  ${reel(160, 90, 50)}
</svg>`;

const res = join(root, 'android', 'app', 'src', 'main', 'res');
const out = join(res, 'drawable-xhdpi', 'banner.png');

await sharp(Buffer.from(MARK)).png().toFile(out);

const GRADIENT = `
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      ${GOLD_STOPS}
    </linearGradient>
  </defs>`;

/** The same proportions as the Windows icon, in a 108-unit icon viewport. */
function launcherMark(radius = 34) {
  return reel(54, 54, radius);
}

function legacyIcon(size, round) {
  const plate = round
    ? '<circle cx="54" cy="54" r="52" fill="#171014"/>'
    : '<rect x="2" y="2" width="104" height="104" rx="18" fill="#171014"/>';
  return `<svg width="${size}" height="${size}" viewBox="0 0 108 108" xmlns="http://www.w3.org/2000/svg">
    ${GRADIENT}${plate}${launcherMark()}
  </svg>`;
}

function adaptiveForeground(size) {
  // Adaptive launchers mask the outer 108dp canvas. Keep the reel within the
  // central 66dp safe zone so circular and squircle masks never clip it.
  return `<svg width="${size}" height="${size}" viewBox="0 0 108 108" xmlns="http://www.w3.org/2000/svg">
    ${GRADIENT}${launcherMark(30)}
  </svg>`;
}

async function writeIcon(svg, size, target) {
  // Render large and sample down so the reel stays crisp at mdpi.
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(target);
}

const densities = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
];

for (const [density, scale] of densities) {
  const directory = join(res, `mipmap-${density}`);
  mkdirSync(directory, { recursive: true });
  const legacySize = Math.round(48 * scale);
  const foregroundSize = Math.round(108 * scale);
  await writeIcon(legacyIcon(legacySize * 4, false), legacySize, join(directory, 'ic_launcher.png'));
  await writeIcon(legacyIcon(legacySize * 4, true), legacySize, join(directory, 'ic_launcher_round.png'));
  await writeIcon(adaptiveForeground(foregroundSize * 4), foregroundSize, join(directory, 'ic_launcher_foreground.png'));
}

console.log('DONE');
console.log(`  ${out}`);
console.log('  Reelhouse launcher icons: mdpi through xxxhdpi (legacy, round, adaptive)');
