// Stages only the files needed by a packaged Electron app. In particular,
// the outer Next.js build directory is never copied: it contains compiler
// caches and other intermediates which are not part of the standalone server.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';

const RUNTIME_ENTRIES = ['server.js', 'package.json', 'node_modules', '.next-standalone', 'public'];
const SECRET_EXTENSIONS = new Set(['.pfx', '.p12', '.key']);
const SECRET_NAMES = new Set(['credentials.json', 'secrets.json', 'id_rsa', 'id_ed25519']);

function isSecretFile(path) {
  const name = basename(path).toLowerCase();
  if (name.startsWith('.env')) return true;
  if (SECRET_NAMES.has(name) || name.startsWith('id_rsa.') || name.startsWith('id_ed25519.')) return true;

  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  return SECRET_EXTENSIONS.has(extension);
}

function copyFilter(source, standaloneDir) {
  if (isSecretFile(source)) return false;

  const rel = relative(standaloneDir, source);
  if (!rel || rel.startsWith(`..${sep}`)) return true;
  const parts = rel.split(sep);

  // The nested .next-standalone directory is the server's runtime distDir.
  // Its server/static/manifests are required; its caches are not.
  if (parts.includes('cache') || parts.includes('.cache')) return false;
  return !/\.(?:tsbuildinfo|pack)$/i.test(basename(source));
}

/**
 * Flattens pnpm's private store because Electron's file copy does not preserve
 * the symlinks through which those packages find their siblings.
 */
function flattenModules(modulesDir) {
  const store = join(modulesDir, '.pnpm');
  if (!existsSync(store)) return;

  const moves = [];
  for (const entry of readdirSync(store, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const inner = join(store, entry.name, 'node_modules');
    if (!existsSync(inner)) continue;

    for (const name of readdirSync(inner)) {
      const source = join(inner, name);
      if (name.startsWith('@')) {
        for (const scoped of readdirSync(source)) {
          moves.push([join(source, scoped), join(modulesDir, name, scoped)]);
        }
      } else {
        moves.push([source, join(modulesDir, name)]);
      }
    }
  }

  for (const [source, target] of moves) {
    if (!existsSync(source)) continue;
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true, dereference: true, force: true });
  }
  rmSync(store, { recursive: true, force: true });
}

function assertRequiredFiles(stage, main) {
  const standaloneDir = join(stage, '.next-standalone', 'standalone');
  const required = [
    join(stage, 'package.json'),
    join(stage, main),
    join(stage, 'electron', 'preload.cjs'),
    join(standaloneDir, 'server.js'),
    join(standaloneDir, 'package.json'),
    join(standaloneDir, 'node_modules', 'next', 'package.json'),
    join(standaloneDir, '.next-standalone', 'BUILD_ID'),
    join(standaloneDir, '.next-standalone', 'static'),
  ];

  for (const path of required) {
    if (!existsSync(path)) throw new Error(`Packaged runtime is incomplete (missing ${path})`);
  }
}

export function assertCleanRuntime(stage) {
  const allowedRoot = new Set(['package.json', 'electron', '.next-standalone']);
  for (const entry of readdirSync(stage)) {
    if (!allowedRoot.has(entry)) throw new Error(`Unexpected packaged app entry: ${join(stage, entry)}`);
  }

  const runtimeRoot = join(stage, '.next-standalone');
  for (const entry of readdirSync(runtimeRoot)) {
    if (entry !== 'standalone') throw new Error(`Unexpected Next.js build output: ${join(runtimeRoot, entry)}`);
  }

  const standaloneDir = join(runtimeRoot, 'standalone');
  for (const entry of readdirSync(standaloneDir)) {
    if (!RUNTIME_ENTRIES.includes(entry)) {
      throw new Error(`Unexpected standalone runtime entry: ${join(standaloneDir, entry)}`);
    }
  }

  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (isSecretFile(path)) throw new Error(`Secret or environment file staged for release: ${path}`);
      if (entry.isDirectory()) {
        if (entry.name === 'cache' || entry.name === '.cache' || entry.name === '.next') {
          throw new Error(`Cache or build intermediate staged for release: ${path}`);
        }
        walk(path);
      } else if (/\.(?:tsbuildinfo|pack)$/i.test(entry.name)) {
        throw new Error(`Build intermediate staged for release: ${path}`);
      }
    }
  };
  walk(stage);
}

export function getBuildVersion(root) {
  const injected = process.env.REELHOUSE_BUILD_VERSION?.trim();
  if (injected) return injected;

  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (!manifest.version || typeof manifest.version !== 'string') {
    throw new Error('package.json must contain a version (or set REELHOUSE_BUILD_VERSION)');
  }
  return manifest.version;
}

export function stageWindowsRuntime({ root, stage, packageName, main, description }) {
  const standaloneDir = join(root, '.next-standalone', 'standalone');
  for (const entry of ['server.js', 'package.json', 'node_modules', '.next-standalone']) {
    if (!existsSync(join(standaloneDir, entry))) {
      throw new Error(`standalone build incomplete (missing ${join(standaloneDir, entry)}); run npm run standalone first`);
    }
  }

  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const version = getBuildVersion(root);

  writeFileSync(
    join(stage, 'package.json'),
    `${JSON.stringify({ name: packageName, version, private: true, description, main }, null, 2)}\n`,
  );

  cpSync(join(root, 'electron'), join(stage, 'electron'), {
    recursive: true,
    dereference: true,
    filter: (source) => !isSecretFile(source),
  });

  const stagedStandalone = join(stage, '.next-standalone', 'standalone');
  mkdirSync(dirname(stagedStandalone), { recursive: true });
  for (const entry of RUNTIME_ENTRIES) {
    const source = join(standaloneDir, entry);
    if (!existsSync(source)) continue;
    cpSync(source, join(stagedStandalone, entry), {
      recursive: true,
      dereference: true,
      filter: (path) => copyFilter(path, standaloneDir),
    });
  }

  flattenModules(join(stagedStandalone, 'node_modules'));
  assertRequiredFiles(stage, main);
  assertCleanRuntime(stage);
  return { version, standaloneDir: stagedStandalone };
}
