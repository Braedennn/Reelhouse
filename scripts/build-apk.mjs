// Builds the Android APK, or both release artifacts with --release.
//
//   1. Stage a copy of the project without the API routes: the Android app
//      has no server, so the routes would only fail the static export. The
//      client already answers every call locally on that platform.
//   2. Statically export the app from that copy.
//   3. Copy the export into the Capacitor webDir.
//   4. Sync the Android project and build with Gradle.
//
// Copies land in release/android/. Unsigned release artifacts are explicitly
// labelled as such and are not publish candidates.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const STAGE = join(root, 'build-android');
const EXPORT_DIR = join(root, 'out');
const APK_DIR = join(root, 'release', 'android');
const args = process.argv.slice(2);
const phone = args.includes('--phone');
process.env.REELHOUSE_PHONE = phone ? '1' : '0';
const artifact = phone ? 'reelhouse-phone' : 'reelhouse-tv';
const releaseMode = args.includes('--release');
if (args.some((arg) => arg !== '--release' && arg !== '--phone') || args.filter((arg) => arg === '--release').length > 1) {
  throw new Error('Usage: node scripts/build-apk.mjs [--release] [--phone]');
}

const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const versionName = String(packageJson.version ?? '').trim();
if (!versionName) throw new Error('package.json must contain a non-empty version');
const versionCodeOverride = process.env.REELHOUSE_ANDROID_VERSION_CODE?.trim();
const versionCode = versionCodeOverride || '1';
if (!/^[1-9][0-9]*$/.test(versionCode) || Number(versionCode) > 2_100_000_000) {
  throw new Error('REELHOUSE_ANDROID_VERSION_CODE must be a positive integer no greater than 2100000000');
}

const signingKeys = [
  'REELHOUSE_ANDROID_KEYSTORE',
  'REELHOUSE_ANDROID_KEY_ALIAS',
  'REELHOUSE_ANDROID_KEYSTORE_PASSWORD',
  'REELHOUSE_ANDROID_KEY_PASSWORD',
];
const missingSigningKeys = signingKeys.filter((key) => !process.env[key]);
const anySigning = missingSigningKeys.length !== signingKeys.length;
const uploadSigned = missingSigningKeys.length === 0;
if (releaseMode && anySigning && !uploadSigned) {
  throw new Error(`Incomplete Android upload signing configuration; missing: ${missingSigningKeys.join(', ')}`);
}
if (releaseMode && process.env.REELHOUSE_REQUIRE_SIGNATURE === '1' && !uploadSigned) {
  throw new Error(`REELHOUSE_REQUIRE_SIGNATURE=1 requires: ${signingKeys.join(', ')}`);
}
if (releaseMode && uploadSigned) {
  const keystore = resolve(root, process.env.REELHOUSE_ANDROID_KEYSTORE);
  if (!existsSync(keystore)) throw new Error('REELHOUSE_ANDROID_KEYSTORE does not point to an existing file');
  process.env.REELHOUSE_ANDROID_KEYSTORE = keystore;
}

const javaHome =
  process.env.JAVA_HOME ??
  firstDir('C:/Program Files/Microsoft') ??
  firstDir('C:/Program Files/Java');

function firstDir(base) {
  if (!existsSync(base)) return null;
  for (const entry of readdirSync(base)) {
    if (/^jdk/i.test(entry)) return join(base, entry);
  }
  return null;
}
if (!javaHome) throw new Error('JAVA_HOME not found — install a JDK 17 first');
process.env.JAVA_HOME = javaHome;

const sdk =
  process.env.ANDROID_HOME ??
  process.env.ANDROID_SDK_ROOT ??
  (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null);
if (!sdk) throw new Error('Set ANDROID_HOME or ANDROID_SDK_ROOT to the Android SDK');
process.env.ANDROID_HOME = sdk;
process.env.ANDROID_SDK_ROOT = sdk;
process.env.PATH = `${javaHome}/bin;${sdk}/platform-tools;${process.env.PATH}`;

console.log(`[0/4] toolchain: JAVA_HOME=${javaHome}, ANDROID_HOME=${sdk}`);
console.log(`[0/4] version: name=${versionName} (package.json), code=${versionCode} (${versionCodeOverride ? 'REELHOUSE_ANDROID_VERSION_CODE override' : 'default'})`);
console.log('[0/4] Set REELHOUSE_ANDROID_VERSION_CODE to a positive integer greater than every previously published code.');

/* 1. Stage */
console.log('[1/4] Staging the Android build (no API routes)...');
rmSync(STAGE, { recursive: true, force: true });
rmSync(EXPORT_DIR, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });

// Stage only compiler inputs. In particular, never carry .env, signing keys,
// provider files, release output, or local diagnostics into the WebView app.
const buildEntries = [
  'app',
  'components',
  'lib',
  'public',
  'package.json',
  'package-lock.json',
  'next.config.mjs',
  'postcss.config.js',
  'tailwind.config.ts',
  'tsconfig.json',
  'next-env.d.ts',
];
for (const entry of buildEntries) {
  const source = join(root, entry);
  if (existsSync(source)) cpSync(source, join(STAGE, entry), { recursive: true });
}
rmSync(join(STAGE, 'app', 'api'), { recursive: true, force: true });

// The APK is the television app and a single page: the WebView serves one
// HTML file for every address, and the app parses the location itself. The
// screens it renders are the same components the desktop's file routes use,
// so the TV interface behaves identically under both frameworks.
const BOOT = `'use client';

import * as React from 'react';
import { TvShell } from '@/components/tv/TvShell';
import { TvPathProvider } from '@/lib/tv-path';
import { TvRouteProvider } from '@/lib/tv-route';
import { TvHomePage } from '@/components/tv/pages/Home';
import { TvSearchPage } from '@/components/tv/pages/Search';
import { TvBrowsePage } from '@/components/tv/pages/Browse';
import { TvTitlePage } from '@/components/tv/pages/Title';
import { TvWatchPage } from '@/components/tv/pages/Watch';
import { TvLibraryPage } from '@/components/tv/pages/Library';
import { TvSettingsPage } from '@/components/tv/pages/Settings';

interface Route {
  screen: string;
  path: string;
  kind?: string;
  id?: string;
  season?: number;
  episode?: number;
  restart?: boolean;
  query?: string;
}

/** Reads the current location into a route. */
function parseRoute(): Route {
  const path = decodeURIComponent(window.location.pathname).replace(/^\\/tv/, '') || '/';
  const search = new URLSearchParams(window.location.search);
  const parts = path.split('/').filter(Boolean);
  const map: Record<string, Omit<Route, 'path'>> = {
    '': { screen: 'home' },
    search: { screen: 'search', query: search.get('q') ?? undefined },
    browse: { screen: 'browse', kind: parts[1] },
    title: { screen: 'title', kind: parts[1], id: parts[2] },
    watch: { screen: 'watch', kind: parts[1], id: parts[2], season: search.get('s') ? Number(search.get('s')) : undefined, episode: search.get('e') ? Number(search.get('e')) : undefined, restart: search.get('restart') === '1' },
    library: { screen: 'library' },
    settings: { screen: 'settings' },
  };
  const entry = map[parts[0] ?? ''] ?? map[''];
  return { ...entry, path: window.location.pathname || '/tv' } as Route;
}

function renderScreen(route: Route) {
  switch (route.screen) {
    case 'search':
      return <TvSearchPage />;
    case 'browse':
      return <TvBrowsePage />;
    case 'title':
      return <TvTitlePage />;
    case 'watch':
      return <TvWatchPage />;
    case 'library':
      return <TvLibraryPage />;
    case 'settings':
      return <TvSettingsPage />;
    default:
      return <TvHomePage />;
  }
}

export default function Boot() {
  const [route, setRoute] = React.useState<Route | null>(null);

  React.useEffect(() => {
    // The address is only readable once the app is running, so the route is
    // parsed here and on every navigation, never at render time. Until it
    // is, a plain surface renders — server and client agree on it, which
    // also keeps hydration quiet on a deep link.
    setRoute(parseRoute());

    // Internal links move the app without a reload: a pushState plus a
    // re-render is the whole navigation.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = (event.target as HTMLElement)?.closest('a[href^="/tv/"]');
      if (!anchor) return;
      const href = (anchor as HTMLAnchorElement).href;
      event.preventDefault();
      window.history.pushState(null, '', href);
      setRoute(parseRoute());
      window.dispatchEvent(new Event('reelhouse:navigate'));
      window.scrollTo(0, 0);
    };
    const onPop = () => {
      setRoute(parseRoute());
      window.dispatchEvent(new Event('reelhouse:navigate'));
      window.scrollTo(0, 0);
    };
    window.addEventListener('click', onClick);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('click', onClick);
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  if (!route) {
    return (
      <TvShell>
        <div className="grid h-[70vh] place-items-center" />
      </TvShell>
    );
  }

  return (
    <TvPathProvider value={route.path}>
      <TvShell>
        <TvRouteProvider
          value={{
            kind: route.kind,
            id: route.id,
            season: route.season,
            episode: route.episode,
            restart: route.restart,
            query: route.query,
          }}
        >
          {renderScreen(route)}
        </TvRouteProvider>
      </TvShell>
    </TvPathProvider>
  );
}
`;
const phoneBoot = "'use client';\nexport { default } from '@/components/phone/PhoneApp';\n";
writeFileSync(join(STAGE, 'app', 'page.tsx'), phone ? phoneBoot : BOOT);

// The APK is one page: every other route folder is either a table the shell
// handles or a screen this boot renders directly, so only the entry stays.
// The desktop app's routes live in the `(app)` group; the TV app's in `tv`.
for (const folder of ['(app)', 'tv']) {
  rmSync(join(STAGE, 'app', folder), { recursive: true, force: true });
}

/* 2. Static export from the staged copy */
console.log('[2/4] Building the static export...');
execFileSync(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
  cwd: STAGE,
  stdio: 'inherit',
  env: { ...process.env, BUILD_ANDROID: '1', NEXT_PUBLIC_REELHOUSE_VERSION: versionName },
});

const exported = existsSync(join(STAGE, 'out')) ? join(STAGE, 'out') : join(STAGE, '.next-android');
if (!existsSync(join(exported, 'index.html'))) {
  throw new Error(`static export not found (looked in ${exported})`);
}

/* 3. Into the webDir */
console.log('[3/4] Copying the export into the webDir...');
cpSync(exported, EXPORT_DIR, { recursive: true });
rmSync(STAGE, { recursive: true, force: true });

/* 4. Sync + assemble */
console.log(`[4/4] Syncing Capacitor and ${releaseMode ? 'building the release AAB and APK' : 'assembling the debug APK'}...`);
// The Windows launcher of the Capacitor CLI, not the sh script: node cannot
// run the un-suffixed bin entry directly on win32, and a .cmd needs a shell.
const capBin = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'cap.cmd' : 'cap');
execFileSync(capBin, ['sync', 'android'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});
const gradlew = join(root, 'android', 'gradlew.bat');
const gradleTasks = releaseMode ? ['bundleRelease', 'assembleRelease'] : ['assembleDebug'];
execFileSync(gradlew, gradleTasks, {
  cwd: join(root, 'android'),
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

mkdirSync(APK_DIR, { recursive: true });
if (!releaseMode) {
  const apk = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  const debugApk = join(APK_DIR, `${artifact}-debug.apk`);
  cpSync(apk, debugApk);
  console.log('DONE');
  console.log(`  APK: ${apk}`);
  console.log(`  Debug copy: ${debugApk}`);
  console.log(`  Install: adb install release/android/${artifact}-debug.apk`);
} else {
  const outputs = join(root, 'android', 'app', 'build', 'outputs');
  const suffix = uploadSigned ? '' : '-unsigned';
  const apkCandidates = uploadSigned
    ? [join(outputs, 'apk', 'release', 'app-release.apk')]
    : [join(outputs, 'apk', 'release', 'app-release-unsigned.apk'), join(outputs, 'apk', 'release', 'app-release.apk')];
  const apk = apkCandidates.find((candidate) => existsSync(candidate)) ?? apkCandidates[0];
  const aab = join(outputs, 'bundle', 'release', 'app-release.aab');
  const releaseApk = join(APK_DIR, `${artifact}-release${suffix}.apk`);
  const releaseAab = join(APK_DIR, `${artifact}-release${suffix}.aab`);
  const staleNames = uploadSigned
    ? ['reelhouse-tv-release-unsigned.apk', 'reelhouse-tv-release-unsigned.aab']
    : ['reelhouse-tv-release.apk', 'reelhouse-tv-release.aab'];
  for (const name of staleNames) rmSync(join(APK_DIR, name.replace('reelhouse-tv', artifact)), { force: true });
  cpSync(apk, releaseApk);
  cpSync(aab, releaseAab);
  console.log('DONE');
  console.log(`  Version: ${versionName} (${versionCode})`);
  console.log(`  APK: ${releaseApk}`);
  console.log(`  AAB: ${releaseAab}`);
  if (uploadSigned) {
    console.log('  Upload signing: enabled. Verify both publish candidates before distribution:');
    console.log('    node scripts/verify-android-release.mjs');
  } else {
    console.log('  Upload signing: NONE. These unsigned artifacts are for local QA only, not publication.');
  }
}
