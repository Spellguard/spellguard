// SPDX-License-Identifier: Apache-2.0

// The base URL rule, apart from the CLI's argument parsing (config.ts), so the
// guard's core (core.ts) imports no Node-only module.

const LOOPBACK_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  'host.docker.internal',
]);

/**
 * Normalize the Spellguard API base URL. Accepts an origin
 * (`https://console.spellguard.ai`) or a URL that already ends in `/v1`, and
 * returns the `/v1` form the guard joins request paths onto.
 */
export function normalizeBaseUrl(
  raw: string,
): { ok: true; url: string; warning?: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return {
      ok: false,
      error: `Spellguard base URL "${raw}" is not a URL. Use the address of your Spellguard console, for example https://console.spellguard.ai`,
    };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return {
      ok: false,
      error: `Spellguard base URL must use https (got ${url.protocol})`,
    };
  }
  url.search = '';
  url.hash = '';
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/v1')) path = `${path}/v1`;
  url.pathname = path;
  const normalized = url.toString().replace(/\/+$/, '');
  const warning =
    url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)
      ? `Warning: ${normalized} is plain http; the agent secret is sent unencrypted. Use https.`
      : undefined;
  return { ok: true, url: normalized, warning };
}
