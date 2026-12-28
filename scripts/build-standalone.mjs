// Builds the standalone server and puts the client assets where it
// expects to find them.
//
// The standalone output nests itself one level down because the build
// uses a custom distDir, so the static files have to be placed by hand.
// Doing that in one place means the packaged build, the development
// Electron run and the installer all agree on the layout.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const standaloneDir = join(root, '.next-standalone', 'standalone');

if (process.argv.includes('--pack-only')) {
  if (!existsSync(join(standaloneDir, 'server.js'))) {
    throw new Error('--pack-only needs an existing standalone build in .next-standalone');
  }
  console.log('[1/2] Reusing the standalone build on disk (--pack-only)');
} else {
  // A stale standalone folder makes the build skip regenerating it, so
  // the whole directory is cleared first.
  rmSync(join(root, '.next-standalone'), { recursive: true, force: true });

  console.log('[1/2] Building the standalone Next.js server...');
  execFileSync(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
    cwd: root,
    env: { ...process.env, BUILD_STANDALONE: '1', NODE_ENV: 'production' },
    stdio: 'inherit',
  });
}

if (!existsSync(join(standaloneDir, 'server.js'))) {
  throw new Error(`standalone server.js missing at ${join(standaloneDir, 'server.js')}`);
}

console.log('[2/2] Copying the client assets into the standalone bundle...');

const staticSource = join(root, '.next-standalone', 'static');
const staticTarget = join(standaloneDir, '.next-standalone', 'static');
if (existsSync(staticSource)) {
  rmSync(staticTarget, { recursive: true, force: true });
  cpSync(staticSource, staticTarget, { recursive: true });
}

const publicSource = join(root, 'public');
const publicTarget = join(standaloneDir, 'public');
if (existsSync(publicSource)) {
  rmSync(publicTarget, { recursive: true, force: true });
  cpSync(publicSource, publicTarget, { recursive: true });
}

console.log('standalone build ready');
