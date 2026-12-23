// SPDX-License-Identifier: Apache-2.0

// The repository a commit report names (#2282): the forge, its host and the
// repository's path there, from the git remote URL.
//
// A report goes only to a host the plugin holds a grant for. GitHub.com is
// the one host every box has today, so it is the default; the host-aware
// generation passes the hosts its manifest names. A GitHub.com remote is read
// by `canonicalizeGitRemote`, exactly as before. Any other granted host is
// read as a URL or an scp-style `git@host:path` remote whose path may nest
// (`group/subgroup/project` on GitLab).

import {
  canonicalizeGitRemote,
  parseGitRemote,
} from './git-remote-canonicalizer';
import { resolveActiveGithubGrantCredential } from './github-grant-reader';

export type ReportForge = 'github' | 'gitlab';

export interface ReportRepository {
  forge: ReportForge;
  /** Lowercase hostname. */
  host: string;
  /** Lowercase path, `.git` stripped: `owner/repo` or a nested GitLab path. */
  name: string;
}

/** The hosts a report may name, and the forge each one runs. */
export type ReportHosts = Readonly<Record<string, ReportForge>>;

export const DEFAULT_REPORT_HOSTS: ReportHosts = { 'github.com': 'github' };

const SEGMENT = /^[a-z0-9_.][a-z0-9_.-]*$/;
/** GitLab nests a top group, 20 subgroups and the project. */
const MAX_SEGMENTS = 22;

function repositoryPath(rawPath: string): string | null {
  const path = rawPath
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase();
  const segments = path.split('/');
  if (segments.length < 2 || segments.length > MAX_SEGMENTS) return null;
  if (!segments.every((s) => SEGMENT.test(s) && !/^\.+$/.test(s))) {
    return null;
  }
  return path;
}

function hostAndPath(raw: string): { host: string; path: string } | null {
  const trimmed = raw.trim();
  // scp-style `user@host:path`, with no scheme.
  const scp = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+)$/.exec(trimmed);
  if (scp) return { host: scp[1].toLowerCase(), path: scp[2] };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (!['https:', 'http:', 'ssh:'].includes(url.protocol)) return null;
  return { host: url.hostname.toLowerCase(), path: url.pathname };
}

/**
 * The repository `remoteUrl` names, or null when its host is not one the
 * plugin reports for or the URL names no repository.
 */
export function reportRepository(
  remoteUrl: string,
  hosts: ReportHosts = DEFAULT_REPORT_HOSTS,
): ReportRepository | null {
  if (!remoteUrl || typeof remoteUrl !== 'string') return null;
  const github = canonicalizeGitRemote(remoteUrl);
  if (github) {
    return hosts[github.host] === 'github'
      ? {
          forge: 'github',
          host: github.host,
          name: `${github.owner}/${github.repo}`,
        }
      : null;
  }
  const parsed = hostAndPath(remoteUrl);
  if (!parsed) return null;
  const forge = Object.hasOwn(hosts, parsed.host) ? hosts[parsed.host] : null;
  // GitHub.com and its aliases are read above, by the GitHub canonicalizer.
  if (forge !== 'gitlab') return null;
  const name = repositoryPath(parsed.path);
  return name ? { forge, host: parsed.host, name } : null;
}

/** True for a GitHub.com repository, the one `repo_full_name` can name. */
export function isGithubComRepository(repository: ReportRepository): boolean {
  return repository.forge === 'github' && repository.host === 'github.com';
}

/** Hook and watcher use the same per-agent scope as the git helper. A grant
 * for another project on the host cannot authorize exporting this commit. */
export function grantedGitlabRepository(
  remoteUrl: string,
  configDir: string | undefined,
  agentId: string,
): ReportRepository | null {
  if (!configDir || !/^https:\/\//i.test(remoteUrl.trim())) return null;
  const remote = parseGitRemote(remoteUrl);
  if (!remote || remote.host === 'github.com' || remote.isSsh) return null;
  const grant = resolveActiveGithubGrantCredential(
    configDir,
    remoteUrl,
    agentId,
  );
  if (grant.state !== 'available') return null;
  return { forge: 'gitlab', host: remote.host, name: remote.path };
}
