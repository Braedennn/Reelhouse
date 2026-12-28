// Draws the application icon.
//
// The mark is a play wedge cut into a warm gradient disc, on the app's own
// near-black. It is drawn at four times the size and sampled down, which
// is what keeps the 16-pixel version legible instead of a grey smear.
//
// The result is written as a multi-size .ico, because that is what Windows
// and the installer expect.

import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SUPERSAMPLE = 4;

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

/** The app's near-black. */
const BACKDROP = [10, 10, 12];
/** The gradient on the disc, from amber to coral. */
const GRADIENT_FROM = [245, 181, 68];
const GRADIENT_TO = [255, 107, 74];

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Signed distance to a rounded rectangle, negative inside. */
function roundedRectDistance(x, y, halfW, halfH, radius) {
  const dx = Math.abs(x) - (halfW - radius);
  const dy = Math.abs(y) - (halfH - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  return outside + Math.min(Math.max(dx, dy), 0) - radius;
}

/** Signed distance to a triangle, negative inside. */
function triangleDistance(px, py, ax, ay, bx, by, cx, cy) {
  const sign = (x1, y1, x2, y2, x3, y3) => (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3);
  const d1 = sign(px, py, ax, ay, bx, by);
  const d2 = sign(px, py, bx, by, cx, cy);
  const d3 = sign(px, py, cx, cy, ax, ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return hasNeg && hasPos ? Math.abs(d1 + d2 + d3) : -Math.min(Math.abs(d1), Math.abs(d2), Math.abs(d3));
}

/** The colour of one sample, with its coverage in the alpha channel. */
function sample(u, v) {
  // u and v run from 0 to 1 across the canvas.
  const x = u * 2 - 1;
  const y = v * 2 - 1;

  // The rounded backdrop.
  const plate = roundedRectDistance(x, y, 0.96, 0.96, 0.34);
  if (plate > 0) return null;

  // The gradient disc.
  const disc = Math.hypot(x, y + 0.02);
  if (disc <= 0.68) {
    // The play wedge, cut out of the disc.
    const wedge = triangleDistance(x, y, -0.26, -0.34, -0.26, 0.34, 0.34, 0);
    if (wedge <= 0) {
      // A soft edge on the cut, so the wedge does not look chipped.
      const edge = Math.min(1, Math.max(0, 0.5 - wedge * 22));
      const t = Math.min(1, Math.max(0, (x + 0.68) / 1.36));
      const discColour = mix(GRADIENT_FROM, GRADIENT_TO, t * 0.9 + (y + 1) * 0.05);
      return [
        Math.round(discColour[0] * (1 - edge) + BACKDROP[0] * edge),
        Math.round(discColour[1] * (1 - edge) + BACKDROP[1] * edge),
        Math.round(discColour[2] * (1 - edge) + BACKDROP[2] * edge),
        255,
      ];
    }
    const t = Math.min(1, Math.max(0, (x + 0.68) / 1.36));
    const discColour = mix(GRADIENT_FROM, GRADIENT_TO, t * 0.9 + (y + 1) * 0.05);
    return [discColour[0], discColour[1], discColour[2], 255];
  }

  // A warm rim around the disc, fading into the plate.
  const rim = 1 - (disc - 0.68) / 0.12;
  if (rim > 0) {
    const alpha = Math.round(Math.min(1, rim) * 90);
    return [GRADIENT_FROM[0], GRADIENT_FROM[1], GRADIENT_FROM[2], alpha];
  }

  return [BACKDROP[0], BACKDROP[1], BACKDROP[2], 255];
}

/** Renders one size as raw RGBA. */
function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const step = 1 / (size * SUPERSAMPLE);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const u = (px * SUPERSAMPLE + sx + 0.5) * step;
          const v = (py * SUPERSAMPLE + sy + 0.5) * step;
          const colour = sample(u, v);
          if (!colour) continue;
          r += colour[0] * colour[3];
          g += colour[1] * colour[3];
          b += colour[2] * colour[3];
          a += colour[3];
        }
      }

      const samples = SUPERSAMPLE * SUPERSAMPLE;
      const offset = (py * size + px) * 4;
      if (a === 0) {
        pixels.writeUInt32BE(0, offset);
        continue;
      }
      pixels[offset] = Math.round(r / a);
      pixels[offset + 1] = Math.round(g / a);
      pixels[offset + 2] = Math.round(b / a);
      pixels[offset + 3] = Math.round(a / samples);
    }
  }

  return pixels;
}

/* ------------------------------------------------------------------ */
/* PNG                                                                 */
/* ------------------------------------------------------------------ */

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}

/** Encodes raw RGBA as a PNG. */
function encodePng(pixels, size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  // Each scanline is prefixed with its filter type.
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const from = y * size * 4;
    raw[y * (size * 4 + 1)] = 0;
    pixels.copy(raw, y * (size * 4 + 1) + 1, from, from + size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------ */
/* ICO                                                                 */
/* ------------------------------------------------------------------ */

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = header.length + directory.length;

  entries.forEach((entry, index) => {
    const at = index * 16;
    // 256 is stored as zero in the directory.
    directory[at] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 1] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 2] = 0; // palette
    directory[at + 3] = 0; // reserved
    directory.writeUInt16LE(1, at + 4); // colour planes
    directory.writeUInt16LE(32, at + 6); // bits per pixel
    directory.writeUInt32BE(0, at + 8);
    directory.writeUInt32LE(entry.data.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += entry.data.length;
  });

  return Buffer.concat([header, directory, ...entries.map((entry) => entry.data)]);
}

/* ------------------------------------------------------------------ */

const entries = SIZES.map((size) => {
  const png = encodePng(render(size), size);
  return { size, data: png };
});

const ico = buildIco(entries);
const target = join(root, 'electron', 'icon.ico');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, ico);

console.log(`Wrote ${target} (${ico.length} bytes, ${SIZES.length} sizes)`);

// A preview can be written next to the icon for inspection.
if (process.argv.includes('--preview')) {
  const previewDir = join(root, 'electron', 'icon-preview');
  mkdirSync(previewDir, { recursive: true });
  for (const entry of entries) {
    writeFileSync(join(previewDir, `icon-${entry.size}.png`), entry.data);
  }
  console.log(`Wrote previews to ${previewDir}`);
}
