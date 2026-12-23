// SPDX-License-Identifier: Apache-2.0

// Canonicalize git remote URLs to (host, owner, repo) tuples.
// Returns null for non-github.com hosts. Sets isSsh true for ssh:// or git@host: forms.
// All comparisons downstream use lowercase owner/repo (GitHub repos are case-insensitive).

export interface CanonicalRemote {
  host: 'github.com';
  owner: string; // lowercase
  repo: string; // lowercase, .git stripped
  isSsh: boolean;
}

const GITHUB_HOST_ALIASES = new Set(['github.com', 'ssh.github.com']);

export function canonicalizeGitRemote(raw: string): CanonicalRemote | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();

  // SSH "git@host:owner/repo" form (no scheme)
  const sshShortMatch = trimmed.match(
    /^git@([\w.-]+):([^/]+)\/(.+?)(?:\.git)?$/,
  );
  if (sshShortMatch) {
    const host = sshShortMatch[1].toLowerCase();
    if (!GITHUB_HOST_ALIASES.has(host)) return null;
    return {
      host: 'github.com',
      owner: sshShortMatch[2].toLowerCase(),
      repo: sshShortMatch[3].toLowerCase(),
      isSsh: true,
    };
  }

  // Anything with a scheme: parse via URL
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!GITHUB_HOST_ALIASES.has(host)) return null;

  const isSsh = url.protocol === 'ssh:';
  if (!isSsh && url.protocol !== 'https:' && url.protocol !== 'http:')
    return null;

  // Path: /owner/repo[.git]
  const segments = url.pathname.replace(/^\/+/, '').split('/');
  if (segments.length < 2) return null;
  const [owner, repoRaw] = segments;
  if (!owner || !repoRaw) return null;
  const repo = repoRaw.replace(/\.git$/i, '');

  return {
    host: 'github.com',
    owner: owner.toLowerCase(),
    repo: repo.toLowerCase(),
    isSsh,
  };
}

// ---------------------------------------------------------------------------
// Host-aware remote parsing (GitLab design G4, internal design notes
// section 4.3). A grant's location is (host, pathPrefix); these rules are
// shared byte-for-byte with both shell credential helpers and the Go helper
// (fixture: tests/fixtures/git-credential-host-generation.json).
// `canonicalizeGitRemote` above keeps its GitHub-only contract unchanged.
// ---------------------------------------------------------------------------

const HOST_PATTERN =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SEGMENT_PATTERN = /^[a-z0-9._-]+$/;

/**
 * Whether `host` is a lowercase ASCII DNS name a grant may name. A port, a
 * trailing dot, upper case or any non-ASCII character fails.
 */
export function isGrantHost(host: string): boolean {
  return HOST_PATTERN.test(host);
}

/** Whether `segment` is one valid lowercase path segment (never `.`/`..`). */
export function isPathSegment(segment: string): boolean {
  return SEGMENT_PATTERN.test(segment) && segment !== '.' && segment !== '..';
}

/** Whether `prefix` is 1+ valid segments joined by `/`. */
export function isPathPrefix(prefix: string): boolean {
  return prefix !== '' && prefix.split('/').every(isPathSegment);
}

/**
 * The legacy "owner" routing key of a grant location: the prefix itself on
 * github.com, `host/prefix` elsewhere. The `/` means no pre-G4 reader, which
 * compares one owner segment, can ever match a non-GitHub row.
 */
export function gitRoutingKey(host: string, pathPrefix: string): string {
  return host === 'github.com' ? pathPrefix : `${host}/${pathPrefix}`;
}

/** Trim surrounding ASCII whitespace (never Unicode whitespace). */
function trimAsciiWhitespace(value: string): string {
  return value.replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, '');
}

/**
 * Normalize a repository path: trim surrounding ASCII whitespace and every
 * leading and trailing `/`, strip ONE trailing `.git` (any case), lower ASCII
 * letters, then require 2+ segments that each pass the segment rule. Returns
 * null for anything else.
 */
export function normalizeGitPath(raw: string): string | null {
  let path = trimAsciiWhitespace(raw).replace(/^\/+|\/+$/g, '');
  path = path.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (path.endsWith('.git')) path = path.slice(0, -4);
  const segments = path.split('/');
  if (segments.length < 2 || !segments.every(isPathSegment)) return null;
  return path;
}

export interface ParsedGitRemote {
  /** Lowercase host; `ssh.github.com` on an SSH remote is `github.com`. */
  host: string;
  /** Normalized repository path (`normalizeGitPath`), 2+ segments. */
  path: string;
  isSsh: boolean;
}

const SCHEME_REMOTE_PATTERN = /^(https?|ssh):\/\/([^/?#]*)(\/[^?#]*)?$/i;

/**
 * Parse a git remote into a host-aware location. Accepts `git@host:path`,
 * `ssh://[user@]host[:port]/path`, `https://host/path` and `http://host/path`.
 * The host must pass the grant-host rule after lowercasing; an http(s) remote
 * naming a non-default port is refused (git would send the port in `host=`,
 * which no helper serves). The path is read from the raw remote, never
 * URL-resolved, so `..` and percent-escapes fail the segment rule instead of
 * being rewritten into another repository.
 */
export function parseGitRemote(raw: string): ParsedGitRemote | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = trimAsciiWhitespace(raw);
  let host: string;
  let rawPath: string;
  let isSsh: boolean;
  const scp = /^git@([^:/]+):(.*)$/.exec(trimmed);
  if (scp) {
    host = scp[1];
    rawPath = scp[2];
    isSsh = true;
  } else {
    const match = SCHEME_REMOTE_PATTERN.exec(trimmed);
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const authority = match[2];
    rawPath = match[3] ?? '';
    isSsh = scheme === 'ssh';
    const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
    const colon = hostPort.indexOf(':');
    host = colon === -1 ? hostPort : hostPort.slice(0, colon);
    if (colon !== -1) {
      const port = hostPort.slice(colon + 1);
      const defaultPort = scheme === 'https' ? '443' : '80';
      if (!/^[0-9]+$/.test(port)) return null;
      if (!isSsh && port !== defaultPort) return null;
    }
  }
  host = host.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (isSsh && host === 'ssh.github.com') host = 'github.com';
  if (!isGrantHost(host)) return null;
  const path = normalizeGitPath(rawPath);
  if (!path) return null;
  return { host, path, isSsh };
}
