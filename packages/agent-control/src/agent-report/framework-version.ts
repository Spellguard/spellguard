// SPDX-License-Identifier: Apache-2.0

/**
 * The framework's version, as its own command line reports it (#2279,
 * internal design notes, "Fields").
 *
 * `claude --version` and `codex --version` are spawned at most once per
 * installed binary: the answer is cached under the binary's real path, size
 * and modification time. The session start warms the cache, so the commit
 * hook nearly always reads it.
 */

import { execFile } from 'node:child_process';
import {
  type Stats,
  accessSync,
  constants as fsConstants,
  realpathSync,
  statSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { readOwnerOnlyFile, writeOwnerOnlyFileAtomic } from './report-key';

const VERSION_IN_OUTPUT = /(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?)/;
const VERSION_TIMEOUT_MS = 3_000;
const CACHE_FILE = 'framework-version.json';

/** The first executable named `binary` on `PATH`, or null. */
export function findOnPath(
  binary: string,
  pathValue: string | undefined = process.env.PATH,
): string | null {
  for (const dir of (pathValue ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, binary);
    try {
      accessSync(candidate, fsConstants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}

interface CacheEntry {
  path: string;
  size: number;
  mtimeMs: number;
  version: string;
}

function cacheKey(path: string, stat: Stats): string {
  return `${path}\u0000${stat.size}\u0000${stat.mtimeMs}`;
}

function readCache(file: string): Record<string, CacheEntry> {
  try {
    const parsed = JSON.parse(readOwnerOnlyFile(file)) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, CacheEntry>)
      : {};
  } catch {
    return {};
  }
}

function writeCache(cacheDir: string, cache: Record<string, CacheEntry>): void {
  try {
    writeOwnerOnlyFileAtomic(
      cacheDir,
      CACHE_FILE,
      `${JSON.stringify(cache)}\n`,
    );
  } catch {
    // A cache that can't be written costs one more spawn next time.
  }
}

function spawnVersion(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      path,
      ['--version'],
      { timeout: VERSION_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) return resolve(null);
        const match = VERSION_IN_OUTPUT.exec(String(stdout));
        resolve(match ? match[1] : null);
      },
    );
  });
}

/**
 * The version `binary --version` prints, or null when the binary isn't on
 * `PATH` or prints no version within three seconds. `cacheDir` is the
 * plugin's config directory.
 */
export async function frameworkVersion(input: {
  binary: string;
  cacheDir: string;
  pathValue?: string;
}): Promise<string | null> {
  const found = findOnPath(input.binary, input.pathValue);
  if (!found) return null;
  let real: string;
  let stat: Stats;
  try {
    real = realpathSync(found);
    stat = statSync(real);
  } catch {
    return null;
  }
  const file = join(input.cacheDir, CACHE_FILE);
  const cache = readCache(file);
  const key = cacheKey(real, stat);
  const hit = cache[key];
  if (hit && hit.path === real) return hit.version;
  const version = await spawnVersion(found);
  // A binary that gave no answer is asked again next time: a slow first
  // start must not pin a null.
  if (version === null) return null;
  // One entry per binary path, the newest.
  for (const [k, entry] of Object.entries(cache)) {
    if (entry.path === real) delete cache[k];
  }
  cache[key] = { path: real, size: stat.size, mtimeMs: stat.mtimeMs, version };
  writeCache(input.cacheDir, cache);
  return version;
}
