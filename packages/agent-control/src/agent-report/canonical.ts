// SPDX-License-Identifier: Apache-2.0

/**
 * The configuration digest on a signed agent report (#2279,
 * internal design notes, "The configuration digest").
 *
 * Each configuration source is parsed by its plugin, then put in one
 * canonical form here: framework-written state removed, secret values
 * redacted, the home directory and the checkout's path replaced, and the
 * result serialized as RFC 8785 (JCS). The source's digest is the SHA-256 of
 * those bytes. The configuration digest is the SHA-256 of the JCS form of the
 * framework and every source's digest.
 *
 * Nothing here sends, stores or logs the content. Only digests leave.
 */

import { createHash } from 'node:crypto';

/** The digest format these functions produce. */
export const CONFIGURATION_DIGEST_FORMAT = 1;

/** A source the plugin could not parse. Its bytes are not hashed. */
export const UNREADABLE_SOURCE = 'unreadable';

/** The value that replaces a secret. */
export const REDACTED = '<redacted>';

/** A parsed source, absent (`null`), or unreadable. */
export type ConfigurationSource = unknown;

/**
 * Keys whose values are secrets, at any depth, in any case. A changed secret
 * then gives the same digest, and adding or removing one gives another.
 */
const SECRET_KEY =
  /token|secret|password|passwd|credential|api[_-]?key|apikey|auth|cookie|private/i;

/**
 * Values that are secrets whatever their key is called, such as a token in an
 * MCP server's argument list. Anchored, so ordinary text never matches.
 */
const SECRET_VALUE =
  /^(?:bearer\s+\S+|basic\s+\S+|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})$/i;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) ||
    code === 43 || // '+'
    code === 45 || // '-'
    code === 46 // '.'
  );
}

function isUrlTerminator(ch: string): boolean {
  return ch === '"' || ch === "'" || ch === '<' || ch === '>' || /\s/.test(ch);
}

/** Characters that continue a path segment. */
const PATH_CHAR = /[A-Za-z0-9._-]/;

/** Where the plugin found the home directory and the checkout. */
export interface CanonicalPaths {
  /** The home directory, absolute, without a trailing slash. */
  home: string | null;
  /** The commit's working tree top level, absolute. Null when unknown. */
  repo: string | null;
}

/** What `canonicalSource` removes before hashing, per framework. */
export interface CanonicalOptions {
  /** Top-level keys the framework writes itself (UI state). */
  dropTopLevelKeys?: readonly string[];
}

function trimSlash(path: string): string {
  let out = path;
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

/**
 * Replace every whole-path occurrence of `prefix` in `value` with `marker`.
 * An occurrence counts only at a path boundary on both sides, so `/home/al`
 * is replaced in `/home/al/x` and `--dir=/home/al` but not in `/home/alice`.
 */
function replacePath(value: string, prefix: string, marker: string): string {
  if (prefix.length === 0 || prefix === '/') return value;
  let out = '';
  let from = 0;
  for (;;) {
    const at = value.indexOf(prefix, from);
    if (at < 0) break;
    const before = at === 0 ? '' : value[at - 1];
    const after = value[at + prefix.length] ?? '';
    const startsPath = at === 0 || !PATH_CHAR.test(before);
    const endsPath = after === '' || after === '/' || !PATH_CHAR.test(after);
    const afterFileScheme =
      at >= 7 && value.slice(at - 7, at).toLowerCase() === 'file://';
    if (startsPath && endsPath && (before !== '/' || afterFileScheme)) {
      out += value.slice(from, at) + marker;
    } else {
      out += value.slice(from, at + prefix.length);
    }
    from = at + prefix.length;
  }
  return out + value.slice(from);
}

function replacePaths(value: string, paths: CanonicalPaths): string {
  let out = value;
  // The checkout usually sits under the home directory: replace it first.
  if (paths.repo) out = replacePath(out, trimSlash(paths.repo), '<repo>');
  if (paths.home) out = replacePath(out, trimSlash(paths.home), '~');
  return out;
}

/** Remove userinfo, the query and the fragment from one URL token. */
function stripOneUrl(url: string): string {
  const scheme = url.indexOf('://');
  if (scheme < 0) return url;
  let rest = url.slice(scheme + 3);
  const cut = rest.search(/[?#]/);
  if (cut >= 0) rest = rest.slice(0, cut);
  const slash = rest.indexOf('/');
  const authority = slash >= 0 ? rest.slice(0, slash) : rest;
  const at = authority.lastIndexOf('@');
  if (at >= 0) rest = rest.slice(at + 1);
  return `${url.slice(0, scheme + 3)}${rest}`;
}

function findSchemeStart(value: string, sep: number, min: number): number {
  let start = sep;
  while (start > min && isSchemeChar(value.charCodeAt(start - 1))) {
    start--;
  }
  while (start < sep && !isAsciiLetter(value.charCodeAt(start))) {
    start++;
  }
  return start;
}

/** Remove userinfo, the query and the fragment from every URL in a string. */
function stripUrl(value: string): string {
  let sep = value.indexOf('://');
  if (sep < 0) return value;
  let out = '';
  let cursor = 0;
  while (sep >= 0) {
    const start = findSchemeStart(value, sep, cursor);
    const bodyStart = sep + 3;
    const valid =
      start < sep &&
      bodyStart < value.length &&
      !isUrlTerminator(value[bodyStart]);
    if (!valid) {
      sep = value.indexOf('://', bodyStart);
      continue;
    }
    let end = bodyStart + 1;
    while (end < value.length && !isUrlTerminator(value[end])) {
      end++;
    }
    out += value.slice(cursor, start) + stripOneUrl(value.slice(start, end));
    cursor = end;
    sep = value.indexOf('://', end);
  }
  return out + value.slice(cursor);
}

function canonicalString(value: string, paths: CanonicalPaths): string {
  if (SECRET_VALUE.test(value.trim())) return REDACTED;
  return replacePaths(stripUrl(value), paths);
}

function canonicalValue(value: unknown, paths: CanonicalPaths): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return canonicalString(value, paths);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (Array.isArray(value)) return value.map((v) => canonicalValue(v, paths));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as object)) {
      const name = replacePaths(key, paths);
      out[name] = SECRET_KEY.test(key)
        ? REDACTED
        : canonicalValue(child, paths);
    }
    return out;
  }
  return null;
}

/**
 * RFC 8785 (JCS): object members sorted by their names' UTF-16 code units, no
 * whitespace, numbers as ECMAScript writes them. Input must already be plain
 * JSON values: `canonicalValue` makes it so.
 */
export function jcs(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new Error('JCS has no non-finite numbers');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(jcs).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value as object).sort();
    const members = keys.map(
      (key) =>
        `${JSON.stringify(key)}:${jcs((value as Record<string, unknown>)[key])}`,
    );
    return `{${members.join(',')}}`;
  }
  throw new Error(`JCS cannot serialize a ${typeof value}`);
}

/**
 * One source's canonical text: the exact bytes its digest covers. Null for an
 * absent source, `unreadable` for one that did not parse.
 */
export function canonicalSource(
  source: ConfigurationSource,
  paths: CanonicalPaths,
  options: CanonicalOptions = {},
): string | null | typeof UNREADABLE_SOURCE {
  if (source === null || source === undefined) return null;
  if (source === UNREADABLE_SOURCE) return UNREADABLE_SOURCE;
  let value = source;
  if (
    options.dropTopLevelKeys?.length &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    const copy = { ...(value as Record<string, unknown>) };
    for (const key of options.dropTopLevelKeys) delete copy[key];
    value = copy;
  }
  return jcs(canonicalValue(value, paths));
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** What a configuration digest is built from, and the result. */
export interface ConfigurationDigest {
  format: typeof CONFIGURATION_DIGEST_FORMAT;
  /** SHA-256 hex over the framework and every source's digest. */
  digest: string;
  /** Each source's SHA-256 hex, null when absent, `unreadable`. */
  sources: Record<string, string | null>;
  /**
   * Each source's canonical text, for the plugin to keep on the machine so a
   * person can see what was hashed. Never sent.
   */
  canonical: Record<string, string | null>;
}

/**
 * The configuration digest for one framework. `sources` maps each named
 * source role to its parsed content, `null` when absent, or
 * `UNREADABLE_SOURCE`. Every role the framework defines is passed, absent ones
 * included, so the same configuration gives the same digest everywhere.
 */
export function configurationDigest(input: {
  framework: string;
  sources: Record<string, ConfigurationSource>;
  paths: CanonicalPaths;
  options?: Record<string, CanonicalOptions>;
}): ConfigurationDigest {
  const sources: Record<string, string | null> = {};
  const canonical: Record<string, string | null> = {};
  for (const name of Object.keys(input.sources).sort()) {
    const text = canonicalSource(
      input.sources[name],
      input.paths,
      input.options?.[name],
    );
    canonical[name] = text;
    sources[name] =
      text === null
        ? null
        : text === UNREADABLE_SOURCE
          ? UNREADABLE_SOURCE
          : sha256Hex(text);
  }
  const digest = sha256Hex(
    jcs({
      format: CONFIGURATION_DIGEST_FORMAT,
      framework: input.framework,
      sources,
    }),
  );
  return { format: CONFIGURATION_DIGEST_FORMAT, digest, sources, canonical };
}
