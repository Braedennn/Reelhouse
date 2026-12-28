// Builds the packaged Windows application from a minimal, staged runtime.
// Output lands in release/Reelhouse-win32-x64.

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageWindowsRuntime } from './release-runtime.mjs';
import { signWindowsFiles } from './sign-windows.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const APP_NAME = 'Reelhouse';
const STAGE = join(root, '.stage-desktop');
const standaloneDir = join(root, '.next-standalone', 'standalone');
const packOnly = process.argv.includes('--pack-only');

if (packOnly) {
  if (!existsSync(join(standaloneDir, 'server.js'))) {
    throw new Error('--pack-only needs an existing standalone build in .next-standalone');
  }
  console.log('[1/3] Reusing the standalone build on disk (--pack-only)');
} else {
  console.log('[1/3] Building the standalone Next.js server...');
  execFileSync(process.execPath, [join(here, 'build-standalone.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
}

console.log('[2/3] Staging the standalone server and client assets...');

// With a custom distDir the standalone output nests itself, so static and
// public assets have to be placed where the server will look for them.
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

stageWindowsRuntime({
  root,
  stage: STAGE,
  packageName: 'reelhouse',
  main: 'electron/main.cjs',
  description: 'Reelhouse — movies and shows, with its own local media server',
});

console.log('[3/3] Packaging the Windows executable...');

const packagerModule = require('@electron/packager');
const packager = packagerModule.packager ?? packagerModule.default ?? packagerModule;
const electronVersion = require('electron/package.json').version;
mkdirSync(join(root, 'release'), { recursive: true });

let appPaths;
try {
  appPaths = await packager({
    dir: STAGE,
    out: join(root, 'release'),
    name: APP_NAME,
    platform: 'win32',
    arch: 'x64',
    electron: electronVersion,
    overwrite: true,
    icon: join(root, 'electron', 'icon.ico'),
    appBundleId: 'com.reelhouse.app',
    appCopyright: 'TotallyNoire',
    win32metadata: {
      CompanyName: 'TotallyNoire',
      FileDescription: 'Reelhouse — movies and shows, with its own local media server',
      ProductName: APP_NAME,
      OriginalFilename: `${APP_NAME}.exe`,
    },
    asar: false,
  });
} finally {
  rmSync(STAGE, { recursive: true, force: true });
}

for (const appPath of appPaths) signWindowsFiles([appPath]);

console.log('DONE');
for (const appPath of appPaths) console.log(`  ${appPath}`);
