// Optional Authenticode signing for packaged apps and Inno Setup.
// Credentials come from the environment and are never written to ISS files.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_TIMESTAMP = 'http://timestamp.digicert.com';
let warnedUnsigned = false;

function redact(value, password) {
  if (!value) return '';
  let text = String(value);
  if (password) text = text.split(password).join('[redacted]');
  return text;
}

function commandOnPath(command) {
  const result = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [command], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return null;
  return (result.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).find((line) => line && existsSync(line)) ?? null;
}

export function findSigntool() {
  const configured = process.env.REELHOUSE_SIGNTOOL || process.env.SIGNTOOL_PATH;
  if (configured) {
    const path = resolve(configured);
    return existsSync(path) ? path : null;
  }

  const onPath = commandOnPath('signtool.exe');
  if (onPath) return onPath;

  const roots = [
    join(process.env['ProgramFiles(x86)'] ?? '', 'Windows Kits', '10', 'bin'),
    join(process.env.ProgramFiles ?? '', 'Windows Kits', '10', 'bin'),
  ].filter((path) => path && existsSync(path));

  const candidates = [];
  for (const root of roots) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^\d+\.\d+\.\d+\.\d+$/.test(entry.name)) continue;
      for (const arch of ['x64', 'x86']) {
        const candidate = join(root, entry.name, arch, 'signtool.exe');
        if (existsSync(candidate)) candidates.push({ version: entry.name, path: candidate });
      }
    }
  }
  candidates.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return candidates[0]?.path ?? null;
}

export function resolveWindowsSigning({ forceRequired = false } = {}) {
  const required = forceRequired || process.env.REELHOUSE_REQUIRE_SIGNATURE === '1';
  const pfxValue = process.env.REELHOUSE_SIGN_PFX?.trim();
  const password = process.env.REELHOUSE_SIGN_PASSWORD;
  const reasons = [];

  // With no certificate configured, an optional build is deliberately an
  // unsigned development build; do not require a Windows SDK just to skip it.
  if (!pfxValue && !required) {
    return { available: false, required, reason: 'REELHOUSE_SIGN_PFX is not set' };
  }

  if (!pfxValue) reasons.push('REELHOUSE_SIGN_PFX is not set');
  if (password === undefined) reasons.push('REELHOUSE_SIGN_PASSWORD is not set');

  const pfx = pfxValue ? resolve(pfxValue) : null;
  if (pfx && !existsSync(pfx)) reasons.push(`certificate file does not exist: ${pfx}`);

  const signtool = pfx ? findSigntool() : null;
  if (pfx && !signtool) {
    reasons.push('signtool.exe was not found (set REELHOUSE_SIGNTOOL or install the Windows SDK)');
  }

  if (reasons.length) {
    const reason = reasons.join('; ');
    if (required) {
      throw new Error(`Authenticode signing is required (REELHOUSE_REQUIRE_SIGNATURE=1), but it is unavailable: ${reason}`);
    }
    return { available: false, required, reason };
  }

  return {
    available: true,
    required,
    pfx,
    password,
    signtool,
    timestamp: process.env.REELHOUSE_TIMESTAMP_URL?.trim() || DEFAULT_TIMESTAMP,
  };
}

function executablesIn(path) {
  const stat = statSync(path);
  if (stat.isFile()) return extname(path).toLowerCase() === '.exe' ? [path] : [];
  if (!stat.isDirectory()) return [];

  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...executablesIn(child));
    else if (entry.isFile() && extname(entry.name).toLowerCase() === '.exe') files.push(child);
  }
  return files;
}

export function signWindowsFiles(paths, { plan = null, forceRequired = false } = {}) {
  const signing = plan ?? resolveWindowsSigning({ forceRequired });
  if (!signing.available) {
    if (!warnedUnsigned) {
      console.warn(`[sign] Unsigned development build: ${signing.reason}.`);
      warnedUnsigned = true;
    }
    return signing;
  }

  const files = [...new Set(paths.flatMap((path) => executablesIn(resolve(path))))].sort();
  if (!files.length) throw new Error('No Windows executables were found to sign');

  for (const file of files) {
    const args = [
      'sign', '/f', signing.pfx, '/p', signing.password,
      '/fd', 'SHA256', '/tr', signing.timestamp, '/td', 'SHA256', file,
    ];
    const result = spawnSync(signing.signtool, args, {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });

    if (result.error || result.status !== 0) {
      const output = redact(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, signing.password).trim();
      const detail = result.error?.message ?? `signtool exited with code ${result.status}`;
      throw new Error(`Authenticode signing failed for ${file}: ${detail}${output ? `\n${output}` : ''}`);
    }
    console.log(`[sign] Signed ${file}`);
  }

  return { ...signing, signedFiles: files };
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const inno = args.includes('--inno');
  const paths = args.filter((arg) => arg !== '--inno');
  if (!paths.length) {
    throw new Error('Usage: node scripts/sign-windows.mjs [--inno] <exe-or-directory> [...]');
  }

  // Inno's SignTool directive must fail the compile if a signature cannot be
  // attached, including for non-required development builds that opted to sign.
  signWindowsFiles(paths, { forceRequired: inno });
}

const invokedAsScript = process.argv[1]
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedAsScript) {
  main().catch((error) => {
    const password = process.env.REELHOUSE_SIGN_PASSWORD;
    console.error(`[sign] ${redact(error.message, password)}`);
    process.exitCode = 1;
  });
}
