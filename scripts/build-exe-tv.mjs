// Builds the packaged Reelhouse TV application from the same minimal runtime
// layout as the desktop app. Output lands in release/Reelhouse TV-win32-x64.

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageWindowsRuntime } from './release-runtime.mjs';
import { signWindowsFiles } from './sign-windows.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const APP_NAME = 'Reelhouse TV';
const STAGE = join(root, '.stage-tv');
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

console.log('[2/3] Staging the TV app root...');
const target = join(root, 'release', 'Reelhouse TV-win32-x64');
if (existsSync(join(target, 'Reelhouse TV.exe')) && !process.env.REELHOUSE_SKIP_APP_CHECK) {
  console.log('[!] Close any running Reelhouse TV before rebuilding.');
}

stageWindowsRuntime({
  root,
  stage: STAGE,
  packageName: 'reelhouse-tv',
  main: 'electron/tv-main.cjs',
  description: 'Reelhouse TV — the television interface, with its own local media server',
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
    executableName: APP_NAME,
    platform: 'win32',
    arch: 'x64',
    electron: electronVersion,
    overwrite: true,
    icon: join(root, 'electron', 'icon.ico'),
    appBundleId: 'com.reelhouse.tv',
    appCopyright: 'TotallyNoire',
    win32metadata: {
      CompanyName: 'TotallyNoire',
      FileDescription: 'Reelhouse TV — the television interface',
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
