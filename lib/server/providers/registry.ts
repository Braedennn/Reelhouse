// The provider registry.
//
// Providers are the app's sources. Two kinds need no code at all — a static
// map and a generic page scraper — and both are described by JSON. The
// registry reads that JSON from:
//
//   1. $REELHOUSE_PROVIDERS  — a file or a directory of files
//   2. $REELHOUSE_DATA_DIR/providers.json  (the Electron user-data folder)
//   3. <project>/providers.json
//   4. <project>/providers/*.json
//
// The list is re-read when a file's mtime changes, so a provider can be added
// or fixed while the app is running — no restart, no rebuild.
//
// A file that cannot be parsed is reported in the status route and skipped;
// one bad file never takes the app down.

import fs from 'node:fs';
import path from 'node:path';
import { createStaticProvider, type StaticProviderConfig } from '@/lib/server/providers/static';
import { createWebProvider, type WebProviderConfig } from '@/lib/server/providers/web';
import { createArchiveProvider } from '@/lib/server/providers/archive';
import { createPlavioProvider } from '@/lib/server/providers/plavio';
import { createVidlinkProvider } from '@/lib/server/providers/vidlink';
import type { Provider } from '@/lib/server/providers/types';

export interface LoadedProvider {
  readonly provider: Provider;
  readonly source: 'builtin' | 'file';
  readonly file?: string;
}

export interface ProviderFileError {
  readonly file: string;
  readonly message: string;
}

interface RegistryState {
  readonly providers: readonly LoadedProvider[];
  readonly errors: readonly ProviderFileError[];
  readonly stamp: string;
}

let state: RegistryState | null = null;
let stateAt = 0;
const REGISTRY_TTL_MS = 2_000;

function dataDir(): string | null {
  const dir = process.env.REELHOUSE_DATA_DIR;
  return dir && dir.trim() ? dir.trim() : null;
}

function candidateFiles(): string[] {
  const files: string[] = [];

  const explicit = process.env.REELHOUSE_PROVIDERS?.trim();
  if (explicit) {
    try {
      const stat = fs.statSync(explicit);
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(explicit)) {
          if (entry.toLowerCase().endsWith('.json')) {
            files.push(path.join(explicit, entry));
          }
        }
      } else {
        files.push(explicit);
      }
    } catch {
      // A bad path is reported by the status route, not here.
    }
  }

  const dir = dataDir();
  if (dir) {
    const file = path.join(dir, 'providers.json');
    if (fs.existsSync(file)) files.push(file);
    const folder = path.join(dir, 'providers');
    if (fs.existsSync(folder)) {
      for (const entry of fs.readdirSync(folder)) {
        if (entry.toLowerCase().endsWith('.json')) {
          files.push(path.join(folder, entry));
        }
      }
    }
  }

  const local = path.join(process.cwd(), 'providers.json');
  if (fs.existsSync(local)) files.push(local);

  const localFolder = path.join(process.cwd(), 'providers');
  if (fs.existsSync(localFolder)) {
    for (const entry of fs.readdirSync(localFolder)) {
      if (entry.toLowerCase().endsWith('.json')) {
        files.push(path.join(localFolder, entry));
      }
    }
  }

  return [...new Set(files)];
}

/** A cheap fingerprint of the candidate files, used to detect a change. */
function stampOf(files: readonly string[]): string {
  return files
    .map((file) => {
      try {
        const stat = fs.statSync(file);
        return `${file}:${stat.mtimeMs}:${stat.size}`;
      } catch {
        return `${file}:missing`;
      }
    })
    .join('|');
}

function providersFromConfig(
  config: Record<string, unknown>,
  file: string,
): { providers: LoadedProvider[]; errors: ProviderFileError[] } {
  const providers: LoadedProvider[] = [];
  const errors: ProviderFileError[] = [];

  const raw = (config.providers ?? config) as unknown;
  const list = Array.isArray(raw) ? raw : [];

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const type = typeof record.type === 'string' ? record.type : 'static';

    try {
      if (type === 'static') {
        const provider = createStaticProvider(record as unknown as StaticProviderConfig);
        providers.push({ provider, source: 'file', file });
        continue;
      }
      if (type === 'web') {
        const provider = createWebProvider(record as unknown as WebProviderConfig);
        providers.push({ provider, source: 'file', file });
        continue;
      }
      errors.push({ file, message: `unknown provider type "${type}"` });
    } catch (error) {
      errors.push({
        file,
        message: error instanceof Error ? error.message : 'provider could not be created',
      });
    }
  }

  return { providers, errors };
}

/**
 * Providers that ship with the app.
 *
 * PlavioHD supplies the main source pool, with StreamPlay's Vidlink source as
 * an independent fallback. The Archive remains a public-domain fallback. The
 * previous embedded vidsrc adapter is retained in embeds.ts but
 * deliberately not registered. A provider file that claims the same id takes
 * its place.
 */
function builtinProviders(): LoadedProvider[] {
  return [
    { provider: createPlavioProvider(), source: 'builtin' },
    { provider: createVidlinkProvider(), source: 'builtin' },
    { provider: createArchiveProvider(), source: 'builtin' },
  ];
}

function build(): RegistryState {
  const providers: LoadedProvider[] = [];
  const errors: ProviderFileError[] = [];
  const files = candidateFiles();

  for (const file of files) {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      errors.push({
        file,
        message: error instanceof Error ? error.message : 'file could not be read',
      });
      continue;
    }
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const result = providersFromConfig(parsed, file);
      providers.push(...result.providers);
      errors.push(...result.errors);
    } catch (error) {
      errors.push({
        file,
        message: error instanceof Error ? error.message : 'file is not valid JSON',
      });
    }
  }

  // The same provider id twice would make the server list ambiguous.
  const seen = new Set<string>();
  const unique: LoadedProvider[] = [];
  for (const entry of providers) {
    if (seen.has(entry.provider.id)) {
      errors.push({
        file: entry.file ?? 'registry',
        message: `duplicate provider id "${entry.provider.id}" — ignored`,
      });
      continue;
    }
    seen.add(entry.provider.id);
    unique.push(entry);
  }

  // Built-ins join the list last, and only when no file has claimed their id.
  for (const builtin of builtinProviders()) {
    if (seen.has(builtin.provider.id)) {
      errors.push({
        file: builtin.provider.id,
        message: `built-in provider "${builtin.provider.id}" is replaced by a provider file`,
      });
      continue;
    }
    seen.add(builtin.provider.id);
    unique.push(builtin);
  }

  unique.sort((a, b) => b.provider.priority - a.provider.priority);

  return {
    providers: unique,
    errors,
    stamp: stampOf(files),
  };
}

/** The current registry, re-read when a provider file changed. */
export function registry(): RegistryState {
  const now = Date.now();
  if (state && now - stateAt < REGISTRY_TTL_MS) return state;
  const files = candidateFiles();
  const stamp = stampOf(files);
  if (state && state.stamp === stamp) {
    stateAt = now;
    return state;
  }
  state = build();
  stateAt = now;
  return state;
}

export function loadedProviders(): readonly LoadedProvider[] {
  return registry().providers;
}

export function providerErrors(): readonly ProviderFileError[] {
  return registry().errors;
}

/** Where the app looked for provider files — shown in Settings. */
export function providerLocations(): string[] {
  const locations: string[] = [];
  const explicit = process.env.REELHOUSE_PROVIDERS?.trim();
  if (explicit) locations.push(explicit);
  const dir = dataDir();
  if (dir) {
    locations.push(path.join(dir, 'providers.json'));
    locations.push(path.join(dir, 'providers'));
  }
  locations.push(path.join(process.cwd(), 'providers.json'));
  locations.push(path.join(process.cwd(), 'providers'));
  return locations;
}
