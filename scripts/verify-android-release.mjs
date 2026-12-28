// Verifies the pair of upload-signed Android publish candidates. There is no
// unsigned/debug escape hatch: local QA artifacts intentionally cannot pass.

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = join(root, 'release', 'android');
const failures = [];

function usage() {
  console.log(`Usage: node scripts/verify-android-release.mjs [--apk path] [--aab path]

Defaults:
  APK: release/android/reelhouse-tv-release.apk
  AAB: release/android/reelhouse-tv-release.aab

The APK and AAB must be fresh, upload-signed (not Android Debug), non-
debuggable, and have package.json's versionName plus the selected versionCode.
Set ANDROID_HOME/ANDROID_SDK_ROOT and JAVA_HOME if the tools are not on PATH.`);
}

function parseArgs(args) {
  let apk = join(outputDir, 'reelhouse-tv-release.apk');
  let aab = join(outputDir, 'reelhouse-tv-release.aab');
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    }
    if (arg !== '--apk' && arg !== '--aab') throw new Error(`Unknown argument: ${arg}`);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${arg} requires a path`);
    if (arg === '--apk') apk = resolve(value);
    else aab = resolve(value);
    index += 1;
  }
  return { apk, aab };
}

function selectedVersion() {
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const versionName = String(packageJson.version ?? '').trim();
  if (!versionName) throw new Error('package.json must contain a non-empty version');
  const override = process.env.REELHOUSE_ANDROID_VERSION_CODE?.trim();
  const versionCode = override || '1';
  if (!/^[1-9][0-9]*$/.test(versionCode) || Number(versionCode) > 2_100_000_000) {
    throw new Error('REELHOUSE_ANDROID_VERSION_CODE must be a positive integer no greater than 2100000000');
  }
  return { versionName, versionCode, overridden: Boolean(override) };
}

function fail(message) {
  failures.push(message);
}

function pass(message) {
  console.log(`  PASS ${message}`);
}

function run(tool, args, cwd = root) {
  const result = spawnSync(tool, args, {
    cwd,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(tool),
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error) throw new Error(`${basename(tool)} could not run: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = output.trim() || `exit code ${result.status}`;
    throw new Error(`${basename(tool)} failed: ${detail.slice(-8000)}`);
  }
  return output;
}

function check(label, callback) {
  try {
    callback();
  } catch (error) {
    fail(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function newestFile(path) {
  if (!existsSync(path)) return null;
  const stat = statSync(path);
  if (stat.isFile()) return { path, mtimeMs: stat.mtimeMs };
  if (!stat.isDirectory()) return null;
  let newest = null;
  for (const entry of readdirSync(path)) {
    const candidate = newestFile(join(path, entry));
    if (candidate && (!newest || candidate.mtimeMs > newest.mtimeMs)) newest = candidate;
  }
  return newest;
}

function inspectArtifact(path, latestInput) {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) {
    fail(`Missing or empty artifact: ${path}`);
    return false;
  }
  const mtimeMs = statSync(path).mtimeMs;
  if (latestInput && mtimeMs + 2000 < latestInput.mtimeMs) {
    fail(`Stale artifact: ${path} is older than ${latestInput.path}`);
  } else {
    pass(`fresh ${basename(path)}`);
  }
  return true;
}

function executable(directory, name, extensions) {
  for (const extension of extensions) {
    const candidate = join(directory, `${name}${extension}`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function buildToolsTool(sdk, name, extensions) {
  if (!sdk) return null;
  const directory = join(sdk, 'build-tools');
  if (!existsSync(directory)) return null;
  const versions = readdirSync(directory).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const version of versions) {
    const tool = executable(join(directory, version), name, extensions);
    if (tool) return tool;
  }
  return null;
}

function javaTool(name) {
  const extensions = process.platform === 'win32' ? ['.exe'] : [''];
  if (process.env.JAVA_HOME) {
    const tool = executable(join(process.env.JAVA_HOME, 'bin'), name, extensions);
    if (tool) return tool;
  }
  return name;
}

function attributeLine(manifest, name) {
  return manifest.split(/\r?\n/).find((line) => line.includes(`android:${name}(`) || line.includes(`android:${name}=`));
}

function attributeValue(manifest, name) {
  const line = attributeLine(manifest, name);
  if (!line || !line.includes('=')) return null;
  const value = line.slice(line.indexOf('=') + 1);
  const raw = value.match(/\(Raw:\s*"((?:\\.|[^"])*)"\)/);
  if (raw) return raw[1];
  const quoted = value.match(/"((?:\\.|[^"])*)"/);
  if (quoted) return quoted[1];
  const hexadecimal = [...value.matchAll(/0x[0-9a-f]+/gi)].at(-1);
  if (hexadecimal) return hexadecimal[0];
  return value.trim() || null;
}

function verifyManifest(label, manifest, expected) {
  const actualName = attributeValue(manifest, 'versionName');
  const actualCode = attributeValue(manifest, 'versionCode');
  const normalizedCode = actualCode?.startsWith('0x')
    ? String(Number.parseInt(actualCode, 16))
    : actualCode;
  if (actualName !== expected.versionName) {
    fail(`${label} versionName ${JSON.stringify(actualName)} does not match package.json ${JSON.stringify(expected.versionName)}`);
  } else if (normalizedCode !== expected.versionCode) {
    fail(`${label} versionCode ${JSON.stringify(normalizedCode)} does not match expected ${expected.versionCode}`);
  } else {
    pass(`${label} version ${actualName} (${normalizedCode})`);
  }

  const debuggable = attributeValue(manifest, 'debuggable');
  const debuggableHex = debuggable?.startsWith('0x') ? Number.parseInt(debuggable, 16) : null;
  if (debuggable === 'true' || (debuggableHex !== null && debuggableHex !== 0)) {
    fail(`${label} manifest is debuggable`);
  } else if (debuggable === null || debuggable === 'false' || debuggableHex === 0) {
    pass(`${label} manifest is not debuggable`);
  } else {
    fail(`${label} debuggable value could not be determined: ${debuggable}`);
  }

  const previousFailures = failures.length;
  for (const attribute of ['banner', 'icon', 'roundIcon']) {
    if (!attributeLine(manifest, attribute)) fail(`${label} manifest lacks android:${attribute}`);
  }
  if (failures.length === previousFailures) pass(`${label} manifest references TV banner and launcher icons`);
}

function verifyApkResources(resources) {
  const previousFailures = failures.length;
  for (const resource of ['drawable/banner', 'mipmap/ic_launcher', 'mipmap/ic_launcher_round']) {
    const pattern = new RegExp(`\\b${resource.replace('/', '\\/')}\\b`);
    if (!pattern.test(resources)) fail(`APK lacks compiled resource ${resource}`);
  }
  if (failures.length === previousFailures) pass('APK contains TV banner and launcher icon resources');
}

function verifyAabResources(entries) {
  const patterns = {
    banner: /^base\/res\/drawable[^/]*\/banner\.(?:png|webp|xml)$/m,
    icon: /^base\/res\/mipmap[^/]*\/ic_launcher\.(?:png|webp|xml)$/m,
    roundIcon: /^base\/res\/mipmap[^/]*\/ic_launcher_round\.(?:png|webp|xml)$/m,
  };
  const previousFailures = failures.length;
  for (const [label, pattern] of Object.entries(patterns)) {
    if (!pattern.test(entries)) fail(`AAB lacks packaged TV resource ${label}`);
  }
  if (failures.length === previousFailures) pass('AAB contains TV banner and launcher icon resources');
}

function readAabManifest(aab, aapt2, jar) {
  const temporary = mkdtempSync(join(tmpdir(), 'reelhouse-aab-verify-'));
  try {
    run(jar, ['xf', aab, 'base/manifest/AndroidManifest.xml'], temporary);
    copyFileSync(join(temporary, 'base', 'manifest', 'AndroidManifest.xml'), join(temporary, 'AndroidManifest.xml'));
    run(jar, ['cf', 'proto.apk', 'AndroidManifest.xml'], temporary);
    run(aapt2, ['convert', 'proto.apk', '-o', 'converted.apk'], temporary);
    return run(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', 'converted.apk'], temporary);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

let artifacts;
let expected;
try {
  artifacts = parseArgs(process.argv.slice(2));
  expected = selectedVersion();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
  process.exit(1);
}

console.log(`Expected version: ${expected.versionName} (${expected.versionCode}, ${expected.overridden ? 'override' : 'default'})`);
console.log(`Publish candidates:\n  ${artifacts.apk}\n  ${artifacts.aab}`);

const inputPaths = [
  'package.json',
  'package-lock.json',
  'capacitor.config.ts',
  'android/build.gradle',
  'android/variables.gradle',
  'android/app/build.gradle',
  'android/app/capacitor.build.gradle',
  'android/app/src/main',
  'out',
];
let latestInput = null;
for (const input of inputPaths) {
  const candidate = newestFile(join(root, input));
  if (candidate && (!latestInput || candidate.mtimeMs > latestInput.mtimeMs)) latestInput = candidate;
}
if (latestInput) console.log(`Newest build input: ${relative(root, latestInput.path) || latestInput.path}`);

const apkPresent = inspectArtifact(artifacts.apk, latestInput);
const aabPresent = inspectArtifact(artifacts.aab, latestInput);
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? null;
const toolExtensions = process.platform === 'win32' ? ['.exe', '.bat', '.cmd'] : [''];
const aapt2 = buildToolsTool(sdk, 'aapt2', toolExtensions);
const apksigner = buildToolsTool(sdk, 'apksigner', toolExtensions);
const jar = javaTool('jar');
const jarsigner = javaTool('jarsigner');

if (!sdk) fail('Set ANDROID_HOME or ANDROID_SDK_ROOT so SDK verification tools can be found');
if (!aapt2) fail('aapt2 not found in SDK build-tools (install build-tools;36.0.0)');
if (!apksigner) fail('apksigner not found in SDK build-tools (install build-tools;36.0.0)');

if (apkPresent && apksigner) {
  check('APK signature', () => {
    const output = run(apksigner, ['verify', '--verbose', '--print-certs', artifacts.apk]);
    if (/android debug/i.test(output)) fail('APK publish candidate uses the Android Debug certificate');
    else pass('APK signature verified; certificate is not Android Debug');
  });
}
if (aabPresent) {
  check('AAB signature', () => {
    const output = run(jarsigner, ['-verify', '-verbose', '-certs', artifacts.aab]);
    if (!/jar verified\./i.test(output) || /jar is unsigned/i.test(output)) {
      fail('AAB is not a verified signed JAR');
    } else if (/android debug/i.test(output)) {
      fail('AAB publish candidate uses the Android Debug certificate');
    } else {
      pass('AAB signature verified; certificate is not Android Debug');
    }
  });
}

if (apkPresent && aapt2) {
  check('APK manifest', () => {
    const manifest = run(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', artifacts.apk]);
    verifyManifest('APK', manifest, expected);
  });
  check('APK resources', () => {
    verifyApkResources(run(aapt2, ['dump', 'resources', artifacts.apk]));
  });
}
if (aabPresent && aapt2) {
  check('AAB resources', () => verifyAabResources(run(jar, ['tf', artifacts.aab])));
  check('AAB manifest', () => {
    const manifest = readAabManifest(artifacts.aab, aapt2, jar);
    verifyManifest('AAB', manifest, expected);
  });
}

if (failures.length > 0) {
  console.error(`\nFAIL: Android release verification found ${failures.length} problem(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('\nPASS: APK and AAB are verified publish candidates.');
